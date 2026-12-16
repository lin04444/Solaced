// OPDS 1.x (Atom) catalogue parsing. Feeds are parsed as XML data only:
// nothing in them is ever rendered as markup or executed.
import type { BookFormat } from '../lib/types'
import type { DownloadOption, RemoteBook, RemoteLink, SearchResult } from './types'

const ACQ = 'http://opds-spec.org/acquisition'
const IMG = 'http://opds-spec.org/image'
const THUMB = 'http://opds-spec.org/image/thumbnail'

const MIME_FORMAT: Record<string, BookFormat> = {
  'application/epub+zip': 'epub',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
}

export function formatForMime(mime: string): BookFormat | null {
  return MIME_FORMAT[mime.split(';')[0].trim().toLowerCase()] ?? null
}

const kids = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name)
const kid = (el: Element, name: string) => Array.from(el.children).find(c => c.localName === name) ?? null
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

/** Plain text of an Atom text construct (text, html or xhtml), paragraphs kept. */
export function atomText(el: Element | null): string {
  if (!el) return ''
  const type = el.getAttribute('type') ?? 'text'
  let html = ''
  if (type === 'xhtml') html = new XMLSerializer().serializeToString(el)
  else if (type === 'html' || type === 'text/html') html = el.textContent ?? ''
  else return (el.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  // Parse as an inert document (no scripts run in DOMParser output) and keep the text.
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html')
  doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'))
  const blocks = Array.from(doc.body.querySelectorAll('p, li, h1, h2, h3, h4, div:not(:has(p, div))'))
  if (blocks.length) return blocks.map(b => (b.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n')
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export interface OpdsLink { rel: string; href: string; type: string; title: string; length: number | null }

function links(el: Element, base: string): OpdsLink[] {
  return kids(el, 'link').flatMap(l => {
    const raw = l.getAttribute('href')
    if (!raw) return []
    let href: string
    try { href = new URL(raw, base).toString() } catch { return [] }
    if (!/^(https?:|data:image\/)/i.test(href)) return []
    const len = Number(l.getAttribute('length'))
    return [{ rel: l.getAttribute('rel') ?? '', href, type: l.getAttribute('type') ?? '', title: l.getAttribute('title') ?? '', length: Number.isFinite(len) && len > 0 ? len : null }]
  })
}

const isFeed = (type: string) => /application\/atom\+xml/i.test(type)
const isNavigationFeed = (l: OpdsLink) => isFeed(l.type) && (/kind=navigation/i.test(l.type) || /subsection|start|related/.test(l.rel) || !l.rel)

export interface OpdsFeed {
  title: string
  entries: OpdsEntry[]
  next: string | null
  search: OpdsLink | null
  total: number | null
}

export interface OpdsEntry {
  id: string
  title: string
  authors: string[]
  summary: string
  content: string
  categories: { term: string; label: string; scheme: string }[]
  language: string
  updated: string | null
  published: string | null
  rights: string
  links: OpdsLink[]
  extra: Record<string, string>
}

export function parseOpds(xml: string, baseUrl: string): OpdsFeed {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The catalogue sent malformed data.')
  const root = doc.documentElement
  if (root.localName !== 'feed' && root.localName !== 'entry') throw new Error('This address is not an OPDS catalogue.')
  const feedLinks = links(root, baseUrl)
  const parseEntry = (e: Element): OpdsEntry => {
    const extra: Record<string, string> = {}
    for (const c of Array.from(e.children)) {
      if (c.namespaceURI && c.namespaceURI !== 'http://www.w3.org/2005/Atom' && !c.children.length) extra[c.localName] = text(c)
    }
    return {
      id: text(kid(e, 'id')),
      title: text(kid(e, 'title')),
      authors: kids(e, 'author').map(a => text(kid(a, 'name'))).filter(Boolean),
      summary: atomText(kid(e, 'summary')),
      content: atomText(kid(e, 'content')),
      categories: kids(e, 'category').map(c => ({ term: c.getAttribute('term') ?? '', label: c.getAttribute('label') ?? '', scheme: c.getAttribute('scheme') ?? '' })),
      language: extra.language ?? '',
      updated: text(kid(e, 'updated')) || null,
      published: text(kid(e, 'published')) || extra.issued || null,
      rights: text(kid(e, 'rights')),
      links: links(e, baseUrl),
      extra,
    }
  }
  const entries = root.localName === 'entry' ? [parseEntry(root)] : kids(root, 'entry').map(parseEntry)
  const totalEl = Array.from(root.children).find(c => c.localName === 'totalResults')
  const total = totalEl ? Number(text(totalEl)) : NaN
  return {
    title: text(kid(root, 'title')),
    entries,
    next: feedLinks.find(l => l.rel === 'next')?.href ?? null,
    search: feedLinks.find(l => l.rel === 'search') ?? null,
    total: Number.isFinite(total) ? total : null,
  }
}

export function downloadOptions(e: OpdsEntry): DownloadOption[] {
  return e.links
    .filter(l => l.rel === ACQ || l.rel.startsWith(ACQ + '/open-access') || (l.rel.startsWith(ACQ) && !/borrow|buy|subscribe|sample|preview/.test(l.rel)))
    .map(l => ({ url: l.href, mime: l.type, format: formatForMime(l.type), label: l.title || l.type, size: l.length }))
}

/** Normalise an OPDS entry. Navigation-only entries return null. */
export function entryToBook(e: OpdsEntry, providerId: string): RemoteBook | null {
  const formats = downloadOptions(e)
  const cover = e.links.find(l => l.rel === IMG) ?? null
  const thumb = e.links.find(l => l.rel === THUMB) ?? null
  const detail = e.links.find(l => /type=entry/.test(l.type) && l.rel === 'alternate')
    ?? e.links.find(l => isFeed(l.type) && l.rel === 'subsection')
    ?? null
  // Without acquisition links an entry is a book only if something besides a
  // navigation link says so: an author, a real (non-inline icon) image, or an entry link.
  const realImage = [cover, thumb].some(l => l && !l.href.startsWith('data:'))
  const isBook = formats.length > 0 || (!!detail && (e.authors.length > 0 || realImage || /type=entry/.test(detail.type)))
  if (!isBook) return null
  const page = e.links.find(l => l.rel === 'alternate' && /html/.test(l.type))
  return {
    providerId,
    id: e.id || detail?.href || e.title,
    title: e.title || 'Untitled',
    altTitles: e.extra.alternative ? [e.extra.alternative] : [],
    authors: e.authors,
    coverUrl: cover?.href ?? thumb?.href ?? null,
    thumbUrl: thumb?.href ?? cover?.href ?? null,
    description: e.summary || e.content,
    genres: e.categories.map(c => c.label || c.term).filter(Boolean),
    language: e.language,
    status: null,
    chapterCount: null,
    updated: e.updated,
    published: e.published,
    formats,
    pageUrl: page?.href ?? null,
    rights: e.rights,
    related: e.links.filter(l => l.rel === 'related' && isFeed(l.type)).map(l => ({ title: l.title.replace(/…$/, ''), url: l.href })),
    partial: formats.length === 0,
    detailsUrl: detail?.href ?? null,
  }
}

export function feedToResult(feed: OpdsFeed, providerId: string): SearchResult {
  const items: RemoteBook[] = []
  const navigation: RemoteLink[] = []
  for (const e of feed.entries) {
    const b = entryToBook(e, providerId)
    if (b) { items.push(b); continue }
    const nav = e.links.find(isNavigationFeed)
    if (nav) navigation.push({ title: e.title, url: nav.href })
  }
  return { items, next: feed.next, total: feed.total, navigation }
}

/** Fill in an OpenSearch template ({searchTerms}); other parameters are dropped. */
export function fillTemplate(template: string, query: string) {
  return template.replace(/\{searchTerms\??\}/g, encodeURIComponent(query)).replace(/\{[^}]+\?\}/g, '').replace(/\{[^}]+\}/g, '')
}

/** Reads the URL template from an OpenSearch description document. */
export function parseOpenSearch(xml: string, base: string): string | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const urls = Array.from(doc.getElementsByTagNameNS('*', 'Url'))
  const u = urls.find(u => /atom/.test(u.getAttribute('type') ?? '')) ?? urls[0]
  const t = u?.getAttribute('template')
  if (!t) return null
  try { return new URL(t.replace(/\{/g, '%7B').replace(/\}/g, '%7D'), base).toString().replace(/%7B/g, '{').replace(/%7D/g, '}') } catch { return null }
}

/** "Austen, Jane, 1775-1817" → "Jane Austen" */
export function naturalName(s: string) {
  const clean = s.replace(/,\s*\d{3,4}\??-\d{0,4}\??$/, '').replace(/\s*\[[^\]]*\]$/, '').trim()
  const parts = clean.split(/,\s*/)
  if (parts.length === 2 && !/\s/.test(parts[0].trim()) && parts[1]) return `${parts[1]} ${parts[0]}`.trim()
  return clean
}
