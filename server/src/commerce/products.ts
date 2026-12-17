// The sellable test catalogue.
//  - original:      Solaced's own test texts (EPUB generated on the server)
//  - public_domain: Project Gutenberg editions, downloaded by the server on delivery
//  - catalogue:     real commercial books from Google Books, priced from Google's
//                   own retail price. Solaced has no licensed file for them, so a
//                   test purchase grants a clearly marked simulation entitlement
//                   with nothing to read.
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../http.js'
import type { Ctx } from '../context.js'
import { json } from '../db.js'
import { ORIGINAL_BOOKS, buildEpub } from './epub.js'

export interface Product {
  id: string; kind: 'original' | 'public_domain' | 'catalogue'; title: string; authors: string; edition: string; format: string
  language: string | null; description: string; cover_url: string | null; isbn: string | null; price_minor: number; currency: string
  file_source: string | null; distributor: string; active: number; created_at: number; updated_at: number
}

export const publicProduct = (p: Product) => ({
  id: p.id, kind: p.kind, title: p.title, authors: json<string[]>(p.authors, []), edition: p.edition, format: p.format, language: p.language,
  description: p.description, coverUrl: p.cover_url, isbn: p.isbn, price: { amountMinor: p.price_minor, currency: p.currency },
  readable: !!p.file_source, simulationOnly: !p.file_source, distributor: p.distributor, active: !!p.active,
})

