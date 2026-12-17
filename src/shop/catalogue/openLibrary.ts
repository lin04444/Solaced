// Open Library (Internet Archive), https://openlibrary.org/developers/api.
// Free bibliographic data and covers without an API key. Works are the unit
// of search; details add the description and one concrete edition (publisher,
// date, ISBN), chosen by language and completeness and labelled as such.
// Open Library has no prices: its entries are metadata only.
import { toError } from '../../lib/backend'
import { getJson } from './http'
import { plainText } from './text'
import { isbn13, type Edition } from '../model'
import type { CatalogueProvider, Page, SearchQuery } from './types'
import { providerHealth, setHealth } from './health'

const OL = 'https://openlibrary.org'
const COVERS = 'https://covers.openlibrary.org/b/id'
const FIELDS = 'key,title,subtitle,author_name,author_key,first_publish_year,cover_i,isbn,publisher,language,subject,number_of_pages_median,edition_count,ebook_access'

const LANG3: Record<string, string> = { en: 'eng', de: 'ger', fr: 'fre', ja: 'jpn', ko: 'kor', zh: 'chi', es: 'spa', it: 'ita', pt: 'por', ru: 'rus', nl: 'dut' }
const LANG1 = Object.fromEntries(Object.entries(LANG3).map(([a, b]) => [b, a]))

export interface OLDoc {
  key: string; title?: string; subtitle?: string; author_name?: string[]; author_key?: string[]; first_publish_year?: number
  cover_i?: number; isbn?: string[]; publisher?: string[]; language?: string[]; subject?: string[]
  number_of_pages_median?: number; edition_count?: number; ebook_access?: string
}
interface OLSearch { numFound?: number; docs?: OLDoc[] }
interface OLWork { title?: string; description?: string | { value?: string }; subjects?: string[]; covers?: number[]; first_publish_date?: string; authors?: { author?: { key?: string } }[] }
interface OLEdition {
  key: string; title?: string; subtitle?: string; publishers?: string[]; publish_date?: string; isbn_13?: string[]; isbn_10?: string[]
  languages?: { key: string }[]; number_of_pages?: number; covers?: number[]; physical_format?: string; series?: string[]
}

const cover = (id: number | undefined, size: 'M' | 'L') => (id && id > 0 ? `${COVERS}/${id}-${size}.jpg?default=false` : null)

/** Subjects worth showing: drop catalogue housekeeping ("Fiction, general", "nyt:…", "Accessible book"). */
function cleanSubjects(list: string[] = []) {
  const skip = /^(fiction|general|accessible book|protected daisy|in library|large type books|open library staff picks|nyt:|award:|series:|reading level|juvenile works)/i
  const out: string[] = []
  for (const raw of list) {
    const s = raw.replace(/,\s*general$/i, '').replace(/\s*\(.*?\)\s*$/, '').trim()
    if (!s || skip.test(s) || s.length > 40) continue
    const t = s.charAt(0).toUpperCase() + s.slice(1)
    if (!out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t)
    if (out.length >= 8) break
  }
  return out
}

export function fromOpenLibrary(d: OLDoc): Edition | null {
  if (!d.title || !d.key?.startsWith('/works/')) return null
  const id = d.key.slice('/works/'.length)
  const isbns = Array.from(new Set((d.isbn ?? []).map(isbn13).filter((x): x is string => !!x))).slice(0, 24)
  const lang = d.language?.includes('eng') ? 'en' : d.language?.[0] ? (LANG1[d.language[0]] ?? null) : null
  return {
    key: `open-library:${id}`, source: 'open-library', sourceId: id, workKey: d.key,
    title: d.title, subtitle: d.subtitle ?? '',
    authors: (d.author_name ?? []).map((name, i) => ({ name, key: d.author_key?.[i] })),
    // A work has many publishers across editions; one is named only once an edition is chosen.
    publisher: null,
    published: d.first_publish_year ? String(d.first_publish_year) : null,
    language: lang,
    isbn13: isbns, isbn10: [],
    pageCount: d.number_of_pages_median ?? null,
    categories: cleanSubjects(d.subject),
    description: '',
    cover: { thumb: cover(d.cover_i, 'M'), large: cover(d.cover_i, 'L') },
    series: null,
    isEbook: null,
    formats: { epub: null, pdf: null },
    // Only public-domain full texts are offered as a preview; lending is not.
    preview: { viewability: d.ebook_access === 'public' ? 'full' : 'unknown', url: d.ebook_access === 'public' ? `${OL}${d.key}` : null, embeddable: false },
    infoUrl: `${OL}${d.key}`,
    offers: [],
    partial: true,
    editionCount: d.edition_count,
  }
}

/** The edition to describe: in the wanted language, with an ISBN-13, publisher and date. */
export function pickEdition(editions: OLEdition[], language: string | null): OLEdition | null {
  const want = language ? LANG3[language] : null
  let best: OLEdition | null = null
  let bestScore = -1
  for (const e of editions) {
    let s = 0
    if (want && e.languages?.some(l => l.key.endsWith('/' + want))) s += 8
    if (e.isbn_13?.length || e.isbn_10?.length) s += 4
    if (e.publishers?.length) s += 2
    if (e.publish_date) s += 1
    if (e.covers?.some(c => c > 0)) s += 1
    if (/ebook|electronic/i.test(e.physical_format ?? '')) s += 1
    if (s > bestScore) { best = e; bestScore = s }
  }
  return best
}

