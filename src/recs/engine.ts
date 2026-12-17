// The recommendation engine: a reader profile, a weighted, explainable score
// for each candidate, and controlled exploration. Everything is computed on
// the device from the reader's own preferences, library, wishlist and feedback
// (kept with the account on the Solaced service). No paid AI, no hidden data.
//
// It is modular on purpose: `Scorer` can be replaced by a learned model later
// that receives the same features (see `features`), and the weights below are
// plain configuration.
import { create } from 'zustand'
import { saveKv, useStore } from '../lib/store'
import { api } from '../account/api'
import { currentUser, isSignedIn, onAccountChange, preferencesOf } from '../account/session'
import type { Feedback, GenreId, Preferences } from '../account/types'
import type { Book } from '../lib/types'
import { identity } from '../shop/catalogue'
import { authorLine, type Edition } from '../shop/model'
import { wishlist } from '../shop/wishlist'
import { genreInfo, genresOf, LENGTH_INFO } from './genres'
import { visibleBooks } from '../account/library'

// ---------------------------------------------------------------- weights

export const WEIGHTS = {
  genre: 0.30,
  history: 0.15,
  author: 0.12,
  format: 0.08,
  language: 0.10,
  length: 0.05,
  era: 0.05,
  wishlist: 0.05,
  popularity: 0.05,
  novelty: 0.05,
}
export type Weights = typeof WEIGHTS

/** Personalized trending (the Live Popularity spec): configurable, sums to 1. */
export const TRENDING_WEIGHTS = { popularity: 0.35, genre: 0.25, growth: 0.15, format: 0.10, history: 0.10, novelty: 0.05 }

// ---------------------------------------------------------------- feedback

type FeedbackAction = Feedback['action']
interface FeedbackState { items: Feedback[]; loaded: boolean; shown: Map<string, number> }
export const useFeedback = create<FeedbackState>(() => ({ items: [], loaded: false, shown: new Map() }))

/** Book keys used for feedback: the catalogue identity (ISBN first). */
export const recKey = (e: Edition) => identity(e)[0] ?? e.key

export async function loadFeedback() {
  if (isSignedIn()) {
    const [items, history] = await Promise.all([
      api<Feedback[]>('/api/me/feedback').catch(() => [] as Feedback[]),
      api<{ bookKey: string }[]>('/api/me/recommendations/history?limit=500').catch(() => []),
    ])
    const shown = new Map<string, number>()
    for (const h of history) shown.set(h.bookKey, (shown.get(h.bookKey) ?? 0) + 1)
    useFeedback.setState({ items, loaded: true, shown })
  } else {
    useFeedback.setState({ items: (useStore.getState().kv.recFeedback as Feedback[] | undefined) ?? [], loaded: true, shown: new Map() })
  }
}
onAccountChange(() => { useFeedback.setState({ items: [], loaded: false, shown: new Map() }); loadFeedback().catch(() => {}) })

export async function giveFeedback(e: Edition, action: FeedbackAction) {
  const f: Feedback = { bookKey: recKey(e), action, createdAt: Date.now(), meta: { title: e.title, author: authorLine(e), categories: e.categories.slice(0, 6) } }
  const items = [f, ...useFeedback.getState().items.filter(x => !(x.bookKey === f.bookKey && x.action === action))]
  useFeedback.setState({ items })
  if (isSignedIn()) await api('/api/me/feedback', { body: f })
  else await saveKv('recFeedback', items.slice(0, 500))
}

export async function undoFeedback(e: Edition) {
  const key = recKey(e)
  const items = useFeedback.getState().items.filter(x => x.bookKey !== key)
  useFeedback.setState({ items })
  if (isSignedIn()) await api(`/api/me/feedback/${encodeURIComponent(key)}`, { method: 'DELETE' })
  else await saveKv('recFeedback', items)
}

const pendingHistory: { bookKey: string; title: string; section: string; reason?: string }[] = []
let historyTimer: ReturnType<typeof setTimeout> | null = null
/** Remembers what was recommended (shown in Settings → Recommendations; lowers repeats). */
export function recordShown(section: string, items: { e: Edition; reason?: string }[]) {
  if (!isSignedIn() || !items.length) return
  const shown = useFeedback.getState().shown
  for (const { e, reason } of items.slice(0, 12)) {
    const bookKey = recKey(e)
    pendingHistory.push({ bookKey, title: e.title.slice(0, 380), section, reason: reason?.slice(0, 190) })
    shown.set(bookKey, (shown.get(bookKey) ?? 0) + 1)
  }
  historyTimer ??= setTimeout(() => {
    historyTimer = null
    const batch = pendingHistory.splice(0, 200)
    if (batch.length) api('/api/me/recommendations/history', { body: { items: batch } }).catch(() => {})
  }, 4000)
}

