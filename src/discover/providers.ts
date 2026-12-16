// Content provider registry and adapters.
import { backend, toError } from '../lib/backend'
import { useStore } from '../lib/store'
import type { BrowseShelf, ContentProvider, DownloadOption, ProviderStatus, RemoteBook, SearchOptions, SearchResult } from './types'
import { emptyResult } from './types'
import { entryToBook, feedToResult, fillTemplate, naturalName, parseOpds, parseOpenSearch, type OpdsEntry } from './opds'

// ---------------- fetching, caching, diagnostics ----------------

const TTL = 10 * 60_000
const cache = new Map<string, { at: number; text: string; url: string }>()
const inflight = new Map<string, Promise<{ text: string; url: string }>>()
export interface Diagnostic { at: number; url: string; ms: number; ok: boolean; detail: string }
export const diagnostics: Diagnostic[] = []

export async function fetchText(url: string, fresh = false): Promise<{ text: string; url: string }> {
  const hit = cache.get(url)
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit
  const running = inflight.get(url)
  if (running) return running
  const started = performance.now()
  const p = backend.netFetchText(url).then(r => {
    const v = { at: Date.now(), text: r.text, url: r.url }
    cache.set(url, v)
    if (cache.size > 120) cache.delete(cache.keys().next().value!)
    diagnostics.unshift({ at: Date.now(), url, ms: Math.round(performance.now() - started), ok: true, detail: `${r.contentType || 'unknown type'} · ${Math.round(r.text.length / 1024)} KB` })
    return v
  }, e => {
    const err = toError(e)
    diagnostics.unshift({ at: Date.now(), url, ms: Math.round(performance.now() - started), ok: false, detail: `${err.kind}: ${err.message}` })
    throw err
  }).finally(() => {
    inflight.delete(url)
    diagnostics.length = Math.min(diagnostics.length, 40)
  })
  inflight.set(url, p)
  return p
}

async function feed(url: string) {
  const r = await fetchText(url)
  return { feed: parseOpds(r.text, r.url || url), url: r.url || url }
}

const status = (state: ProviderStatus['state'], message: string): ProviderStatus => ({ state, message, checkedAt: Date.now() })

// ---------------- Project Gutenberg (official OPDS catalogue) ----------------

const PG = 'https://www.gutenberg.org'
const pgId = (href: string) => /\/ebooks\/(\d+)(?:\.opds)?\/?$/.exec(new URL(href, PG).pathname)?.[1] ?? null

/** Gutenberg's own catalogue at gutenberg.org/ebooks.opds — offered for reading applications. */
class GutenbergProvider implements ContentProvider {
  id = 'gutenberg'
  displayName = 'Project Gutenberg'
  attribution = 'gutenberg.org'
  description = 'More than 75,000 free public-domain books, through Project Gutenberg’s official OPDS catalogue.'
  capabilities = { search: true, browse: true, download: true, updates: false }

  private stub(e: OpdsEntry): RemoteBook | null {
    const nav = e.links.find(l => /atom\+xml/.test(l.type) && (l.rel === 'subsection' || l.rel === 'alternate'))
    const n = nav ? pgId(nav.href) : pgId(e.id)
    if (!n) return null
    return {
      providerId: this.id, id: n, title: e.title || 'Untitled', altTitles: [],
      authors: e.authors.length ? e.authors.map(naturalName) : e.content ? e.content.split(/\s+and\s+|;\s*/).map(s => s.trim()).filter(Boolean) : [],
      coverUrl: `${PG}/cache/epub/${n}/pg${n}.cover.medium.jpg`, thumbUrl: `${PG}/cache/epub/${n}/pg${n}.cover.small.jpg`,
      description: '', genres: [], language: '', status: 'completed', chapterCount: null, updated: null, published: null,
      formats: [], pageUrl: `${PG}/ebooks/${n}`, rights: '', related: [], partial: true, detailsUrl: `${PG}/ebooks/${n}.opds`,
    }
  }

  private async list(url: string): Promise<SearchResult> {
    const { feed: f } = await feed(url)
    const items: RemoteBook[] = []
    for (const e of f.entries) {
      const b = this.stub(e)
      if (b && !items.some(x => x.id === b.id)) items.push(b)
    }
    return { items, next: f.next, total: f.total, navigation: [] }
  }

