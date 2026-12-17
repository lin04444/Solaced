// The bookstore's domain model. Catalogue metadata (what a book is) is kept
// apart from commercial availability (who may sell it, where, for how much),
// so one book can draw its metadata from Google Books or Open Library and be
// sold later by a completely different, authorised distributor.

// ---------------- catalogue ----------------

export type CatalogueSourceId = 'google-books' | 'open-library' | 'sandbox'

export interface CatalogueSource {
  id: CatalogueSourceId
  name: string
  /** Shown wherever this source's data appears */
  attribution: string
  homepage: string
}

export interface Author { name: string; /** source-specific id, e.g. Open Library author key */ key?: string }
export interface Publisher { name: string }
export interface Series { name: string; /** position as printed, e.g. "3" or "1.5" */ number?: string }

export interface Cover {
  /** Small image for grids (as delivered by the source, never upscaled server-side) */
  thumb: string | null
  /** The largest image the source offers, for detail pages */
  large: string | null
}

export type Viewability = 'none' | 'partial' | 'full' | 'unknown'

/** One published edition as a source describes it. */
export interface Edition {
  /** `${source}:${sourceId}` — globally unique */
  key: string
  source: CatalogueSourceId
  sourceId: string
  title: string
  subtitle: string
  authors: Author[]
  publisher: Publisher | null
  /** As reported: YYYY, YYYY-MM or YYYY-MM-DD */
  published: string | null
  language: string | null
  isbn13: string[]
  isbn10: string[]
  pageCount: number | null
  categories: string[]
  description: string
  cover: Cover
  series: Series | null
  /** The source says an ebook edition exists (not necessarily for sale here) */
  isEbook: boolean | null
  formats: { epub: boolean | null; pdf: boolean | null }
  preview: { viewability: Viewability; url: string | null; embeddable: boolean }
  /** Source page for attribution and "more information" */
  infoUrl: string | null
  /** Offers the metadata source itself reports (Google: Play Books) */
  offers: CommercialOffer[]
  /** True when only list-level fields are known */
  partial: boolean
  /** Open Library: the work this edition belongs to */
  workKey?: string
  /** Open Library: number of known editions of the work */
  editionCount?: number
  /** Open Library: publication date of the edition described (published = first publication) */
  editionPublished?: string
}

/** A book as the storefront presents it: a primary edition plus related editions. */
export interface CatalogueBook {
  key: string
  edition: Edition
  editions: Edition[]
}

// ---------------- commerce ----------------

export type DistributorKind =
  | 'metadata'            // catalogue data only
  | 'external-retailer'   // links to an official store page
  | 'affiliate'           // external retailer with an affiliate agreement
  | 'direct'              // sells through Solaced with its own fulfilment
  | 'authorized-epub'     // delivers DRM-free/watermarked EPUB files to Solaced
  | 'publisher'           // an independent publisher selling directly
  | 'serial'              // serialized content (chapters) under licence

export type ProviderState =
  | 'connected'
  | 'metadata'            // "Metadata access"
  | 'configuration'       // "Configuration required"
  | 'approval'            // "Merchant approval required"
  | 'commercial'          // "Commercial access available"
  | 'unavailable'
  | 'error'               // "Connection error"

export const PROVIDER_STATE_LABEL: Record<ProviderState, string> = {
  connected: 'Connected',
  metadata: 'Metadata access',
  configuration: 'Configuration required',
  approval: 'Merchant approval required',
  commercial: 'Commercial access available',
  unavailable: 'Unavailable',
  error: 'Connection error',
}

export interface Money { amount: number; currency: string }

export type Drm = 'none' | 'watermark' | 'adobe' | 'unknown'

/** A real, current offer to sell an edition, as reported by its distributor. */
export interface CommercialOffer {
  id: string
  distributorId: string
  editionKey: string
  isbn: string | null
  kind: 'external' | 'affiliate' | 'direct'
  price: Money | null
  listPrice: Money | null
  /** Official product or purchase page */
  url: string | null
  /** ISO country the price applies to */
  territory: string | null
  availability: 'available' | 'preorder' | 'free' | 'unavailable'
  formats: ('epub' | 'pdf' | 'other')[]
  drm: Drm
  checkedAt: number
  sandbox?: boolean
}

export interface Distributor {
  id: string
  name: string
  kind: DistributorKind
  homepage: string
}

export type OrderState = 'created' | 'awaiting-payment' | 'paid' | 'failed' | 'cancelled' | 'refunded'

export interface PurchaseOrder {
  id: string
  offerId: string
  distributorId: string
  editionKey: string
  title: string
  price: Money
  state: OrderState
  createdAt: number
  updatedAt: number
  /** Hosted checkout page of the payment provider, opened in the browser */
  checkoutUrl: string | null
  sandbox: boolean
  message?: string
}

export interface PurchaseEntitlement {
  id: string
  orderId: string
  distributorId: string
  editionKey: string
  isbn: string | null
  title: string
  grantedAt: number
  revokedAt: number | null
  /** The library book that fulfils this entitlement, once downloaded */
  bookId: string | null
  sandbox: boolean
}

export interface DownloadAuthorization {
  entitlementId: string
  url: string
  format: 'epub' | 'pdf'
  drm: Drm
  expiresAt: number
  /** Optional SHA-256 the distributor promises for the file */
  sha256?: string
}

/** A file in the local library that fulfils an entitlement. */
export interface LocalBookFile { bookId: string; entitlementId: string; matchedBy: 'isbn' | 'title' | 'manual' }

// ---------------- helpers ----------------

export const SOURCES: Record<CatalogueSourceId, CatalogueSource> = {
  'google-books': { id: 'google-books', name: 'Google Books', attribution: 'Powered by Google Books', homepage: 'https://books.google.com/' },
  'open-library': { id: 'open-library', name: 'Open Library', attribution: 'Data from Open Library (Internet Archive)', homepage: 'https://openlibrary.org/' },
  sandbox: { id: 'sandbox', name: 'Sandbox', attribution: 'Test product', homepage: 'https://www.gutenberg.org/' },
}

/** ISBN-10 → ISBN-13. */
export function isbn13(isbn: string): string | null {
  const s = isbn.replace(/[^0-9Xx]/g, '').toUpperCase()
  if (s.length === 13 && /^\d{13}$/.test(s) && validIsbn13(s)) return s
  if (s.length !== 10 || !/^\d{9}[\dX]$/.test(s)) return null
  const core = '978' + s.slice(0, 9)
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1)
  return core + ((10 - (sum % 10)) % 10)
}

export function validIsbn13(s: string) {
  if (!/^\d{13}$/.test(s)) return false
  let sum = 0
  for (let i = 0; i < 13; i++) sum += Number(s[i]) * (i % 2 ? 3 : 1)
  return sum % 10 === 0
}

export const looksLikeIsbn = (q: string) => isbn13(q.trim()) != null

export function formatMoney(m: Money, locale?: string) {
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency: m.currency }).format(m.amount) }
  catch { return `${m.amount.toFixed(2)} ${m.currency}` }
}

export const authorLine = (e: Pick<Edition, 'authors'>) => e.authors.map(a => a.name).join(', ')

export const year = (d: string | null) => (d && /^\d{4}/.test(d) ? d.slice(0, 4) : null)

/** Normalise text for matching titles and names. */
export const norm = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
