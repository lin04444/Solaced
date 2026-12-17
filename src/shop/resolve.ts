// Turning curation recipes into real catalogue entries, conservatively: a
// candidate must match the target's title and author, must not be a summary,
// study guide, comic adaptation or other unrelated edition, and the best
// edition (cover, publisher, language, first volume) is chosen.
import { useStore } from '../lib/store'
import { catalogueChain, dedupe } from './catalogue'
import type { CatalogueProvider } from './catalogue/types'
import { norm, type Edition } from './model'
import { TRUSTED_PUBLISHERS, type Collection, type QueryRecipe, type Target } from './curation'

const JUNK = /\b(summary|summaries|study guide|analysis|workbook|sparknotes|cliffsnotes|quicklet|conversation starters|trivia|quiz|coloring|colouring|notebook|journal|calendar|unofficial|fan ?fiction|cookbook|screenplay|companion|official guide|art ?book|box ?set|boxed set|collection set|sampler|excerpt|preview|summary & study|fanbook|short story collection|side story collection|adventure game|role-?playing game|book set|\d+-book|books? \d+ ?(?:-|to) ?\d+|fan book|anthology|character book|guidebook|light novel collection)\b/i
// Open Library describes works, whose title can be the original-language one
// even when an English edition exists.
const LATIN_LANGS = new Set(['en', 'de', 'fr', 'es', 'it', 'nl', 'pt'])
const NON_LATIN_TITLE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/
const OMNIBUS = /\b(trilogy|series|saga collection|omnibus|collection|books? \d+\s*[-–]\s*\d+)\s*$/i
const COMIC = /\((comic|manga|manhwa|webtoon)\)|\b(manga|manhwa|graphic novel|webtoon edition)\b/i
const COMIC_CATEGORY = /comics|graphic novels|manga/i
// Light-novel-only imprints. Google files light novels under “Comics & Graphic Novels”.
const LIGHT_NOVEL_IMPRINT = /\b(yen on|j-novel club)\b/i

/** A comic, manga or webtoon edition (not the prose novel). */
export function isComic(e: Pick<Edition, 'title' | 'subtitle' | 'categories' | 'publisher'>): boolean {
  const text = `${e.title} ${e.subtitle}`
  if (COMIC.test(text)) return true
  if (!e.categories.some(c => COMIC_CATEGORY.test(c))) return false
  return !(/\bnovel\b/i.test(text) || LIGHT_NOVEL_IMPRINT.test(e.publisher?.name ?? ''))
}

export const preferredLanguage = () => useStore.getState().settings.store.language || ''

