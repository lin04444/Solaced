import { create } from 'zustand'
import { backend, toError } from './backend'
import type { AppInfo, AppSettings, Book, BookPatch, Collection, Experience, ImportReport, Profile, ReadingConfig, Theme } from './types'
import { BUILTIN_PROFILES, BUILTIN_THEMES, DEFAULT_CONFIG, DEFAULT_SETTINGS } from './defaults'
import { setShortcutOverrides } from './commands'
import { uid } from './util'

export type View =
  | { name: 'library' }
  | { name: 'reader'; bookId: string; experience: Experience }
  | { name: 'details'; bookId: string }
  | { name: 'settings'; section?: string }
  | { name: 'cabinet' }
  | { name: 'discover' }
  | { name: 'store'; tab?: StoreTab; genre?: string; series?: string }
  | { name: 'storeBook'; key: string }
  | { name: 'remote'; providerId: string; remoteId: string }
  | { name: 'home' }
  | { name: 'auth'; mode?: AuthMode; token?: string }
  | { name: 'onboarding'; revisit?: boolean }
  | { name: 'charts'; period?: ChartPeriod; list?: string }
  | { name: 'cart' }
  | { name: 'checkout'; productIds?: string[]; fromCart?: boolean; orderId?: string }
  | { name: 'order'; orderId: string; returned?: boolean }
  | { name: 'admin'; tab?: string }
  | { name: 'testCentre' }

export type AuthMode = 'signin' | 'register' | 'forgot' | 'reset'
export type ChartPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly'

export type StoreTab = 'discover' | 'genres' | 'wishlist' | 'heritage' | 'purchases'

export interface Toast { id: string; message: string; kind: 'info' | 'error'; action?: { label: string; run: () => void } }

interface StoreState {
  ready: boolean
  fatal: string | null
  info: AppInfo | null
  books: Book[]
  collections: Collection[]
  settings: AppSettings
  customThemes: Theme[]
  customProfiles: Profile[]
  kv: Record<string, unknown>
  view: View
  previousView: View | null
  toasts: Toast[]
  importing: { done: number; total: number; current?: string } | null
  libraryQuery: string
  paletteOpen: boolean
  systemDark: boolean
}

export const useStore = create<StoreState>(() => ({
  ready: false,
  fatal: null,
  info: null,
  books: [],
  collections: [],
  settings: DEFAULT_SETTINGS,
  customThemes: [],
  customProfiles: [],
  kv: {},
  view: { name: 'home' },
  previousView: null,
  toasts: [],
  importing: null,
  libraryQuery: '',
  paletteOpen: false,
  systemDark: typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches,
}))

const set = useStore.setState
const get = useStore.getState

function mergeSettings(s: Partial<AppSettings> | undefined): AppSettings {
  const d = DEFAULT_SETTINGS
  if (!s || typeof s !== 'object') return d
  return {
    ...d, ...s,
    info: { ...d.info, ...(s.info ?? {}) },
    librarySort: { ...d.librarySort, ...(s.librarySort ?? {}) },
    shortcuts: { ...(s.shortcuts ?? {}) },
    sources: { ...d.sources, ...(s.sources ?? {}) },
    store: { ...d.store, ...(s.store ?? {}) },
    watch: { ...d.watch, ...(s.watch ?? {}) },
    account: { ...d.account, ...(s.account ?? {}) },
    personal: { ...d.personal, ...(s.personal ?? {}) },
    grand: {
      ...d.grand, ...(s.grand ?? {}),
      schedule: {
        ...d.grand.schedule, ...(s.grand?.schedule ?? {}),
        periods: { ...d.grand.schedule.periods, ...(s.grand?.schedule?.periods ?? {}) },
      },
    },
  }
}

export async function loadAll() {
  try {
    const [info, books, collections, kv] = await Promise.all([
      backend.appInfo(), backend.listBooks(), backend.listCollections(), backend.kvAll(),
    ])
    const settings = mergeSettings(kv.settings as Partial<AppSettings>)
    setShortcutOverrides(settings.shortcuts)
    set({
      info, books, collections, kv, settings,
      customThemes: Array.isArray(kv.themes) ? (kv.themes as Theme[]) : [],
      customProfiles: Array.isArray(kv.profiles) ? (kv.profiles as Profile[]).map(p => ({ ...p, config: { ...DEFAULT_CONFIG, ...p.config } })) : [],
      ready: true,
    })
    // PDF metadata and covers come from the PDF engine. Finish any extraction that
    // did not run at import (interrupted, or imported outside the UI).
    const done = new Set(Array.isArray(kv.pdfEnriched) ? (kv.pdfEnriched as string[]) : [])
    const pending = books.filter(b => b.format === 'pdf' && !b.hasCover && !b.metadataEdited && !b.missing && !done.has(b.id))
    if (pending.length) enrichPdfsOnce(pending)
    // Missing-file detection runs in the background after startup.
    backend.checkMissing().then(ids => {
      if (!ids.length) return
      set({ books: get().books.map(b => ({ ...b, missing: ids.includes(b.id) })) })
    }).catch(() => {})
  } catch (e) {
    const err = toError(e)
    backend?.log('error', `startup: ${err.message}`)
    set({ fatal: err.message, ready: true })
  }
}

