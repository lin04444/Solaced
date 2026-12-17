// External popularity providers. Each one fetches real ranking data from a
// documented public endpoint; none of them invents ranks or metrics.
//
// Open Library (https://openlibrary.org/developers/api):
//   GET /trending/{now|daily|weekly|monthly|yearly}.json   rank order = Open Library's ranking
//   GET /search.json?q=subject:…&sort=trending              per-subject trending
//   GET /search.json?q=trending_z_score:{0 TO *]&sort=trending   fastest rising
//   Usage: identify with a User-Agent (app name + contact), cache, ≤1 request/s
//   unidentified (3/s identified). Solaced paces itself at one request every 1.2 s.
//
// New York Times Books API v3 (https://developer.nytimes.com/docs/books-product/1/overview):
//   GET /svc/books/v3/lists/overview.json?api-key=…        all current lists
//   Terms: non-commercial use only, attribution required, content may not be
//   cached for more than 24 hours, 500 requests/day and 5/minute. NYT no longer
//   accepts new developer registrations. Disabled unless NYT_API_KEY is set AND
//   NYT_LICENSE_CONFIRMED=true (the operator confirms the use is permitted).
import type { Config } from '../config.js'

export interface ChartBook {
  id: string
  title: string
  authors: string[]
  coverUrl: string | null
  firstPublished: number | null
  subjects: string[]
  languages: string[]
  isbn13: string | null
  pages: number | null
  editionCount: number | null
  publisher: string | null
  description: string | null
  sourceUrl: string | null
}

export interface FetchedList {
  list: string
  period: string
  label: string
  sourcePublishedAt: string | null
  entries: { rank: number; book: ChartBook; metrics: Record<string, number> }[]
}

export interface ProviderInfo {
  id: string
  name: string
  enabled: boolean
  needs: string | null
  attribution: { text: string; url: string }
  terms: string
  /** Hours the provider allows its content to be kept (null: no limit stated). */
  retentionHours: number | null
}

export type Fetcher = typeof fetch

const OL_FIELDS = ['key', 'title', 'author_name', 'cover_i', 'first_publish_year', 'subject', 'language', 'isbn', 'number_of_pages_median', 'edition_count',
  'ratings_average', 'ratings_count', 'readinglog_count', 'want_to_read_count', 'trending_score_hourly_sum', 'trending_z_score',
  'trending_score_daily_0', 'trending_score_daily_1', 'trending_score_daily_2', 'trending_score_daily_3', 'trending_score_daily_4', 'trending_score_daily_5', 'trending_score_daily_6'].join(',')

const LANG3TO2: Record<string, string> = { eng: 'en', ger: 'de', fre: 'fr', spa: 'es', ita: 'it', por: 'pt', dut: 'nl', jpn: 'ja', kor: 'ko', chi: 'zh', rus: 'ru', pol: 'pl', swe: 'sv', tur: 'tr', ara: 'ar', heb: 'he', dan: 'da', nor: 'no', fin: 'fi', cze: 'cs', gre: 'el', ukr: 'uk', hin: 'hi', vie: 'vi' }

interface OlDoc {
  key: string; title?: string; author_name?: string[]; cover_i?: number; first_publish_year?: number; subject?: string[]; language?: string[]
  isbn?: string[]; number_of_pages_median?: number; edition_count?: number; ratings_average?: number; ratings_count?: number
  readinglog_count?: number; want_to_read_count?: number; trending_score_hourly_sum?: number; trending_z_score?: number
  [k: `trending_score_daily_${number}`]: number | undefined
}

function olBook(d: OlDoc): ChartBook {
  const isbn13 = d.isbn?.find(i => /^97[89]\d{10}$/.test(i)) ?? null
  return {
    id: `ol:${d.key}`,
    title: (d.title ?? 'Untitled').slice(0, 400),
    authors: (d.author_name ?? []).slice(0, 6),
    coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
    firstPublished: d.first_publish_year ?? null,
    subjects: (d.subject ?? []).slice(0, 30),
    languages: [...new Set((d.language ?? []).map(l => LANG3TO2[l] ?? l))].slice(0, 30),
    isbn13, pages: d.number_of_pages_median ?? null, editionCount: d.edition_count ?? null, publisher: null, description: null,
    sourceUrl: `https://openlibrary.org${d.key}`,
  }
}

function olMetrics(d: OlDoc): Record<string, number> {
  const m: Record<string, number> = {}
  const put = (k: string, v: number | undefined) => { if (typeof v === 'number' && Number.isFinite(v)) m[k] = v }
  put('trendingScoreToday', d.trending_score_daily_0)
  put('trendingScoreHourlySum', d.trending_score_hourly_sum)
  put('trendingZScore', d.trending_z_score)
  let week = 0, any = false
  for (let i = 0; i < 7; i++) { const v = d[`trending_score_daily_${i}`]; if (typeof v === 'number') { week += v; any = true } }
  if (any) m.trendingScore7d = week
  put('ratingsAverage', d.ratings_average)
  put('ratingsCount', d.ratings_count)
  put('readingLogCount', d.readinglog_count)
  put('wantToReadCount', d.want_to_read_count)
  return m
}

