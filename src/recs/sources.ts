// Where candidates come from: the Solaced service's stored popularity charts
// (real, dated external rankings), the bookstore catalogues, and Open Library
// searches with real reader metadata (ratings, reading logs, page counts).
import { api } from '../account/api'
import type { Chart, ChartBook, ChartCatalogue, ChartEntry } from '../account/types'
import { getJson } from '../shop/catalogue/http'
import { fromOpenLibrary, type OLDoc } from '../shop/catalogue/openLibrary'
import type { Edition } from '../shop/model'
import { useAccount } from '../account/session'

// ---------------------------------------------------------------- charts

const chartCache = new Map<string, { at: number; p: Promise<Chart | null> }>()
const CHART_TTL = 10 * 60_000

/** True when the service is there to ask (charts are read from it, never from the providers directly). */
export const serviceReachable = () => useAccount.getState().status === 'signedIn' || useAccount.getState().status === 'signedOut'

/** A stored chart from the service; null when the service or the list is not available. */
export function chart(provider: string, list: string, period: string, limit = 50): Promise<Chart | null> {
  if (!serviceReachable()) return Promise.resolve(null)
  const key = `${provider}/${list}/${period}/${limit}`
  const hit = chartCache.get(key)
  if (hit && Date.now() - hit.at < CHART_TTL) return hit.p
  const p = api<Chart>(`/api/charts/${provider}/${encodeURIComponent(list)}?period=${period}&limit=${limit}`)
    .then(c => (c.available ? c : null), () => null)
  chartCache.set(key, { at: Date.now(), p })
  return p
}

let catalogue: Promise<ChartCatalogue | null> | null = null
let catalogueAt = 0
export function chartCatalogue(): Promise<ChartCatalogue | null> {
  if (!serviceReachable()) return Promise.resolve(null)
  if (!catalogue || Date.now() - catalogueAt > CHART_TTL) { catalogueAt = Date.now(); catalogue = api<ChartCatalogue>('/api/charts').catch(() => null) }
  return catalogue
}
export const forgetCharts = () => { chartCache.clear(); catalogue = null }

/** A chart book as a store edition (Open Library works open their store page). */
export function chartEdition(b: ChartBook): Edition {
  const olWork = /^ol:\/works\/(OL\d+W)$/.exec(b.id)?.[1]
  return {
    key: olWork ? `open-library:${olWork}` : `chart:${b.id}`, source: 'open-library', sourceId: olWork ?? b.id, workKey: olWork ? `/works/${olWork}` : undefined,
    title: b.title, subtitle: '', authors: b.authors.map(name => ({ name })), publisher: b.publisher ? { name: b.publisher } : null, published: b.firstPublished ? String(b.firstPublished) : null,
    language: b.languages.includes('en') ? 'en' : b.languages[0] ?? null, isbn13: b.isbn13 ? [b.isbn13] : [], isbn10: [], pageCount: b.pages,
    categories: b.subjects.slice(0, 8), description: b.description ?? '',
    cover: { thumb: b.coverUrl?.replace('-L.jpg', '-M.jpg') ?? null, large: b.coverUrl },
    series: null, isEbook: null, formats: { epub: null, pdf: null }, preview: { viewability: 'unknown', url: null, embeddable: false },
    infoUrl: b.sourceUrl, offers: [], partial: true, editionCount: b.editionCount ?? undefined,
  }
}

/** Popularity in [0, 1] from a chart position (1 = top). */
export const rankScore = (e: ChartEntry, size: number) => 1 - (e.rank - 1) / Math.max(1, size)
/** Growth in [0, 1] from Solaced's own snapshot history or the provider's published movement; 0 without history. */
export function growthScore(e: ChartEntry): number {
  if (e.movement === 'new' || e.movement === 're-entry') return 0.7
  if (e.movement === 'up' && e.previousRank) return Math.min(1, 0.4 + (e.previousRank - e.rank) / 20)
  if (typeof e.metrics.trendingZScore === 'number') return Math.max(0, Math.min(1, e.metrics.trendingZScore / 4))
  return 0
}

// ---------------------------------------------------------------- Open Library metadata

export interface OLMeta { ratingsAverage?: number; ratingsCount?: number; readingLog?: number }
const meta = new Map<string, OLMeta>()
export const olMeta = (e: Edition) => meta.get(e.key)

const FIELDS = 'key,title,subtitle,author_name,author_key,first_publish_year,cover_i,isbn,language,subject,number_of_pages_median,edition_count,ebook_access,ratings_average,ratings_count,readinglog_count'
type RatedDoc = OLDoc & { ratings_average?: number; ratings_count?: number; readinglog_count?: number }

/** An Open Library search, keeping the reader metadata that some sections rely on. */
export async function olSearch(q: string, o: { sort?: string; limit?: number; language?: string } = {}): Promise<Edition[]> {
  const p = new URLSearchParams({ q, fields: FIELDS, limit: String(o.limit ?? 40) })
  if (o.sort) p.set('sort', o.sort)
  if (o.language) p.set('language', o.language)
  const r = await getJson<{ docs?: RatedDoc[] }>(`https://openlibrary.org/search.json?${p}`)
  const out: Edition[] = []
  for (const d of r.docs ?? []) {
    const e = fromOpenLibrary(d)
    if (!e) continue
    meta.set(e.key, { ratingsAverage: d.ratings_average, ratingsCount: d.ratings_count, readingLog: d.readinglog_count })
    out.push(e)
  }
  return out
}

/** ISO 639-2 codes Open Library uses for language filters. */
export const OL_LANG: Record<string, string> = { en: 'eng', de: 'ger', fr: 'fre', es: 'spa', it: 'ita', nl: 'dut', pt: 'por', ja: 'jpn', ko: 'kor', zh: 'chi' }
