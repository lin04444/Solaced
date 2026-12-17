// In-browser implementation of the backend. It powers the web app for phones
// and tablets and is also used by the automated UI tests. Everything lives in
// the browser's IndexedDB on the device: book files, covers, the user's music
// and background images, and the library state.
import { stemTitle } from '../reader/books/titles'
import type { Backend } from './backend'
import { BackendError } from './backend'
import type { Annotation, Book, Collection, BookFormat, ImportReport, PersonalRecord } from './types'
import { fileNameFrom, looksLikeHtml, looksLikeOpds, sanitizeName, sniffFormat } from '../discover/sniff'
import { uid } from './util'
import { isIOS, isWebApp } from './platform'

const DB_NAME = isWebApp ? 'solaced' : 'solaced-dev'
const MEDIA_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm|jpe?g|png|webp|gif|avif)$/i
const BOOK_TYPES = 'application/epub+zip,application/pdf,text/plain,text/markdown,text/html'

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('files')
      r.result.createObjectStore('state')
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = fn(t.objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

interface State {
  books: Book[]
  collections: Collection[]
  annotations: Annotation[]
  kv: Record<string, unknown>
  records?: PersonalRecord[]
}

const EXT: Record<string, BookFormat> = { epub: 'epub', pdf: 'pdf', txt: 'txt', md: 'md', markdown: 'md', html: 'html', htm: 'html' }

export async function createBrowserBackend(): Promise<Backend> {
  let state: State = (await tx<State>('state', 'readonly', s => s.get('state'))) ?? { books: [], collections: [], annotations: [], kv: {} }
  const persist = () => tx('state', 'readwrite', s => s.put(JSON.parse(JSON.stringify(state)), 'state'))
  const pending = new Map<string, File>()
  const covers = new Map<string, string>()
  for (const b of state.books) if (b.hasCover) {
    const blob = await tx<Blob | undefined>('files', 'readonly', s => s.get('cover:' + b.id))
    if (blob) covers.set(b.id, URL.createObjectURL(blob))
  }
  // The user's own music and background images, kept across sessions.
  const media = new Map<string, string>()
  for (const key of await tx<IDBValidKey[]>('files', 'readonly', s => s.getAllKeys())) {
    if (typeof key !== 'string' || !key.startsWith('media:')) continue
    const blob = await tx<Blob | undefined>('files', 'readonly', s => s.get(key))
    if (blob) media.set(key.slice(6), URL.createObjectURL(blob))
  }
  const keep = async (key: string, f: File) => {
    await tx('files', 'readwrite', s => s.put(f, 'media:' + key))
    media.set(key, URL.createObjectURL(f))
  }
  const fileKeys = async () => new Set((await tx<IDBValidKey[]>('files', 'readonly', s => s.getAllKeys())).filter((k): k is string => typeof k === 'string'))
  const find = (id: string) => {
    const b = state.books.find(b => b.id === id)
    if (!b) throw new BackendError('notFound', 'Book not found.')
    return b
  }
  const pick = (accept: string, multiple: boolean, directory: boolean) => new Promise<string[] | null>(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    // iOS greys out files whose type it cannot map from the filter (Markdown, and
    // EPUBs saved by some apps), so books are filtered after picking instead.
    input.accept = isIOS && /\.epub/.test(accept) ? '' : accept.includes('.epub') ? `${accept},${BOOK_TYPES}` : accept
    input.multiple = multiple
    if (directory) input.setAttribute('webkitdirectory', '')
    input.style.display = 'none'
    input.addEventListener('change', async () => {
      const files = Array.from(input.files ?? [])
      input.remove()
      const keys: string[] = []
      for (const f of files) {
        const key = `browser-file:${uid()}/${f.name}`
        pending.set(key, f)
        if (MEDIA_EXT.test(f.name)) await keep(key, f).catch(() => {})
        keys.push(key)
      }
      resolve(keys)
    })
    input.addEventListener('cancel', () => { input.remove(); resolve(null) })
    document.body.append(input)
    input.click()
  })
  async function fingerprint(buf: ArrayBuffer) {
    const h = await crypto.subtle.digest('SHA-256', buf)
    return Array.from(new Uint8Array(h).slice(0, 16), x => x.toString(16).padStart(2, '0')).join('')
  }
  const listeners: ((p: { done: number; total: number; current?: string }) => void)[] = []
  state.records ??= []
  const records = () => (state.records ??= [])
  const dlListeners: ((p: { id: string; received: number; total: number | null }) => void)[] = []
  const dlAbort = new Map<string, AbortController>()
  const dlFiles = new Map<string, string>()
  const netFetch = async (url: string, init?: RequestInit) => {
    let u: URL
    try { u = new URL(url) } catch { throw new BackendError('invalid', 'This is not a valid web address.') }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new BackendError('invalid', 'Only http and https addresses are supported.')
    let r: Response
    try { r = await fetch(u, { ...init, redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer' }) }
    catch (e) {
      if ((e as Error)?.name === 'AbortError') throw new BackendError('cancelled', 'The download was cancelled.')
      if (!navigator.onLine) throw new BackendError('offline', 'You are offline. Discover needs an internet connection.')
      throw new BackendError('cors', 'This source does not allow access from a web browser. It works in the Solaced desktop app.')
    }
    if ([400, 403, 429].includes(r.status) && (r.headers.get('content-type') ?? '').includes('json')) {
      const body = await r.clone().json().catch(() => null) as { error?: { message?: string; errors?: { reason?: string }[] } } | null
      const msg = body?.error?.message ?? ''
      const t = `${msg} ${body?.error?.errors?.[0]?.reason ?? ''}`.toLowerCase()
      if (/quota|ratelimit|dailylimit/.test(t)) throw new BackendError('quota', msg)
      if (/api key|keyinvalid/.test(t)) throw new BackendError('badKey', msg)
      if (r.status === 403 && /disabled|not been used/.test(t)) throw new BackendError('apiDisabled', msg)
    }
    if (r.status === 401 || r.status === 403) throw new BackendError('permission', 'This source requires signing in or does not allow access to this item.')
    if (r.status === 404 || r.status === 410) throw new BackendError('notFound', 'The source no longer has this item (not found).')
    if (r.status === 429) throw new BackendError('rateLimited', 'The source asked Solaced to slow down. Try again in a little while.')
    if (!r.ok && r.status !== 206) throw new BackendError('network', `The source answered with an unexpected status (HTTP ${r.status}).`)
    return r
  }
  const readLimited = async (r: Response, limit: number, onChunk?: (n: number) => void) => {
    const reader = r.body?.getReader()
    if (!reader) return new Uint8Array(await r.arrayBuffer())
    const chunks: Uint8Array[] = []
    let n = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.length
      if (n > limit) { reader.cancel().catch(() => {}); throw new BackendError('tooLarge', 'The response is larger than the download limit.') }
      chunks.push(value)
      onChunk?.(n)
    }
    const out = new Uint8Array(n)
    let o = 0
    for (const c of chunks) { out.set(c, o); o += c.length }
    return out
  }

  const b: Backend = {
    kind: 'browser',
    appInfo: async () => ({
      version: isWebApp ? __APP_VERSION__ : `${__APP_VERSION__}-dev`, dataDir: 'Browser storage on this device', dbPath: 'IndexedDB', coversDir: '', backgroundsDir: '',
      backupsDir: '', logPath: 'Browser console', defaultLibraryDir: 'Browser storage on this device', schemaVersion: 1, platform: 'web',
    }),
    listBooks: async () => structuredClone(state.books),
    updateBook: async (id, patch) => {
      const book = find(id)
      if (patch.title !== undefined && !patch.title.trim()) throw new BackendError('invalid', 'A title cannot be empty.')
      Object.assign(book, patch)
      await persist()
      return structuredClone(book)
    },
    saveProgress: async (id, u) => {
      const book = find(id)
      book.location = u.location
      book.progress = Math.min(1, Math.max(0, u.progress || 0))
      book.chapter = u.chapter
      book.readingSeconds += Math.max(0, Math.min(3600, u.secondsDelta))
      book.openedAt = Date.now()
      if (book.status === 'unread') book.status = 'reading'
      await persist()
    },
    removeBooks: async ids => {
      state.books = state.books.filter(b => !ids.includes(b.id))
      state.annotations = state.annotations.filter(a => !ids.includes(a.bookId))
      state.records = records().filter(r => !r.bookId || !ids.includes(r.bookId))
      state.collections.forEach(c => c.bookIds = c.bookIds.filter(id => !ids.includes(id)))
      for (const id of ids) {
        await tx('files', 'readwrite', s => s.delete(id))
        await tx('files', 'readwrite', s => s.delete('cover:' + id))
        covers.delete(id)
      }
      await persist()
      return []
    },
    importPaths: async (paths, opts) => {
      const report: ImportReport = { imported: [], duplicates: [], failed: [], unsupported: 0 }
      let i = 0
      for (const p of paths) {
        listeners.forEach(l => l({ done: i++, total: paths.length, current: p.split('/').pop() }))
        const file = pending.get(p)
        if (!file) { report.failed.push({ path: p, reason: 'File not found.' }); continue }
        const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
        const format = EXT[ext]
        if (!format) { report.unsupported++; continue }
        if (!file.size) { report.failed.push({ path: file.name, reason: 'The file is empty.' }); continue }
        const buf = await file.arrayBuffer()
        const fp = await fingerprint(buf)
        const dup = state.books.find(b => b.fingerprint === fp)
        if (dup && opts.duplicates === 'skip') { report.duplicates.push({ path: file.name, existingId: dup.id, title: dup.title }); continue }
        const id = uid()
        const meta = await import('../reader/books/inspect').then(m => m.inspectFile(format, buf, file.name)).catch(e => ({ error: String(e?.message ?? e) }))
        if ('error' in meta) { report.failed.push({ path: file.name, reason: meta.error }); continue }
        await tx('files', 'readwrite', s => s.put(new Blob([buf]), id))
        const book: Book = {
          id, title: meta.title || stemTitle(file.name), author: meta.author ?? '',
          description: meta.description ?? '', language: meta.language ?? '', published: meta.published ?? '', publisher: '',
          series: '', seriesIndex: null, identifier: '', format, filePath: `${opts.mode === 'managed' ? 'Library' : 'Browser'}/${file.name}`,
          managed: opts.mode === 'managed', fingerprint: fp, fileSize: file.size, hasCover: false, coverVersion: 1,
          addedAt: Date.now(), openedAt: null, status: 'unread', favorite: false, progress: 0, location: '', chapter: '',
          readingSeconds: 0, profileId: null, settings: null, missing: false, metadataEdited: false,
        }
        if (meta.cover) {
          await tx('files', 'readwrite', s => s.put(meta.cover!, 'cover:' + id))
          covers.set(id, URL.createObjectURL(meta.cover))
          book.hasCover = true
        }
        state.books.push(book)
        report.imported.push(structuredClone(book))
      }
      listeners.forEach(l => l({ done: paths.length, total: paths.length }))
      await persist()
      return report
    },
    readBookFile: async id => {
      const blob = await tx<Blob | undefined>('files', 'readonly', s => s.get(id))
      if (!blob) throw new BackendError('missing', 'The book file could not be found.')
      return blob.arrayBuffer()
    },
    readBookText: async id => {
      const buf = await b.readBookFile(id)
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) }
      catch { text = new TextDecoder('windows-1252').decode(buf) }
      return { text: text.replace(/^﻿/, ''), encoding: 'UTF-8' }
    },
    bookUrl: async () => null,
    saveCover: async (id, bytes) => {
      const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' })
      await tx('files', 'readwrite', s => s.put(blob, 'cover:' + id))
      covers.set(id, URL.createObjectURL(blob))
      const book = find(id)
      book.hasCover = true
      book.coverVersion++
      await persist()
      return structuredClone(book)
    },
    setCoverFromFile: async (id, path) => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'Image not found.')
      return b.saveCover(id, new Uint8Array(await f.arrayBuffer()))
    },
    removeCover: async id => {
      const book = find(id)
      book.hasCover = false
      covers.delete(id)
      await tx('files', 'readwrite', s => s.delete('cover:' + id))
      await persist()
      return structuredClone(book)
    },
    coverUrl: book => book.hasCover ? covers.get(book.id) ?? null : null,
    checkMissing: async () => {
      const keys = await fileKeys()
      let changed = false
      for (const bk of state.books) {
        const missing = !keys.has(bk.id)
        if (bk.missing !== missing) { bk.missing = missing; changed = true }
      }
      if (changed) await persist()
      return state.books.filter(b => b.missing).map(b => b.id)
    },
    reconnectBook: async (id, path) => {
      const book = find(id)
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'File not found.')
      const buf = await f.arrayBuffer()
      const fp = await fingerprint(buf)
      await tx('files', 'readwrite', s => s.put(new Blob([buf]), id))
      book.missing = false
      book.fileSize = f.size
      const matches = !book.fingerprint || book.fingerprint === fp
      book.fingerprint = fp
      await persist()
      return { book: structuredClone(book), matches }
    },
    relocateLibrary: async () => 0,
    listCollections: async () => structuredClone(state.collections),
    saveCollection: async c => {
      if (!c.name.trim()) throw new BackendError('invalid', 'A collection needs a name.')
      state.collections = state.collections.filter(x => x.id !== c.id).concat(structuredClone(c))
      await persist()
    },
    deleteCollection: async id => { state.collections = state.collections.filter(c => c.id !== id); await persist() },
    listAnnotations: async bookId => structuredClone(state.annotations.filter(a => !bookId || a.bookId === bookId)),
    saveAnnotation: async a => { state.annotations = state.annotations.filter(x => x.id !== a.id).concat(structuredClone(a)); await persist() },
    deleteAnnotation: async id => { state.annotations = state.annotations.filter(a => a.id !== id); await persist() },
    kvAll: async () => structuredClone(state.kv),
    kvSet: async (k, v) => { state.kv[k] = structuredClone(v); await persist() },
    clearReadingHistory: async () => {
      state.books.forEach(b => { b.openedAt = null; b.readingSeconds = 0 })
      delete state.kv.session
      await persist()
    },
    createBackup: async () => {
      // A web backup carries the book files and covers too: there is no other copy.
      const covers: Record<string, string> = {}
      const files: Record<string, string> = {}
      for (const bk of state.books) {
        const file = await tx<Blob | undefined>('files', 'readonly', s => s.get(bk.id))
        if (file) files[bk.id] = await toBase64(file)
        const cover = bk.hasCover ? await tx<Blob | undefined>('files', 'readonly', s => s.get('cover:' + bk.id)) : undefined
        if (cover) covers[bk.id] = await toBase64(cover)
      }
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')
      const name = `solaced-backup-${stamp}.json`
      const blob = new Blob([JSON.stringify({ format: 'solaced-backup', version: 1, createdAt: Date.now(), appVersion: __APP_VERSION__, ...state, covers, files })], { type: 'application/json' })
      await saveBlob(name, blob)
      return name
    },
    inspectBackup: async path => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'Backup not found.')
      const data = JSON.parse(await f.text())
      if (data.format !== 'solaced-backup') throw new BackendError('invalid', 'This file is not a Solaced backup.')
      if (!Array.isArray(data.books) || !Array.isArray(data.annotations) || !Array.isArray(data.collections) || typeof data.kv !== 'object') throw new BackendError('invalid', 'This backup is incomplete or damaged.')
      return { path, createdAt: data.createdAt, appVersion: data.appVersion, version: data.version, books: data.books.length, collections: data.collections.length, annotations: data.annotations.length, records: Array.isArray(data.records) ? data.records.length : 0, settingsKeys: Object.keys(data.kv), covers: Object.keys(data.covers ?? {}).length }
    },
    restoreBackup: async (path, mode) => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'Backup not found.')
      const data = JSON.parse(await f.text())
      if (data.format !== 'solaced-backup') throw new BackendError('invalid', 'This file is not a Solaced backup.')
      // Safety copy of the current library state; book files are never deleted by a restore.
      await tx('state', 'readwrite', s => s.put({ savedAt: Date.now(), state: JSON.parse(JSON.stringify(state)) }, 'before-restore'))
      // Book files and covers (web backups). Desktop backups hold none: those books are shown as missing.
      const restoreFiles = async (ids: Set<string>) => {
        for (const [id, b64] of Object.entries((data.files ?? {}) as Record<string, string>)) if (ids.has(id)) await tx('files', 'readwrite', s => s.put(fromBase64(b64), id))
        for (const [id, b64] of Object.entries((data.covers ?? {}) as Record<string, string>)) if (ids.has(id) && typeof b64 === 'string') {
          const blob = fromBase64(b64, 'image/jpeg')
          await tx('files', 'readwrite', s => s.put(blob, 'cover:' + id))
          covers.set(id, URL.createObjectURL(blob))
        }
      }
      if (mode === 'replace') {
        await restoreFiles(new Set(data.books.map((x: Book) => x.id)))
        state = { books: data.books, collections: data.collections, annotations: data.annotations, kv: data.kv, records: Array.isArray(data.records) ? data.records : [] }
      }
      else {
        const added = (data.books as Book[]).filter(bk => !state.books.some(x => x.id === bk.id))
        await restoreFiles(new Set(added.map(x => x.id)))
        state.books.push(...added)
        for (const a of data.annotations) if (!state.annotations.some(x => x.id === a.id)) state.annotations.push(a)
        for (const c of data.collections) if (!state.collections.some(x => x.id === c.id)) state.collections.push(c)
        for (const r of (Array.isArray(data.records) ? data.records : []) as PersonalRecord[]) if (!records().some(x => x.id === r.id)) records().push(r)
        for (const [k, v] of Object.entries(data.kv)) if (!(k in state.kv)) state.kv[k] = v
      }
      const keys = await fileKeys()
      for (const bk of state.books) {
        bk.missing = !keys.has(bk.id)
        if (bk.hasCover && !keys.has('cover:' + bk.id)) bk.hasCover = false
      }
      await persist()
      return 'a copy kept on this device (Settings → Privacy & Data → Undo last restore)'
    },
    writeTextFile: async (path, contents) => {
      const name = path.split('/').pop() ?? 'export.txt'
      const type = name.endsWith('.json') ? 'application/json' : name.endsWith('.md') ? 'text/markdown' : 'text/plain'
      await saveBlob(name, new Blob([contents], { type }))
    },
    readTextFile: async path => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'File not found.')
      return f.text()
    },
    authorizeMedia: async path => media.has(path) || pending.has(path),
    fileUrl: path => {
      const kept = media.get(path)
      if (kept) return kept
      const f = pending.get(path)
      return f ? URL.createObjectURL(f) : path
    },
    importBackground: async path => path,
    listSystemFonts: async () => ['Arial', 'Georgia', 'Times New Roman', 'Verdana'],
    log: (level, message) => console[level === 'info' ? 'log' : level]('[solaced]', message),
    pickFiles: async ({ multiple, directory, filters }) =>
      pick((filters ?? []).flatMap(f => f.extensions.map(e => '.' + e)).join(','), !!multiple, !!directory),
    pickSavePath: async name => name,
    confirm: async message => window.confirm(message),
    setFullscreen: async on => {
      if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen().catch(() => {})
      if (!on && document.fullscreenElement) await document.exitFullscreen().catch(() => {})
    },
    isFullscreen: async () => !!document.fullscreenElement,
    setWindowTheme: async () => {},
    showWindow: async () => {},
    onDragDrop: cb => {
      const over = (e: DragEvent) => { e.preventDefault(); cb({ type: 'enter', paths: [] }) }
      const leave = (e: DragEvent) => { if (!e.relatedTarget) cb({ type: 'leave', paths: [] }) }
      const drop = (e: DragEvent) => {
        e.preventDefault()
        const paths = Array.from(e.dataTransfer?.files ?? []).map(f => {
          const key = `browser-file:${uid()}/${f.name}`
          pending.set(key, f)
          return key
        })
        cb({ type: 'drop', paths })
      }
      window.addEventListener('dragover', over)
      window.addEventListener('dragleave', leave)
      window.addEventListener('drop', drop)
      return () => {
        window.removeEventListener('dragover', over)
        window.removeEventListener('dragleave', leave)
        window.removeEventListener('drop', drop)
      }
    },
    onImportProgress: cb => { listeners.push(cb); return () => listeners.splice(listeners.indexOf(cb), 1) },
    listRecords: async (kind, bookId) => structuredClone(records().filter(r => (!kind || r.kind === kind) && (!bookId || r.bookId === bookId))),
    saveRecord: async r => {
      if (JSON.stringify(r.data).length > 256 * 1024) throw new BackendError('invalid', 'This entry is too long.')
      state.records = records().filter(x => x.id !== r.id).concat(structuredClone(r))
      await persist()
    },
    deleteRecord: async id => { state.records = records().filter(r => r.id !== id); await persist() },
    openExternal: async url => { window.open(url, '_blank', 'noopener,noreferrer') },
    launchPaths: async () => [],
    onOpenFiles: () => () => {},
    scanFolder: async () => { throw new BackendError('unsupported', 'Watched folders are available in the desktop app.') },
    netFetchText: async (url, headers) => {
      const r = await netFetch(url, headers?.length ? { headers: Object.fromEntries(headers) } : undefined)
      const bytes = await readLimited(r, 8 * 1024 * 1024)
      const charset = /charset=([^;]+)/i.exec(r.headers.get('content-type') ?? '')?.[1]
      let text: string
      try { text = new TextDecoder(charset || 'utf-8').decode(bytes) } catch { text = new TextDecoder().decode(bytes) }
      return { url: r.url || url, contentType: r.headers.get('content-type') ?? '', text }
    },
    netProbe: async url => {
      const ctl = new AbortController()
      const r = await netFetch(url, { headers: { Range: 'bytes=0-4095' }, signal: ctl.signal })
      const ct = (r.headers.get('content-type') ?? '').toLowerCase()
      const total = /\/(\d+)\s*$/.exec(r.headers.get('content-range') ?? '')?.[1]
      const size = total ? Number(total) : r.status === 200 && r.headers.get('content-length') ? Number(r.headers.get('content-length')) : null
      const reader = r.body?.getReader()
      let head = new Uint8Array(0)
      if (reader) { const { value } = await reader.read(); head = value?.subarray(0, 4096) ?? head; reader.cancel().catch(() => {}) }
      const name = fileNameFrom(r.headers.get('content-disposition'), r.url || url)
      const format = sniffFormat(head, ct, name)
      const kind = format ? 'ebook' : looksLikeOpds(head, ct) ? 'opds' : ct.includes('html') || looksLikeHtml(head) ? 'html' : 'other'
      return { url: r.url || url, contentType: ct, size, fileName: name, format, kind, resumable: r.status === 206 }
    },
    remoteImage: async url => url,
    downloadStart: async (id, url, name, maxBytes = 1024 * 1024 * 1024) => {
      const ctl = new AbortController()
      dlAbort.set(id, ctl)
      try {
        const r = await netFetch(url, { signal: ctl.signal })
        const len = Number(r.headers.get('content-length')) || null
        if (len && len > maxBytes) throw new BackendError('tooLarge', 'The file is larger than the download limit.')
        let last = 0
        const bytes = await readLimited(r, maxBytes, n => {
          if (Date.now() - last > 150) { last = Date.now(); dlListeners.forEach(l => l({ id, received: n, total: len })) }
        }).catch(e => {
          if ((e as Error)?.name === 'AbortError') throw new BackendError('cancelled', 'The download was cancelled.')
          if (e instanceof BackendError) throw e
          throw new BackendError('interrupted', 'The connection was interrupted. You can retry.')
        })
        dlListeners.forEach(l => l({ id, received: bytes.length, total: len }))
        const ct = (r.headers.get('content-type') ?? '').toLowerCase()
        const fname = fileNameFrom(r.headers.get('content-disposition'), r.url || url)
        const format = sniffFormat(bytes.subarray(0, 4096), ct, fname)
        if (!format) throw new BackendError('notEbook', looksLikeHtml(bytes.subarray(0, 4096)) ? 'The address returned a web page instead of an ebook file.' : 'The downloaded file is not a supported ebook.')
        const key = `browser-file:${id}/${sanitizeName(name || fname.replace(/\.[a-z0-9]+$/i, ''))}.${format}`
        pending.set(key, new File([bytes as BlobPart], key.split('/').pop()!))
        dlFiles.set(id, key)
        return { path: key, size: bytes.length, format, url: r.url || url }
      } finally { dlAbort.delete(id) }
    },
    downloadCancel: async id => { dlAbort.get(id)?.abort() },
    downloadDiscard: async id => { const k = dlFiles.get(id); if (k) pending.delete(k); dlFiles.delete(id) },
    downloadKeep: async id => {
      const k = dlFiles.get(id)
      const f = k ? pending.get(k) : undefined
      if (!f) throw new BackendError('notFound', 'The downloaded file is no longer available.')
      await saveBlob(f.name, f)
      return f.name
    },
    onDownloadProgress: cb => { dlListeners.push(cb); return () => { dlListeners.splice(dlListeners.indexOf(cb), 1) } },
    replaceEdition: async (oldId, newId, takeNewCover) => {
      if (oldId === newId) throw new BackendError('invalid', 'A book cannot replace itself.')
      const old = find(oldId)
      const nw = find(newId)
      const newFile = await tx<Blob | undefined>('files', 'readonly', s => s.get(newId))
      if (!newFile) throw new BackendError('missing', "The new edition's file could not be found.")
      const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
      const archiveKey = `edition:${oldId}:${stamp}`
      const oldFile = await tx<Blob | undefined>('files', 'readonly', s => s.get(oldId))
      if (oldFile) await tx('files', 'readwrite', s => s.put(oldFile, archiveKey))
      await tx('state', 'readwrite', s => s.put({ book: structuredClone(old), annotations: state.annotations.filter(a => a.bookId === oldId), records: records().filter(r => r.bookId === oldId) }, archiveKey))
      await tx('files', 'readwrite', s => s.put(newFile, oldId))
      Object.assign(old, { fingerprint: nw.fingerprint, fileSize: nw.fileSize, format: nw.format, missing: false, filePath: nw.filePath })
      if (nw.identifier) old.identifier = nw.identifier
      if (!old.metadataEdited) for (const k of ['description', 'published', 'publisher', 'language'] as const) if (nw[k]) old[k] = nw[k]
      if (takeNewCover && nw.hasCover) {
        const c = await tx<Blob | undefined>('files', 'readonly', s => s.get('cover:' + newId))
        if (c) { await tx('files', 'readwrite', s => s.put(c, 'cover:' + oldId)); covers.set(oldId, URL.createObjectURL(c)); old.hasCover = true; old.coverVersion++ }
      }
      state.annotations.forEach(a => { if (a.bookId === newId) a.bookId = oldId })
      records().forEach(r => { if (r.bookId === newId) r.bookId = oldId })
      state.collections.forEach(c => { if (c.bookIds.includes(newId)) c.bookIds = [...new Set(c.bookIds.map(x => x === newId ? oldId : x))] })
      state.books = state.books.filter(b => b.id !== newId)
      await tx('files', 'readwrite', s => s.delete(newId))
      await tx('files', 'readwrite', s => s.delete('cover:' + newId))
      covers.delete(newId)
      await persist()
      return { book: structuredClone(old), archiveDir: 'Browser storage on this device' }
    },
  }
  return b
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let out = ''
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(out)
}

