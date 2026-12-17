// Payment Test Centre (developers only). Runs each payment scenario against
// the Solaced service exactly as a reader's checkout would, and lists Stripe's
// official test cards. Shown only to admin accounts on development and test
// services; the service refuses these routes in production.
import { useEffect, useState } from 'react'
import { navigate, useStore, saveKv } from '../lib/store'
import { IconBack } from '../ui/icons'
import { api, ApiError } from '../account/api'
import type { Order, Product } from '../account/types'
import { getOrder, idempotencyKey, refundOrder, simulate, startCheckout, authenticate } from '../commerce/api'
import { money, orderStatusText, useCommerceConfig } from '../commerce/ui'

const SCENARIOS: { id: string; label: string; run: string; note: string }[] = [
  { id: 'success', label: 'Successful payment', run: 'success', note: 'Paid, delivered, entitlement granted.' },
  { id: 'declined', label: 'Card declined', run: 'declined', note: 'Generic decline; nothing is granted.' },
  { id: 'insufficient_funds', label: 'Insufficient funds', run: 'insufficient_funds', note: 'Decline with reason.' },
  { id: 'expired_card', label: 'Expired card', run: 'expired_card', note: 'Decline with reason.' },
  { id: 'authentication_required', label: 'Authentication required', run: 'authentication_required', note: '3-D Secure challenge, then approved.' },
  { id: 'cancelled', label: 'Cancelled payment', run: 'cancelled', note: 'The reader abandons the payment.' },
  { id: 'processing', label: 'Delayed payment', run: 'processing', note: 'Processing, settles a few seconds later.' },
  { id: 'distributor_unavailable', label: 'Distributor unavailable', run: 'distributor_unavailable', note: 'Paid; delivery waits until the distributor is back.' },
  { id: 'duplicate_webhook', label: 'Duplicate webhook', run: 'duplicate_webhook', note: 'The same provider event arrives twice and is applied once.' },
  { id: 'refund', label: 'Successful refund', run: 'success', note: 'Paid, then refunded; the entitlement is revoked.' },
  { id: 'network_failure', label: 'Network failure', run: 'network_failure', note: 'The payment call fails; the order stays unpaid and can be retried.' },
  { id: 'fulfilment_failure', label: 'Fulfilment failure', run: 'fulfilment_failure', note: 'Paid; the first delivery attempt fails.' },
]

// Official test card numbers: https://docs.stripe.com/testing
const CARDS: { number: string; label: string }[] = [
  { number: '4242424242424242', label: 'Succeeds (Visa)' },
  { number: '4000000000000002', label: 'Declined (generic)' },
  { number: '4000000000009995', label: 'Declined: insufficient funds' },
  { number: '4000000000000069', label: 'Declined: expired card' },
  { number: '4000000000000127', label: 'Declined: incorrect CVC' },
  { number: '4000002760003184', label: '3-D Secure: always authenticate' },
  { number: '4000002500003155', label: '3-D Secure: authenticate unless set up' },
  { number: '4000008260003178', label: '3-D Secure, then insufficient funds' },
  { number: '4000000000000341', label: 'Attaches, then fails on charge' },
  { number: '5555555555554444', label: 'Succeeds (Mastercard)' },
]

type Step = { at: number; text: string; ok?: boolean }

