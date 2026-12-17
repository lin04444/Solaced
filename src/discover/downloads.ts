// Centralised download service: a small queue that downloads, validates and
// imports books without ever blocking reading.
import { create } from 'zustand'
import { backend, toError } from '../lib/backend'
import { navigate, saveKv, toast, useStore } from '../lib/store'
import type { Book } from '../lib/types'
import { uid } from '../lib/util'
import type { SourceLink } from './types'
import { findEditionCandidate, proposeEdition } from '../library/editions'

export type DownloadState = 'queued' | 'downloading' | 'importing' | 'done' | 'failed' | 'cancelled'

export interface DownloadItem {
  id: string
  title: string
  author: string
  coverUrl: string | null
  url: string
  state: DownloadState
  received: number
  total: number | null
  /** bytes per second (smoothed) */
  speed: number
  error: string | null
  errorKind: string | null
  bookId: string | null
  startedAt: number
  /** Where the book came from, to recognise it later and check for updates */
  source: Omit<SourceLink, 'downloadedAt'> | null
  /** Replace this library book with the downloaded edition */
  updateBookId: string | null
  /** Purchases: always import, then let the fulfilment step match and announce the book */
  afterImport: ((book: Book, isNew: boolean) => Promise<boolean>) | null
}

export interface HistoryEntry { title: string; author: string; at: number; state: 'done' | 'failed'; bookId: string | null; url: string; detail?: string }

interface DownloadsState { items: DownloadItem[] }
export const useDownloads = create<DownloadsState>(() => ({ items: [] }))
const set = (fn: (items: DownloadItem[]) => DownloadItem[]) => useDownloads.setState(s => ({ items: fn(s.items) }))
const patch = (id: string, p: Partial<DownloadItem>) => set(items => items.map(i => i.id === id ? { ...i, ...p } : i))
const getItem = (id: string) => useDownloads.getState().items.find(i => i.id === id)

const CONCURRENCY = 2
const samples = new Map<string, { t: number; b: number }>()
let listening = false

function ensureListener() {
  if (listening) return
  listening = true
  backend.onDownloadProgress(({ id, received, total }) => {
    const it = getItem(id)
    if (!it || it.state !== 'downloading') return
    const now = performance.now()
    const prev = samples.get(id)
    let speed = it.speed
    if (prev && now - prev.t > 100) {
      const inst = ((received - prev.b) * 1000) / (now - prev.t)
      speed = speed ? speed * 0.7 + inst * 0.3 : inst
      samples.set(id, { t: now, b: received })
    } else if (!prev) samples.set(id, { t: now, b: received })
    patch(id, { received, total, speed })
  })
}

export function etaSeconds(i: DownloadItem): number | null {
  if (!i.total || !i.speed || i.speed < 1) return null
  return Math.max(0, (i.total - i.received) / i.speed)
}

export function bookSources(): Record<string, SourceLink> {
  const v = useStore.getState().kv.bookSources
  return v && typeof v === 'object' ? (v as Record<string, SourceLink>) : {}
}

/** The library book downloaded from this remote item, or one that is clearly the same book. */
export function ownedBook(providerId: string, remoteId: string, title?: string, author?: string): Book | undefined {
  const books = useStore.getState().books
  const links = bookSources()
  const linked = Object.entries(links).find(([, l]) => l.providerId === providerId && l.remoteId === remoteId)?.[0]
  if (linked) { const b = books.find(b => b.id === linked); if (b) return b }
  if (!title) return undefined
  const norm = (s: string) => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const t = norm(title)
  const a = norm(author ?? '')
  return books.find(b => norm(b.title) === t && (!a || !b.author || norm(b.author).includes(a.split(' ').pop() ?? a)))
}

export function enqueue(o: { url: string; title: string; author?: string; coverUrl?: string | null; source?: DownloadItem['source']; updateBookId?: string | null; afterImport?: DownloadItem['afterImport'] }) {
  ensureListener()
  const active = useDownloads.getState().items.find(i => i.url === o.url && (i.state === 'queued' || i.state === 'downloading' || i.state === 'importing'))
  if (active) return active.id
  const id = 'dl-' + uid().replace(/[^a-z0-9]/gi, '').slice(0, 20)
  set(items => [...items, {
    id, title: o.title, author: o.author ?? '', coverUrl: o.coverUrl ?? null, url: o.url, state: 'queued', received: 0, total: null, speed: 0,
    error: null, errorKind: null, bookId: null, startedAt: Date.now(), source: o.source ?? null, updateBookId: o.updateBookId ?? null, afterImport: o.afterImport ?? null,
  }])
  pump()
  return id
}

function pump() {
  const items = useDownloads.getState().items
  const running = items.filter(i => i.state === 'downloading' || i.state === 'importing').length
  for (const next of items.filter(i => i.state === 'queued').slice(0, Math.max(0, CONCURRENCY - running))) run(next.id)
}

