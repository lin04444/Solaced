// Home is assembled from reusable sections. The selection engine chooses 6–10
// of them per visit: stable for the day (and for the week where a section says
// so), personal to the account, varied in layout, and with as few repeated
// books as possible. Popularity sections show stored external rankings exactly
// as published — never reordered, never invented.
import type { Book } from '../lib/types'
import type { Chart, ChartEntry, GenreId } from '../account/types'
import { resolveRecipe, resolveTarget } from '../shop/resolve'
import { searchCatalogue } from '../shop/catalogue'
import { COLLECTIONS, recentReleases } from '../shop/curation'
import type { Edition } from '../shop/model'
import { GENRE_INFO, genreInfo, genresOf } from './genres'
import { hash, rank, seededShuffle, TRENDING_WEIGHTS, type Profile, isExcluded, score } from './engine'
import { chart, chartCatalogue, chartEdition, growthScore, olMeta, olSearch, OL_LANG, rankScore } from './sources'

export type Layout = 'continue' | 'hero' | 'row' | 'numbered' | 'list' | 'grid' | 'feature' | 'carousel' | 'shelf' | 'chartRow'

export interface HomeItem { e: Edition; reason?: string; rank?: number; entry?: ChartEntry }
export interface SourceLabel { text: string; url?: string; updatedAt?: number | null; stale?: boolean; personalized?: boolean }
export interface SectionData {
  title?: string
  note?: string
  items: HomeItem[]
  books?: Book[]
  tabs?: { id: string; label: string; items: HomeItem[] }[]
  source: SourceLabel
  chart?: Chart
  /** Global charts are shown exactly as published (no de-duplication, no reordering). */
  global?: boolean
  link?: { label: string; view: 'charts' | 'library' | 'store'; period?: 'daily' | 'weekly' | 'monthly' | 'yearly' }
}

export interface SectionDef {
  id: string
  title: string
  note?: string
  layout: Layout
  kind: 'library' | 'personal' | 'popularity'
  cadence: 'visit' | 'daily' | 'weekly'
  /** Shown whenever eligible, in this order */
  pinned?: number
  needsCharts?: boolean
  eligible: (p: Profile, c: Env) => boolean
  weight: (p: Profile) => number
  load: (p: Profile, c: Env) => Promise<SectionData>
}

export interface Env { charts: boolean; lists: Set<string>; daySeed: string; weekSeed: string }

const CATALOGUE = { text: 'From the bookstore’s catalogues (Google Books, Open Library)' }
const OL_TRENDS = 'Based on Open Library community trends'
const prefGenres = (p: Profile): GenreId[] => (p.prefs.genres.length ? p.prefs.genres : ['fantasy', 'literary-fiction', 'mystery', 'science-fiction'] as GenreId[])
const pick = <T,>(list: T[], seed: string): T => list[Math.floor(hash(seed) * list.length) % list.length]
const firstLanguage = (p: Profile) => [...p.languages][0] ?? 'en'

async function genrePool(_p: Profile, genres: GenreId[], per = 18): Promise<Edition[]> {
  const lists = await Promise.all(genres.map(g => resolveRecipe({ subject: genreInfo(g).subject }, per).catch(() => [] as Edition[])))
  return lists.flat()
}

function chartLabel(c: Chart): SourceLabel {
  return { text: c.provider === 'nyt' ? c.attribution.text : OL_TRENDS, url: c.attribution.url, updatedAt: c.fetchedAt, stale: c.stale }
}
const chartItems = (c: Chart, n: number): HomeItem[] => c.entries.slice(0, n).map(x => ({ e: chartEdition(x.book), rank: x.rank, entry: x }))

async function chartSection(list: string, period: string, n: number, title?: string): Promise<SectionData> {
  const c = await chart('openlibrary', list, period, Math.max(n, 20))
  if (!c) return { items: [], source: { text: OL_TRENDS } }
  return { title, items: chartItems(c, n), source: chartLabel(c), chart: c, global: true }
}

// ---------------------------------------------------------------- the sections

