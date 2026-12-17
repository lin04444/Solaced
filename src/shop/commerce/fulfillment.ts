// Delivery: from a verified entitlement on the Solaced service to a book open
// in the reader.
//   entitlement (granted by the service after verified payment and
//   fulfilment) → single-use download link (checked) → download engine →
//   EPUB validation and import → the book is linked to the account and the
//   product → Read now.
// Files with publisher DRM are never fetched: Solaced does not remove or work
// around DRM.
import { create } from 'zustand'
import { enqueue, useDownloads } from '../../discover/downloads'
import { navigate, toast, useStore } from '../../lib/store'
import type { Book } from '../../lib/types'
import { bookIsbn } from '../owned'
import { isbn13, norm, type DownloadAuthorization, type Edition } from '../model'
import type { Entitlement } from '../../account/types'
import { absoluteUrl } from '../../account/api'
import { downloadLink } from '../../commerce/api'
import { claimBooks, setBookKey } from '../../account/library'

export type FulfilStep = 'authorising' | 'downloading' | 'importing' | 'done' | 'failed'
export interface FulfilState { key: string; step: FulfilStep; error: string | null; bookId: string | null; downloadId: string | null }

export const useFulfilment = create<{ jobs: Record<string, FulfilState> }>(() => ({ jobs: {} }))
const blank = (key: string): FulfilState => ({ key, step: 'authorising', error: null, bookId: null, downloadId: null })
const setJob = (key: string, p: Partial<FulfilState>) => useFulfilment.setState(s => ({
  jobs: { ...s.jobs, [key]: { ...(s.jobs[key] ?? blank(key)), ...p } },
}))

const loopback = (h: string) => h === '127.0.0.1' || h === 'localhost' || h === '[::1]'

/** Checks a download authorisation before anything is fetched. */
export function checkAuthorization(a: DownloadAuthorization, now = Date.now()): string | null {
  let u: URL
  try { u = new URL(a.url) } catch { return 'The download link is not valid.' }
  // Plain http only to a Solaced service on this computer.
  const local = u.protocol === 'http:' && loopback(u.hostname)
  if (u.protocol !== 'https:' && !local) return 'The download link is not secure (https is required).'
  if (u.username || u.password) return 'The download link is not valid.'
  if (a.expiresAt <= now) return 'The download authorisation has expired. Try again to get a new one.'
  if (a.drm !== 'none' && a.drm !== 'watermark') return 'This edition is protected with DRM, which Solaced does not support. Read it in the retailer’s own app.'
  if (a.format !== 'epub' && a.format !== 'pdf') return 'This format is not supported.'
  return null
}

/** Does an imported book correspond to the purchased edition? */
export function matchesEdition(b: Pick<Book, 'identifier' | 'title' | 'author'>, e: Pick<Edition, 'isbn13' | 'title'>): 'isbn' | 'title' | null {
  const isbns = new Set(e.isbn13.map(i => isbn13(i)).filter(Boolean))
  const bi = bookIsbn(b)
  if (bi && isbns.has(bi)) return 'isbn'
  if (norm(b.title).startsWith(norm(e.title).slice(0, 24))) return 'title'
  return null
}

/** The library book delivered for a product, if it is on this device. */
export function deliveredBook(productId: string): Book | undefined {
  const keys = (useStore.getState().kv.bookKeys as Record<string, string> | undefined) ?? {}
  const id = Object.entries(keys).find(([, k]) => k === `product:${productId}`)?.[0]
  return id ? useStore.getState().books.find(b => b.id === id && !b.missing) : undefined
}

/** Downloads and imports an entitlement's file. Safe to call again to retry. */
export async function deliver(ent: Pick<Entitlement, 'id' | 'productId' | 'product'>, opts: { openWhenDone?: boolean } = {}) {
  const key = ent.productId
  const have = deliveredBook(key)
  if (have) {
    setJob(key, { step: 'done', bookId: have.id, error: null })
    if (opts.openWhenDone) navigate({ name: 'reader', bookId: have.id, experience: useStore.getState().settings.defaultExperience })
    return
  }
  setJob(key, { step: 'authorising', error: null })
  let auth: DownloadAuthorization
  try {
    const l = await downloadLink(ent.id)
    auth = { entitlementId: ent.id, url: absoluteUrl(l.path), format: l.format, drm: l.drm, expiresAt: l.expiresAt }
  } catch (e) { return fail(key, e) }
  const problem = checkAuthorization(auth)
  if (problem) return fail(key, new Error(problem))
  const p = ent.product
  const downloadId = enqueue({
    url: auth.url, title: p.title, author: p.authors[0] ?? '', coverUrl: p.coverUrl,
    afterImport: async (book, isNew) => {
      await setBookKey(book.id, `product:${p.id}`)
      await claimBooks([book.id]).catch(() => {})
      setJob(key, { step: 'done', bookId: book.id })
      const open = () => navigate({ name: 'reader', bookId: book.id, experience: useStore.getState().settings.defaultExperience })
      if (opts.openWhenDone) open()
      else toast(isNew ? `“${book.title}” is in your library.` : `“${book.title}” was already in your library and is now linked to your purchase.`, 'info', { label: 'Read now', run: open })
      return true
    },
  })
  setJob(key, { step: 'downloading', downloadId })
  watch(key, downloadId)
}

function watch(key: string, downloadId: string) {
  const un = useDownloads.subscribe(s => {
    const it = s.items.find(i => i.id === downloadId)
    const cur = useFulfilment.getState().jobs[key]
    if (!cur || cur.step === 'done' || cur.step === 'failed') { un(); return }
    if (!it) return
    if (it.state === 'importing' && cur.step !== 'importing') setJob(key, { step: 'importing' })
    if (it.state === 'failed' || it.state === 'cancelled') { setJob(key, { step: 'failed', error: it.error ?? 'The download was cancelled.' }); un() }
  })
}

function fail(key: string, e: unknown) {
  setJob(key, { step: 'failed', error: e instanceof Error ? e.message : String(e) })
}