  search(query: string, o?: SearchOptions) {
    return this.list(o?.cursor ?? `${PG}/ebooks/search.opds/?query=${encodeURIComponent(query)}`)
  }
  shelves(): BrowseShelf[] {
    return [
      { id: 'downloads', title: 'Popular', note: 'Most downloaded on Project Gutenberg' },
      { id: 'release_date', title: 'Recently added', note: 'Newest releases on Project Gutenberg' },
    ]
  }
  browse(shelf: string, o?: SearchOptions) {
    if (shelf !== 'downloads' && shelf !== 'release_date') return Promise.resolve(emptyResult())
    return this.list(o?.cursor ?? `${PG}/ebooks/search.opds/?sort_order=${shelf}`)
  }
  openFeed(url: string, o?: SearchOptions) {
    if (new URL(url).origin !== PG) return Promise.resolve(emptyResult())
    return this.list(o?.cursor ?? url)
  }

  async getBookDetails(book: RemoteBook): Promise<RemoteBook> {
    const { feed: f } = await feed(book.detailsUrl ?? `${PG}/ebooks/${book.id}.opds`)
    const e = f.entries.find(x => x.links.some(l => l.rel.startsWith('http://opds-spec.org/acquisition'))) ?? f.entries[0]
    if (!e) throw new Error('Project Gutenberg did not return details for this book.')
    const full = entryToBook(e, this.id)
    const lines = e.content.split('\n\n')
    const field = (name: string) => lines.filter(l => l.startsWith(name + ':')).map(l => l.slice(name.length + 1).trim())
    const summary = field('Summary')[0] ?? ''
    const formats = (full?.formats ?? []).slice().sort((a, b) => rank(a) - rank(b))
    return {
      ...book,
      title: e.title || book.title,
      altTitles: field('Alternate Title'),
      authors: e.authors.length ? e.authors.map(naturalName) : book.authors,
      coverUrl: full?.coverUrl && !full.coverUrl.startsWith('data:') ? full.coverUrl : book.coverUrl,
      thumbUrl: full?.thumbUrl && !full.thumbUrl.startsWith('data:') ? full.thumbUrl : book.thumbUrl,
      description: summary.replace(/\s*\(This is an automatically generated summary\.\)\s*$/, ''),
      genres: e.categories.filter(c => /LCSH/.test(c.scheme)).map(c => c.term.replace(/\s+--\s+Fiction$/, '')).filter((v, i, a) => a.indexOf(v) === i),
      language: e.language,
      published: e.published,
      rights: e.rights,
      formats,
      related: (full?.related ?? []).map(r => ({ title: r.title.replace(/^(On|In|By) /, m => m === 'By ' ? 'More by ' : ''), url: r.url })),
      partial: false,
    }
  }
  async getDownloadOptions(book: RemoteBook) {
    return (book.partial ? await this.getBookDetails(book) : book).formats
  }
  async checkAvailability() {
    try {
      await fetchText(`${PG}/ebooks.opds/`, true)
      return status('available', 'Connected')
    } catch (e) { return status('unavailable', toError(e).message) }
  }
}

/** EPUB with images first, then other EPUBs, then other readable formats. */
function rank(o: DownloadOption) {
  if (!o.format) return 9
  if (o.format === 'epub') return /epub3/.test(o.url) || /EPUB3/.test(o.label) ? 0 : /noimages/.test(o.url) ? 2 : 1
  return 5
}

// ---------------- any OPDS catalogue the reader adds ----------------

export interface CatalogConfig { id: string; name: string; url: string }

export class OpdsProvider implements ContentProvider {
  id: string
  displayName: string
  attribution: string
  description = 'An OPDS catalogue you added.'
  capabilities = { search: false, browse: true, download: true, updates: true }
  private searchTemplate: string | null = null
  private navigation: { title: string; url: string }[] = []
  private rootHasBooks = false
  private ready: Promise<void> | null = null

  constructor(private cfg: CatalogConfig) {
    this.id = cfg.id
    this.displayName = cfg.name
    let host = cfg.url
    try { host = new URL(cfg.url).host } catch { /* invalid stored url */ }
    this.attribution = host
  }

  private init() {
    this.ready ??= (async () => {
      const { feed: f, url } = await feed(this.cfg.url)
      const r = feedToResult(f, this.id)
      this.navigation = r.navigation
      this.rootHasBooks = r.items.length > 0
      if (f.search) {
        if (/opensearchdescription/.test(f.search.type)) {
          const d = await fetchText(f.search.href).catch(() => null)
          this.searchTemplate = d ? parseOpenSearch(d.text, d.url || f.search.href) : null
        } else if (f.search.href.includes('{searchTerms')) this.searchTemplate = f.search.href
      }
      void url
      this.capabilities.search = !!this.searchTemplate
    })().catch(e => { this.ready = null; throw e })
    return this.ready
  }

