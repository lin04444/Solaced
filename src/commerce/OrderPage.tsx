// The order confirmation: shown once the service has verified the payment.
// While delivery is still pending it says so, and updates by itself.
import { useEffect, useState } from 'react'
import { navigate, useStore } from '../lib/store'
import { RemoteCover } from '../discover/RemoteCover'
import type { Order } from '../account/types'
import { getOrder, listEntitlements, retryFulfilment, verifyOrder } from './api'
import { deliver, deliveredBook, useFulfilment } from '../shop/commerce/fulfillment'
import { EnvBadge, money, orderStatusText } from './ui'
import { reportError } from '../lib/store'

export function OrderPage({ orderId, returned }: { orderId: string; returned?: boolean }) {
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState<string | null>(null)
  const jobs = useFulfilment(s => s.jobs)
  useStore(s => s.books)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const tick = async (n: number) => {
      try {
        // After a redirect back from Stripe the service checks the session itself.
        const o = returned && n === 0 ? await verifyOrder(orderId) : await getOrder(orderId)
        if (!live) return
        setOrder(o)
        const settled = (o.status === 'paid' && o.fulfilment?.status !== 'pending') || ['payment_failed', 'cancelled', 'expired', 'refunded'].includes(o.status)
        if (!settled && n < 60) timer = setTimeout(() => tick(n + 1), n < 10 ? 1000 : 3000)
      } catch (e) { if (live) setError((e as Error).message) }
    }
    tick(0)
    return () => { live = false; clearTimeout(timer) }
  }, [orderId, returned])

  if (error) return <Shell><div className="checkout-fail"><p>{error}</p></div></Shell>
  if (!order) return <Shell><div className="checkout-wait" aria-busy="true">Checking your order…</div></Shell>

  const item = order.items[0]
  const p = item?.product
  const paid = order.status === 'paid'
  const delivered = order.fulfilment?.status === 'fulfilled'
  const book = p ? deliveredBook(p.id) : undefined
  const job = p ? jobs[p.id] : undefined

  const startReading = async () => {
    if (book) { navigate({ name: 'reader', bookId: book.id, experience: useStore.getState().settings.defaultExperience }); return }
    const ent = (await listEntitlements()).find(e => e.orderId === order.id && e.readable)
    if (ent) await deliver(ent, { openWhenDone: true }).catch(e => reportError(e, 'The book could not be delivered'))
  }

  return (
    <Shell>
      <div className={`order-done ${paid ? 'ok' : ''}`}>
        {p && <div className="order-cover"><RemoteCover url={p.coverUrl} title={p.title} author={p.authors.join(', ')} /></div>}
        <div className="order-text">
          <div className="eyebrow">{orderStatusText(order)} <EnvBadge mode={order.paymentMode} label={order.modeLabel} /></div>
          {paid && delivered && <h1>Thank you. {p?.title} is yours.</h1>}
          {paid && order.fulfilment?.status === 'pending' && <h1>Payment received. Delivery is on its way.</h1>}
          {paid && order.fulfilment?.status === 'failed' && <h1>Payment received, but delivery did not complete.</h1>}
          {!paid && <h1>{order.status === 'refunded' ? 'This order was refunded.' : 'This order is not paid.'}</h1>}
          <p className="order-ref">Order {order.reference} · {money(order.totalMinor, order.currency)}{order.simulated ? ' · test purchase, no real money' : ''}</p>
          {paid && delivered && p?.readable && <p>It is in your library{book ? '' : ' and downloads when you open it'}. Your purchase history lists it under your account.</p>}
          {paid && delivered && p && !p.readable && <p>This is a simulation product: the purchase is recorded, but there is no licensed file to deliver.</p>}
          {paid && order.fulfilment?.status === 'pending' && <p>The distributor has not confirmed delivery yet. This page updates by itself; you can also leave and find the book in your purchases later.</p>}
          {paid && order.fulfilment?.status === 'failed' && <p>{order.fulfilment.lastError ?? 'The distributor reported a problem.'} Your payment is safe and the book stays reserved for you.</p>}
          {order.failure && !paid && <p>{order.failure.message}</p>}
          <div className="buy-actions">
            {paid && delivered && p?.readable && <button className="btn primary" onClick={startReading} disabled={job?.step === 'downloading' || job?.step === 'importing'}>{job?.step === 'downloading' ? 'Downloading…' : job?.step === 'importing' ? 'Adding to your library…' : 'Start reading'}</button>}
            {paid && order.fulfilment?.status === 'failed' && <button className="btn primary" onClick={async () => setOrder(await retryFulfilment(order.id))}>Try delivery again</button>}
            <button className="btn" onClick={() => navigate({ name: 'library' })}>View library</button>
            <button className="btn" onClick={() => navigate({ name: 'store' })}>Continue exploring</button>
          </div>
          {job?.step === 'failed' && <p className="auth-error">{job.error}</p>}
        </div>
      </div>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="checkout"><div className="lib-scroll checkout-scroll">{children}</div></div>
}
