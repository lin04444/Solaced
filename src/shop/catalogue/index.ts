// Catalogue registry: which sources are on, which one fills the storefront,
// and searching across them with duplicate removal.
import { useStore } from '../../lib/store'
import { GoogleBooksProvider } from './googleBooks'
import { OpenLibraryProvider } from './openLibrary'
import { providerHealth } from './health'
import { secret } from '../secrets'
import { isbn13, norm, type CatalogueSourceId, type Edition } from '../model'
import type { CatalogueProvider, Page, SearchQuery } from './types'

export const googleBooks = new GoogleBooksProvider()
export const openLibrary = new OpenLibraryProvider()
const ALL: CatalogueProvider[] = [googleBooks, openLibrary]

export const catalogueById = (id: string) => ALL.find(p => p.id === id)

export function enabledCatalogues(): CatalogueProvider[] {
  const off = useStore.getState().settings.store.disabled
  return ALL.filter(p => !off.includes(p.id))
}

/** Google Books without a key fails once the shared anonymous quota is used up. */
export function googleUsable() {
  if (useStore.getState().settings.store.disabled.includes('google-books')) return false
  return !!secret('googleBooksKey') || providerHealth('google-books').state !== 'configuration'
}

/** The source that fills curated sections: Google Books when it works (prices, previews), else Open Library. */
export function primaryCatalogue(): CatalogueProvider | null {
  if (googleUsable()) return googleBooks
  return enabledCatalogues().find(p => p.id === 'open-library') ?? null
}

/** Sources to try in order for a curated target. */
export function catalogueChain(): CatalogueProvider[] {
  const list: CatalogueProvider[] = []
  if (googleUsable()) list.push(googleBooks)
  if (!useStore.getState().settings.store.disabled.includes('open-library')) list.push(openLibrary)
  return list
}

/** Identity used to recognise the same book across sources and pages. */
export function identity(e: Edition): string[] {
  const keys = e.isbn13.slice(0, 6).map(i => 'isbn:' + i)
  const a = norm(e.authors[0]?.name ?? '').split(' ').pop() ?? ''
  keys.push(`t:${norm(e.title)}|${a}`)
  return keys
}

/** Remove duplicates, keeping the first (best ranked or primary-source) entry. */
export function dedupe(list: Edition[], seen = new Set<string>()): Edition[] {
  const out: Edition[] = []
  for (const e of list) {
    const ids = identity(e)
    if (ids.some(k => seen.has(k))) continue
    ids.forEach(k => seen.add(k))
    out.push(e)
  }
  return out
}

export interface MultiCursor { [source: string]: string | null }

/**
 * Search one source, or all enabled ones (Google first). The cursor keeps each
 * source's own position; results are merged without duplicates.
 */
export async function searchCatalogue(q: SearchQuery, source: CatalogueSourceId | 'all', cursor: MultiCursor | null, seen: Set<string>): Promise<{ items: Edition[]; next: MultiCursor | null; total: number | null; errors: { source: string; error: unknown }[] }> {
  let sources = source === 'all' ? catalogueChain() : enabledCatalogues().filter(p => p.id === source)
  if (cursor) sources = sources.filter(p => cursor[p.id] != null)
  const errors: { source: string; error: unknown }[] = []
  const pages = await Promise.all(sources.map(p => p.search(q, cursor?.[p.id] ?? null).catch(e => { errors.push({ source: p.id, error: e }); return null as Page | null })))
  const next: MultiCursor = {}
  let total: number | null = 0
  const items: Edition[] = []
  pages.forEach((pg, i) => {
    if (!pg) return
    // Google Books results are shown as Google returns them (its branding
    // guidelines forbid reordering or altering them); only repeats of the same
    // volume across pages are skipped. Other sources are appended without the
    // books Google already showed.
    if (sources[i].id === 'google-books') {
      for (const e of pg.items) {
        if (seen.has(e.key)) continue
        seen.add(e.key)
        for (const k of identity(e)) seen.add(k)
        items.push(e)
      }
    } else items.push(...dedupe(pg.items, seen))
    next[sources[i].id] = pg.next
    total = pg.total == null || total == null ? null : total + pg.total
  })
  return { items, next: Object.values(next).some(Boolean) ? next : null, total, errors }
}

export const parseIsbn = (s: string) => isbn13(s)
