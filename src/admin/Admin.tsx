// Development administration. Every request is authorised on the service
// (admin accounts only; the routes do not exist in production). Secrets are
// shown as present or missing, never as values.
import { useEffect, useState, type ReactNode } from 'react'
import { navigate, reportError } from '../lib/store'
import { IconBack } from '../ui/icons'
import { api } from '../account/api'
import type { Order, Product } from '../account/types'
import { EnvBadge, money, orderStatusText } from '../commerce/ui'
import { buildProfile, features, loadFeedback, useFeedback } from '../recs/engine'
import { homeEnv, selectSections, SECTIONS } from '../recs/sections'
import { currentUser } from '../account/session'
import { relativeDate } from '../lib/util'

const TABS = [
  ['overview', 'Overview'], ['orders', 'Orders'], ['events', 'Payment events'], ['distributor', 'Distributor'], ['products', 'Test products'],
  ['finance', 'Simulated finance'], ['popularity', 'Popularity sync'], ['recs', 'Recommendations'], ['users', 'Accounts'], ['outbox', 'Mail outbox'],
] as const
type Tab = typeof TABS[number][0]

function useApi<T>(path: string, deps: unknown[] = []): [T | null, () => void, string | null] {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => { let live = true; api<T>(path).then(d => live && (setData(d), setError(null)), e => live && setError((e as Error).message)); return () => { live = false } }, [path, n, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  return [data, () => setN(x => x + 1), error]
}

export function Admin({ tab = 'overview' }: { tab?: string }) {
  const cur = (TABS.some(t => t[0] === tab) ? tab : 'overview') as Tab
  return (
    <div className="admin">
      <header className="store-head">
        <button className="link-btn store-back" onClick={() => navigate({ name: 'home' })}><IconBack width={14} height={14} /> Home</button>
        <h1 className="admin-title">Administration <span className="faint">development</span></h1>
        <div className="spacer" />
        <button className="btn" onClick={() => navigate({ name: 'testCentre' })}>Payment Test Centre</button>
      </header>
      <nav className="store-tabs admin-tabs" aria-label="Administration">
        {TABS.map(([id, label]) => <button key={id} className="store-tab" aria-current={cur === id ? 'page' : undefined} onClick={() => navigate({ name: 'admin', tab: id })}>{label}</button>)}
      </nav>
      <div className="lib-scroll admin-scroll">
        {cur === 'overview' && <Overview />}
        {cur === 'orders' && <Orders />}
        {cur === 'events' && <Events />}
        {cur === 'distributor' && <Distributor />}
        {cur === 'products' && <Products />}
        {cur === 'finance' && <Finance />}
        {cur === 'popularity' && <Popularity />}
        {cur === 'recs' && <RecDiagnostics />}
        {cur === 'users' && <Simple path="/api/admin/users" />}
        {cur === 'outbox' && <Simple path="/api/dev/outbox" note="Password-reset messages. There is no mail service in development; messages are kept here and printed to the service console." />}
      </div>
    </div>
  )
}

const Err = ({ e }: { e: string | null }) => (e ? <p className="auth-error">{e}</p> : null)
const Yes = ({ v }: { v: boolean }) => <span className={v ? 'ok' : 'missing'}>{v ? 'present' : 'missing'}</span>
const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="admin-card"><h2>{title}</h2>{children}</section>

interface Status {
  environment: string; paymentMode: { configured: string; active: string; fallback: string | null; realPayments: false }
  stripe: { secretKey: boolean; publishableKey: boolean; webhookSecret: boolean; ready: boolean; problem: string | null }
  production: { ready: false; note: string }; tax: string; currency: string; googleBooksKey: boolean; nyt: { key: boolean; licenseConfirmed: boolean }
  counts: Record<string, number>
}

function Overview() {
  const [s, , e] = useApi<Status>('/api/admin/status')
  if (!s) return <Err e={e} />
  return (
    <div className="admin-cards">
      <Card title="Environment">
        <dl className="kv"><div><dt>Service</dt><dd>{s.environment}</dd></div>
          <div><dt>Payment mode</dt><dd>{s.paymentMode.active} {s.paymentMode.fallback && <span className="faint">({s.paymentMode.fallback})</span>}</dd></div>
          <div><dt>Real payments</dt><dd><span className="missing">disabled</span></dd></div>
          <div><dt>Currency</dt><dd>{s.currency}</dd></div><div><dt>Tax</dt><dd>{s.tax}</dd></div></dl>
        <p className="faint">{s.production.note}</p>
      </Card>
      <Card title="Stripe sandbox">
        <dl className="kv"><div><dt>Secret key</dt><dd><Yes v={s.stripe.secretKey} /></dd></div><div><dt>Publishable key</dt><dd><Yes v={s.stripe.publishableKey} /></dd></div>
          <div><dt>Webhook secret</dt><dd><Yes v={s.stripe.webhookSecret} /></dd></div><div><dt>Ready</dt><dd>{s.stripe.ready ? 'yes' : 'no'}</dd></div></dl>
        {s.stripe.problem && <p className="faint">{s.stripe.problem}</p>}
      </Card>
      <Card title="Data sources">
        <dl className="kv"><div><dt>Google Books key</dt><dd><Yes v={s.googleBooksKey} /></dd></div><div><dt>NYT key</dt><dd><Yes v={s.nyt.key} /></dd></div>
          <div><dt>NYT licence confirmed</dt><dd>{s.nyt.licenseConfirmed ? 'yes' : 'no'}</dd></div></dl>
      </Card>
      <Card title="Records"><dl className="kv">{Object.entries(s.counts).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Card>
    </div>
  )
}

function Orders() {
  const [orders, reload, e] = useApi<Order[]>('/api/admin/orders')
  const act = (o: Order, what: 'refund' | 'fulfil') => api(`/api/admin/orders/${o.id}/${what}`, { method: 'POST' }).then(reload, err => reportError(err, `Could not ${what}`))
  if (!orders) return <Err e={e} />
  return (
    <table className="orders-table admin-table">
      <thead><tr><th>Created</th><th>Reference</th><th>Account</th><th>Items</th><th>Total</th><th>Status</th><th>Mode</th><th>Scenario</th><th /></tr></thead>
      <tbody>{orders.map(o => (
        <tr key={o.id}>
          <td>{new Date(o.createdAt).toLocaleString()}</td><td>{o.reference}</td><td>{o.email}</td><td>{o.items.map(i => i.title).join(', ')}</td>
          <td>{money(o.totalMinor, o.currency)}</td><td>{orderStatusText(o)}{o.failure && <div className="faint">{o.failure.code}</div>}</td>
          <td><EnvBadge mode={o.paymentMode} /></td><td>{o.scenario ?? ''}</td>
          <td className="row-actions">
            {o.status === 'paid' && <button className="link-btn" onClick={() => act(o, 'refund')}>Refund</button>}
            {o.status === 'paid' && o.fulfilment?.status !== 'fulfilled' && <button className="link-btn" onClick={() => act(o, 'fulfil')}>Fulfil</button>}
          </td>
        </tr>
      ))}</tbody>
    </table>
  )
}

function Events() {
  const [ev, reload, e] = useApi<{ id: string; orderId: string; provider: string; type: string; summary: string; duplicates: number; receivedAt: number }[]>('/api/admin/events')
  if (!ev) return <Err e={e} />
  return <>
    <button className="btn" onClick={reload}>Refresh</button>
    <table className="orders-table admin-table">
      <thead><tr><th>Received</th><th>Provider</th><th>Type</th><th>Order</th><th>Summary</th><th>Duplicates ignored</th></tr></thead>
      <tbody>{ev.map(x => <tr key={x.id}><td>{new Date(x.receivedAt).toLocaleString()}</td><td>{x.provider}</td><td>{x.type}</td><td>{x.orderId?.slice(0, 10)}</td><td>{x.summary}</td><td>{x.duplicates || ''}</td></tr>)}</tbody>
    </table>
  </>
}

function Distributor() {
  const [d, , e] = useApi<{ available: boolean; failNext: boolean; latencyMs: number }>('/api/admin/distributor')
  const [cur, setCur] = useState(d)
  useEffect(() => setCur(d), [d])
  if (!cur) return <Err e={e} />
  const save = (p: Partial<typeof cur>) => api<typeof cur>('/api/admin/distributor', { method: 'PUT', body: p }).then(setCur, err => reportError(err, 'Could not save'))
  return (
    <Card title="Mock distributor">
      <p className="faint">Stands in for a contracted distributor when fulfilling test orders. It delivers only Solaced’s own and public-domain files.</p>
      <label className="admin-check"><input type="checkbox" checked={cur.available} onChange={x => save({ available: x.target.checked })} /> Available (when off, deliveries wait)</label>
      <label className="admin-check"><input type="checkbox" checked={cur.failNext} onChange={x => save({ failNext: x.target.checked })} /> Fail the next delivery</label>
      <label className="admin-check">Latency <input className="input" type="number" min={0} max={10000} value={cur.latencyMs} onChange={x => save({ latencyMs: Number(x.target.value) })} /> ms</label>
    </Card>
  )
}

function Products() {
  const [list, reload, e] = useApi<(Product & { fileSource: string | null })[]>('/api/admin/products')
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('4.00')
  if (!list) return <Err e={e} />
  return <>
    <table className="orders-table admin-table">
      <thead><tr><th>Id</th><th>Title</th><th>Kind</th><th>File</th><th>Price</th><th>Active</th></tr></thead>
      <tbody>{list.map(p => (
        <tr key={p.id}><td>{p.id}</td><td>{p.title}</td><td>{p.kind}</td><td>{p.fileSource ?? 'none (simulation only)'}</td><td>{money(p.price.amountMinor, p.price.currency)}</td>
          <td><input type="checkbox" checked={p.active} aria-label={`${p.title} active`} onChange={x => api(`/api/admin/products/${p.id}`, { method: 'PATCH', body: { active: x.target.checked } }).then(reload)} /></td></tr>
      ))}</tbody>
    </table>
    <Card title="New simulation-only test product">
      <div className="admin-form">
        <input className="input" placeholder="Title" value={title} onChange={x => setTitle(x.target.value)} aria-label="Title" />
        <input className="input" placeholder="Price" value={price} onChange={x => setPrice(x.target.value)} aria-label="Price" />
        <button className="btn" disabled={!title.trim()} onClick={() => api('/api/admin/products', { body: { title: title.trim(), priceMinor: Math.round(Number(price) * 100) } }).then(() => { setTitle(''); reload() }, err => reportError(err, 'Could not create'))}>Create</button>
      </div>
      <p className="faint">Has no file: it tests checkout and order handling without delivering a book.</p>
    </Card>
  </>
}

function Finance() {
  const [f, , e] = useApi<{ note: string; assumptions: Record<string, number>; totals: { currency: string; orders: number; gross: number; tax: number; refunds: number; fees: number; distributorCost: number; margin: number }[] }>('/api/admin/finance')
  if (!f) return <Err e={e} />
  return (
    <Card title="Simulated finance">
      <p className="sim-warning">{f.note}</p>
      <table className="orders-table admin-table">
        <thead><tr><th>Currency</th><th>Orders</th><th>Gross</th><th>Tax</th><th>Refunds</th><th>Payment fees</th><th>Distributor cost</th><th>Margin</th></tr></thead>
        <tbody>{f.totals.map(t => <tr key={t.currency}><td>{t.currency}</td><td>{t.orders}</td>{[t.gross, t.tax, t.refunds, t.fees, t.distributorCost, t.margin].map((v, i) => <td key={i}>{money(v, t.currency)}</td>)}</tr>)}</tbody>
      </table>
      <p className="faint">Assumptions: {Object.entries(f.assumptions).map(([k, v]) => `${k} ${v}`).join(' · ')}</p>
    </Card>
  )
}

interface PopDiag {
  busy: boolean; contactConfigured: boolean
  providers: { id: string; name: string; enabled: boolean; needs: string | null }[]
  jobs: { id: string; everyHours: number; lastOk: number | null; nextDue: number; last: { status: string; http_status: number | null; items: number | null; error: string | null; started_at: number } | null }[]
  runs: { id: number; job: string; startedAt: number; status: string; httpStatus: number | null; items: number | null; error: string | null }[]
  cache: Record<string, number>; internal: { ready: boolean; events: number; books: number }; activity: { environment: string; signal: string; n: number }[]
}

function Popularity() {
  const [d, reload, e] = useApi<PopDiag>('/api/admin/popularity')
  if (!d) return <Err e={e} />
  const sync = (jobs?: string[]) => api('/api/admin/popularity/sync', { body: jobs ? { jobs } : {} }).then(() => setTimeout(reload, 1500), err => reportError(err, 'Sync failed'))
  return <>
    <div className="admin-cards">
      <Card title="Providers">
        <ul className="plain-list">{d.providers.map(p => <li key={p.id}><strong>{p.name}</strong> — {p.enabled ? 'active' : `inactive${p.needs ? ': ' + p.needs : ''}`}</li>)}</ul>
        {!d.contactConfigured && <p className="faint">Set OPENLIBRARY_CONTACT so Open Library can identify the service (higher rate limit).</p>}
      </Card>
      <Card title="Cache"><dl className="kv">{Object.entries(d.cache).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Card>
      <Card title="Internal signals">
        <p>{d.internal.ready ? 'Enough real activity for Solaced charts.' : `Not enough real activity yet (${d.internal.events} events, ${d.internal.books} books).`}</p>
        <dl className="kv">{d.activity.map(a => <div key={a.environment + a.signal}><dt>{a.environment} · {a.signal}</dt><dd>{a.n}</dd></div>)}</dl>
        <p className="faint">Only “production” activity can count toward public charts; development and simulated activity never does.</p>
      </Card>
    </div>
    <div className="buy-actions"><button className="btn primary" disabled={d.busy} onClick={() => sync()}>{d.busy ? 'Syncing…' : 'Sync all now'}</button><button className="btn" onClick={reload}>Refresh</button></div>
    <table className="orders-table admin-table">
      <thead><tr><th>Job</th><th>Every</th><th>Last success</th><th>Next due</th><th>Last run</th><th /></tr></thead>
      <tbody>{d.jobs.map(j => (
        <tr key={j.id}><td>{j.id}</td><td>{j.everyHours} h</td><td>{j.lastOk ? relativeDate(j.lastOk) : 'never'}</td><td>{j.nextDue <= Date.now() ? 'now' : new Date(j.nextDue).toLocaleTimeString()}</td>
          <td>{j.last ? `${j.last.status}${j.last.http_status ? ' · HTTP ' + j.last.http_status : ''}${j.last.items != null ? ' · ' + j.last.items + ' items' : ''}${j.last.error ? ' · ' + j.last.error : ''}` : ''}</td>
          <td><button className="link-btn" disabled={d.busy} onClick={() => sync([j.id])}>Sync</button></td></tr>
      ))}</tbody>
    </table>
    <h3>Recent runs</h3>
    <table className="orders-table admin-table">
      <tbody>{d.runs.map(r => <tr key={r.id}><td>{new Date(r.startedAt).toLocaleString()}</td><td>{r.job}</td><td>{r.status}</td><td>{r.httpStatus ?? ''}</td><td>{r.items ?? ''}</td><td>{r.error ?? ''}</td></tr>)}</tbody>
    </table>
  </>
}

function RecDiagnostics() {
  const fb = useFeedback(s => s.items)
  const [sel, setSel] = useState<{ id: string; layout: string; kind: string; weight: number }[] | null>(null)
  const [history] = useApi<{ bookKey: string; title: string; section: string; reason: string; shownAt: number }[]>('/api/me/recommendations/history?limit=100')
  useEffect(() => {
    loadFeedback().then(async () => {
      const p = buildProfile()
      const env = await homeEnv(currentUser()?.id ?? 'device')
      setSel(selectSections(p, env).map(s => ({ id: s.id, layout: s.layout, kind: s.kind, weight: Math.round(s.weight(p) * 100) / 100 })))
    }).catch(() => {})
  }, [])
  const p = buildProfile()
  return (
    <div className="admin-cards">
      <Card title="Today’s Home for this account">
        <ol className="plain-list">{sel?.map(s => <li key={s.id}>{s.id} <span className="faint">· {s.layout} · {s.kind} · weight {s.weight}</span></li>)}</ol>
        <p className="faint">{SECTIONS.length} sections registered; 6–10 chosen per day, seeded by account and date.</p>
      </Card>
      <Card title="Profile">
        <dl className="kv">
          <div><dt>Genres</dt><dd>{[...p.genres].join(', ') || '—'}</dd></div>
          <div><dt>Formats</dt><dd>{p.prefs.formats.join(', ') || '—'}</dd></div>
          <div><dt>Languages</dt><dd>{[...p.languages].join(', ')}</dd></div>
          <div><dt>Adventurousness</dt><dd>{p.prefs.adventurousness}</dd></div>
          <div><dt>Obscurity</dt><dd>{p.prefs.obscurity}</dd></div>
          <div><dt>Library authors</dt><dd>{[...p.authors.keys()].slice(0, 8).join(', ') || '—'}</dd></div>
          <div><dt>Feedback</dt><dd>{fb.length} ({['more', 'save', 'not_interested', 'hide'].map(a => `${a} ${fb.filter(f => f.action === a).length}`).join(', ')})</dd></div>
        </dl>
        <p className="faint">Feature vector example (first wishlist-free candidate): {JSON.stringify(features({ key: 'x', source: 'open-library', sourceId: 'x', title: 'Example', subtitle: '', authors: [], publisher: null, published: '2020', language: 'en', isbn13: [], isbn10: [], pageCount: 300, categories: ['Fantasy'], description: '', cover: { thumb: null, large: null }, series: null, isEbook: null, formats: { epub: null, pdf: null }, preview: { viewability: 'unknown', url: null, embeddable: false }, infoUrl: null, offers: [], partial: true }, p))}</p>
      </Card>
      <Card title="Recently recommended">
        <ul className="plain-list">{history?.slice(0, 40).map((h, i) => <li key={i}>{h.title} <span className="faint">· {h.section} · {relativeDate(h.shownAt)}</span></li>)}</ul>
      </Card>
    </div>
  )
}

function Simple({ path, note }: { path: string; note?: string }) {
  const [rows, , e] = useApi<Record<string, unknown>[]>(path)
  if (!rows) return <Err e={e} />
  const keys = [...new Set(rows.flatMap(r => Object.keys(r)))]
  return <>
    {note && <p className="faint">{note}</p>}
    <table className="orders-table admin-table">
      <thead><tr>{keys.map(k => <th key={k}>{k}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{keys.map(k => <td key={k}>{fmt(r[k])}</td>)}</tr>)}</tbody>
    </table>
  </>
}
const fmt = (v: unknown) => (typeof v === 'number' && v > 1e12 ? new Date(v).toLocaleString() : typeof v === 'object' && v ? JSON.stringify(v) : String(v ?? ''))