export const SECTIONS: SectionDef[] = [
  {
    id: 'continue', title: 'Continue Reading', layout: 'continue', kind: 'library', cadence: 'visit', pinned: 0,
    eligible: p => p.books.some(b => b.status === 'reading' && b.openedAt && !b.missing), weight: () => 1,
    load: async p => ({ items: [], books: p.books.filter(b => b.status === 'reading' && b.openedAt && !b.missing).sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).slice(0, 4), source: { text: 'Your library' } }),
  },
  {
    id: 'for-you', title: 'For You', note: 'Chosen from your preferences, library and feedback', layout: 'hero', kind: 'personal', cadence: 'daily', pinned: 1,
    eligible: () => true, weight: () => 1,
    load: async (p, c) => {
      const genres = seededShuffle(prefGenres(p), c.daySeed + 'fy').slice(0, 3)
      const pool = await genrePool(p, genres, 16)
      return { items: rank(pool, p, { section: 'for-you', limit: 12 }).map(s => ({ e: s.e, reason: s.reason })), source: { ...CATALOGUE, personalized: true } }
    },
  },
  {
    id: 'trending-for-you', title: 'Trending For You', note: 'Books people are reading now, ordered for your tastes', layout: 'row', kind: 'popularity', cadence: 'daily', needsCharts: true,
    eligible: (_p, c) => c.lists.has('trending/weekly'), weight: () => 1.3,
    load: async p => {
      const lists = await Promise.all([chart('openlibrary', 'trending', 'weekly', 50), chart('openlibrary', 'rising', 'daily', 50), ...p.prefs.genres.slice(0, 3).map(g => chart('openlibrary', `genre:${g}`, 'weekly', 30))])
      const best = new Map<string, { e: Edition; pop: number; growth: number }>()
      for (const l of lists) if (l) for (const x of l.entries) {
        const prev = best.get(x.book.id)
        const pop = rankScore(x, l.entries.length), growth = growthScore(x)
        if (!prev || pop > prev.pop) best.set(x.book.id, { e: chartEdition(x.book), pop, growth: Math.max(growth, prev?.growth ?? 0) })
      }
      const w = TRENDING_WEIGHTS
      const scored = [...best.values()].filter(v => !isExcluded(v.e, p)).map(v => {
        const f = score(v.e, p, { popularity: v.pop, growth: v.growth, explore: 0 }).features
        return { e: v.e, s: w.popularity * v.pop + w.genre * f.genre + w.growth * v.growth + w.format * f.format + w.history * Math.max(f.history, f.author, 0) + w.novelty * f.novelty }
      }).sort((a, b) => b.s - a.s).slice(0, 14)
      const fetchedAt = lists.find(Boolean)?.fetchedAt ?? null
      return { items: scored.map(x => ({ e: x.e, reason: 'Trending on Open Library' })), source: { text: `Personalized from Open Library community trends`, updatedAt: fetchedAt, personalized: true, url: 'https://openlibrary.org/trending' } }
    },
  },
  {
    id: 'daily-top10', title: 'Daily Top 10', note: 'Most read on Open Library today', layout: 'numbered', kind: 'popularity', cadence: 'daily', needsCharts: true,
    eligible: (_p, c) => c.lists.has('trending/daily'), weight: () => 1.2,
    load: async () => ({ ...(await chartSection('trending', 'daily', 10)), link: { label: 'All charts', view: 'charts', period: 'daily' } }),
  },
  {
    id: 'trending-now', title: 'Trending Now', note: 'Open Library readers, the last few hours', layout: 'chartRow', kind: 'popularity', cadence: 'visit', needsCharts: true,
    eligible: (_p, c) => c.lists.has('trending/now'), weight: () => 0.9,
    load: () => chartSection('trending', 'now', 15),
  },
  {
    id: 'weekly-top20', title: 'Weekly Top 20', layout: 'list', kind: 'popularity', cadence: 'weekly', needsCharts: true,
    eligible: (_p, c) => c.lists.has('trending/weekly'), weight: () => 0.9,
    load: async () => ({ ...(await chartSection('trending', 'weekly', 20)), link: { label: 'This week’s chart', view: 'charts', period: 'weekly' } }),
  },
  {
    id: 'monthly-top50', title: 'Monthly Top 50', note: 'The first twelve; the full list is in Charts', layout: 'list', kind: 'popularity', cadence: 'weekly', needsCharts: true,
    eligible: (_p, c) => c.lists.has('trending/monthly'), weight: () => 0.6,
    load: async () => ({ ...(await chartSection('trending', 'monthly', 12)), link: { label: 'All fifty', view: 'charts', period: 'monthly' } }),
  },
  {
    id: 'bestsellers', title: 'Bestseller Charts', layout: 'list', kind: 'popularity', cadence: 'weekly', needsCharts: true,
    eligible: (_p, c) => [...c.lists].some(l => l.startsWith('nyt:')), weight: () => 1,
    load: async (_p, c) => {
      const list = [...c.lists].find(l => l.startsWith('nyt:') && l.includes('fiction'))?.split('/') ?? [...c.lists].find(l => l.startsWith('nyt:'))!.split('/')
      const ch = await chart('nyt', list[0], list[1], 10)
      if (!ch) return { items: [], source: { text: '' } }
      return { title: `Bestsellers · ${ch.label ?? ''}`, items: chartItems(ch, 10), source: chartLabel(ch), chart: ch, global: true }
    },
  },
  {
    id: 'rising-stars', title: 'Rising Stars', note: 'Reading activity well above their usual level', layout: 'chartRow', kind: 'popularity', cadence: 'daily', needsCharts: true,
    eligible: (_p, c) => c.lists.has('rising/daily'), weight: () => 1,
    load: () => chartSection('rising', 'daily', 14),
  },
  {
    id: 'new-entries', title: 'New Chart Entries', note: 'New on Open Library’s weekly trending list since the last comparison', layout: 'row', kind: 'popularity', cadence: 'daily', needsCharts: true,
    eligible: (_p, c) => c.lists.has('trending/weekly'), weight: () => 0.8,
    load: async () => {
      const c = await chart('openlibrary', 'trending', 'weekly', 50)
      // Only from Solaced's own snapshot history: without an earlier snapshot nothing is "new".
      const fresh = c?.comparedWith ? c.entries.filter(x => x.movement === 'new' || x.movement === 're-entry') : []
      return { items: fresh.slice(0, 14).map(x => ({ e: chartEdition(x.book), rank: x.rank, entry: x })), source: c ? chartLabel(c) : { text: OL_TRENDS }, global: true }
    },
  },
  {
    id: 'popular-genre', title: 'Popular in Your Genres', layout: 'carousel', kind: 'popularity', cadence: 'daily', needsCharts: true,
    eligible: (p, c) => prefGenres(p).some(g => c.lists.has(`genre:${g}/weekly`)), weight: () => 1,
    load: async (p, c) => {
      const genres = prefGenres(p).filter(g => c.lists.has(`genre:${g}/weekly`)).slice(0, 5)
      const charts = await Promise.all(genres.map(g => chart('openlibrary', `genre:${g}`, 'weekly', 15)))
      const tabs = genres.map((g, i) => ({ id: g, label: genreInfo(g).label, items: charts[i] ? chartItems(charts[i]!, 15) : [] })).filter(t => t.items.length)
      const first = charts.find(Boolean)
      return { items: tabs[0]?.items ?? [], tabs, source: first ? chartLabel(first) : { text: OL_TRENDS }, global: true }
    },
  },
  {
    id: 'daily-discovery', title: 'Daily Discovery', note: 'One book, chosen for today', layout: 'feature', kind: 'personal', cadence: 'daily',
    eligible: () => true, weight: () => 1.1,
    load: async (p, c) => {
      const g = pick(prefGenres(p), c.daySeed + 'dd')
      const pool = await genrePool(p, [g], 24)
      const ranked = rank(pool, p, { section: 'daily-discovery', limit: 6, explore: Math.max(0.5, p.prefs.adventurousness) })
      return { note: `${genreInfo(g).label}, chosen for today`, items: ranked.map(s => ({ e: s.e, reason: s.reason })), source: { ...CATALOGUE, personalized: true } }
    },
  },
  {
    id: 'weekly-edit', title: 'The Weekly Edit', note: 'Six books for this week, across your interests', layout: 'grid', kind: 'personal', cadence: 'weekly',
    eligible: () => true, weight: () => 1,
    load: async (p, c) => {
      const genres = seededShuffle(prefGenres(p), c.weekSeed).slice(0, 3)
      const pool = await genrePool(p, genres, 14)
      const ranked = rank(seededShuffle(pool, c.weekSeed), p, { section: 'weekly-edit', limit: 6, perAuthor: 1 })
      return { items: ranked.map(s => ({ e: s.e, reason: s.reason })), source: { ...CATALOGUE, personalized: true } }
    },
  },
  {
    id: 'because-you-read', title: 'Because You Read', layout: 'row', kind: 'personal', cadence: 'daily',
    eligible: p => p.books.some(b => (b.status === 'finished' || b.status === 'reading' || b.favorite) && b.author), weight: () => 1.3,
    load: async (p, c) => {
      const recent = p.books.filter(b => (b.status === 'finished' || b.status === 'reading' || b.favorite) && b.author).sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).slice(0, 5)
      const b = pick(recent, c.daySeed + 'byr')
      const found = await searchCatalogue({ text: `${b.title} ${b.author}` }, 'all', null, new Set()).catch(() => null)
      const match = found?.items.find(e => e.categories.length) ?? null
      const subject = match ? (genresOf(match.categories)[0] ? genreInfo(genresOf(match.categories)[0]).subject : match.categories[0]) : null
      const [byAuthor, similar] = await Promise.all([
        searchCatalogue({ text: '', author: b.author.split(/,|&/)[0] }, 'all', null, new Set()).then(r => r.items, () => [] as Edition[]),
        subject ? resolveRecipe({ subject }, 18).catch(() => [] as Edition[]) : Promise.resolve([] as Edition[]),
      ])
      const ranked = rank([...similar, ...byAuthor.slice(0, 4)], p, { section: 'because-you-read', limit: 14, perAuthor: 2 })
      return { title: `Because You Read ${b.title}`, items: ranked.map(s => ({ e: s.e, reason: subject ? `Shares “${subject}” with ${b.title}` : `More from ${b.author}` })), source: CATALOGUE }
    },
  },
  {
    id: 'hidden-gems', title: 'Hidden Gems', note: 'Well rated by Open Library readers, read by few', layout: 'list', kind: 'personal', cadence: 'weekly',
    eligible: () => true, weight: p => 0.8 + p.prefs.obscurity,
    load: async (p, c) => {
      const g = pick(prefGenres(p), c.weekSeed + 'hg')
      const pool = await olSearch(`subject:"${genreInfo(g).subject}"`, { sort: 'rating', limit: 100 }).catch(() => [] as Edition[])
      const gems = pool.filter(e => { const m = olMeta(e); return m && (m.ratingsAverage ?? 0) >= 3.9 && (m.ratingsCount ?? 0) >= 5 && (m.ratingsCount ?? 0) <= 150 })
      const ranked = rank(gems, p, { section: 'hidden-gems', limit: 8, perAuthor: 1 })
      return {
        note: `${genreInfo(g).label}: well rated, read by few`,
        items: ranked.map(s => { const m = olMeta(s.e)!; return { e: s.e, reason: `Rated ${m.ratingsAverage!.toFixed(1)} by ${m.ratingsCount} Open Library readers` } }),
        source: { text: 'Ratings from Open Library readers', url: 'https://openlibrary.org' },
      }
    },
  },
  {
    id: 'beyond-usual', title: 'Beyond Your Usual', note: 'Outside your favourite genres, on purpose', layout: 'row', kind: 'personal', cadence: 'daily',
    eligible: () => true, weight: p => 0.4 + p.prefs.adventurousness * 1.4,
    load: async (p, c) => {
      const other = GENRE_INFO.filter(g => !p.genres.has(g.id) && g.kind !== 'serial').map(g => g.id)
      const g = pick(other.length ? other : ['classics' as GenreId], c.daySeed + 'bu')
      const pool = await genrePool(p, [g], 20)
      const ranked = rank(pool, p, { section: 'beyond-usual', limit: 12, weights: { genre: 0 }, explore: 1 })
      return { title: `Beyond Your Usual: ${genreInfo(g).label}`, items: ranked.map(s => ({ e: s.e, reason: `Something different: ${genreInfo(g).label}` })), source: CATALOGUE }
    },
  },
  {
    id: 'new-noteworthy', title: 'New & Noteworthy', layout: 'row', kind: 'personal', cadence: 'daily',
    eligible: () => true, weight: () => 0.9,
    load: async (p, c) => {
      const genres = seededShuffle(prefGenres(p), c.daySeed + 'nn').slice(0, 2)
      const year = new Date().getFullYear() - 1
      const lists = await Promise.all([
        resolveRecipe(recentReleases().recipe!, 14).catch(() => [] as Edition[]),
        ...genres.map(g => resolveRecipe({ subject: genreInfo(g).subject, order: 'newest', fromYear: year }, 14).catch(() => [] as Edition[])),
      ])
      const ranked = rank(lists.flat().filter(e => Number(e.published?.slice(0, 4)) >= year), p, { section: 'new-noteworthy', limit: 14 })
      return { note: `Published since ${year}`, items: ranked.map(s => ({ e: s.e, reason: s.reason })), source: CATALOGUE }
    },
  },
  {
    id: 'series-start', title: 'Series Worth Starting', note: 'Begin at the first volume', layout: 'row', kind: 'personal', cadence: 'weekly',
    eligible: () => true, weight: p => (p.prefs.formats.includes('series') || p.prefs.formats.includes('webnovels') || p.prefs.formats.includes('light-novels') ? 1.4 : 0.7),
    load: async (p, c) => {
      const col = COLLECTIONS.find(x => x.series)!
      const targets = seededShuffle(col.targets, c.weekSeed).slice(0, 9)
      const found = (await Promise.all(targets.map(t => resolveTarget(t).then((e): Edition | null => e && { ...e, series: e.series?.name ? e.series : { name: t.series ?? t.title } }, () => null)))).filter((e): e is Edition => !!e)
      return { items: rank(found, p, { section: 'series-start', limit: 9, explore: 0.2 }).map(s => ({ e: s.e, reason: `Book one of ${s.e.series?.name ?? 'a series'}` })), source: CATALOGUE }
    },
  },
  {
    id: 'short-reads', title: 'Short Reads', note: 'Under 200 pages', layout: 'row', kind: 'personal', cadence: 'daily',
    eligible: () => true, weight: p => (p.prefs.lengths.includes('short') || p.prefs.formats.includes('short-stories') ? 1.4 : 0.6),
    load: async (p, c) => {
      const g = pick(prefGenres(p), c.daySeed + 'sr')
      const pool = await olSearch(`subject:"${genreInfo(g).subject}" number_of_pages_median:[40 TO 200]`, { limit: 60, language: OL_LANG[firstLanguage(p)] }).catch(() => [] as Edition[])
      const short = pool.filter(e => e.pageCount != null && e.pageCount < 200)
      return { note: `${genreInfo(g).label}, under 200 pages`, items: rank(short, p, { section: 'short-reads', limit: 12 }).map(s => ({ e: s.e, reason: `${s.e.pageCount} pages` })), source: { text: 'Page counts from Open Library', url: 'https://openlibrary.org' } }
    },
  },
  {
    id: 'favourite-genres', title: 'From Your Favourite Genres', layout: 'carousel', kind: 'personal', cadence: 'daily',
    eligible: p => p.prefs.genres.length >= 2, weight: () => 1,
    load: async (p, c) => {
      const genres = seededShuffle(p.prefs.genres, c.daySeed + 'fg').slice(0, 4)
      const lists = await Promise.all(genres.map(g => resolveRecipe({ subject: genreInfo(g).subject }, 16).catch(() => [] as Edition[])))
      const tabs = genres.map((g, i) => ({ id: g, label: genreInfo(g).label, items: rank(lists[i], p, { section: 'fg-' + g, limit: 14 }).map(s => ({ e: s.e, reason: s.reason })) })).filter(t => t.items.length)
      return { items: tabs[0]?.items ?? [], tabs, source: CATALOGUE }
    },
  },
  {
    id: 'world-literature', title: 'World Literature', note: 'Fiction from other languages, in translation', layout: 'row', kind: 'personal', cadence: 'weekly',
    eligible: () => true, weight: p => 0.5 + p.prefs.adventurousness,
    load: async (p, c) => {
      const places = [['Japanese', 'Japanese fiction'], ['French', 'French fiction'], ['Latin American', 'Latin American fiction'], ['Russian', 'Russian fiction'], ['Korean', 'Korean fiction'], ['Italian', 'Italian fiction'], ['Nigerian', 'Nigerian fiction'], ['Scandinavian', 'Scandinavian fiction']]
      const [label, subject] = pick(places, c.weekSeed + 'wl')
      const pool = await olSearch(`subject:"${subject}" subject:"translations into english"`, { limit: 40 }).catch(() => [] as Edition[])
      const fallback = pool.length < 6 ? await olSearch(`subject:"${subject}"`, { limit: 40, sort: 'rating' }).catch(() => [] as Edition[]) : []
      return { title: `World Literature: ${label}`, items: rank([...pool, ...fallback], p, { section: 'world-literature', limit: 12, weights: { language: 0 } }).map(s => ({ e: s.e, reason: `${label} literature` })), source: { text: 'From Open Library', url: 'https://openlibrary.org' } }
    },
  },
  {
    id: 'next-obsession', title: 'Your Next Obsession', layout: 'feature', kind: 'personal', cadence: 'weekly',
    eligible: p => p.prefs.genres.length > 0 || p.books.length > 0, weight: () => 1,
    load: async (p, c) => {
      const pool = await genrePool(p, seededShuffle(prefGenres(p), c.weekSeed + 'no').slice(0, 2), 20)
      const best = rank(pool.filter(e => e.description || e.cover.large), p, { section: 'next-obsession', limit: 5, explore: 0.15 })
      return { note: 'The strongest match this week', items: best.map(s => ({ e: s.e, reason: s.reason })), source: { ...CATALOGUE, personalized: true } }
    },
  },
  {
    id: 'rediscover', title: 'Rediscover Your Library', note: 'Waiting on your shelves', layout: 'shelf', kind: 'library', cadence: 'daily',
    eligible: p => p.books.filter(b => (b.status === 'unread' || b.status === 'onhold') && !b.missing).length >= 3, weight: () => 0.8,
    load: async (p, c) => ({
      items: [], books: seededShuffle(p.books.filter(b => (b.status === 'unread' || b.status === 'onhold') && !b.missing), c.daySeed + 'rd').slice(0, 8),
      source: { text: 'Your library' }, link: { label: 'Open library', view: 'library' },
    }),
  },
]