export const OL_PERIODS = { now: 'Trending now', daily: 'Today', weekly: 'This week', monthly: 'This month', yearly: 'This year' } as const
export type OlPeriod = keyof typeof OL_PERIODS

/** Genre lists: Solaced's onboarding genres mapped to Open Library subjects. */
export const GENRE_SUBJECTS: Record<string, { label: string; q: string }> = {
  'fantasy': { label: 'Fantasy', q: 'subject:fantasy' },
  'science-fiction': { label: 'Science Fiction', q: 'subject:"science fiction"' },
  'romance': { label: 'Romance', q: 'subject:romance' },
  'historical-fiction': { label: 'Historical Fiction', q: 'subject:"historical fiction"' },
  'mystery': { label: 'Mystery', q: 'subject:"detective and mystery stories"' },
  'thriller': { label: 'Thriller', q: 'subject:thriller' },
  'adventure': { label: 'Adventure', q: 'subject:"adventure stories"' },
  'literary-fiction': { label: 'Literary Fiction', q: 'subject:"literary fiction"' },
  'classics': { label: 'Classics', q: 'subject:classics' },
  'philosophy': { label: 'Philosophy', q: 'subject:philosophy' },
  'psychology': { label: 'Psychology', q: 'subject:psychology' },
  'business': { label: 'Business & Economics', q: 'subject:business' },
  'history': { label: 'History', q: 'subject:history' },
  'biography': { label: 'Biography', q: 'subject:biography' },
  'light-novels': { label: 'Light Novels', q: 'subject:"light novels"' },
  'progression-fantasy': { label: 'Progression Fantasy', q: 'subject:litrpg' },
  'contemporary-fiction': { label: 'Contemporary Fiction', q: 'subject:"contemporary fiction"' },
}