// ---------------------------------------------------------------- profile

export interface Profile {
  prefs: Preferences
  genres: Set<GenreId>
  authors: Map<string, number>
  owned: Set<string>
  ownedTitles: Set<string>
  languages: Set<string>
  hidden: Set<string>
  notInterested: Set<string>
  /** Categories the reader asked for more of (from "More like this") */
  moreCategories: Map<string, number>
  lessAuthors: Set<string>
  wishKeys: Set<string>
  wishAuthors: Set<string>
  shown: Map<string, number>
  seed: string
  books: Book[]
}

const norm = (s: string) => s.toLocaleLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
const titleKey = (t: string) => norm(t.split(/[:(]/)[0])

export function buildProfile(): Profile {
  const user = currentUser()
  const prefs = preferencesOf(user)
  const books = visibleBooks(useStore.getState().books)
  const authors = new Map<string, number>()
  for (const b of books) {
    if (!b.author) continue
    const w = b.status === 'finished' ? 3 : b.favorite ? 3 : b.status === 'reading' ? 2 : b.status === 'archived' ? 0.3 : 1
    for (const a of b.author.split(/,|&| and /)) if (a.trim()) authors.set(norm(a), (authors.get(norm(a)) ?? 0) + w)
  }
  const fb = useFeedback.getState()
  const hidden = new Set<string>(), notInterested = new Set<string>(), lessAuthors = new Set<string>()
  const moreCategories = new Map<string, number>()
  for (const f of fb.items) {
    if (f.action === 'hide') hidden.add(f.bookKey)
    if (f.action === 'not_interested') { notInterested.add(f.bookKey); const a = (f.meta as { author?: string }).author; if (a) lessAuthors.add(norm(a)) }
    if (f.action === 'more' || f.action === 'save') for (const c of ((f.meta as { categories?: string[] }).categories ?? [])) moreCategories.set(norm(c), (moreCategories.get(norm(c)) ?? 0) + (f.action === 'more' ? 2 : 1))
  }
  const wl = wishlist()
  const day = new Date().toISOString().slice(0, 10)
  return {
    prefs, genres: new Set(prefs.genres), authors, books,
    owned: new Set(books.flatMap(b => [b.identifier, b.fingerprint].filter(Boolean))),
    ownedTitles: new Set(books.map(b => titleKey(b.title))),
    languages: new Set(prefs.languages.length ? prefs.languages : ['en']),
    hidden, notInterested, moreCategories, lessAuthors,
    wishKeys: new Set(wl.map(w => w.key)), wishAuthors: new Set(wl.map(w => norm(w.author))),
    shown: fb.shown, seed: `${user?.id ?? 'device'}|${day}`,
  }
}

// ---------------------------------------------------------------- scoring

export interface Scored { e: Edition; score: number; reason: string; features: Record<string, number> }

/** Pseudo-random but stable per seed: the same day shows the same picks. */
export function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0) / 4294967295
}
export function seededShuffle<T>(list: T[], seed: string): T[] {
  return list.map((x, i) => ({ x, k: hash(seed + '|' + i) })).sort((a, b) => a.k - b.k).map(v => v.x)
}

export const isExcluded = (e: Edition, p: Profile) =>
  p.hidden.has(recKey(e)) || p.notInterested.has(recKey(e)) || p.ownedTitles.has(titleKey(e.title)) || identity(e).some(k => p.owned.has(k.replace(/^isbn:/, '')))