const GUTENBERG: { id: number; title: string; author: string; price: number; description: string }[] = [
  { id: 11, title: 'Alice’s Adventures in Wonderland', author: 'Lewis Carroll', price: 300, description: 'Public-domain edition from Project Gutenberg.' },
  { id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen', price: 400, description: 'Public-domain edition from Project Gutenberg.' },
  { id: 84, title: 'Frankenstein; Or, The Modern Prometheus', author: 'Mary Wollstonecraft Shelley', price: 400, description: 'Public-domain edition from Project Gutenberg.' },
  { id: 35, title: 'The Time Machine', author: 'H. G. Wells', price: 300, description: 'Public-domain edition from Project Gutenberg.' },
  { id: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', price: 450, description: 'Public-domain edition from Project Gutenberg.' },
]

/** Inserts the built-in test products once (existing rows keep admin edits). */
export function seedProducts(ctx: Ctx) {
  const t = ctx.now()
  const cur = ctx.config.currency
  const ins = (p: Omit<Product, 'created_at' | 'updated_at' | 'active' | 'distributor'>) =>
    ctx.db.run(`INSERT OR IGNORE INTO products (id, kind, title, authors, edition, format, language, description, cover_url, isbn, price_minor, currency, file_source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, p.id, p.kind, p.title, p.authors, p.edition, p.format, p.language, p.description, p.cover_url, p.isbn, p.price_minor, p.currency, p.file_source, t, t)
  for (const b of ORIGINAL_BOOKS)
    ins({ id: b.id, kind: 'original', title: b.title, authors: JSON.stringify([b.author]), edition: 'Solaced test edition', format: 'epub', language: b.language,
      description: b.description, cover_url: null, isbn: null, price_minor: b.id === 'sol-quiet-rooms' ? 200 : 500, currency: cur, file_source: 'generated' })
  for (const g of GUTENBERG)
    ins({ id: `pg-${g.id}`, kind: 'public_domain', title: g.title, authors: JSON.stringify([g.author]), edition: 'Project Gutenberg EPUB 3', format: 'epub', language: 'en',
      description: g.description, cover_url: `https://www.gutenberg.org/cache/epub/${g.id}/pg${g.id}.cover.medium.jpg`, isbn: null, price_minor: g.price, currency: cur, file_source: `gutenberg:${g.id}` })
}

export function getProduct(ctx: Ctx, id: string): Product {
  const p = ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', id)
  if (!p || !p.active) throw new HttpError(404, 'product_not_found', 'This book is not available for purchase')
  return p
}

interface GoogleVolume {
  id: string
  volumeInfo?: { title?: string; subtitle?: string; authors?: string[]; publisher?: string; publishedDate?: string; language?: string; description?: string
    imageLinks?: Record<string, string>; industryIdentifiers?: { type: string; identifier: string }[] }
  saleInfo?: { saleability?: string; isEbook?: boolean; retailPrice?: { amount?: number; amountInMicros?: number; currencyCode?: string } }
}

/** Minor units per currency (ISO 4217 exponents for the currencies Google uses). */
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF', 'TWD', 'UGX'])
export const toMinor = (amount: number, currency: string) => Math.round(amount * (ZERO_DECIMAL.has(currency) ? 1 : 100))

/**
 * A commercial book as a simulation product. The price is read on the server from
 * Google Books (never from the client); books Google does not sell cannot be bought.
 */
export async function catalogueProduct(ctx: Ctx, volumeId: string, fetcher: typeof fetch = fetch): Promise<Product> {
  if (!/^[\w-]{6,20}$/.test(volumeId)) throw new HttpError(400, 'invalid', 'Unknown catalogue id')
  const id = `gb:${volumeId}`
  const existing = ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', id)
  // Prices are re-checked at most every six hours.
  if (existing && ctx.now() - existing.updated_at < 6 * 3600_000) return getProduct(ctx, id)
  const q = new URLSearchParams({ country: process.env.STORE_COUNTRY?.trim() || 'CH' })
  const headers: Record<string, string> = {}
  if (ctx.config.googleBooksKey) headers['X-Goog-Api-Key'] = ctx.config.googleBooksKey
  const res = await fetcher(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(volumeId)}?${q}`, { headers, signal: AbortSignal.timeout(10_000) })
  if (res.status === 404) throw new HttpError(404, 'product_not_found', 'Google Books does not list this book')
  if (!res.ok) throw new HttpError(502, 'catalogue_unavailable', 'The catalogue could not be reached. Please try again.')
  const v = await res.json() as GoogleVolume
  const price = v.saleInfo?.retailPrice
  if (v.saleInfo?.saleability !== 'FOR_SALE' || !price?.currencyCode || (price.amount == null && price.amountInMicros == null))
    throw new HttpError(409, 'not_for_sale', 'Google Books lists no ebook price for this book in your region, so it cannot be bought in the test store.')
  const amount = price.amount ?? (price.amountInMicros! / 1e6)
  const info = v.volumeInfo ?? {}
  const isbn = info.industryIdentifiers?.find(i => i.type === 'ISBN_13')?.identifier ?? null
  const cover = info.imageLinks?.thumbnail?.replace(/^http:/, 'https:') ?? null
  const t = ctx.now()
  const row = {
    title: [info.title, info.subtitle].filter(Boolean).join(': ').slice(0, 400) || 'Untitled', authors: JSON.stringify(info.authors ?? []),
    edition: [info.publisher, info.publishedDate?.slice(0, 4)].filter(Boolean).join(' · '), language: info.language ?? null,
    description: (info.description ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200), cover, isbn,
    minor: toMinor(amount, price.currencyCode), currency: price.currencyCode,
  }
  ctx.db.run(`INSERT INTO products (id, kind, title, authors, edition, format, language, description, cover_url, isbn, price_minor, currency, file_source, distributor, created_at, updated_at)
    VALUES (?, 'catalogue', ?, ?, ?, 'ebook', ?, ?, ?, ?, ?, ?, NULL, 'mock', ?, ?)
    ON CONFLICT (id) DO UPDATE SET title = excluded.title, authors = excluded.authors, edition = excluded.edition, language = excluded.language,
      description = excluded.description, cover_url = excluded.cover_url, isbn = excluded.isbn, price_minor = excluded.price_minor, currency = excluded.currency, updated_at = excluded.updated_at`,
    id, row.title, row.authors, row.edition, row.language, row.description, row.cover, row.isbn, row.minor, row.currency, t, t)
  return getProduct(ctx, id)
}

// ---- files ----

const filesDir = (ctx: Ctx) => path.join(ctx.config.dataDir, 'files')

/** Returns the EPUB for a product, generating or downloading it the first time. */
export async function productFile(ctx: Ctx, p: Product, fetcher: typeof fetch = fetch): Promise<{ bytes: Buffer; name: string }> {
  if (!p.file_source) throw new HttpError(409, 'no_file', 'There is no licensed file for this book. It was a simulation purchase.')
  fs.mkdirSync(filesDir(ctx), { recursive: true })
  const file = path.join(filesDir(ctx), `${p.id.replace(/[^\w-]/g, '_')}.epub`)
  const name = `${p.title.replace(/[\\/:*?"<>|]+/g, '').slice(0, 80)}.epub`
  if (fs.existsSync(file)) return { bytes: fs.readFileSync(file), name }
  let bytes: Buffer
  if (p.file_source === 'generated') {
    const b = ORIGINAL_BOOKS.find(b => b.id === p.id)
    if (!b) throw new HttpError(500, 'no_file', 'Test text missing')
    bytes = buildEpub(b)
  } else if (p.file_source.startsWith('gutenberg:')) {
    const gid = Number(p.file_source.slice(10))
    const res = await fetcher(`https://www.gutenberg.org/ebooks/${gid}.epub3.images`, { headers: { 'User-Agent': 'Solaced test store' }, signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new HttpError(502, 'source_unavailable', `Project Gutenberg answered ${res.status}`)
    bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.subarray(0, 2).toString() !== 'PK') throw new HttpError(502, 'source_unavailable', 'Project Gutenberg did not return an EPUB')
  } else throw new HttpError(500, 'no_file', 'Unknown file source')
  fs.writeFileSync(file, bytes)
  return { bytes, name }
}