export class OpenLibraryProvider {
  readonly info: ProviderInfo
  constructor(private config: Config, private fetcher: Fetcher) {
    this.info = {
      id: 'openlibrary', name: 'Open Library', enabled: true, needs: null,
      attribution: { text: 'Based on Open Library community trends', url: 'https://openlibrary.org/trending' },
      terms: 'Open data from the Internet Archive’s Open Library; reading-log activity of its community, not sales.',
      retentionHours: null,
    }
  }
  private get userAgent() {
    return `Solaced/2 (self-hosted reading app${this.config.openLibraryContact ? `; ${this.config.openLibraryContact}` : ''})`
  }
  private async get(url: string): Promise<{ status: number; body: unknown }> {
    const res = await this.fetcher(url, { headers: { 'User-Agent': this.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(45_000) })
    if (!res.ok) return { status: res.status, body: null }
    return { status: res.status, body: await res.json() }
  }

  async trending(period: OlPeriod, limit = 100): Promise<{ status: number; list: FetchedList | null }> {
    const { status, body } = await this.get(`https://openlibrary.org/trending/${period}.json?limit=${limit}&fields=${OL_FIELDS}`)
    const works = (body as { works?: OlDoc[] } | null)?.works
    if (!Array.isArray(works)) return { status, list: null }
    return { status, list: { list: 'trending', period, label: OL_PERIODS[period], sourcePublishedAt: null,
      entries: works.filter(w => w?.key).map((w, i) => ({ rank: i + 1, book: olBook(w), metrics: olMetrics(w) })) } }
  }

  /** Per-subject trending. Only books with trending activity in the last seven days count. */
  async subject(genre: string, limit = 40): Promise<{ status: number; list: FetchedList | null }> {
    const g = GENRE_SUBJECTS[genre]
    const q = new URLSearchParams({ q: g.q, sort: 'trending', limit: String(limit), fields: OL_FIELDS })
    const { status, body } = await this.get(`https://openlibrary.org/search.json?${q}`)
    const docs = (body as { docs?: OlDoc[] } | null)?.docs
    if (!Array.isArray(docs)) return { status, list: null }
    const active = docs.filter(d => d?.key && (olMetrics(d).trendingScore7d ?? 0) > 0)
    return { status, list: { list: `genre:${genre}`, period: 'weekly', label: g.label, sourcePublishedAt: null,
      entries: active.map((d, i) => ({ rank: i + 1, book: olBook(d), metrics: olMetrics(d) })) } }
  }

  /** Open Library's fastest-rising books (highest trending z-score). */
  async rising(limit = 50): Promise<{ status: number; list: FetchedList | null }> {
    const q = new URLSearchParams({ q: 'trending_z_score:{0 TO *]', sort: 'trending', limit: String(limit), fields: OL_FIELDS })
    const { status, body } = await this.get(`https://openlibrary.org/search.json?${q}`)
    const docs = (body as { docs?: OlDoc[] } | null)?.docs
    if (!Array.isArray(docs)) return { status, list: null }
    return { status, list: { list: 'rising', period: 'daily', label: 'Rising on Open Library', sourcePublishedAt: null,
      entries: docs.filter(d => d?.key).map((d, i) => ({ rank: i + 1, book: olBook(d), metrics: olMetrics(d) })) } }
  }
}

interface NytBook { rank?: number; rank_last_week?: number; weeks_on_list?: number; primary_isbn13?: string; publisher?: string; description?: string; title?: string; author?: string; book_image?: string; amazon_product_url?: string; book_review_link?: string }
interface NytOverview { status?: string; copyright?: string; results?: { published_date?: string; lists?: { display_name?: string; list_name_encoded?: string; updated?: string; books?: NytBook[] }[] } }

export class NytProvider {
  readonly info: ProviderInfo
  constructor(private config: Config, private fetcher: Fetcher) {
    const enabled = !!config.nyt.apiKey && config.nyt.licenseConfirmed
    this.info = {
      id: 'nyt', name: 'The New York Times Best Sellers', enabled,
      needs: !config.nyt.apiKey ? 'NYT_API_KEY' : !config.nyt.licenseConfirmed ? 'NYT_LICENSE_CONFIRMED=true (confirm the use is permitted by NYT’s terms or a licence)' : null,
      attribution: { text: 'Data provided by The New York Times', url: 'https://developer.nytimes.com' },
      terms: 'Non-commercial use only unless licensed; attribution required; content kept at most 24 hours; 500 requests/day, 5/minute.',
      retentionHours: 24,
    }
  }
  async overview(): Promise<{ status: number; lists: FetchedList[] }> {
    if (!this.info.enabled) return { status: 0, lists: [] }
    const res = await this.fetcher(`https://api.nytimes.com/svc/books/v3/lists/overview.json?api-key=${encodeURIComponent(this.config.nyt.apiKey!)}`, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) return { status: res.status, lists: [] }
    const d = await res.json() as NytOverview
    const lists = (d.results?.lists ?? []).filter(l => l.list_name_encoded && Array.isArray(l.books)).map(l => ({
      list: `nyt:${l.list_name_encoded}`, period: (l.updated ?? 'WEEKLY').toLowerCase() === 'monthly' ? 'monthly' : 'weekly',
      label: l.display_name ?? l.list_name_encoded!, sourcePublishedAt: d.results?.published_date ?? null,
      entries: l.books!.filter(b => b.title && b.rank).map(b => ({
        rank: b.rank!,
        book: {
          id: b.primary_isbn13 ? `isbn:${b.primary_isbn13}` : `nyt:${b.title}:${b.author}`, title: b.title!, authors: b.author ? [b.author] : [],
          coverUrl: b.book_image ?? null, firstPublished: null, subjects: [], languages: ['en'], isbn13: b.primary_isbn13 ?? null, pages: null, editionCount: null,
          publisher: b.publisher ?? null, description: b.description ?? null, sourceUrl: b.book_review_link || null,
        },
        // Movement as published by NYT itself.
        metrics: { ...(b.rank_last_week !== undefined ? { sourceRankLastWeek: b.rank_last_week } : {}), ...(b.weeks_on_list !== undefined ? { sourceWeeksOnList: b.weeks_on_list } : {}) },
      })),
    }))
    return { status: res.status, lists }
  }
}

/** Interfaces for providers that need an authorized agreement before anything can be built. */
export const FUTURE_PROVIDERS: ProviderInfo[] = [
  { id: 'webnovel-platforms', name: 'Authorized webnovel platforms', enabled: false, needs: 'A data agreement with a platform that offers an authorized ranking API', attribution: { text: '', url: '' }, terms: 'No authorized public ranking API is known; nothing is scraped.', retentionHours: null },
  { id: 'light-novel-catalogues', name: 'Light novel catalogues', enabled: false, needs: 'An authorized catalogue feed (publisher or licensor)', attribution: { text: '', url: '' }, terms: 'Not available without an agreement.', retentionHours: null },
  { id: 'distributors', name: 'Commercial ebook distributors', enabled: false, needs: 'A distributor contract (see docs/COMMERCE.md)', attribution: { text: '', url: '' }, terms: 'Sales data is confidential to the distributor agreement.', retentionHours: null },
  { id: 'publishers', name: 'Publisher catalogues', enabled: false, needs: 'Publisher feeds under agreement', attribution: { text: '', url: '' }, terms: '', retentionHours: null },
  { id: 'regional-bestsellers', name: 'Regional bestseller lists', enabled: false, needs: 'A licence from the list publisher', attribution: { text: '', url: '' }, terms: '', retentionHours: null },
]
