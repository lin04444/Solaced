// Charts: external rankings exactly as published, with movement only where
// Solaced has an earlier snapshot to compare with (or the provider publishes it).
import { useEffect, useMemo, useState } from 'react'
import { navigate, type ChartPeriod } from '../lib/store'
import { IconMenu } from '../ui/icons'
import { RemoteCover } from '../discover/RemoteCover'
import { useAccount } from '../account/session'
import type { Chart, ChartCatalogue, ChartEntry } from '../account/types'
import { chart, chartCatalogue, chartEdition, forgetCharts } from '../recs/sources'
import { GENRE_INFO, genresOf, LANGUAGE_CHOICES } from '../recs/genres'
import { openRec, Source } from '../home/Home'
import { retryConnection } from '../account/session'

const PERIODS: { id: ChartPeriod | 'now'; label: string; limit: number }[] = [
  { id: 'now', label: 'Right now', limit: 50 },
  { id: 'daily', label: 'Today', limit: 50 },
  { id: 'weekly', label: 'This Week', limit: 50 },
  { id: 'monthly', label: 'This Month', limit: 100 },
  { id: 'yearly', label: 'This Year', limit: 100 },
]

export function Charts({ period: initial = 'weekly', list: initialList = 'trending', onMenu }: { period?: ChartPeriod; list?: string; onMenu?: () => void }) {
  const status = useAccount(s => s.status)
  const [cat, setCat] = useState<ChartCatalogue | null | undefined>(undefined)
  const [period, setPeriod] = useState<string>(initial)
  const [list, setList] = useState(initialList)
  const [data, setData] = useState<Chart | null | undefined>(undefined)
  const [genre, setGenre] = useState('')
  const [lang, setLang] = useState('')
  const [kind, setKind] = useState<'' | 'fiction' | 'non-fiction'>('')

  useEffect(() => { chartCatalogue().then(setCat) }, [status])
  useEffect(() => {
    let live = true
    setData(undefined)
    const provider = list.startsWith('nyt:') ? 'nyt' : 'openlibrary'
    const p = list === 'trending' ? period : list === 'rising' ? 'daily' : cat?.lists.find(l => l.list === list)?.period ?? 'weekly'
    chart(provider, list, p, PERIODS.find(x => x.id === period)?.limit ?? 50).then(c => { if (live) setData(c) })
    return () => { live = false }
  }, [list, period, cat])

  const filtered = useMemo(() => (data?.entries ?? []).filter(x => {
    if (lang && x.book.languages.length && !x.book.languages.includes(lang)) return false
    const g = genresOf(x.book.subjects)
    if (genre && !g.includes(genre as never)) return false
    if (kind) {
      const nf = g.some(id => GENRE_INFO.find(i => i.id === id)?.kind === 'non-fiction')
      if ((kind === 'non-fiction') !== nf) return false
    }
    return true
  }), [data, genre, lang, kind])

  const offline = status === 'unreachable' || status === 'loading'
  const nyt = cat?.lists.filter(l => l.provider === 'nyt') ?? []
  const genreLists = cat?.lists.filter(l => l.list.startsWith('genre:')) ?? []

  return (
    <div className="charts">
      <header className="home-head">
        {onMenu && <button className="icon-btn lib-menu-btn" aria-label="Show library sections" onClick={onMenu}><IconMenu /></button>}
        <div><div className="home-date">Charts</div><h1>What readers are reading</h1></div>
        <div className="spacer" />
      </header>
      <div className="home-scroll">
        {offline ? (
          <div className="store-empty">
            <h3>Charts come from your Solaced service.</h3>
            <p>It stores dated snapshots of public rankings so that movement can be shown honestly. The service is not reachable right now.</p>
            <button className="btn" onClick={() => { forgetCharts(); retryConnection() }}>Try again</button>
          </div>
        ) : <>
          <div className="charts-controls">
            <div className="store-tabs" role="tablist" aria-label="Chart">
              <button role="tab" className="store-tab" aria-current={list === 'trending' ? 'page' : undefined} aria-selected={list === 'trending'} onClick={() => setList('trending')}>Trending</button>
              <button role="tab" className="store-tab" aria-current={list === 'rising' ? 'page' : undefined} aria-selected={list === 'rising'} onClick={() => setList('rising')}>Rising Stars</button>
              {genreLists.length > 0 && (
                <select className="select" aria-label="Popular by genre" value={list.startsWith('genre:') ? list : ''} onChange={e => e.target.value && setList(e.target.value)}>
                  <option value="">Popular by genre…</option>
                  {genreLists.map(l => <option key={l.list} value={l.list}>{l.label}</option>)}
                </select>
              )}
              {nyt.length > 0 && (
                <select className="select" aria-label="Bestseller lists" value={list.startsWith('nyt:') ? list : ''} onChange={e => e.target.value && setList(e.target.value)}>
                  <option value="">Bestseller lists…</option>
                  {nyt.map(l => <option key={l.list} value={l.list}>{l.label}</option>)}
                </select>
              )}
            </div>
            {list === 'trending' && (
              <div className="segmented-text" role="group" aria-label="Period">
                {PERIODS.map(p => <button key={p.id} aria-pressed={period === p.id} onClick={() => { setPeriod(p.id); if (p.id !== 'now') navigate({ name: 'charts', period: p.id as ChartPeriod, list }) }}>{p.label}</button>)}
              </div>
            )}
            <div className="charts-filters">
              <select className="select" aria-label="Genre" value={genre} onChange={e => setGenre(e.target.value)}>
                <option value="">All genres</option>
                {GENRE_INFO.filter(g => g.kind !== 'serial').map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
              </select>
              <select className="select" aria-label="Fiction or non-fiction" value={kind} onChange={e => setKind(e.target.value as never)}>
                <option value="">Fiction and non-fiction</option><option value="fiction">Fiction</option><option value="non-fiction">Non-fiction</option>
              </select>
              <select className="select" aria-label="Language" value={lang} onChange={e => setLang(e.target.value)}>
                <option value="">Any language</option>
                {LANGUAGE_CHOICES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </div>
          </div>

          {data === undefined && <div className="home-skel row" aria-busy="true" />}
          {data === null && (
            <div className="store-empty">
              <h3>This chart has not been fetched yet.</h3>
              <p>The Solaced service refreshes charts on a schedule (trending now every 3 hours, today every 6 hours, week, month and year daily). Nothing is shown in the meantime rather than an invented list.</p>
            </div>
          )}
          {data && <>
            <ChartMeta c={data} shown={filtered.length} />
            <ol className="chart-list">
              {filtered.map(x => <ChartRow key={x.rank} x={x} history={!!data.comparedWith} />)}
            </ol>
            {!filtered.length && <p className="muted">No entries in this chart match the filters.</p>}
            <Source s={{ text: data.provider === 'nyt' ? data.attribution.text : 'Based on Open Library community trends', url: data.attribution.url, updatedAt: data.fetchedAt, stale: data.stale }} />
          </>}

          {cat && !cat.internal.ready && (
            <p className="charts-internal">Solaced’s own reader charts appear once there is enough real activity to be meaningful ({cat.internal.events} of {cat.internal.threshold.events} events, {cat.internal.books} of {cat.internal.threshold.books} books). Simulated and development activity is never counted.</p>
          )}
          {cat && (
            <details className="charts-providers">
              <summary>Sources</summary>
              <ul>
                {cat.providers.map(p => <li key={p.id}><strong>{p.name}</strong> — {p.enabled ? 'active' : p.needs ? `not active: ${p.needs}` : 'not active'}{p.terms && <span className="muted"> · {p.terms}</span>}</li>)}
              </ul>
            </details>
          )}
        </>}
      </div>
    </div>
  )
}

function ChartMeta({ c, shown }: { c: Chart; shown: number }) {
  const total = c.entries.length
  return (
    <div className="chart-meta">
      <strong>{c.label ?? c.list}</strong>
      <span>{shown === total ? `${total} entries` : `${shown} of ${total} entries match; ranks are the chart’s own`}</span>
      {c.comparedWith ? <span>Movement compared with {new Date(c.comparedWith).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
        : c.provider !== 'nyt' && <span>No movement yet: Solaced needs an earlier snapshot of this list to compare with.</span>}
      {c.historyDays > 0 && <span>Tracked for {Math.round(c.historyDays)} {Math.round(c.historyDays) === 1 ? 'day' : 'days'}</span>}
      {c.lastError && <span className="stale">Last refresh failed; showing the last good data.</span>}
    </div>
  )
}

function ChartRow({ x, history }: { x: ChartEntry; history: boolean }) {
  const e = chartEdition(x.book)
  const m = x.metrics
  const mv = x.movement
  const by = x.previousRank != null ? Math.abs(x.previousRank - x.rank) : 0
  return (
    <li className="chart-row">
      <span className="chart-rank">{x.rank}</span>
      <span className={`chart-move ${mv ? 'move-' + mv : ''}`} aria-label={mv ? `Movement: ${mv}` : 'No movement data'}>
        {mv === 'up' ? `▲ ${by}` : mv === 'down' ? `▼ ${by}` : mv === 'same' ? '–' : mv === 'new' ? 'New' : mv === 're-entry' ? 'Re-entry' : ''}
      </span>
      <button className="chart-book" onClick={() => openRec(e)}>
        <RemoteCover url={e.cover.thumb} title={e.title} author={e.authors.map(a => a.name).join(', ')} />
        <span className="txt">
          <strong>{x.book.title}</strong>
          <em>{x.book.authors.join(', ')}{x.book.firstPublished ? ` · ${x.book.firstPublished}` : ''}</em>
          <small>
            {history && x.bestRank < x.rank && <span>Best #{x.bestRank}</span>}
            {history && x.consecutiveDays > 1 && <span>{x.consecutiveDays} days in a row</span>}
            {typeof m.sourceWeeksOnList === 'number' && m.sourceWeeksOnList > 0 && <span>{m.sourceWeeksOnList} weeks on the list</span>}
            {typeof m.readingLogCount === 'number' && <span>On {m.readingLogCount.toLocaleString()} Open Library reading logs</span>}
            {typeof m.ratingsAverage === 'number' && typeof m.ratingsCount === 'number' && m.ratingsCount > 0 && <span>Rated {m.ratingsAverage.toFixed(1)} ({m.ratingsCount.toLocaleString()})</span>}
          </small>
        </span>
      </button>
    </li>
  )
}