  prepare() { return this.init() }

  async search(query: string, o?: SearchOptions) {
    await this.init()
    if (!this.searchTemplate) return emptyResult()
    return this.openFeed(o?.cursor ?? fillTemplate(this.searchTemplate, query))
  }
  shelves(): BrowseShelf[] {
    const list: BrowseShelf[] = this.rootHasBooks ? [{ id: this.cfg.url, title: this.displayName }] : []
    return list.concat(this.navigation.slice(0, 6).map(n => ({ id: n.url, title: n.title })))
  }
  async browse(shelf: string, o?: SearchOptions) {
    await this.init()
    return this.openFeed(o?.cursor ?? shelf)
  }
  async openFeed(url: string, o?: SearchOptions) {
    const { feed: f } = await feed(o?.cursor ?? url)
    return feedToResult(f, this.id)
  }
  async getBookDetails(book: RemoteBook) {
    if (!book.partial || !book.detailsUrl) return book
    const { feed: f } = await feed(book.detailsUrl)
    const e = f.entries[0]
    const full = e ? entryToBook(e, this.id) : null
    return full ? { ...book, ...full, id: book.id, partial: false } : { ...book, partial: false }
  }
  async getDownloadOptions(book: RemoteBook) {
    return (await this.getBookDetails(book)).formats
  }
  async checkForUpdates(book: RemoteBook, known: { updated: string | null }) {
    const fresh = await this.getBookDetails({ ...book, partial: true, detailsUrl: book.detailsUrl })
    if (fresh.updated && known.updated && Date.parse(fresh.updated) > Date.parse(known.updated))
      return { updated: fresh.updated, chapterCount: fresh.chapterCount, summary: 'The catalogue lists a newer edition.' }
    return null
  }
  async checkAvailability() {
    try {
      this.ready = null
      cache.delete(this.cfg.url)
      await this.init()
      return status('available', this.capabilities.search ? 'Connected · search available' : 'Connected · browsing only (this catalogue offers no search)')
    } catch (e) { return status('unavailable', toError(e).message) }
  }
}

// ---------------- 9Kafe (investigated, not available) ----------------

/**
 * 9Kafe was investigated as a webnovel provider. No official API, catalogue
 * feed (OPDS or similar), developer documentation or terms permitting
 * automated catalogue access or ebook distribution could be found, so no
 * integration is implemented and the provider cannot be enabled. See
 * docs/PROVIDERS.md. If 9Kafe publishes an OPDS catalogue, it can be added
 * as an OPDS source without any code change.
 */
class NineKafeProvider implements ContentProvider {
  id = '9kafe'
  displayName = '9Kafe'
  attribution = '9Kafe'
  description = 'Webnovel platform.'
  capabilities = { search: false, browse: false, download: false, updates: false }
  blocked = 'Not available: 9Kafe offers no documented API or catalogue feed, and no terms that permit automated access or ebook downloads were found. If 9Kafe provides an OPDS catalogue address, add it below.'
  async checkAvailability() { return status('unavailable', this.blocked) }
}

// ---------------- registry ----------------

const gutenberg = new GutenbergProvider()
const ninekafe = new NineKafeProvider()
const opdsCache = new Map<string, OpdsProvider>()

export function allProviders(): ContentProvider[] {
  const catalogs = useStore.getState().settings.sources.catalogs
  const custom = catalogs.map(c => {
    const key = `${c.id}|${c.url}|${c.name}`
    let p = opdsCache.get(key)
    if (!p) { p = new OpdsProvider(c); opdsCache.set(key, p) }
    return p
  })
  return [gutenberg, ...custom, ninekafe]
}

export function enabledProviders(): ContentProvider[] {
  const off = useStore.getState().settings.sources.disabled
  return allProviders().filter(p => !p.blocked && !off.includes(p.id))
}

export function providerById(id: string): ContentProvider | undefined {
  return allProviders().find(p => p.id === id)
}

/** Validates an OPDS address before it is saved as a source. */
export async function inspectCatalog(url: string): Promise<{ title: string; url: string }> {
  const { feed: f, url: final } = await feed(url.trim())
  return { title: f.title || new URL(final).host, url: final }
}