// ---------------------------------------------------------------- selection

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10)
function weekKey(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return `${t.getUTCFullYear()}-W${Math.ceil(((t.getTime() - y.getTime()) / 86400000 + 1) / 7)}`
}

export async function homeEnv(userId: string, now = new Date()): Promise<Env> {
  const cat = await chartCatalogue()
  return {
    charts: !!cat?.lists.length,
    lists: new Set((cat?.lists ?? []).map(l => `${l.list}/${l.period}`)),
    daySeed: `${userId}|${dayKey(now)}`, weekSeed: `${userId}|${weekKey(now)}`,
  }
}

/**
 * Picks and orders the sections for today: pinned first, then a weighted,
 * seeded draw (the same all day), at most two popularity sections in a row and
 * no two neighbours with the same layout where it can be avoided.
 */
export function selectSections(p: Profile, env: Env, o: { min?: number; max?: number } = {}): SectionDef[] {
  const min = o.min ?? 6, max = o.max ?? 10
  const eligible = SECTIONS.filter(s => (!s.needsCharts || env.charts) && s.eligible(p, env))
  const pinned = eligible.filter(s => s.pinned != null).sort((a, b) => a.pinned! - b.pinned!)
  const rest = eligible.filter(s => s.pinned == null)
  const count = Math.min(rest.length + pinned.length, Math.max(min, Math.min(max, 6 + Math.floor(hash(env.daySeed + 'n') * 4))))
  // Weighted draw without replacement (Efraimidis–Spirakis), seeded by the section's cadence.
  const keyed = rest.map(s => {
    const seed = s.cadence === 'weekly' ? env.weekSeed : env.daySeed
    const u = Math.max(1e-9, hash(seed + s.id))
    return { s, k: Math.pow(u, 1 / Math.max(0.05, s.weight(p))) }
  }).sort((a, b) => b.k - a.k)
  let chosen = keyed.slice(0, count - pinned.length).map(x => x.s)
  // Keep at least one popularity section when charts exist, and at least two personal ones.
  if (env.charts && !chosen.some(s => s.kind === 'popularity')) { const pop = keyed.find(x => x.s.kind === 'popularity'); if (pop) chosen = [...chosen.slice(0, -1), pop.s] }
  // Arrange for variety.
  const ordered: SectionDef[] = [...pinned]
  const left = [...chosen]
  while (left.length) {
    const last = ordered[ordered.length - 1], prev = ordered[ordered.length - 2]
    const i = left.findIndex(s => s.layout !== last?.layout && !(s.kind === 'popularity' && last?.kind === 'popularity' && prev?.kind === 'popularity'))
    ordered.push(left.splice(i < 0 ? 0 : i, 1)[0])
  }
  return ordered
}

/** Removes books already shown higher up (global charts are left exactly as published). */
export function dedupeSections(list: { def: SectionDef; data: SectionData | null }[]): { def: SectionDef; data: SectionData | null }[] {
  const seen = new Set<string>()
  const keyOf = (e: Edition) => e.title.toLocaleLowerCase().split(/[:(]/)[0].trim() + '|' + (e.authors[0]?.name ?? '').toLocaleLowerCase()
  return list.map(({ def, data }) => {
    if (!data) return { def, data }
    if (data.global) { data.items.forEach(i => seen.add(keyOf(i.e))); return { def, data } }
    const items = data.items.filter(i => !seen.has(keyOf(i.e)))
    const keep = items.length >= Math.min(4, data.items.length) ? items : data.items
    keep.forEach(i => seen.add(keyOf(i.e)))
    return { def, data: { ...data, items: keep } }
  })
}