function fromBase64(b64: string, type = ''): Blob {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], type ? { type } : undefined)
}

/** Save a file the user asked for: the share sheet on iOS ("Save to Files"), a download elsewhere. */
async function saveBlob(name: string, blob: Blob) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' })
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return } catch (e) {
      if ((e as Error)?.name === 'AbortError') return
      // Preparing the file took too long for the original tap to count:
      // offer a button, whose tap opens the share sheet.
      if ((e as Error)?.name === 'NotAllowedError') {
        const { toast } = await import('./store')
        toast(`${name} is ready.`, 'info', { label: 'Save…', run: () => { navigator.share({ files: [file] }).catch(() => {}) } })
        return
      }
    }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

/** The library state saved just before the last restore, if any. */
export async function lastRestoreSnapshot(): Promise<{ savedAt: number } | null> {
  const snap = await tx<{ savedAt: number } | undefined>('state', 'readonly', s => s.get('before-restore'))
  return snap ? { savedAt: snap.savedAt } : null
}

/** Put back the library state saved before the last restore (reload afterwards). */
export async function undoLastRestore(): Promise<boolean> {
  const snap = await tx<{ savedAt: number; state: State } | undefined>('state', 'readonly', s => s.get('before-restore'))
  if (!snap) return false
  await tx('state', 'readwrite', s => s.put(snap.state, 'state'))
  await tx('state', 'readwrite', s => s.delete('before-restore'))
  return true
}