function olQuery(q: SearchQuery) {
  const p = new URLSearchParams({ fields: FIELDS })
  const t = q.text.trim()
  const qParts: string[] = []
  if (t) {
    switch (q.field) {
      case 'title': case 'series': p.set('title', t); break
      case 'author': p.set('author', t); break
      case 'publisher': p.set('publisher', t); break
      case 'isbn': p.set('isbn', t.replace(/[^0-9Xx]/g, '')); break
      case 'genre': p.set('subject', t); break
      default: qParts.push(t)
    }
  }
  if (q.author) p.set('author', q.author)
  if (q.subject) p.set('subject', q.subject)
  if (q.publisher) p.set('publisher', q.publisher)
  if (q.language && LANG3[q.language]) p.set('language', LANG3[q.language])
  if (q.fromYear) qParts.push(`first_publish_year:[${q.fromYear} TO *]`)
  if (qParts.length) p.set('q', qParts.join(' '))
  if (q.order === 'newest') p.set('sort', 'new')
  return p
}

export class OpenLibraryProvider implements CatalogueProvider {
  id = 'open-library' as const
  name = 'Open Library'
  capabilities = { prices: false, previews: true, ebookFilter: false, newest: true }

  private async call<T>(url: string): Promise<T> {
    try {
      const r = await getJson<T>(url)
      setHealth(this.id, 'metadata', '')
      return r
    } catch (e) {
      const err = toError(e)
      if (err.kind !== 'cancelled' && err.kind !== 'notFound') setHealth(this.id, 'error', err.message)
      throw err
    }
  }

  async search(q: SearchQuery, cursor: string | null, size = 20): Promise<Page> {
    const p = olQuery(q)
    if (![...p.keys()].some(k => k !== 'fields' && k !== 'language' && k !== 'sort')) return { items: [], next: null, total: 0 }
    const page = cursor ? Number(cursor) : 1
    p.set('page', String(page))
    p.set('limit', String(size))
    const r = await this.call<OLSearch>(`${OL}/search.json?${p}`)
    const items = (r.docs ?? []).map(fromOpenLibrary).filter((x): x is Edition => !!x)
    const total = r.numFound ?? null
    return { items, next: items.length === size && (total == null || page * size < total) && page < 20 ? String(page + 1) : null, total }
  }

  async details(sourceId: string, base?: Edition): Promise<Edition> {
    if (!/^OL\d+W$/.test(sourceId)) throw new Error('Unknown Open Library work.')
    const [work, eds, found] = await Promise.all([
      this.call<OLWork>(`${OL}/works/${sourceId}.json`),
      this.call<{ entries?: OLEdition[] }>(`${OL}/works/${sourceId}/editions.json?limit=60`).catch(() => ({ entries: [] as OLEdition[] })),
      base ? Promise.resolve(null) : this.call<OLSearch>(`${OL}/search.json?${new URLSearchParams({ q: `key:/works/${sourceId}`, fields: FIELDS })}`).catch(() => null),
    ])
    const summary = base ?? (found?.docs?.[0] ? fromOpenLibrary(found.docs[0]) : null)
    const ed = pickEdition(eds.entries ?? [], summary?.language ?? 'en')
    const desc = typeof work.description === 'string' ? work.description : work.description?.value ?? ''
    const workCover = work.covers?.find(c => c > 0)
    const edCover = ed?.covers?.find(c => c > 0)
    const e13 = ed ? Array.from(new Set([...(ed.isbn_13 ?? []), ...(ed.isbn_10 ?? []).map(x => isbn13(x) ?? '')].filter(Boolean))) : []
    const seriesRaw = ed?.series?.[0]
    const series = seriesRaw ? (() => { const m = /^(.*?)(?:[;,#]\s*(?:v(?:ol)?\.?\s*)?(\d+(?:\.\d+)?))?\s*$/i.exec(seriesRaw); return m ? { name: m[1].trim(), number: m[2] } : null })() : null
    const out: Edition = {
      ...(summary ?? {
        key: `open-library:${sourceId}`, source: 'open-library', sourceId, workKey: `/works/${sourceId}`, title: work.title ?? 'Untitled', subtitle: '',
        authors: [], publisher: null, published: null, language: null, isbn13: [], isbn10: [], pageCount: null, categories: [], description: '',
        cover: { thumb: null, large: null }, series: null, isEbook: null, formats: { epub: null, pdf: null },
        preview: { viewability: 'unknown', url: null, embeddable: false }, infoUrl: `${OL}/works/${sourceId}`, offers: [], partial: false,
      } as Edition),
      description: plainText(desc.replace(/\r\n/g, '\n').replace(/\(\[source\]\[\d+\]\)|\[\d+\]: https?:\S+/g, '')).replace(/-{3,}[\s\S]*$/, '').trim(),
      categories: summary?.categories?.length ? summary.categories : cleanSubjects(work.subjects),
      publisher: ed?.publishers?.[0] ? { name: ed.publishers[0] } : null,
      isbn13: e13.length ? [...e13, ...(summary?.isbn13 ?? []).filter(x => !e13.includes(x))] : (summary?.isbn13 ?? []),
      pageCount: ed?.number_of_pages ?? summary?.pageCount ?? null,
      cover: {
        thumb: summary?.cover.thumb ?? cover(workCover ?? edCover, 'M'),
        large: cover(workCover ?? edCover, 'L') ?? summary?.cover.large ?? null,
      },
      series,
      partial: false,
    }
    if (ed?.publish_date) out.editionPublished = ed.publish_date
    return out
  }

  health() { return providerHealth(this.id) }
}
