// Platform adapter. In the desktop app every call goes to the Rust backend.
// When the UI runs in a plain browser (development and automated UI tests only)
// a local in-browser implementation is used instead — it is never shipped as a
// separate product. Network access exists only for what the reader starts
// (Discover, URL import, downloads) and never runs in the background unasked.
import type {
  Annotation, AppInfo, BackupSummary, Book, BookPatch, Collection, Downloaded, FetchedText, ImportOptions, ImportReport,
  PersonalRecord, RecordKind, UrlProbe,
} from './types'

export interface ProgressUpdate { location: string; progress: number; chapter: string; secondsDelta: number }

export interface Backend {
  kind: 'tauri' | 'browser'
  appInfo(): Promise<AppInfo>
  listBooks(): Promise<Book[]>
  updateBook(id: string, patch: BookPatch): Promise<Book>
  saveProgress(id: string, update: ProgressUpdate): Promise<void>
  removeBooks(ids: string[], deleteFiles: boolean): Promise<string[]>
  importPaths(paths: string[], opts: ImportOptions): Promise<ImportReport>
  readBookFile(id: string): Promise<ArrayBuffer>
  readBookText(id: string): Promise<{ text: string; encoding: string }>
  /** A streaming URL for large PDFs, or null when bytes must be used. */
  bookUrl(id: string): Promise<string | null>
  saveCover(id: string, bytes: Uint8Array): Promise<Book>
  setCoverFromFile(id: string, path: string): Promise<Book>
  removeCover(id: string): Promise<Book>
  coverUrl(book: Book): string | null
  checkMissing(): Promise<string[]>
  reconnectBook(id: string, path: string, force: boolean): Promise<{ book: Book; matches: boolean }>
  relocateLibrary(dir: string): Promise<number>
  listCollections(): Promise<Collection[]>
  saveCollection(c: Collection): Promise<void>
  deleteCollection(id: string): Promise<void>
  listAnnotations(bookId?: string): Promise<Annotation[]>
  saveAnnotation(a: Annotation): Promise<void>
  deleteAnnotation(id: string): Promise<void>
  kvAll(): Promise<Record<string, unknown>>
  kvSet(key: string, value: unknown): Promise<void>
  clearReadingHistory(): Promise<void>
  createBackup(dir: string | null, includeCovers: boolean): Promise<string>
  inspectBackup(path: string): Promise<BackupSummary>
  restoreBackup(path: string, mode: 'replace' | 'merge'): Promise<string>
  writeTextFile(path: string, contents: string): Promise<void>
  readTextFile(path: string): Promise<string>
  authorizeMedia(path: string): Promise<boolean>
  fileUrl(path: string): string
  importBackground(path: string): Promise<string>
  listSystemFonts(): Promise<string[]>
  log(level: 'info' | 'warn' | 'error', message: string): void
  pickFiles(o: { multiple?: boolean; directory?: boolean; filters?: { name: string; extensions: string[] }[]; title?: string }): Promise<string[] | null>
  pickSavePath(defaultName: string, filters: { name: string; extensions: string[] }[]): Promise<string | null>
  confirm(message: string, o?: { title?: string; okLabel?: string; cancelLabel?: string; kind?: 'warning' | 'info' }): Promise<boolean>
  setFullscreen(on: boolean): Promise<void>
  isFullscreen(): Promise<boolean>
  setWindowTheme(dark: boolean, background: string): Promise<void>
  showWindow(): Promise<void>
  onDragDrop(cb: (e: { type: 'enter' | 'leave' | 'drop'; paths: string[] }) => void): () => void
  onImportProgress(cb: (p: { done: number; total: number; current?: string }) => void): () => void

  // Personal records (reading sessions, journal, characters, timeline)
  listRecords(kind?: RecordKind, bookId?: string): Promise<PersonalRecord[]>
  saveRecord(r: PersonalRecord): Promise<void>
  deleteRecord(id: string): Promise<void>

  // Network (Discover, URL import, downloads). All of it is user-initiated.
  /** GET a text resource. `headers` may carry only catalogue headers (X-Goog-Api-Key, Accept-Language). */
  netFetchText(url: string, headers?: [string, string][]): Promise<FetchedText>
  /** Open an official store, preview or catalogue page in the system browser. */
  openExternal(url: string): Promise<void>
  /** Ebook files Solaced was started with ("Open with", double-click). Returned once. */
  launchPaths(): Promise<string[]>
  /** Files handed over by a second launch while Solaced is open. */
  onOpenFiles(cb: (paths: string[]) => void): () => void
  /** New ebook files in a watched folder, modified after `since` (ms). Desktop only. */
  scanFolder(dir: string, since: number, includePdf: boolean): Promise<{ path: string; modified: number; size: number }[]>
  netProbe(url: string): Promise<UrlProbe>
  /** A displayable URL for a remote image (cached locally on the desktop). */
  remoteImage(url: string): Promise<string>
  downloadStart(id: string, url: string, name: string, maxBytes?: number): Promise<Downloaded>
  downloadCancel(id: string): Promise<void>
  downloadDiscard(id: string): Promise<void>
  /** Moves a finished download into a folder the user chose and returns its path. */
  downloadKeep(id: string, dir: string): Promise<string>
  onDownloadProgress(cb: (p: { id: string; received: number; total: number | null }) => void): () => void
  /** Moves a newly imported edition into an existing library entry; archives the old one first. */
  replaceEdition(oldId: string, newId: string, takeNewCover: boolean): Promise<{ book: Book; archiveDir: string }>
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export class BackendError extends Error {
  kind: string
  constructor(kind: string, message: string) {
    super(message)
    this.kind = kind
  }
}

export function toError(e: unknown): BackendError {
  if (e instanceof BackendError) return e
  if (e && typeof e === 'object' && 'message' in e && 'kind' in e)
    return new BackendError(String((e as { kind: string }).kind), String((e as { message: string }).message))
  if (e instanceof Error) return new BackendError('unknown', e.message)
  return new BackendError('unknown', String(e))
}

let backendPromise: Promise<Backend> | null = null
export function getBackend(): Promise<Backend> {
  backendPromise ??= isTauri
    ? import('./backend-tauri').then(m => m.createTauriBackend())
    : import('./backend-browser').then(m => m.createBrowserBackend())
  return backendPromise
}

/** Synchronous access once initialised (set by the app bootstrap). */
export let backend: Backend
export function setBackend(b: Backend) { backend = b }
