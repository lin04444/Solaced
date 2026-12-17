// Google Books API v1 (https://developers.google.com/books/docs/v1/using).
// Public volume data: volumes.list for search, volumes.get for details.
// The API key, when set, is sent in the X-Goog-Api-Key header and is never
// logged. Prices and buy links are those Google Play Books reports for the
// chosen country; nothing is estimated or filled in.
import { useStore } from '../../lib/store'
import { toError } from '../../lib/backend'
import { getJson } from './http'
import { cleanImage, plainText } from './text'
import { isbn13, type CommercialOffer, type Edition, type Money, type Viewability } from '../model'
import type { CatalogueProvider, Page, SearchQuery } from './types'
import { secret } from '../secrets'
import { providerHealth, setHealth } from './health'

const API = 'https://www.googleapis.com/books/v1/volumes'

interface GVolume {
  id: string
  volumeInfo: {
    title?: string; subtitle?: string; authors?: string[]; publisher?: string; publishedDate?: string; description?: string
    industryIdentifiers?: { type: string; identifier: string }[]; pageCount?: number; printType?: string; categories?: string[]
    imageLinks?: Record<string, string>; language?: string; previewLink?: string; infoLink?: string; canonicalVolumeLink?: string
    seriesInfo?: { bookDisplayNumber?: string; volumeSeries?: { seriesId: string; orderNumber?: number }[] }
    maturityRating?: string
  }
  saleInfo?: {
    country?: string; saleability?: string; isEbook?: boolean; onSaleDate?: string; buyLink?: string
    listPrice?: { amount?: number; currencyCode?: string }; retailPrice?: { amount?: number; currencyCode?: string }
  }
  accessInfo?: {
    viewability?: string; embeddable?: boolean; publicDomain?: boolean; webReaderLink?: string
    epub?: { isAvailable?: boolean }; pdf?: { isAvailable?: boolean }
  }
}
interface GList { totalItems?: number; items?: GVolume[] }

/** Country for prices: the setting, else the region of the system language. */
export function storeRegion(): string | null {
  const set = useStore.getState().settings.store.region
  if (set) return set.toUpperCase()
  const m = /[-_]([A-Za-z]{2})\b/.exec(navigator.language || '')
  return m ? m[1].toUpperCase() : null
}

const money = (p?: { amount?: number; currencyCode?: string }): Money | null =>
  p && typeof p.amount === 'number' && p.currencyCode ? { amount: p.amount, currency: p.currencyCode } : null

const viewability = (v?: string): Viewability => v === 'PARTIAL' ? 'partial' : v === 'ALL_PAGES' ? 'full' : v === 'NO_PAGES' ? 'none' : 'unknown'

export function fromGoogle(v: GVolume, partial: boolean): Edition | null {
  const i = v.volumeInfo ?? {}
  if (!i.title) return null
  const ids = i.industryIdentifiers ?? []
  const i13 = ids.filter(x => x.type === 'ISBN_13').map(x => x.identifier)
  const i10 = ids.filter(x => x.type === 'ISBN_10').map(x => x.identifier)
  const all13 = Array.from(new Set([...i13, ...i10.map(x => isbn13(x)).filter((x): x is string => !!x)]))
  const img = i.imageLinks ?? {}
  const s = v.saleInfo ?? {}
  const a = v.accessInfo ?? {}
  const key = `google-books:${v.id}`
  const offers: CommercialOffer[] = []
  const price = money(s.retailPrice)
  if ((s.saleability === 'FOR_SALE' || s.saleability === 'FOR_PRE_ORDER' || s.saleability === 'FREE') && s.buyLink) {
    offers.push({
      id: `google-play:${v.id}:${s.country ?? ''}`, distributorId: 'google-play-books', editionKey: key, isbn: all13[0] ?? null, kind: 'external',
      price: s.saleability === 'FREE' ? { amount: 0, currency: price?.currency ?? 'USD' } : price,
      listPrice: money(s.listPrice), url: s.buyLink, territory: s.country ?? null,
      availability: s.saleability === 'FREE' ? 'free' : s.saleability === 'FOR_PRE_ORDER' ? 'preorder' : 'available',
      formats: [...(a.epub?.isAvailable ? ['epub' as const] : []), ...(a.pdf?.isAvailable ? ['pdf' as const] : [])],
      drm: 'unknown', checkedAt: Date.now(),
    })
  }
  const series = i.seriesInfo?.bookDisplayNumber ? { name: '', number: i.seriesInfo.bookDisplayNumber } : null
  return {
    key, source: 'google-books', sourceId: v.id,
    title: i.title, subtitle: i.subtitle ?? '',
    authors: (i.authors ?? []).map(name => ({ name })),
    publisher: i.publisher ? { name: i.publisher } : null,
    published: i.publishedDate ?? null,
    language: i.language ?? null,
    isbn13: all13, isbn10: i10,
    pageCount: i.pageCount && i.pageCount > 0 ? i.pageCount : null,
    // "Fiction / Fantasy / Epic" → keep the most specific parts, without duplicates.
    categories: Array.from(new Set((i.categories ?? []).flatMap(c => c.split('/').map(x => x.trim())).filter(c => c && c !== 'General'))),
    description: plainText(i.description ?? ''),
    cover: {
      thumb: cleanImage(img.thumbnail ?? img.smallThumbnail),
      // Only a real larger image counts as large: thumbnails are never blown up.
      large: cleanImage(img.extraLarge ?? img.large ?? img.medium ?? img.small),
    },
    series,
    isEbook: typeof s.isEbook === 'boolean' ? s.isEbook : null,
    formats: { epub: a.epub?.isAvailable ?? null, pdf: a.pdf?.isAvailable ?? null },
    preview: { viewability: viewability(a.viewability), url: viewability(a.viewability) === 'partial' || viewability(a.viewability) === 'full' ? cleanImage(i.previewLink) : null, embeddable: !!a.embeddable },
    infoUrl: cleanImage(i.canonicalVolumeLink ?? i.infoLink),
    offers,
    partial,
  }
}

