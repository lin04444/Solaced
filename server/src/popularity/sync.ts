// Background synchronisation of external rankings. Requests are paced,
// results are stored, and a failed provider leaves the last good data in place.
import type { Ctx } from '../context.js'
import { saveSnapshot, enforceRetention } from './store.js'
import { GENRE_SUBJECTS, NytProvider, OL_PERIODS, OpenLibraryProvider, type Fetcher, type FetchedList, type OlPeriod } from './providers.js'

export interface Job { id: string; provider: string; everyHours: number; run: () => Promise<{ status: number; lists: FetchedList[] }> }

const HOURS: Record<OlPeriod, number> = { now: 3, daily: 6, weekly: 24, monthly: 24, yearly: 24 }
const LIMIT: Record<OlPeriod, number> = { now: 50, daily: 50, weekly: 50, monthly: 100, yearly: 100 }

export class PopularitySync {
  readonly openLibrary: OpenLibraryProvider
  readonly nyt: NytProvider
  readonly jobs: Job[]
  private running: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private lastRequest = 0
  /** Minimum gap between requests to one provider (Open Library asks for at most ~1 request per second). */
  paceMs = 1200

  constructor(private ctx: Ctx, fetcher: Fetcher) {
    this.openLibrary = new OpenLibraryProvider(ctx.config, fetcher)
    this.nyt = new NytProvider(ctx.config, fetcher)
    const ol = this.openLibrary
    const one = (p: Promise<{ status: number; list: FetchedList | null }>) => p.then(r => ({ status: r.status, lists: r.list ? [r.list] : [] }))
    this.jobs = [
      ...(Object.keys(OL_PERIODS) as OlPeriod[]).map(p => ({ id: `openlibrary:trending:${p}`, provider: 'openlibrary', everyHours: HOURS[p], run: () => one(ol.trending(p, LIMIT[p])) })),
      { id: 'openlibrary:rising', provider: 'openlibrary', everyHours: 6, run: () => one(ol.rising()) },
      ...Object.keys(GENRE_SUBJECTS).map(g => ({ id: `openlibrary:genre:${g}`, provider: 'openlibrary', everyHours: 24, run: () => one(ol.subject(g)) })),
      ...(this.nyt.info.enabled ? [{ id: 'nyt:overview', provider: 'nyt', everyHours: 24, run: () => this.nyt.overview() }] : []),
    ]
  }

  private async pace() {
    const wait = this.lastRequest + this.paceMs - Date.now()
    if (wait > 0) await new Promise(r => setTimeout(r, wait))
    this.lastRequest = Date.now()
  }

  lastOk(jobId: string) {
    return this.ctx.db.get<{ finished_at: number }>(`SELECT finished_at FROM sync_runs WHERE job = ? AND status = 'ok' ORDER BY id DESC LIMIT 1`, jobId)?.finished_at ?? null
  }
  private lastAttempt(jobId: string) {
    return this.ctx.db.get<{ started_at: number; status: string }>('SELECT started_at, status FROM sync_runs WHERE job = ? ORDER BY id DESC LIMIT 1', jobId) ?? null
  }

  due(now = this.ctx.now()) {
    return this.jobs.filter(j => {
      const ok = this.lastOk(j.id)
      const last = this.lastAttempt(j.id)
      // After an error, wait 30 minutes before trying again.
      if (last && last.status === 'error' && now - last.started_at < 30 * 60_000) return false
      return !ok || now - ok >= j.everyHours * 3600_000
    })
  }

  async runJob(job: Job) {
    const run = Number(this.ctx.db.run(`INSERT INTO sync_runs (job, started_at, status) VALUES (?, ?, 'running')`, job.id, this.ctx.now()).lastInsertRowid)
    try {
      await this.pace()
      const { status, lists } = await job.run()
      if (!lists.length) {
        this.ctx.db.run(`UPDATE sync_runs SET finished_at = ?, status = 'error', http_status = ?, items = 0, error = ? WHERE id = ?`, this.ctx.now(), status, `The provider returned no usable list (HTTP ${status})`, run)
        return
      }
      let items = 0
      for (const l of lists) { saveSnapshot(this.ctx, job.provider, l); items += l.entries.length }
      const info = job.provider === 'nyt' ? this.nyt.info : this.openLibrary.info
      enforceRetention(this.ctx, job.provider, info.retentionHours)
      this.ctx.db.run(`UPDATE sync_runs SET finished_at = ?, status = 'ok', http_status = ?, items = ? WHERE id = ?`, this.ctx.now(), status, items, run)
    } catch (e) {
      this.ctx.db.run(`UPDATE sync_runs SET finished_at = ?, status = 'error', error = ? WHERE id = ?`, this.ctx.now(), String((e as Error)?.message ?? e).slice(0, 400), run)
    }
  }

  /** Runs the given jobs (default: all that are due), one at a time. */
  sync(jobIds?: string[]): Promise<void> {
    if (this.running) return this.running
    const jobs = jobIds ? this.jobs.filter(j => jobIds.includes(j.id)) : this.due()
    this.running = (async () => { for (const j of jobs) await this.runJob(j) })().finally(() => { this.running = null })
    return this.running
  }
  get busy() { return !!this.running }

  start() {
    // Check every ten minutes; the first check runs shortly after start-up.
    const tick = () => { this.sync().catch(e => this.ctx.log(`popularity sync: ${e}`)) }
    setTimeout(tick, 3000).unref?.()
    this.timer = setInterval(tick, 10 * 60_000)
    this.timer.unref?.()
  }
  stop() { if (this.timer) clearInterval(this.timer) }
}