async function run(id: string) {
  const it = getItem(id)
  if (!it) return
  patch(id, { state: 'downloading', error: null, errorKind: null, speed: 0, startedAt: Date.now() })
  samples.delete(id)
  const s = useStore.getState().settings
  try {
    const d = await backend.downloadStart(id, it.url, it.title, s.sources.maxDownloadMb * 1024 * 1024)
    if (getItem(id)?.state !== 'downloading') return
    patch(id, { state: 'importing', received: d.size, total: d.size })
    await finish(id, d.path)
  } catch (e) {
    const err = toError(e)
    if (err.kind === 'cancelled') { patch(id, { state: 'cancelled' }); remove(id, 1200) }
    else {
      patch(id, { state: 'failed', error: err.message, errorKind: err.kind })
      backend.log('warn', `download failed ${it.url}: ${err.kind} ${err.message}`)
      remember({ title: it.title, author: it.author, at: Date.now(), state: 'failed', bookId: null, url: it.url, detail: err.message })
    }
  } finally {
    samples.delete(id)
    pump()
  }
}

async function finish(id: string, path: string) {
  const it = getItem(id)!
  const st = useStore.getState()
  const s = st.settings
  if (!s.sources.autoImport && !it.updateBookId && !it.afterImport) {
    let dir = s.sources.downloadDir
    if (!dir && backend.kind === 'tauri') dir = st.info?.defaultLibraryDir ?? null
    const saved = await backend.downloadKeep(id, dir ?? '')
    patch(id, { state: 'done' })
    remember({ title: it.title, author: it.author, at: Date.now(), state: 'done', bookId: null, url: it.url, detail: saved })
    toast(`Downloaded “${it.title}”.`, 'info', backend.kind === 'tauri' ? { label: 'Add to library', run: () => importSaved(saved, it) } : undefined)
    remove(id, 2500)
    return
  }
  const report = await backend.importPaths([path], {
    mode: 'managed', libraryDir: s.sources.downloadDir ?? s.libraryDir, duplicates: it.updateBookId ? 'keep' : 'skip',
  })
  await backend.downloadDiscard(id).catch(() => {})
  await settle(it, report)
  remove(id, 2500)
}

async function importSaved(path: string, it: DownloadItem) {
  const s = useStore.getState().settings
  const report = await backend.importPaths([path], { mode: 'managed', libraryDir: s.libraryDir, duplicates: 'skip' })
  await settle(it, report)
}

async function settle(it: DownloadItem, report: Awaited<ReturnType<typeof backend.importPaths>>) {
  const id = it.id
  if (report.failed.length) throw Object.assign(new Error(report.failed[0].reason), { kind: 'corrupt' })
  const added = report.imported[0]
  const existingId = report.duplicates[0]?.existingId
  const bookId = added?.id ?? existingId ?? null
  if (added) useStore.setState({ books: [...useStore.getState().books, added] })
  if (bookId && it.source) {
    const links = { ...bookSources(), [bookId]: { ...it.source, downloadedAt: Date.now() } }
    await saveKv('bookSources', links)
  }
  patch(id, { state: 'done', bookId })
  remember({ title: it.title, author: it.author, at: Date.now(), state: 'done', bookId, url: it.url })
  if (added && added.format === 'pdf') import('../reader/books/inspect').then(m => m.enrichPdfs([added])).catch(() => {})
  if (it.afterImport && bookId) {
    const book = added ?? useStore.getState().books.find(b => b.id === bookId)
    if (book && await it.afterImport(book, !!added)) return
  }
  if (added && it.updateBookId) {
    // A requested update: compare and replace with the reader's confirmation.
    const old = useStore.getState().books.find(b => b.id === it.updateBookId)
    if (old) { proposeEdition(old, added); return }
  }
  if (added) {
    const candidate = findEditionCandidate(added)
    if (candidate) { proposeEdition(candidate, added); return }
    const open = () => navigate({ name: 'reader', bookId: added.id, experience: useStore.getState().settings.defaultExperience })
    toast(`“${added.title}” was added to your library.`, 'info', { label: 'Read now', run: open })
  } else if (existingId) {
    const b = useStore.getState().books.find(b => b.id === existingId)
    toast(`“${b?.title ?? it.title}” is already in your library.`, 'info', { label: 'Open', run: () => navigate({ name: 'details', bookId: existingId }) })
  }
}

async function remember(e: HistoryEntry) {
  const prev = useStore.getState().kv.downloadHistory
  const list = [e, ...(Array.isArray(prev) ? (prev as HistoryEntry[]) : [])].slice(0, 40)
  await saveKv('downloadHistory', list)
}

export function downloadHistory(): HistoryEntry[] {
  const v = useStore.getState().kv.downloadHistory
  return Array.isArray(v) ? (v as HistoryEntry[]) : []
}

function remove(id: string, after: number) {
  setTimeout(() => set(items => items.filter(i => i.id !== id || (i.state !== 'done' && i.state !== 'cancelled'))), after)
}

export function cancelDownload(id: string) {
  const it = getItem(id)
  if (!it) return
  if (it.state === 'queued') { patch(id, { state: 'cancelled' }); remove(id, 800); return }
  if (it.state === 'downloading') backend.downloadCancel(id).catch(() => {})
  if (it.state === 'failed') { backend.downloadDiscard(id).catch(() => {}); set(items => items.filter(i => i.id !== id)) }
}

export function retryDownload(id: string) {
  const it = getItem(id)
  if (!it || it.state !== 'failed') return
  patch(id, { state: 'queued', error: null, errorKind: null })
  pump()
}

export const isActive = (i: DownloadItem) => i.state === 'queued' || i.state === 'downloading' || i.state === 'importing'
