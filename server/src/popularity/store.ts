// Ranking snapshots and everything Solaced derives from its own history of
// them. Movement is shown only when an earlier snapshot of the same list
// exists; nothing is extrapolated or invented.
import type { Ctx } from '../context.js'
import { json } from '../db.js'
import type { ChartBook, FetchedList } from './providers.js'

/** Minimum age of the earlier snapshot a list is compared with. */
const BASELINE_HOURS: Record<string, number> = { now: 2 }
const baselineHours = (period: string) => BASELINE_HOURS[period] ?? 20

export function saveSnapshot(ctx: Ctx, provider: string, l: FetchedList): number {
  return ctx.db.tx(() => {
    const t = ctx.now()
    for (const e of l.entries) upsertBook(ctx, e.book)
    const id = Number(ctx.db.run('INSERT INTO ranking_snapshots (provider, list, period, fetched_at, source_published_at, item_count) VALUES (?, ?, ?, ?, ?, ?)',
      provider, l.list, l.period, t, l.sourcePublishedAt, l.entries.length).lastInsertRowid)
    for (const e of l.entries) ctx.db.run('INSERT OR IGNORE INTO ranking_entries (snapshot_id, rank, book_id, metrics) VALUES (?, ?, ?, ?)', id, e.rank, e.book.id, JSON.stringify(e.metrics))
    return id
  })
}

function upsertBook(ctx: Ctx, b: ChartBook) {
  ctx.db.run(`INSERT INTO chart_books (id, title, authors, cover_url, first_published, subjects, languages, isbn13, pages, edition_count, publisher, description, source_url, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET title = excluded.title, authors = excluded.authors, cover_url = COALESCE(excluded.cover_url, cover_url),
      first_published = COALESCE(excluded.first_published, first_published), subjects = CASE WHEN excluded.subjects = '[]' THEN subjects ELSE excluded.subjects END,
      languages = CASE WHEN excluded.languages = '[]' THEN languages ELSE excluded.languages END, isbn13 = COALESCE(excluded.isbn13, isbn13), pages = COALESCE(excluded.pages, pages),
      edition_count = COALESCE(excluded.edition_count, edition_count), publisher = COALESCE(excluded.publisher, publisher), description = COALESCE(excluded.description, description),
      source_url = COALESCE(excluded.source_url, source_url), updated_at = excluded.updated_at`,
    b.id, b.title, JSON.stringify(b.authors), b.coverUrl, b.firstPublished, JSON.stringify(b.subjects), JSON.stringify(b.languages), b.isbn13, b.pages, b.editionCount, b.publisher, b.description, b.sourceUrl, ctx.now())
}

/** Drops snapshots a provider does not allow to be kept (NYT: 24 hours). */
export function enforceRetention(ctx: Ctx, provider: string, hours: number | null) {
  if (hours == null) return 0
  const cutoff = ctx.now() - hours * 3600_000
  const res = ctx.db.run('DELETE FROM ranking_snapshots WHERE provider = ? AND fetched_at < ?', provider, cutoff)
  ctx.db.run('DELETE FROM chart_books WHERE id NOT IN (SELECT DISTINCT book_id FROM ranking_entries)')
  return Number(res.changes)
}

interface SnapRow { id: number; provider: string; list: string; period: string; fetched_at: number; source_published_at: string | null; item_count: number }
interface EntryRow { rank: number; book_id: string; metrics: string }
interface BookRow { id: string; title: string; authors: string; cover_url: string | null; first_published: number | null; subjects: string; languages: string; isbn13: string | null; pages: number | null; edition_count: number | null; publisher: string | null; description: string | null; source_url: string | null }

export const bookView = (b: BookRow) => ({
  id: b.id, title: b.title, authors: json<string[]>(b.authors, []), coverUrl: b.cover_url, firstPublished: b.first_published,
  subjects: json<string[]>(b.subjects, []), languages: json<string[]>(b.languages, []), isbn13: b.isbn13, pages: b.pages,
  editionCount: b.edition_count, publisher: b.publisher, description: b.description, sourceUrl: b.source_url,
})

export type Movement = 'up' | 'down' | 'same' | 'new' | 're-entry'

