// Is a catalogue book already in the reader's library? By purchase
// entitlement first, then by ISBN in the EPUB, then by title and author.
import { useStore } from '../lib/store'
import type { Book } from '../lib/types'
import { isbn13, norm, type Edition, type PurchaseEntitlement } from './model'

export function entitlements(): PurchaseEntitlement[] {
  const v = useStore.getState().kv.entitlements
  return Array.isArray(v) ? (v as PurchaseEntitlement[]) : []
}

/** ISBN-13 found in a library book's identifier (urn:isbn:…, plain ISBN). */
export function bookIsbn(b: Pick<Book, 'identifier'>): string | null {
  const m = /(97[89][\d-]{10,14}|\b\d{9}[\dXx]\b)/.exec(b.identifier ?? '')
  return m ? isbn13(m[1]) : null
}

export function ownedCopy(e: Edition): Book | undefined {
  const books = useStore.getState().books
  const ent = entitlements().find(x => x.editionKey === e.key && x.bookId && !x.revokedAt)
  if (ent) { const b = books.find(b => b.id === ent.bookId); if (b) return b }
  const isbns = new Set(e.isbn13)
  const byIsbn = books.find(b => { const i = bookIsbn(b); return !!i && isbns.has(i) })
  if (byIsbn) return byIsbn
  const t = norm(e.title)
  const a = norm(e.authors[0]?.name ?? '').split(' ').pop() ?? ''
  return books.find(b => norm(b.title) === t && (!a || norm(b.author).includes(a)))
}
