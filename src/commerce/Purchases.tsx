// Purchase history: orders and the books they granted, from the service.
import { useEffect, useState } from 'react'
import { navigate, reportError, useStore } from '../lib/store'
import { useAccount } from '../account/session'
import type { Entitlement, Order } from '../account/types'
import { listEntitlements, listOrders, refundOrder } from './api'
import { deliver, deliveredBook, useFulfilment } from '../shop/commerce/fulfillment'
import { EnvBadge, money, orderStatusText, useCommerceConfig } from './ui'

export function Purchases({ compact = false }: { compact?: boolean }) {
  const status = useAccount(s => s.status)
  const config = useCommerceConfig()
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [ents, setEnts] = useState<Entitlement[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const jobs = useFulfilment(s => s.jobs)
  useStore(s => s.books)

  const load = () => Promise.all([listOrders(), listEntitlements()]).then(([o, e]) => { setOrders(o); setEnts(e) }, e => { setOrders([]); reportError(e, 'Purchases could not be loaded') })
  useEffect(() => { if (status === 'signedIn') load() }, [status]) // eslint-disable-line react-hooks/exhaustive-deps

  if (status !== 'signedIn') return (
    <div className="store-empty"><h3>Purchases belong to your account.</h3><p>Sign in to see what you have bought and download it on this device.</p>
      <button className="btn primary" onClick={() => navigate({ name: 'auth', mode: 'signin' })}>Sign in</button></div>
  )
  if (!orders) return <div className="checkout-wait" aria-busy="true">Loading purchases…</div>

  return (
    <div className="purchases">
      {!compact && <h1 className="store-page-title">Purchases</h1>}
      {ents.length > 0 && (
        <section className="store-section">
          <div className="store-section-head"><h2>Your books</h2><p>Bought with this account, on any device.</p></div>
          <ul className="owned-list">
            {ents.map(e => {
              const book = deliveredBook(e.productId)
              const job = jobs[e.productId]
              return (
                <li key={e.id}>
                  <strong>{e.product.title}</strong><em>{e.product.authors.join(', ')}</em>
                  {e.simulated && <span className="faint">test purchase</span>}
                  {!e.readable ? <span className="faint">simulation product · no file</span>
                    : book ? <button className="btn" onClick={() => navigate({ name: 'reader', bookId: book.id, experience: useStore.getState().settings.defaultExperience })}>Read</button>
                    : <button className="btn" disabled={!!job && job.step !== 'failed' && job.step !== 'done'} onClick={() => deliver(e).catch(err => reportError(err, 'Download failed'))}>{job?.step === 'downloading' ? 'Downloading…' : 'Download'}</button>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <section className="store-section">
        <div className="store-section-head"><h2>Order history</h2></div>
        {!orders.length ? <p className="muted">No orders yet.</p> : (
          <table className="orders-table">
            <thead><tr><th>Date</th><th>Order</th><th>Items</th><th>Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              {orders.map(o => [
                <tr key={o.id}>
                  <td>{new Date(o.createdAt).toLocaleDateString()}</td>
                  <td><button className="link-btn" onClick={() => setOpen(open === o.id ? null : o.id)} aria-expanded={open === o.id}>{o.reference}</button></td>
                  <td>{o.items.map(i => i.title).join(', ')}</td>
                  <td>{money(o.totalMinor, o.currency)}</td>
                  <td>{orderStatusText(o)}</td>
                  <td><EnvBadge mode={o.paymentMode} /></td>
                </tr>,
                open === o.id && (
                  <tr key={o.id + 'd'} className="order-detail"><td colSpan={6}>
                    <dl>
                      <div><dt>Placed</dt><dd>{new Date(o.createdAt).toLocaleString()}</dd></div>
                      {o.paidAt && <div><dt>Paid</dt><dd>{new Date(o.paidAt).toLocaleString()}</dd></div>}
                      <div><dt>Subtotal</dt><dd>{money(o.subtotalMinor, o.currency)}</dd></div>
                      {o.taxMinor > 0 && <div><dt>{o.taxLabel}</dt><dd>{money(o.taxMinor, o.currency)}</dd></div>}
                      <div><dt>Payment</dt><dd>{o.modeLabel}{o.simulated ? ' · no real money' : ''}</dd></div>
                      {o.fulfilment && <div><dt>Delivery</dt><dd>{o.fulfilment.status} via {o.fulfilment.distributor}{o.fulfilment.attempts > 1 ? ` · ${o.fulfilment.attempts} attempts` : ''}</dd></div>}
                      {o.failure && <div><dt>Reason</dt><dd>{o.failure.message}</dd></div>}
                      {o.refunds.map(r => <div key={r.id}><dt>Refund</dt><dd>{money(r.amountMinor, o.currency)} · {r.status} · {new Date(r.createdAt).toLocaleDateString()}</dd></div>)}
                    </dl>
                    <div className="buy-actions">
                      <button className="btn" onClick={() => navigate({ name: 'order', orderId: o.id })}>Open confirmation</button>
                      {(o.status === 'awaiting_payment' || o.status === 'requires_action') && <button className="btn" onClick={() => navigate({ name: 'checkout', orderId: o.id })}>Complete payment</button>}
                      {o.status === 'paid' && config?.testing && <button className="btn" onClick={async () => { try { await refundOrder(o.id); await load() } catch (e) { reportError(e, 'Refund failed') } }}>Refund (test environment)</button>}
                    </div>
                  </td></tr>
                ),
              ])}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