export function TestCentre() {
  const config = useCommerceConfig()
  const [log, setLog] = useState<Record<string, Step[]>>({})
  const [running, setRunning] = useState<string | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  useEffect(() => { api<Product[]>('/api/admin/products').then(setProducts, () => {}) }, [])

  const add = (id: string, text: string, ok?: boolean) => setLog(l => ({ ...l, [id]: [...(l[id] ?? []), { at: Date.now(), text, ok }] }))

  /** A simulation-only product the account does not own yet. */
  const testProduct = async (fresh = false): Promise<string> => {
    const kept = useStore.getState().kv.testCentreProduct as string | undefined
    if (kept && !fresh) return kept
    const p = await api<Product>('/api/admin/products', { body: { title: 'Test Centre book', priceMinor: 450 } })
    await saveKv('testCentreProduct', p.id)
    return p.id
  }

  const checkout = async (id: string) => {
    let productId = await testProduct()
    try { return (await startCheckout({ productIds: [productId], idempotencyKey: idempotencyKey(), mode: 'simulation' })).order }
    catch (e) {
      if ((e as ApiError).code !== 'already_owned') throw e
      add(id, 'The test product is already owned; creating a fresh one.')
      productId = await testProduct(true)
      return (await startCheckout({ productIds: [productId], idempotencyKey: idempotencyKey(), mode: 'simulation' })).order
    }
  }

  const settle = async (id: string, o: Order): Promise<Order> => {
    for (let i = 0; i < 30; i++) {
      const pending = o.status === 'processing' || (o.status === 'paid' && o.fulfilment?.status === 'pending')
      if (!pending) return o
      await new Promise(r => setTimeout(r, 1000))
      o = await getOrder(o.id)
      if (i % 3 === 2) add(id, `… ${orderStatusText(o)}`)
    }
    return o
  }

  const run = async (s: typeof SCENARIOS[number]) => {
    setRunning(s.id); setLog(l => ({ ...l, [s.id]: [] }))
    try {
      let o = await checkout(s.id)
      add(s.id, `Order ${o.reference} created: ${money(o.totalMinor, o.currency)}, ${orderStatusText(o)}`)
      try { o = await simulate(o.id, s.run) } catch (e) {
        add(s.id, `Payment call failed (${(e as ApiError).status}): ${(e as Error).message}`, s.id === 'network_failure')
        o = await getOrder(o.id)
        add(s.id, `Order afterwards: ${orderStatusText(o)} — nothing was charged`, o.status === 'awaiting_payment')
        return
      }
      add(s.id, `Provider answered: ${orderStatusText(o)}${o.failure ? ` (${o.failure.code}: ${o.failure.message})` : ''}`)
      if (o.status === 'requires_action') { o = await authenticate(o.id, true); add(s.id, `Authentication approved: ${orderStatusText(o)}`) }
      o = await settle(s.id, o)
      add(s.id, `Settled: ${orderStatusText(o)}${o.entitlements.length ? ` · entitlement ${o.entitlements[0].status}` : ''}`, o.status === 'paid' || ['declined', 'insufficient_funds', 'expired_card', 'cancelled'].includes(s.id) || (s.id === 'distributor_unavailable'))
      if (s.id === 'duplicate_webhook') {
        const ev = await api<{ orderId: string; duplicates: number; type: string }[]>('/api/admin/events')
        const mine = ev.filter(x => x.orderId === o.id)
        add(s.id, `Events for this order: ${mine.length}; duplicates ignored: ${mine.reduce((n, x) => n + x.duplicates, 0)}`, mine.some(x => x.duplicates > 0))
      }
      if (s.id === 'refund' && o.status === 'paid') {
        o = await refundOrder(o.id)
        add(s.id, `Refund: ${orderStatusText(o)} · ${o.refunds.map(r => `${money(r.amountMinor, o.currency)} ${r.status}`).join(', ')} · entitlement ${o.entitlements[0]?.status ?? 'none'}`, o.status === 'refunded')
      }
    } catch (e) {
      add(s.id, `Error: ${(e as Error).message}`, false)
    } finally { setRunning(null) }
  }

  const mode = config?.mode
  return (
    <div className="admin">
      <header className="store-head">
        <button className="link-btn store-back" onClick={() => navigate({ name: 'admin' })}><IconBack width={14} height={14} /> Administration</button>
        <h1 className="admin-title">Payment Test Centre</h1>
        <div className="spacer" />
        <div className="env-badges" aria-label="Payment environment">
          <span className={`env-badge env-simulation ${mode === 'simulation' ? 'on' : 'off'}`}>Local Simulation</span>
          <span className={`env-badge env-stripe_sandbox ${mode === 'stripe_sandbox' ? 'on' : 'off'}`}>Stripe Sandbox{config?.modes.find(m => m.id === 'stripe_sandbox')?.ready ? '' : ' · not configured'}</span>
          <span className="env-badge env-production off">Production Disabled</span>
        </div>
      </header>
      <div className="lib-scroll admin-scroll">
        <p className="sim-warning">Developer tool. No real money moves here: scenarios run through the service’s local simulation; Stripe cards work only in Stripe test mode. This page is never shown to readers and does not exist on a production service.</p>
        <section className="admin-card">
          <h2>Scenarios</h2>
          <div className="scenario-grid">
            {SCENARIOS.map(s => (
              <div key={s.id} className="scenario">
                <div className="scenario-head"><strong>{s.label}</strong><button className="btn" disabled={!!running} onClick={() => run(s)}>{running === s.id ? 'Running…' : 'Run'}</button></div>
                <p className="faint">{s.note}</p>
                {log[s.id] && <ol className="scenario-log">{log[s.id].map((x, i) => <li key={i} className={x.ok === true ? 'ok' : x.ok === false ? 'bad' : ''}>{x.text}</li>)}</ol>}
              </div>
            ))}
          </div>
          <p className="faint">To try a scenario through the real checkout screen, open a product and choose the outcome there: {products.filter(p => p.active).slice(0, 3).map(p => <button key={p.id} className="link-btn" onClick={() => navigate({ name: 'checkout', productIds: [p.id] })}>{p.title}</button>)}</p>
        </section>
        <section className="admin-card">
          <h2>Stripe test cards</h2>
          <p className="faint">Use any future expiry date, any three-digit CVC and any postal code. Official list: docs.stripe.com/testing. Only for Stripe test mode — never real card details.</p>
          <table className="orders-table admin-table">
            <tbody>{CARDS.map(c => (
              <tr key={c.number}><td className="mono">{c.number.replace(/(\d{4})(?=\d)/g, '$1 ')}</td><td>{c.label}</td>
                <td><CopyButton text={c.number} /></td></tr>
            ))}</tbody>
          </table>
        </section>
      </div>
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return <button className="link-btn" onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }, () => {})}>{done ? 'Copied' : 'Copy'}</button>
}