// ---------------- toasts ----------------

export function toast(message: string, kind: Toast['kind'] = 'info', action?: Toast['action']) {
  const id = uid()
  set({ toasts: [...get().toasts, { id, message, kind, action }] })
  setTimeout(() => dismissToast(id), kind === 'error' ? 7000 : action ? 10000 : 3800)
}
export function dismissToast(id: string) {
  set({ toasts: get().toasts.filter(t => t.id !== id) })
}
export function reportError(e: unknown, context?: string) {
  const err = toError(e)
  backend.log('error', `${context ?? 'error'}: ${err.kind} ${err.message}`)
  toast(context ? `${context}. ${err.message}` : err.message, 'error')
}

// ---------------- navigation ----------------

export function navigate(view: View) {
  const cur = get().view
  set({ view, previousView: cur.name === 'reader' ? cur : cur.name === view.name ? get().previousView : cur })
}

// ---------------- settings & documents ----------------

export async function saveKv(key: string, value: unknown) {
  set({ kv: { ...get().kv, [key]: value } })
  try { await backend.kvSet(key, value) } catch (e) { reportError(e, 'Settings could not be saved') }
}

export function updateSettings(patch: Partial<AppSettings>) {
  const settings = mergeSettings({ ...get().settings, ...patch })
  if (patch.shortcuts) setShortcutOverrides(settings.shortcuts)
  set({ settings })
  return saveKv('settings', settings)
}

// ---------------- books ----------------

export async function refreshBooks() {
  const [books, collections] = await Promise.all([backend.listBooks(), backend.listCollections()])
  set({ books, collections })
}

export function replaceBook(b: Book) {
  set({ books: get().books.map(x => x.id === b.id ? b : x) })
}

export async function updateBook(id: string, patch: BookPatch) {
  try {
    const before = get().books.find(x => x.id === id)
    const b = await backend.updateBook(id, patch)
    replaceBook(b)
    // Completion dates belong to the reader's history.
    if (patch.status === 'finished' && before?.status !== 'finished') {
      const done = { ...((get().kv.finishedAt ?? {}) as Record<string, number>), [id]: Date.now() }
      saveKv('finishedAt', done)
    }
    return b
  } catch (e) {
    reportError(e, 'The book could not be updated')
    throw e
  }
}

function enrichPdfsOnce(pdfs: Book[]) {
  import('../reader/books/inspect')
    .then(m => m.enrichPdfs(pdfs))
    .then(() => {
      const prev = get().kv.pdfEnriched
      const ids = new Set([...(Array.isArray(prev) ? (prev as string[]) : []), ...pdfs.map(b => b.id)])
      const live = new Set(get().books.map(b => b.id))
      return saveKv('pdfEnriched', [...ids].filter(id => live.has(id)))
    })
    .catch(() => {})
}

export async function importPaths(paths: string[]): Promise<ImportReport | null> {
  if (!paths.length) return null
  const s = get().settings
  set({ importing: { done: 0, total: paths.length } })
  const un = backend.onImportProgress(p => set({ importing: p }))
  try {
    const report = await backend.importPaths(paths, { mode: s.importMode, libraryDir: s.libraryDir, duplicates: s.duplicates })
    set({ books: [...get().books, ...report.imported] })
    // PDFs: metadata and covers come from the PDF engine.
    const pdfs = report.imported.filter(b => b.format === 'pdf')
    if (pdfs.length) enrichPdfsOnce(pdfs)
    const parts: string[] = []
    if (report.imported.length) parts.push(`${report.imported.length} ${report.imported.length === 1 ? 'book' : 'books'} added`)
    if (report.duplicates.length) parts.push(`${report.duplicates.length} already in your library`)
    if (report.failed.length) parts.push(`${report.failed.length} could not be imported`)
    if (report.unsupported) parts.push(`${report.unsupported} unsupported ${report.unsupported === 1 ? 'file' : 'files'} skipped`)
    if (parts.length) toast(parts.join(' · '), report.failed.length && !report.imported.length ? 'error' : 'info')
    if (report.failed.length) backend.log('warn', 'import failures: ' + report.failed.map(f => `${f.path}: ${f.reason}`).join('; '))
    // A newer edition of a book already in the library? Offer to update it.
    const editions = await import('../library/editions')
    for (const b of report.imported) {
      const old = editions.findEditionCandidate(b)
      if (old) { editions.proposeEdition(old, b); break }
    }
    return report
  } catch (e) {
    reportError(e, 'Import failed')
    return null
  } finally {
    un()
    set({ importing: null })
  }
}

