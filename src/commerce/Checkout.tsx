// Checkout. The service prices the order, creates it once (idempotency key),
// and decides when it is paid; this screen only collects the reader's intent.
// In local simulation no card details are requested at all; with Stripe test
// mode the card form is Stripe's own secure component.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { navigate, useStore } from '../lib/store'
import { IconBack } from '../ui/icons'
import { RemoteCover } from '../discover/RemoteCover'
import { ApiError } from '../account/api'
import type { CommerceConfig, Order, PaymentSession } from '../account/types'
import { authenticate, cancelOrder, getOrder, idempotencyKey, paymentFor, simulate, startCheckout, verifyOrder } from './api'
import { loadCart } from './cart'
import { EnvBadge, money, useCommerceConfig } from './ui'

const StripePayment = lazy(() => import('./StripePayment').then(m => ({ default: m.StripePayment })))

type Phase = { s: 'creating' } | { s: 'ready' } | { s: 'paying' } | { s: 'auth' } | { s: 'processing' } | { s: 'failed'; message: string; retryable: boolean } | { s: 'error'; message: string }

export function Checkout({ productIds, fromCart, orderId }: { productIds?: string[]; fromCart?: boolean; orderId?: string }) {
  const config = useCommerceConfig()
  const [mode, setMode] = useState<'simulation' | 'stripe_sandbox' | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const [payment, setPayment] = useState<PaymentSession | null>(null)
  const [phase, setPhase] = useState<Phase>({ s: 'creating' })
  const [scenario, setScenario] = useState('success')
  const key = useRef(idempotencyKey())
  const live = useRef(true)
  useEffect(() => () => { live.current = false }, [])

  useEffect(() => { if (config && !mode) setMode(config.mode === 'stripe_sandbox' ? 'stripe_sandbox' : 'simulation') }, [config, mode])

  const create = useCallback(async (m: 'simulation' | 'stripe_sandbox') => {
    setPhase({ s: 'creating' })
    try {
      const r = orderId && !order ? await paymentFor(orderId) : await startCheckout({ productIds, fromCart, idempotencyKey: key.current, mode: m })
      if (!live.current) return
      setOrder(r.order); setPayment(r.payment)
      if (r.order.status === 'paid') { navigate({ name: 'order', orderId: r.order.id }); return }
      setPhase(r.order.status === 'requires_action' ? { s: 'auth' } : r.order.status === 'processing' ? { s: 'processing' } : { s: 'ready' })
    } catch (e) {
      const err = e as ApiError
      if (err.code === 'already_owned') setPhase({ s: 'error', message: 'You already own this book. It is in your purchases.' })
      else setPhase({ s: 'error', message: err.message })
    }
  }, [productIds, fromCart, orderId, order])

  useEffect(() => { if (mode) create(mode) }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Follows the order on the service until it settles. */
  const follow = useCallback(async (o: Order) => {
    setOrder(o)
    if (o.status === 'paid') { loadCart().catch(() => {}); navigate({ name: 'order', orderId: o.id }); return }
    if (o.status === 'requires_action') { setPhase({ s: 'auth' }); return }
    if (o.status === 'processing' || o.status === 'awaiting_payment') {
      setPhase({ s: 'processing' })
      for (let i = 0; i < 40 && live.current; i++) {
        await new Promise(r => setTimeout(r, 1500))
        const next = await (payment?.provider === 'stripe' ? verifyOrder(o.id) : getOrder(o.id)).catch(() => null)
        if (!next) continue
        if (next.status !== 'processing' && next.status !== 'awaiting_payment') return follow(next)
      }
      return
    }
    const message = o.failure?.message ?? (o.status === 'cancelled' ? 'The payment was cancelled. Nothing was charged.' : o.status === 'expired' ? 'The payment session expired. Nothing was charged.' : 'The payment did not go through.')
    setPhase({ s: 'failed', message, retryable: true })
  }, [payment])

  const paySimulated = async () => {
    if (!order) return
    setPhase({ s: 'paying' })
    try { await follow(await simulate(order.id, scenario)) } catch (e) {
      const err = e as ApiError
      // A network failure leaves the order untouched: nothing was charged and it can be retried.
      setPhase({ s: 'failed', message: err.offline || err.status === 503 ? 'The connection to the payment service failed. Nothing was charged; you can try again.' : err.message, retryable: true })
    }
  }

  const retry = () => {
    // A failed attempt is finished; a new attempt gets a new order.
    if (order && (order.status === 'payment_failed' || order.status === 'cancelled' || order.status === 'expired')) { key.current = idempotencyKey(); setOrder(null); create(mode ?? 'simulation') }
    else setPhase({ s: 'ready' })
  }

  const cancel = async () => {
    if (order && (order.status === 'awaiting_payment' || order.status === 'requires_action')) await cancelOrder(order.id).catch(() => {})
    back()
  }

  const items = order?.items ?? []
  const first = items[0]?.product

  return (
    <div className="checkout">
      <header className="store-head">
        <button className="link-btn store-back" onClick={cancel}><IconBack width={14} height={14} /> Back</button>
        <div className="spacer" />
        {config && <EnvBadge mode={mode ?? config.mode} />}
      </header>
      <div className="lib-scroll checkout-scroll">
        <div className="checkout-grid">
          <section className="checkout-summary" aria-label="Order summary">
            <div className="eyebrow">Your order</div>
            {first && (
              <div className="checkout-lead">
                <RemoteCover url={first.coverUrl} title={first.title} author={first.authors.join(', ')} />
                <div>
                  <h1>{first.title}</h1>
                  <div className="by">{first.authors.join(', ')}</div>
                  <div className="faint">{first.edition} · {first.format.toUpperCase()} · DRM-free{first.language ? ` · ${first.language.toUpperCase()}` : ''}</div>
                  {first.description && <p>{first.description.length > 240 ? first.description.slice(0, first.description.lastIndexOf(' ', 240)) + '…' : first.description}</p>}
                  {!first.readable && <p className="store-note">Simulation product: no file will be delivered.</p>}
                </div>
              </div>
            )}
            {items.length > 1 && <ul className="checkout-items">{items.map(i => <li key={i.productId}><span>{i.title}</span><span>{money(i.unitMinor, order!.currency)}</span></li>)}</ul>}
            {order && (
              <dl className="checkout-totals">
                <div><dt>Subtotal</dt><dd>{money(order.subtotalMinor, order.currency)}</dd></div>
                {order.taxMinor > 0 && <div><dt>{order.taxLabel}</dt><dd>{money(order.taxMinor, order.currency)}</dd></div>}
                <div className="total"><dt>Total</dt><dd>{money(order.totalMinor, order.currency)}</dd></div>
              </dl>
            )}
            {order && <p className="faint">Order {order.reference} · prices in {order.currency}, set by the Solaced service.</p>}
          </section>

          <section className="checkout-pay" aria-label="Payment" aria-live="polite">
            <h2>Payment</h2>
            {config && config.testing && config.modes.length > 1 && (
              <div className="segmented-text" role="radiogroup" aria-label="Payment environment">
                {config.modes.map(m => <button key={m.id} role="radio" aria-checked={mode === m.id} aria-pressed={mode === m.id} disabled={!m.ready} title={m.ready ? '' : m.problem ?? ''}
                  onClick={() => { if (mode !== m.id) { key.current = idempotencyKey(); setOrder(null); setMode(m.id) } }}>{m.label}</button>)}
              </div>
            )}
            {phase.s === 'creating' && <div className="checkout-wait" aria-busy="true">Preparing your order…</div>}
            {phase.s === 'error' && <div className="checkout-fail"><p>{phase.message}</p><button className="btn" onClick={back}>Back</button></div>}
            {order && payment?.provider === 'simulation' && (phase.s === 'ready' || phase.s === 'paying') && (
              <SimulationPanel config={config ?? null} order={order} scenario={scenario} setScenario={setScenario} busy={phase.s === 'paying'} onPay={paySimulated} />
            )}
            {order && payment?.provider === 'stripe' && (phase.s === 'ready' || phase.s === 'paying') && (
              <Suspense fallback={<div className="checkout-wait" aria-busy="true">Loading Stripe’s secure payment form…</div>}>
                <StripePayment session={payment} order={order} dark={document.documentElement.dataset.ui === 'dark'}
                  onSubmitted={() => verifyOrder(order.id).then(follow, () => follow(order))}
                  onError={m => setPhase({ s: 'failed', message: m, retryable: true })} />
              </Suspense>
            )}
            {phase.s === 'auth' && order && (
              <div className="checkout-auth">
                <h3>Confirm this payment</h3>
                <p>The card issuer asks for an extra confirmation (3-D Secure). In local simulation this stands in for your bank’s confirmation screen.</p>
                <div className="buy-actions">
                  <button className="btn primary" onClick={async () => { setPhase({ s: 'paying' }); try { await follow(await authenticate(order.id, true)) } catch (e) { setPhase({ s: 'failed', message: (e as Error).message, retryable: true }) } }}>Confirm</button>
                  <button className="btn" onClick={async () => { try { await follow(await authenticate(order.id, false)) } catch (e) { setPhase({ s: 'failed', message: (e as Error).message, retryable: true }) } }}>Decline</button>
                </div>
              </div>
            )}
            {phase.s === 'processing' && <div className="checkout-wait" aria-busy="true"><span className="spinner" />The payment is being processed. This page updates by itself.</div>}
            {phase.s === 'failed' && (
              <div className="checkout-fail" role="alert">
                <p>{phase.message}</p>
                {phase.retryable && <button className="btn primary" onClick={retry}>Try again</button>}
              </div>
            )}
            <p className="checkout-fine">{mode === 'stripe_sandbox' ? 'Stripe test mode: no real card is charged. Card details go directly to Stripe and never reach Solaced.' : 'Local simulation: no card details are requested and no money is moved.'} Your book is unlocked only after the Solaced service has verified the payment.</p>
          </section>
        </div>
      </div>
    </div>
  )
}

function back() {
  const p = useStore.getState().previousView
  navigate(p && p.name !== 'checkout' && p.name !== 'order' && p.name !== 'reader' ? p : { name: 'store' })
}

function SimulationPanel({ config, order, scenario, setScenario, busy, onPay }: { config: CommerceConfig | null; order: Order; scenario: string; setScenario: (s: string) => void; busy: boolean; onPay: () => void }) {
  return (
    <div className="sim-panel">
      <div className="sim-card" aria-hidden="true">
        <span>Simulated payment</span>
        <strong>No card needed</strong>
      </div>
      {config?.testing && (
        <label className="sim-scenario">
          <span>Outcome to simulate <small>(developer)</small></span>
          <select className="select" value={scenario} onChange={e => setScenario(e.target.value)} aria-label="Outcome to simulate">
            {config.scenarios.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
      )}
      <button className="btn primary pay-btn" onClick={onPay} disabled={busy}>{busy ? 'Paying…' : `Pay ${money(order.totalMinor, order.currency)}`}</button>
    </div>
  )
}
