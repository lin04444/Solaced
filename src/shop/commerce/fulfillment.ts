// Purchase fulfilment: from a verified order to a book open in the reader.
//   verified order → entitlement → download authorisation (checked) →
//   download with progress (download engine) → EPUB validation and metadata
//   (import) → duplicate detection → edition match → mark owned → Read now.
// Files with publisher DRM are never fetched: Solaced does not remove or work
// around DRM, so such offers stay with the retailer's own apps.
import { create } from 'zustand'
import { enqueue, useDownloads } from '../../discover/downloads'
import { navigate, toast, useStore } from '../../lib/store'
import type { Book } from '../../lib/types'
import { bookIsbn } from '../owned'
import { isbn13, norm, type DownloadAuthorization, type Edition, type PurchaseEntitlement, type PurchaseOrder } from '../model'
import { commerce } from './index'
import { saveEntitlement, saveOrder } from './orders'

export type FulfilStep = 'authorising' | 'downloading' | 'importing' | 'done' | 'failed'
export interface FulfilState { orderId: string; step: FulfilStep; error: string | null; bookId: string | null; downloadId: string | null }

export const useFulfilment = create<{ jobs: Record<string, FulfilState> }>(() => ({ jobs: {} }))
const blank = (orderId: string): FulfilState => ({ orderId, step: 'authorising', error: null, bookId: null, downloadId: null })
const setJob = (orderId: string, p: Partial<FulfilState>) => useFulfilment.setState(s => ({
  jobs: { ...s.jobs, [orderId]: { ...(s.jobs[orderId] ?? blank(orderId)), ...p } },
}))

/** Checks a download authorisation before anything is fetched. */
export function checkAuthorization(a: DownloadAuthorization, now = Date.now()): string | null {
  let u: URL
  try { u = new URL(a.url) } catch { return 'The download link is not valid.' }
  const local = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && import.meta.env.DEV
  if (u.protocol !== 'https:' && !local) return 'The download link is not secure (https is required).'
  if (u.username || u.password) return 'The download link is not valid.'
  if (a.expiresAt <= now) return 'The download authorisation has expired. Try again to get a new one.'
  if (a.drm !== 'none' && a.drm !== 'watermark') return 'This edition is protected with DRM, which Solaced does not support. Read it in the retailer’s own app.'
  if (a.format !== 'epub' && a.format !== 'pdf') return 'This format is not supported.'
  return null
}

/** Does an imported book correspond to the purchased edition? */
export function matchesEdition(b: Pick<Book, 'identifier' | 'title' | 'author'>, e: Edition): 'isbn' | 'title' | null {
  const isbns = new Set(e.isbn13.map(i => isbn13(i)).filter(Boolean))
  const bi = bookIsbn(b)
  if (bi && isbns.has(bi)) return 'isbn'
  if (norm(b.title).startsWith(norm(e.title).slice(0, 24))) return 'title'
  return null
}

/** Record a paid order and grant its entitlement. Only a verified paid state counts. */
export async function grant(order: PurchaseOrder, edition: Edition): Promise<PurchaseEntitlement | null> {
  await saveOrder(order)
  if (order.state !== 'paid') return null
  const ent: PurchaseEntitlement = {
    id: 'ent-' + order.id, orderId: order.id, distributorId: order.distributorId, editionKey: edition.key,
    isbn: edition.isbn13[0] ?? null, title: edition.title, grantedAt: Date.now(), revokedAt: null, bookId: null, sandbox: order.sandbox,
  }
  await saveEntitlement(ent)
  return ent
}

/** Download and import an entitlement. Safe to call again to retry. */
export async function fulfil(ent: PurchaseEntitlement, edition: Edition, opts: { openWhenDone?: boolean } = {}) {
  const job = ent.orderId
  setJob(job, { step: 'authorising', error: null })
  let auth: DownloadAuthorization
  try { auth = await commerce().authorizeDownload(ent) } catch (e) { return fail(job, e) }
  const problem = checkAuthorization(auth)
  if (problem) return fail(job, new Error(problem))
  const downloadId = enqueue({
    url: auth.url, title: edition.title, author: edition.authors[0]?.name ?? '', coverUrl: edition.cover.thumb,
    afterImport: async (book, isNew) => {
      const how = matchesEdition(book, edition)
      if (!how && !ent.sandbox) backend_warn(`fulfilment: imported "${book.title}" did not match "${edition.title}"`)
      await saveEntitlement({ ...ent, bookId: book.id })
      setJob(job, { step: 'done', bookId: book.id })
      const open = () => navigate({ name: 'reader', bookId: book.id, experience: useStore.getState().settings.defaultExperience })
      if (opts.openWhenDone) open()
      else toast(isNew ? `“${book.title}” is in your library.` : `“${book.title}” was already in your library and is now marked as owned.`, 'info', { label: 'Read now', run: open })
      return true
    },
  })
  setJob(job, { step: 'downloading', downloadId })
  watch(job, downloadId)
}

function watch(job: string, downloadId: string) {
  const un = useDownloads.subscribe(s => {
    const it = s.items.find(i => i.id === downloadId)
    const cur = useFulfilment.getState().jobs[job]
    if (!cur || cur.step === 'done' || cur.step === 'failed') { un(); return }
    if (!it) return
    if (it.state === 'importing' && cur.step !== 'importing') setJob(job, { step: 'importing' })
    if (it.state === 'failed' || it.state === 'cancelled') { setJob(job, { step: 'failed', error: it.error ?? 'The download was cancelled.' }); un() }
  })
}

function fail(job: string, e: unknown) {
  setJob(job, { step: 'failed', error: e instanceof Error ? e.message : String(e) })
}

function backend_warn(msg: string) { import('../../lib/backend').then(m => m.backend.log('warn', msg)).catch(() => {}) }