/** Features in [0, 1] for one candidate; the input a learned model would get too. */
export function features(e: Edition, p: Profile, extra: { popularity?: number; growth?: number } = {}): Record<string, number> {
  const g = genresOf(e.categories)
  const cats = e.categories.map(norm)
  const authorNames = e.authors.map(a => norm(a.name))
  const pages = e.pageCount
  const year = e.published ? Number(e.published.slice(0, 4)) : null
  const len = p.prefs.lengths.length && pages ? (p.prefs.lengths.some(l => { const r = LENGTH_INFO.find(x => x.id === l)!.pages; return pages >= r[0] && pages < r[1] }) ? 1 : 0) : 0.5
  const serial = g.some(x => genreInfo(x).kind === 'serial') || !!e.series
  const fmt = p.prefs.formats.length ? Math.max(
    p.prefs.formats.includes('non-fiction') && g.some(x => genreInfo(x).kind === 'non-fiction') ? 1 : 0,
    p.prefs.formats.includes('series') && !!e.series ? 1 : 0,
    p.prefs.formats.includes('standalone') && !e.series ? 0.6 : 0,
    (p.prefs.formats.includes('webnovels') || p.prefs.formats.includes('light-novels')) && serial ? 1 : 0,
    p.prefs.formats.includes('short-stories') && (cats.some(c => c.includes('short stories')) || (pages != null && pages < 180)) ? 1 : 0,
    p.prefs.formats.includes('novels') && g.some(x => genreInfo(x).kind === 'fiction') ? 0.7 : 0,
  ) : 0.5
  const shown = p.shown.get(recKey(e)) ?? 0
  return {
    genre: p.genres.size ? (g.filter(x => p.genres.has(x)).length ? 1 : 0) : 0.5,
    history: Math.min(1, cats.reduce((s, c) => s + (p.moreCategories.get(c) ?? 0), 0) / 4),
    author: authorNames.some(a => p.lessAuthors.has(a)) ? -1 : Math.min(1, authorNames.reduce((s, a) => s + (p.authors.get(a) ?? 0), 0) / 4),
    format: fmt,
    language: e.language ? (p.languages.has(e.language) ? 1 : 0) : 0.5,
    length: len,
    era: year == null || p.prefs.era === 'both' ? 0.5 : (p.prefs.era === 'classic') === (year < 1950) ? 1 : 0,
    wishlist: authorNames.some(a => p.wishAuthors.has(a)) ? 1 : 0,
    popularity: extra.popularity ?? 0.5,
    growth: extra.growth ?? 0,
    novelty: shown === 0 ? 1 : Math.max(0, 1 - shown / 4),
  }
}

export function score(e: Edition, p: Profile, o: { weights?: Partial<Weights>; popularity?: number; growth?: number; explore?: number; section?: string } = {}): Scored {
  const f = features(e, p, o)
  const w = { ...WEIGHTS, ...o.weights }
  // Popularity counts the other way for readers who asked for lesser-known books.
  const pop = p.prefs.obscurity > 0.5 ? 1 - f.popularity : f.popularity
  let s = w.genre * f.genre + w.history * f.history + w.author * f.author + w.format * f.format + w.language * f.language
    + w.length * f.length + w.era * f.era + w.wishlist * f.wishlist + w.popularity * pop + w.novelty * f.novelty
  // Controlled exploration: a stable, bounded nudge, larger for adventurous readers.
  const explore = o.explore ?? p.prefs.adventurousness
  s += (hash(p.seed + (o.section ?? '') + recKey(e)) - 0.5) * 0.25 * explore
  if (!e.cover.thumb && !e.cover.large) s -= 0.08
  return { e, score: s, reason: reasonFor(e, f, p), features: f }
}

function reasonFor(e: Edition, f: Record<string, number>, p: Profile): string {
  if (f.author >= 0.5) return `By an author in your library`
  if (f.history > 0.3) return 'Like books you asked for more of'
  const g = genresOf(e.categories).find(x => p.genres.has(x))
  if (g) return `Because you like ${genreInfo(g).label}`
  if (f.wishlist) return 'An author from your wishlist'
  return 'Something new for you'
}

/** Ranks candidates, removing excluded, duplicate and over-represented authors. */
export function rank(cands: Edition[], p: Profile, o: Parameters<typeof score>[2] & { limit?: number; perAuthor?: number } = {}): Scored[] {
  const seen = new Set<string>()
  const byAuthor = new Map<string, number>()
  const out: Scored[] = []
  for (const s of cands.filter(e => !isExcluded(e, p)).map(e => score(e, p, o)).sort((a, b) => b.score - a.score)) {
    const ids = identity(s.e)
    if (ids.some(k => seen.has(k)) || seen.has(titleKey(s.e.title))) continue
    const a = norm(s.e.authors[0]?.name ?? '')
    if ((byAuthor.get(a) ?? 0) >= (o.perAuthor ?? 2)) continue
    ids.forEach(k => seen.add(k)); seen.add(titleKey(s.e.title))
    byAuthor.set(a, (byAuthor.get(a) ?? 0) + 1)
    out.push(s)
    if (out.length >= (o.limit ?? 18)) break
  }
  return out
}