export function readChart(ctx: Ctx, provider: string, list: string, period: string, limit: number) {
  const snaps = ctx.db.all<SnapRow>('SELECT * FROM ranking_snapshots WHERE provider = ? AND list = ? AND period = ? ORDER BY fetched_at DESC', provider, list, period)
  const current = snaps[0]
  if (!current) return null
  const baseline = snaps.find(s => s.fetched_at <= current.fetched_at - baselineHours(period) * 3600_000) ?? null
  const entries = ctx.db.all<EntryRow & BookRow>('SELECT e.rank, e.book_id, e.metrics, b.* FROM ranking_entries e JOIN chart_books b ON b.id = e.book_id WHERE e.snapshot_id = ? ORDER BY e.rank LIMIT ?', current.id, limit)
  const baseRanks = new Map(baseline ? ctx.db.all<EntryRow>('SELECT rank, book_id FROM ranking_entries WHERE snapshot_id = ?', baseline.id).map(e => [e.book_id, e.rank]) : [])
  // One snapshot per day (the latest), newest first, for day-based statistics.
  const days: SnapRow[] = []
  for (const s of snaps) { const d = new Date(s.fetched_at).toISOString().slice(0, 10); if (!days.length || new Date(days.at(-1)!.fetched_at).toISOString().slice(0, 10) !== d) days.push(s) }
  const presence = new Map<number, Set<string>>()
  for (const s of days.slice(0, 60)) presence.set(s.id, new Set(ctx.db.all<{ book_id: string }>('SELECT book_id FROM ranking_entries WHERE snapshot_id = ?', s.id).map(r => r.book_id)))
  const ids = entries.map(e => e.book_id)
  const stats = new Map<string, { best: number; first: number; last: number; days: number; earlier: number }>()
  if (ids.length) {
    const ph = ids.map(() => '?').join(',')
    for (const r of ctx.db.all<{ book_id: string; best: number; first: number; last: number; days: number }>(
      `SELECT e.book_id, MIN(e.rank) best, MIN(s.fetched_at) first, MAX(s.fetched_at) last, COUNT(DISTINCT date(s.fetched_at / 1000, 'unixepoch')) days
       FROM ranking_entries e JOIN ranking_snapshots s ON s.id = e.snapshot_id WHERE s.provider = ? AND s.list = ? AND s.period = ? AND e.book_id IN (${ph}) GROUP BY e.book_id`,
      provider, list, period, ...ids)) stats.set(r.book_id, { ...r, earlier: 0 })
    if (baseline) for (const r of ctx.db.all<{ book_id: string; n: number }>(
      `SELECT e.book_id, COUNT(*) n FROM ranking_entries e JOIN ranking_snapshots s ON s.id = e.snapshot_id WHERE s.provider = ? AND s.list = ? AND s.period = ? AND s.fetched_at < ? AND e.book_id IN (${ph}) GROUP BY e.book_id`,
      provider, list, period, baseline.fetched_at, ...ids)) { const st = stats.get(r.book_id); if (st) st.earlier = r.n }
  }
  return {
    provider, list, period,
    fetchedAt: current.fetched_at,
    sourcePublishedAt: current.source_published_at,
    comparedWith: baseline?.fetched_at ?? null,
    historyDays: days.length,
    entries: entries.map(e => {
      const st = stats.get(e.book_id)
      const metrics = json<Record<string, number>>(e.metrics, {})
      let movement: Movement | null = null
      let previousRank: number | null = null
      if (baseline) {
        previousRank = baseRanks.get(e.book_id) ?? null
        movement = previousRank == null ? ((st?.earlier ?? 0) > 0 ? 're-entry' : 'new') : previousRank > e.rank ? 'up' : previousRank < e.rank ? 'down' : 'same'
      } else if (metrics.sourceRankLastWeek !== undefined) {
        // Provider-published movement (NYT): 0 means the book was not on last week's list.
        previousRank = metrics.sourceRankLastWeek || null
        movement = !metrics.sourceRankLastWeek ? 'new' : previousRank! > e.rank ? 'up' : previousRank! < e.rank ? 'down' : 'same'
      }
      let consecutive = 0
      for (const d of days) { if (presence.get(d.id)?.has(e.book_id)) consecutive++; else break }
      return {
        rank: e.rank, previousRank, movement, movementSource: baseline ? 'solaced-history' : movement ? 'provider' : null,
        bestRank: st?.best ?? e.rank, firstSeen: st?.first ?? current.fetched_at, lastSeen: st?.last ?? current.fetched_at,
        daysOnChart: st?.days ?? 1, consecutiveDays: consecutive, metrics, book: bookView(e),
      }
    }),
  }
}

export function listCatalogue(ctx: Ctx) {
  return ctx.db.all<{ provider: string; list: string; period: string; fetched_at: number; item_count: number; snapshots: number; first: number }>(
    `SELECT provider, list, period, MAX(fetched_at) fetched_at, (SELECT item_count FROM ranking_snapshots s2 WHERE s2.provider = s.provider AND s2.list = s.list AND s2.period = s.period ORDER BY fetched_at DESC LIMIT 1) item_count,
     COUNT(*) snapshots, MIN(fetched_at) first FROM ranking_snapshots s GROUP BY provider, list, period ORDER BY provider, list, period`)
}