/** Pick a file that is a newer edition of `bookId` and offer the update. */
export async function importNewEdition(bookId: string) {
  const old = get().books.find(b => b.id === bookId)
  if (!old) return
  const paths = await backend.pickFiles({ multiple: false, title: `Newer edition of “${old.title}”`, filters: [{ name: 'EPUB', extensions: ['epub'] }] })
  if (!paths?.length) return
  const s = get().settings
  try {
    const report = await backend.importPaths(paths, { mode: s.importMode, libraryDir: s.libraryDir, duplicates: 'keep' })
    if (report.failed.length) { toast(report.failed[0].reason, 'error'); return }
    const added = report.imported[0]
    if (!added) return
    if (added.fingerprint === old.fingerprint) {
      await backend.removeBooks([added.id], false)
      toast('This is the same file as the edition you already have.')
      return
    }
    set({ books: [...get().books, added] })
    const { proposeEdition } = await import('../library/editions')
    proposeEdition(old, added)
  } catch (e) { reportError(e, 'The edition could not be imported') }
}

export async function pickAndImport(directory = false) {
  const paths = await backend.pickFiles({
    multiple: true, directory, title: directory ? 'Import a folder of books' : 'Import books',
    filters: directory ? undefined : [{ name: 'Books', extensions: ['epub', 'pdf', 'txt', 'md', 'markdown', 'html', 'htm', 'xhtml'] }],
  })
  if (paths?.length) return importPaths(paths)
  return null
}

// ---------------- themes & profiles ----------------

export function allThemes(): Theme[] {
  const custom = get().customThemes
  return [...BUILTIN_THEMES.map(t => custom.find(c => c.id === t.id) ?? t), ...custom.filter(c => !BUILTIN_THEMES.some(b => b.id === c.id))]
}
export function themeById(id: string): Theme {
  return allThemes().find(t => t.id === id) ?? BUILTIN_THEMES[0]
}
export function saveTheme(t: Theme) {
  const list = get().customThemes.filter(x => x.id !== t.id).concat(t)
  set({ customThemes: list })
  return saveKv('themes', list)
}
export function deleteTheme(id: string) {
  const list = get().customThemes.filter(x => x.id !== id)
  set({ customThemes: list })
  return saveKv('themes', list)
}

export function allProfiles(): Profile[] {
  const custom = get().customProfiles
  return [...BUILTIN_PROFILES.map(p => custom.find(c => c.id === p.id) ?? p), ...custom.filter(c => !BUILTIN_PROFILES.some(b => b.id === c.id))]
}
export function profileById(id: string | null | undefined): Profile {
  const all = allProfiles()
  return all.find(p => p.id === id) ?? all.find(p => p.id === get().settings.defaultProfileId) ?? all[0]
}
export function saveProfile(p: Profile) {
  const list = get().customProfiles.filter(x => x.id !== p.id).concat(p)
  set({ customProfiles: list })
  return saveKv('profiles', list)
}
export function deleteProfile(id: string) {
  const list = get().customProfiles.filter(x => x.id !== id)
  set({ customProfiles: list })
  const s = get().settings
  if (s.defaultProfileId === id) updateSettings({ defaultProfileId: 'default' })
  return saveKv('profiles', list)
}

/** Effective reading configuration for a book: profile + per-book overrides. */
export function configForBook(book: Book): ReadingConfig {
  const base = profileById(book.profileId).config
  let overrides: Partial<ReadingConfig> = {}
  if (book.settings) try { overrides = JSON.parse(book.settings) } catch { /* ignore damaged overrides */ }
  return { ...DEFAULT_CONFIG, ...base, ...overrides }
}

/** Change a book's own overrides (undefined/null removes a key). */
export function setBookOverrides(book: Book, patch: Partial<ReadingConfig>) {
  const o: Record<string, unknown> = { ...bookOverrides(book) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) delete o[k]
    else o[k] = v
  }
  return updateBook(book.id, { settings: Object.keys(o).length ? JSON.stringify(o) : null })
}

export function bookOverrides(book: Book): Partial<ReadingConfig> {
  if (!book.settings) return {}
  try { return JSON.parse(book.settings) } catch { return {} }
}

export const isUiDark = () => {
  const { settings, systemDark } = get()
  return settings.uiTheme === 'dark' || (settings.uiTheme === 'system' && systemDark)
}
