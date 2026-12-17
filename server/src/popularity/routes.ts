import { HttpError, bad, reply, type Router } from '../http.js'
import { requireAdmin, userFromRequest } from '../auth.js'
import type { Ctx } from '../context.js'
import { json } from '../db.js'
import { obj, oneOf, str } from '../validate.js'
import { FUTURE_PROVIDERS, GENRE_SUBJECTS, OL_PERIODS } from './providers.js'
import { listCatalogue, readChart } from './store.js'
import { SIGNALS, activityEnvironment, internalChart, recordSignal } from './signals.js'
import type { PopularitySync } from './sync.js'

export function popularityRoutes(r: Router, ctx: Ctx, sync: PopularitySync) {
  const providers = () => [sync.openLibrary.info, sync.nyt.info]
  const providerInfo = (id: string) => providers().find(p => p.id === id)
  const jobFor = (provider: string, list: string, period: string) => sync.jobs.find(j => provider === 'openlibrary'
    ? j.id === (list === 'trending' ? `openlibrary:trending:${period}` : list === 'rising' ? 'openlibrary:rising' : `openlibrary:${list}`)
    : j.id === 'nyt:overview')

  const labelFor = (provider: string, list: string, period: string) => {
    if (provider === 'openlibrary') {
      if (list === 'trending') return OL_PERIODS[period as keyof typeof OL_PERIODS] ?? period
      if (list === 'rising') return 'Rising on Open Library'
      if (list.startsWith('genre:')) return GENRE_SUBJECTS[list.slice(6)]?.label ?? list
    }
    return list
  }

  const chart = (provider: string, list: string, period: string, limit: number) => {
    const info = providerInfo(provider)
    if (!info) throw new HttpError(404, 'not_found', 'Unknown chart provider')
    const c = readChart(ctx, provider, list, period, limit)
    const job = jobFor(provider, list, period)
    const lastRun = job ? ctx.db.get<{ status: string; started_at: number; error: string | null }>('SELECT status, started_at, error FROM sync_runs WHERE job = ? ORDER BY id DESC LIMIT 1', job.id) : null
    const ageHours = c ? (ctx.now() - c.fetchedAt) / 3600_000 : null
    return {
      label: c && provider === 'nyt' ? undefined : labelFor(provider, list, period),
      ...(c ?? { provider, list, period, fetchedAt: null, sourcePublishedAt: null, comparedWith: null, historyDays: 0, entries: [] }),
      ...(provider === 'nyt' && c ? { label: list.slice(4).replace(/-/g, ' ') } : {}),
      attribution: info.attribution,
      ageHours,
      // Older than twice the refresh interval: shown, but marked as not current.
      stale: !!(c && job && ageHours! > job.everyHours * 2),
      lastError: lastRun?.status === 'error' ? lastRun.error : null,
      available: !!c,
    }
  }

  r.get('/api/charts', () => ({
    providers: [...providers(), ...FUTURE_PROVIDERS].map(p => ({ id: p.id, name: p.name, enabled: p.enabled, needs: p.needs, attribution: p.attribution, terms: p.terms })),
    lists: listCatalogue(ctx).map(l => ({ provider: l.provider, list: l.list, period: l.period, label: labelFor(l.provider, l.list, l.period), fetchedAt: l.fetched_at, items: l.item_count, snapshots: l.snapshots, since: l.first })),
    genres: Object.entries(GENRE_SUBJECTS).map(([id, g]) => ({ id, label: g.label })),
    internal: (() => { const i = internalChart(ctx); return { ready: i.ready, events: i.events, books: i.books, threshold: i.threshold } })(),
  }))

  r.get('/api/charts/:provider/:list', req => {
    const period = str(req.query.get('period') ?? 'weekly', 'period', { max: 20, pattern: /^[a-z]+$/ })
    const limit = Math.max(1, Math.min(100, Number(req.query.get('limit')) || 50))
    return chart(req.params.provider, str(req.params.list, 'list', { max: 80, pattern: /^[\w:-]+$/ }), period, limit)
  })

  r.get('/api/charts-internal', () => internalChart(ctx))

  /** Book detail as stored from ranking data (for chart entries without a catalogue page). */
  r.get('/api/chart-books/:id', req => {
    const b = ctx.db.get<Record<string, unknown>>('SELECT * FROM chart_books WHERE id = ?', req.params.id)
    if (!b) throw new HttpError(404, 'not_found', 'Unknown book')
    return { ...b, authors: json(b.authors, []), subjects: json(b.subjects, []), languages: json(b.languages, []) }
  })

  // Privacy-conscious activity signals (no account id stored).
  r.post('/api/events', req => {
    const b = obj(req.body)
    const u = userFromRequest(ctx, req)
    if (u && !json<{ analytics?: boolean }>(u.privacy, { analytics: true }).analytics) return reply(204)
    const signal = oneOf(b.signal, 'signal', SIGNALS)
    const bookKey = str(b.bookKey, 'bookKey', { max: 300, pattern: /^[\w:./@#+-]+$/ })
    if (signal === 'purchase') throw bad('Purchases are recorded by the server')
    recordSignal(ctx, bookKey, signal, activityEnvironment(ctx))
    return reply(204)
  })

  // ---- diagnostics (development administration) ----
  r.get('/api/admin/popularity', req => {
    requireAdmin(ctx, req)
    const now = ctx.now()
    return {
      busy: sync.busy,
      providers: [...providers(), ...FUTURE_PROVIDERS],
      contactConfigured: !!ctx.config.openLibraryContact,
      jobs: sync.jobs.map(j => {
        const last = ctx.db.get<{ status: string; started_at: number; finished_at: number | null; http_status: number | null; items: number | null; error: string | null }>('SELECT * FROM sync_runs WHERE job = ? ORDER BY id DESC LIMIT 1', j.id)
        const ok = sync.lastOk(j.id)
        return { id: j.id, provider: j.provider, everyHours: j.everyHours, lastOk: ok, nextDue: ok ? ok + j.everyHours * 3600_000 : now, last: last ?? null }
      }),
      runs: ctx.db.all('SELECT id, job, started_at AS startedAt, finished_at AS finishedAt, status, http_status AS httpStatus, items, error FROM sync_runs ORDER BY id DESC LIMIT 80'),
      cache: {
        books: ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM chart_books')!.n,
        snapshots: ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM ranking_snapshots')!.n,
        entries: ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM ranking_entries')!.n,
        withCover: ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM chart_books WHERE cover_url IS NOT NULL')!.n,
        withIsbn: ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM chart_books WHERE isbn13 IS NOT NULL')!.n,
        withSubjects: ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM chart_books WHERE subjects <> '[]'`)!.n,
      },
      lists: listCatalogue(ctx),
      internal: internalChart(ctx),
      activity: ctx.db.all(`SELECT environment, signal, SUM(count) n FROM activity_daily GROUP BY environment, signal ORDER BY environment, signal`),
    }
  })

  r.post('/api/admin/popularity/sync', req => {
    requireAdmin(ctx, req)
    const b = req.body === undefined ? {} : obj(req.body)
    const ids = Array.isArray(b.jobs) ? (b.jobs as unknown[]).map(String).filter(id => sync.jobs.some(j => j.id === id)) : sync.jobs.map(j => j.id)
    if (sync.busy) return reply(202, { started: false, busy: true })
    sync.sync(ids).catch(e => ctx.log(`manual sync: ${e}`))
    return reply(202, { started: true, jobs: ids })
  })
}
