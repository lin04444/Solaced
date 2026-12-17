// The account's library on this device.
//
// Books are files on the device; which account each one belongs to is recorded
// locally (`bookAccounts`), and the account's own record of it — title, status,
// favourite, progress — is kept on the Solaced service under a stable key, so
// it survives signing out, other devices and reinstalls. Two accounts on one
// device each see only their own books; books added without an account stay
// with the device.
import { backend } from '../lib/backend'
import { refreshBooks, saveKv, toast, useStore } from '../lib/store'
import type { Book } from '../lib/types'
import { bookIsbn } from '../shop/owned'
import { api, ApiError } from './api'
import { currentUser, isSignedIn, onAccountChange, useAccount } from './session'
import type { LibraryItem } from './types'

type Owners = Record<string, string[]>
const owners = (): Owners => (useStore.getState().kv.bookAccounts as Owners | undefined) ?? {}
const keyOverrides = (): Record<string, string> => (useStore.getState().kv.bookKeys as Record<string, string> | undefined) ?? {}

/** The key the service knows a book by: a purchase, an ISBN, or the file's fingerprint. */
export function bookKey(b: Book): string {
  const o = keyOverrides()[b.id]
  if (o) return o
  const isbn = bookIsbn(b)
  return isbn ? `isbn:${isbn}` : `fp:${b.fingerprint}`
}

/** Books visible right now: the signed-in account's, or the device's own when used without an account. */
export function visibleBooks(books: Book[], o: Owners = owners(), userId: string | null = currentUser()?.id ?? null): Book[] {
  if (userId) return books.filter(b => o[b.id]?.includes(userId))
  return books.filter(b => !o[b.id]?.length)
}

export function useVisibleBooks(): Book[] {
  const books = useStore(s => s.books)
  const o = useStore(s => s.kv.bookAccounts) as Owners | undefined
  const uid = useAccount(s => s.user?.id ?? null)
  const status = useAccount(s => s.status)
  // While the service is unreachable, the last signed-in account's books stay visible.
  const lastUser = (useStore.getState().kv.accountSession as { userId?: string } | undefined)?.userId ?? null
  return visibleBooks(books, o ?? {}, uid ?? (status === 'unreachable' ? lastUser : null))
}

export const unclaimedBooks = () => useStore.getState().books.filter(b => !owners()[b.id]?.length)

function itemFor(b: Book) {
  return {
    title: b.title.slice(0, 400) || 'Untitled', authors: b.author ? b.author.split(/\s*[,&]\s*|\s+and\s+/).filter(Boolean).slice(0, 12) : [],
    status: b.status, favourite: b.favorite, language: b.language?.slice(0, 12) || undefined, series: b.series || undefined,
    openedAt: b.openedAt ?? undefined,
  }
}

async function pushItem(b: Book) {
  if (!isSignedIn()) return
  await api(`/api/me/library/${encodeURIComponent(bookKey(b))}`, { method: 'PUT', body: itemFor(b) })
}

/** Adds books to the signed-in account (on this device and on the service). */
export async function claimBooks(ids: string[]) {
  const u = currentUser()
  if (!u || !ids.length) return
  const o = { ...owners() }
  for (const id of ids) o[id] = [...new Set([...(o[id] ?? []), u.id])]
  await saveKv('bookAccounts', o)
  const books = useStore.getState().books.filter(b => ids.includes(b.id))
  for (const b of books) await pushItem(b).catch(() => {})
}

export async function setBookKey(bookId: string, key: string) {
  await saveKv('bookKeys', { ...keyOverrides(), [bookId]: key })
}

// ---- progress ----

const pending = new Map<string, ReturnType<typeof setTimeout>>()

/** Called by the reader whenever progress is saved locally. Sent at most every few seconds per book. */
export function syncProgress(bookId: string, p: { progress: number; chapter: string; location: string }) {
  if (!isSignedIn()) return
  const b = useStore.getState().books.find(x => x.id === bookId)
  if (!b || !owners()[b.id]?.includes(currentUser()!.id)) return
  clearTimeout(pending.get(bookId))
  const at = Date.now()
  pending.set(bookId, setTimeout(async () => {
    pending.delete(bookId)
    const key = encodeURIComponent(bookKey(b))
    const body = { progress: Math.max(0, Math.min(1, p.progress)), chapter: p.chapter.slice(0, 300), location: p.location.slice(0, 2000), updatedAt: at }
    try { await api(`/api/me/progress/${key}`, { method: 'PUT', body }) }
    catch (e) {
      if (e instanceof ApiError && e.status === 404) { await pushItem(b).catch(() => {}); await api(`/api/me/progress/${key}`, { method: 'PUT', body }).catch(() => {}) }
    }
  }, 4000))
}

/** Account-side records of the library (fetched when the account changes and on demand). */
let remote: LibraryItem[] = []
export const remoteLibrary = () => remote

export async function pullLibrary() {
  if (!isSignedIn()) { remote = []; return [] }
  remote = await api<LibraryItem[]>('/api/me/library')
  const uid = currentUser()!.id
  const o = owners()
  const byKey = new Map(remote.map(i => [i.bookKey, i]))
  let moved = 0
  for (const b of useStore.getState().books) {
    if (!o[b.id]?.includes(uid)) continue
    const r = byKey.get(bookKey(b))
    if (!r) { pushItem(b).catch(() => {}); continue }
    // Newer progress from another device wins.
    if (r.progressUpdatedAt > (b.openedAt ?? 0) + 5000 && r.location && Math.abs(r.progress - b.progress) > 0.001) {
      await backend.saveProgress(b.id, { location: r.location, progress: r.progress, chapter: r.chapter, secondsDelta: 0 }).catch(() => {})
      moved++
    }
  }
  if (moved) { await refreshBooks(); toast(`Reading positions updated from your account (${moved} ${moved === 1 ? 'book' : 'books'}).`) }
  return remote
}

// ---- keep the service in step with local changes ----

let started = false
export function startLibrarySync() {
  if (started) return
  started = true
  let prev = new Map(useStore.getState().books.map(b => [b.id, b]))
  useStore.subscribe(s => {
    if (s.books === undefined) return
    const next = new Map(s.books.map(b => [b.id, b]))
    if (!isSignedIn()) { prev = next; return }
    const uid = currentUser()!.id
    const o = owners()
    const added: string[] = []
    for (const [id, b] of next) {
      const p = prev.get(id)
      if (!p) { if (!o[id]?.length) added.push(id); continue }
      if (o[id]?.includes(uid) && (p.status !== b.status || p.favorite !== b.favorite || p.title !== b.title || p.author !== b.author || (b.openedAt ?? 0) - (p.openedAt ?? 0) > 60_000))
        pushItem(b).catch(() => {})
    }
    prev = next
    // Books imported while signed in belong to the account.
    if (added.length) claimBooks(added).catch(() => {})
  })
  onAccountChange(u => { if (u) pullLibrary().catch(() => {}) ; else remote = [] })
}
