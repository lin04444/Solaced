// In-browser implementation of the backend, used only when the interface is
// served by the Vite dev server (development and automated UI testing).
// Data lives in IndexedDB of the test browser profile.
import { stemTitle } from '../reader/books/titles'
import type { Backend } from './backend'
import { BackendError } from './backend'
import type { Annotation, Book, Collection, BookFormat, ImportReport } from './types'
import { uid } from './util'

const DB_NAME = 'solaced-dev'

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
  const find = (id: string) => {
    const b = state.books.find(b => b.id === id)
    if (!b) throw new BackendError('notFound', 'Book not found.')
    return b
  }
  const pick = (accept: string, multiple: boolean, directory: boolean) => new Promise<string[] | null>(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    if (directory) input.setAttribute('webkitdirectory', '')
    input.style.display = 'none'
    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? [])
      input.remove()
      resolve(files.map(f => {
        const key = `browser-file:${uid()}/${f.name}`
        pending.set(key, f)
        return key
      }))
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

  const b: Backend = {
    kind: 'browser',
    appInfo: async () => ({
      version: '1.0.0-dev', dataDir: 'IndexedDB', dbPath: 'IndexedDB', coversDir: '', backgroundsDir: '',
      backupsDir: '', logPath: 'console', defaultLibraryDir: 'IndexedDB', schemaVersion: 1, platform: 'browser',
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
      state.collections.forEach(c => c.bookIds = c.bookIds.filter(id => !ids.includes(id)))
      for (const id of ids) await tx('files', 'readwrite', s => s.delete(id))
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
      await persist()
      return structuredClone(book)
    },
    coverUrl: book => book.hasCover ? covers.get(book.id) ?? null : null,
    checkMissing: async () => state.books.filter(b => b.missing).map(b => b.id),
    reconnectBook: async id => ({ book: find(id), matches: true }),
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
      const blob = new Blob([JSON.stringify({ format: 'solaced-backup', version: 1, createdAt: Date.now(), appVersion: 'dev', ...state, covers: {} })], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'solaced-backup.json'
      a.click()
      return 'solaced-backup.json'
    },
    inspectBackup: async path => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'Backup not found.')
      const data = JSON.parse(await f.text())
      if (data.format !== 'solaced-backup') throw new BackendError('invalid', 'This file is not a Solaced backup.')
      return { path, createdAt: data.createdAt, appVersion: data.appVersion, version: data.version, books: data.books.length, collections: data.collections.length, annotations: data.annotations.length, settingsKeys: Object.keys(data.kv), covers: 0 }
    },
    restoreBackup: async (path, mode) => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'Backup not found.')
      const data = JSON.parse(await f.text())
      if (mode === 'replace') state = { books: data.books, collections: data.collections, annotations: data.annotations, kv: data.kv }
      else {
        for (const bk of data.books) if (!state.books.some(x => x.id === bk.id)) state.books.push(bk)
        for (const a of data.annotations) if (!state.annotations.some(x => x.id === a.id)) state.annotations.push(a)
        for (const c of data.collections) if (!state.collections.some(x => x.id === c.id)) state.collections.push(c)
        for (const [k, v] of Object.entries(data.kv)) if (!(k in state.kv)) state.kv[k] = v
      }
      await persist()
      return 'browser'
    },
    writeTextFile: async (path, contents) => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([contents]))
      a.download = path.split('/').pop() ?? 'export.txt'
      a.click()
    },
    readTextFile: async path => {
      const f = pending.get(path)
      if (!f) throw new BackendError('notFound', 'File not found.')
      return f.text()
    },
    authorizeMedia: async path => pending.has(path),
    fileUrl: path => {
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
  }
  return b
}