/** Volume number from a title such as "Overlord, Vol. 3", "Solo Leveling, Vol. 2 (novel)", "Book 4". */
export function volumeNumber(e: Pick<Edition, 'title' | 'subtitle' | 'series'>): number | null {
  if (e.series?.number && /^\d+(\.\d+)?$/.test(e.series.number)) return Number(e.series.number)
  const text = `${e.title} ${e.subtitle}`
  const m = /\b(?:vol(?:ume)?\.?|book|part|tome|band|arc|#)\s*(\d{1,3}(?:\.\d)?)\b/i.exec(text)
    ?? /,\s*(\d{1,3})(?:\s*\(.*\))?\s*$/.exec(e.title)
    ?? /\s(\d{1,3})\s*\((?:light )?novel\)\s*$/i.exec(e.title)
    ?? /\s(\d{1,2})(?:\s+anthology)?\s*$/i.exec(e.title)
    ?? /\s(\d{1,2})\s*:\s/.exec(e.title)
  return m ? Number(m[1]) : null
}

const authorTokens = (name: string) => norm(name).split(' ').filter(t => t.length > 1)

/** Does any author of `e` plausibly match the target author? */
export function authorMatches(e: Edition, author: string): boolean {
  const want = authorTokens(author)
  if (!want.length) return true
  const compact = want.join('')
  return e.authors.some(a => {
    const have = norm(a.name)
    const haveCompact = have.replace(/ /g, '')
    if (haveCompact === compact || haveCompact.includes(compact) || compact.includes(haveCompact)) return true
    // Surnames and transliterations: two shared tokens, or the family name.
    const tokens = have.split(' ')
    const shared = want.filter(t => tokens.includes(t)).length
    return shared >= Math.min(2, want.length) || (want.length > 1 && tokens.includes(want[want.length - 1]) && tokens.includes(want[0]))
  })
}

/** Score a candidate for a target, or null when it must not be shown. */
export function scoreCandidate(t: Target, e: Edition, language = preferredLanguage(), novel = true): number | null {
  const title = norm(`${e.title} ${e.subtitle}`)
  const want = norm(t.title)
  if (!title.includes(want) && !norm(e.title).startsWith(want.split(' ').slice(0, 3).join(' '))) return null
  if (!authorMatches(e, t.author)) return null
  // Print-on-demand reprints of web serials are, as a rule, not the licensed edition.
  if (e.publisher && /independently published|createspace/i.test(e.publisher.name)) return null
  if (JUNK.test(`${e.title} ${e.subtitle}`)) return null
  if (OMNIBUS.test(e.title) && !OMNIBUS.test(t.title)) return null
  if (language && LATIN_LANGS.has(language) && NON_LATIN_TITLE.test(e.title) && !NON_LATIN_TITLE.test(t.title)) return null
  if (novel && isComic(e)) return null
  let s = 0
  if (norm(e.title) === want) s += 30
  else if (norm(e.title).startsWith(want)) s += 20
  if (e.cover.thumb) s += 25
  else s -= 40
  if (e.description) s += 6
  if (e.publisher && TRUSTED_PUBLISHERS.some(p => e.publisher!.name.toLowerCase().includes(p.toLowerCase()))) s += 12
  if (language && e.language) s += e.language === language ? 12 : -25
  const vol = volumeNumber(e)
  if (vol === 1) s += 10
  // Shelves start a series at its beginning.
  else if (vol != null) s -= 45 + Math.min(20, vol)
  if (e.offers.some(o => o.price && o.availability !== 'free')) s += 10
  else if (e.offers.length) s += 4

  if (e.isEbook) s += 3
  if ((e.editionCount ?? 0) > 3) s += Math.min(8, Math.log2(e.editionCount!) * 2)
  return s
}

const resolved = new Map<string, Promise<Edition | null>>()

/** The best real edition for a curated target, from the first source that has one. */
export function resolveTarget(t: Target): Promise<Edition | null> {
  const lang = preferredLanguage()
  const chain = catalogueChain()
  const key = `${chain.map(p => p.id).join('+')}|${lang}|${t.title}|${t.author}`
  let p = resolved.get(key)
  if (!p) {
    p = (async () => {
      for (const src of chain) {
        try {
          const best = await bestFrom(src, t, lang)
          if (best) return best
        } catch { /* try the next source */ }
      }
      return null
    })()
    resolved.set(key, p)
    p.catch(() => resolved.delete(key))
  }
  return p
}

async function bestFrom(src: CatalogueProvider, t: Target, lang: string) {
  const language = lang || undefined
  const text = t.query ?? t.title
  // For series, also ask for the first volume explicitly: catalogues often rank later volumes first.
  const pages = await Promise.all([
    src.search({ text, field: 'title', author: t.author, language }, null, 20),
    t.series ? src.search({ text: `${text} volume 1`, field: 'all', author: t.author, language }, null, 10).catch(() => null) : Promise.resolve(null),
  ])
  let best: Edition | null = null
  let bestScore = -Infinity
  for (const e of pages.flatMap(p => p?.items ?? [])) {
    const s = scoreCandidate(t, e, lang)
    if (s != null && s > bestScore) { best = e; bestScore = s }
  }
  return best && bestScore > 0 ? best : null
}

export function forgetResolved() { resolved.clear() }

/** Every volume of a series that a source can show, in order, one edition per number. */
export async function resolveSeries(t: Target): Promise<Edition[]> {
  const lang = preferredLanguage()
  const name = t.series ?? t.title
  for (const src of catalogueChain()) {
    try {
      const pages = await Promise.all([null, src.id === 'google-books' ? '40' : '2'].map(c =>
        src.search({ text: name, field: 'title', author: t.author, language: lang || undefined }, c, 40).catch(() => null)))
      const all = pages.flatMap(p => p?.items ?? [])
      const byNumber = new Map<number, { e: Edition; s: number }>()
      for (const e of all) {
        const s = scoreCandidate({ ...t, title: name }, e, lang)
        if (s == null) continue
        const n = volumeNumber(e) ?? (norm(e.title) === norm(name) || norm(e.title) === norm(t.title) ? 1 : null)
        if (n == null) continue
        const prev = byNumber.get(n)
        if (!prev || s > prev.s) byNumber.set(n, { e, s })
      }
      const list = [...byNumber.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.e)
      if (list.length) return list
    } catch { /* next source */ }
  }
  return []
}

const trusted = (e: Edition, publishers: string[]) => !!e.publisher && publishers.some(p => e.publisher!.name.toLowerCase().includes(p.toLowerCase()))

/** Real results for an open-ended recipe, filtered for quality. */
export async function resolveRecipe(r: QueryRecipe, limit = 12): Promise<Edition[]> {
  const lang = preferredLanguage()
  for (const src of catalogueChain()) {
    try {
      const queries = r.subjects?.length ? r.subjects.map(subject => ({ subject, text: '' }))
        : r.subject || r.text ? [{ subject: r.subject, text: r.text ?? '' }] : (r.publishers ?? []).slice(0, 3).map(p => ({ publisher: p, text: '' }))
      const pages = await Promise.all(queries.map(q => src.search({ ...q, text: q.text ?? '', language: lang || undefined, order: r.order, fromYear: r.fromYear }, null, 40).catch(() => null)))
      let items = pages.flatMap(p => p?.items ?? [])
      items = items.filter(e => e.cover.thumb && e.authors.length && !JUNK.test(e.title) && !OMNIBUS.test(e.title) && !isComic(e))
      // A shelf introduces series, so later volumes stay on the series page
      // (except on shelves of new releases, where a new volume is the news).
      if (r.laterVolumes !== true) items = items.filter(e => (volumeNumber(e) ?? 1) <= 1)
      if (lang && LATIN_LANGS.has(lang)) items = items.filter(e => !NON_LATIN_TITLE.test(e.title))
      if (r.fromYear) items = items.filter(e => Number(e.published?.slice(0, 4)) >= r.fromYear!)
      // Catalogues do not always honour the language restriction.
      // Open Library often lists no language, so there the language must be known.
      if (lang) items = items.filter(e => e.language === lang || (!e.language && src.id === 'google-books'))
      // Open Library lists no publisher per work, so the publisher filter applies only where it is known.
      if (r.publishers && src.id === 'google-books') items = items.filter(e => trusted(e, r.publishers!))
      // Without a publisher to go by, ask for more than one edition (hardcover, ebook, audio…).
      if (src.id === 'open-library') items = items.filter(e => (e.editionCount ?? 0) >= 2)
      if (r.order === 'newest') items.sort((a, b) => (b.published ?? '').localeCompare(a.published ?? ''))
      // One book per series on a shelf.
      const seen = new Set<string>()
      items = items.filter(e => {
        const k = norm(e.title.replace(/[,:(].*$/, '')) + '|' + norm(e.authors[0]?.name ?? '')
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      items = dedupe(items).slice(0, limit)
      if (items.length) return items
    } catch { /* next source */ }
  }
  return []
}

/** A collection's books: the curated targets that resolve, then recipe results, without duplicates. */
export async function resolveCollection(c: Collection, onProgress?: (items: Edition[]) => void): Promise<Edition[]> {
  const found: (Edition | null)[] = new Array(c.targets.length).fill(null)
  const emit = () => onProgress?.(dedupe(found.filter((x): x is Edition => !!x)))
  await Promise.all(c.targets.map(async (t, i) => {
    found[i] = await resolveTarget(t).catch(() => null)
    emit()
  }))
  let items = dedupe(found.filter((x): x is Edition => !!x))
  if (c.recipe) {
    const extra = await resolveRecipe(c.recipe).catch(() => [])
    items = dedupe([...items, ...extra])
  }
  return items
}