function quoted(s: string) { return `"${s.replace(/"/g, '')}"` }

/** Google's query syntax for a structured search. */
export function googleQuery(q: SearchQuery): string {
  const parts: string[] = []
  const t = q.text.trim()
  if (t) {
    switch (q.field) {
      case 'title': case 'series': parts.push(`intitle:${quoted(t)}`); break
      case 'author': parts.push(`inauthor:${quoted(t)}`); break
      case 'publisher': parts.push(`inpublisher:${quoted(t)}`); break
      case 'isbn': parts.push(`isbn:${t.replace(/[^0-9Xx]/g, '')}`); break
      case 'genre': parts.push(`subject:${quoted(t)}`); break
      default: parts.push(t)
    }
  }
  if (q.author) parts.push(`inauthor:${quoted(q.author)}`)
  if (q.subject) parts.push(`subject:${quoted(q.subject)}`)
  if (q.publisher) parts.push(`inpublisher:${quoted(q.publisher)}`)
  return parts.join(' ')
}

export class GoogleBooksProvider implements CatalogueProvider {
  id = 'google-books' as const
  name = 'Google Books'
  capabilities = { prices: true, previews: true, ebookFilter: true, newest: true }

  private headers(): [string, string][] {
    const key = secret('googleBooksKey')
    return key ? [['X-Goog-Api-Key', key]] : []
  }

  private async call<T>(url: string): Promise<T> {
    // The key is part of the cache identity only as a flag, never in the cached URL.
    const headers = this.headers()
    try {
      const r = await getJson<T>(url, headers, `${url}#${headers.length ? 'k' : 'n'}`)
      setHealth(this.id, headers.length ? 'connected' : 'metadata', '')
      return r
    } catch (e) {
      const err = toError(e)
      if (err.kind === 'quota' || err.kind === 'badKey' || err.kind === 'apiDisabled')
        setHealth(this.id, 'configuration', headers.length ? err.message : 'Google Books needs an API key (the shared anonymous quota is used up).')
      else if (err.kind !== 'cancelled') setHealth(this.id, 'error', err.message)
      throw err
    }
  }

  private params(extra: Record<string, string>) {
    const p = new URLSearchParams({ printType: 'books', projection: 'full', ...extra })
    const region = storeRegion()
    if (region) p.set('country', region)
    return p
  }

  async search(q: SearchQuery, cursor: string | null, size = 20): Promise<Page> {
    const query = googleQuery(q)
    if (!query) return { items: [], next: null, total: 0 }
    const start = cursor ? Number(cursor) : 0
    const p = this.params({ q: query, startIndex: String(start), maxResults: String(Math.min(40, size)) })
    if (q.language) p.set('langRestrict', q.language)
    if (q.order === 'newest') p.set('orderBy', 'newest')
    // Not `filter=ebooks`: combined with intitle:/inauthor: it makes Google drop
    // the query and return unrelated books. Ebooks are filtered here instead.
    const r = await this.call<GList>(`${API}?${p}`)
    const items = (r.items ?? []).map(v => fromGoogle(v, true)).filter((x): x is Edition => !!x && (!q.ebooksOnly || x.isEbook !== false))
    const total = r.totalItems ?? null
    const next = items.length && (total == null || start + size < total) && start + size < 400 ? String(start + size) : null
    return { items, next, total }
  }

  async details(sourceId: string): Promise<Edition> {
    const p = this.params({})
    p.delete('printType')
    const v = await this.call<GVolume>(`${API}/${encodeURIComponent(sourceId)}?${p}`)
    const e = fromGoogle(v, false)
    if (!e) throw new Error('Google Books returned no usable data for this book.')
    return e
  }

  /** Offers for an ISBN, used to add Google Play prices to books found elsewhere. */
  async byIsbn(isbn: string): Promise<Edition[]> {
    return (await this.search({ text: isbn, field: 'isbn' }, null, 5)).items
  }

  health() { return providerHealth(this.id) }
}
