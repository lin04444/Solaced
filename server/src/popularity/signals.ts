// Aggregate, privacy-conscious platform signals for future Solaced charts.
// One counter per (day, book, signal, environment); no account id is stored.
// Development and simulated activity are labelled as such and never feed
// public rankings.
import type { Ctx } from '../context.js'

export const SIGNALS = ['view', 'wishlist', 'reading_start', 'finished', 'purchase', 'recommendation_click'] as const
export type Signal = typeof SIGNALS[number]
export type ActivityEnv = 'production' | 'development' | 'simulation'

export function recordSignal(ctx: Ctx, bookKey: string, signal: Signal, environment: ActivityEnv) {
  const day = new Date(ctx.now()).toISOString().slice(0, 10)
  ctx.db.run(`INSERT INTO activity_daily (day, book_key, signal, environment, count) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (day, book_key, signal, environment) DO UPDATE SET count = count + 1`, day, bookKey.slice(0, 300), signal, environment)
}

/** The environment that activity from this server counts as. */
export const activityEnvironment = (ctx: Ctx): ActivityEnv => ctx.config.env === 'production' ? 'production' : 'development'

/** Minimum real activity before Solaced shows charts of its own. */
export const INTERNAL_CHART_THRESHOLD = { books: 10, events: 200 }

export function internalChart(ctx: Ctx, days = 7) {
  const since = new Date(ctx.now() - days * 86400_000).toISOString().slice(0, 10)
  const weights: Record<string, number> = { view: 1, wishlist: 3, reading_start: 4, finished: 6, purchase: 8, recommendation_click: 1 }
  const rows = ctx.db.all<{ book_key: string; signal: string; n: number }>(
    `SELECT book_key, signal, SUM(count) n FROM activity_daily WHERE environment = 'production' AND day >= ? GROUP BY book_key, signal`, since)
  const score = new Map<string, number>()
  let events = 0
  for (const r of rows) { score.set(r.book_key, (score.get(r.book_key) ?? 0) + r.n * (weights[r.signal] ?? 0)); events += r.n }
  const ready = score.size >= INTERNAL_CHART_THRESHOLD.books && events >= INTERNAL_CHART_THRESHOLD.events
  return {
    ready, events, books: score.size, threshold: INTERNAL_CHART_THRESHOLD,
    entries: ready ? [...score].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([bookKey, s], i) => ({ rank: i + 1, bookKey, score: s })) : [],
  }
}
