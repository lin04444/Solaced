// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { key, sleep, startService } from './helpers.js'

let s: Awaited<ReturnType<typeof startService>>
let token: string, other: string
beforeAll(async () => {
  s = await startService({ TAX_RATE_PERCENT: '8.1', TAX_LABEL: 'VAT' })
  token = (await s.register('buyer@example.test')).token
  other = (await s.register('other@example.test')).token
})
afterAll(async () => { await s.close() })

const PRODUCT = 'sol-lantern-archive'
const checkout = (productIds: string[], idem = key(), t = token) => s.call('/api/checkout', { body: { productIds, idempotencyKey: idem }, token: t })
async function settle(id: string, t = token) {
  for (let i = 0; i < 50; i++) {
    const o = (await s.call(`/api/orders/${id}`, { token: t })).body
    if (o.status !== 'processing' && !(o.status === 'paid' && o.fulfilment?.status === 'pending')) return o
    await sleep(40)
  }
  return (await s.call(`/api/orders/${id}`, { token: t })).body
}
async function freshProduct() {
  const r = await s.call('/api/admin/products', { body: { title: 'Scenario book ' + key(), priceMinor: 300 }, token })
  return r.body.id as string
}

describe('commerce (local simulation)', () => {
  it('reports simulation mode with real payments off', async () => {
    const c = (await s.call('/api/commerce/config')).body
    expect(c.mode).toBe('simulation')
    expect(c.realPayments).toBe(false)
    expect(c.modes.find((m: { id: string }) => m.id === 'stripe_sandbox').ready).toBe(false)
  })

  it('prices on the server, with tax, and ignores client prices', async () => {
    const r = await s.call('/api/checkout', { body: { productIds: [PRODUCT], idempotencyKey: key(), totalMinor: 1 }, token })
    expect(r.status).toBe(201)
    expect(r.body.order.subtotalMinor).toBe(500)
    expect(r.body.order.taxMinor).toBe(41)
    expect(r.body.order.totalMinor).toBe(541)
    expect(r.body.payment.provider).toBe('simulation')
  })

  it('is idempotent: the same key returns the same order', async () => {
    const k = key()
    const a = await checkout([PRODUCT], k), b = await checkout([PRODUCT], k)
    expect(b.body.replayed).toBe(true)
    expect(b.body.order.id).toBe(a.body.order.id)
  })

  it('does not unlock anything until the service confirms payment', async () => {
    const r = await checkout([PRODUCT])
    expect((await s.call('/api/entitlements', { token })).body).toEqual([])
    expect(r.body.order.status).toBe('awaiting_payment')
  })

  it('success: paid, delivered, entitlement, single-use EPUB download, in the account library', async () => {
    const o = (await checkout([PRODUCT])).body.order
    const paid = (await s.call(`/api/orders/${o.id}/simulate`, { body: { scenario: 'success' }, token })).body
    expect(paid.status).toBe('paid')
    const done = await settle(o.id)
    expect(done.fulfilment.status).toBe('fulfilled')
    const ents = (await s.call('/api/entitlements', { token })).body
    expect(ents.map((e: { productId: string }) => e.productId)).toContain(PRODUCT)
    const link = (await s.call(`/api/entitlements/${ents[0].id}/download`, { method: 'POST', token })).body
    const file = await fetch(s.base + link.path)
    expect(file.headers.get('content-type')).toContain('application/epub+zip')
    const bytes = Buffer.from(await file.arrayBuffer())
    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    expect(bytes.subarray(30, 38).toString()).toBe('mimetype')
    expect((await fetch(s.base + link.path)).status).toBe(410)
    const lib = (await s.call('/api/me/library', { token })).body
    expect(lib.some((i: { bookKey: string; source: string }) => i.bookKey === `product:${PRODUCT}` && i.source === 'purchase')).toBe(true)
    expect((await checkout([PRODUCT])).status).toBe(409)
  })

  it('keeps purchases private to their account', async () => {
    const mine = (await s.call('/api/orders', { token })).body
    expect(mine.length).toBeGreaterThan(0)
    expect((await s.call(`/api/orders/${mine[0].id}`, { token: other })).status).toBe(404)
    expect((await s.call('/api/orders', { token: other })).body).toEqual([])
    expect((await s.call('/api/entitlements', { token: other })).body).toEqual([])
    const ent = (await s.call('/api/entitlements', { token })).body[0]
    expect((await s.call(`/api/entitlements/${ent.id}/download`, { method: 'POST', token: other })).status).toBe(404)
    expect((await s.call(`/api/orders/${mine[0].id}/refund`, { body: {}, token: other })).status).toBe(404)
  })

  for (const [scenario, code] of [['declined', 'card_declined'], ['insufficient_funds', 'insufficient_funds'], ['expired_card', 'expired_card']] as const) {
    it(`${scenario}: failed with a reason, nothing granted`, async () => {
      const p = await freshProduct()
      const o = (await checkout([p])).body.order
      const r = (await s.call(`/api/orders/${o.id}/simulate`, { body: { scenario }, token })).body
      expect(r.status).toBe('payment_failed')
      expect(JSON.stringify(r.failure)).toContain(code.split('_')[0])
      expect(r.entitlements).toEqual([])
    })
  }

  it('authentication required: needs confirmation, then pays', async () => {
    const o = (await checkout([await freshProduct()])).body.order
    expect((await s.call(`/api/orders/${o.id}/simulate`, { body: { scenario: 'authentication_required' }, token })).body.status).toBe('requires_action')
    expect((await s.call(`/api/orders/${o.id}/authenticate`, { body: { approve: true }, token })).body.status).toBe('paid')
  })

  it('cancelled and network failure', async () => {
    const a = (await checkout([await freshProduct()])).body.order
    expect((await s.call(`/api/orders/${a.id}/simulate`, { body: { scenario: 'cancelled' }, token })).body.status).toBe('cancelled')
    const b = (await checkout([await freshProduct()])).body.order
    const nf = await s.call(`/api/orders/${b.id}/simulate`, { body: { scenario: 'network_failure' }, token })
    expect(nf.status).toBe(503)
    expect((await s.call(`/api/orders/${b.id}`, { token })).body.status).toBe('awaiting_payment')
  })

  it('delayed payment and fulfilment failure with retry', async () => {
    const o = (await checkout([await freshProduct()])).body.order
    expect((await s.call(`/api/orders/${o.id}/simulate`, { body: { scenario: 'processing' }, token })).body.status).toBe('processing')
    const f = (await checkout([await freshProduct()])).body.order
    await s.call(`/api/orders/${f.id}/simulate`, { body: { scenario: 'fulfilment_failure' }, token })
    const failed = await settle(f.id)
    expect(failed.status).toBe('paid')
    expect(failed.fulfilment.status).toBe('failed')
    await s.call(`/api/orders/${f.id}/retry-fulfilment`, { method: 'POST', token })
    expect((await settle(f.id)).fulfilment.status).toBe('fulfilled')
  })

  it('duplicate webhook is applied once', async () => {
    const o = (await checkout([await freshProduct()])).body.order
    await s.call(`/api/orders/${o.id}/simulate`, { body: { scenario: 'duplicate_webhook' }, token })
    const ev = (await s.call('/api/admin/events', { token })).body.filter((e: { orderId: string }) => e.orderId === o.id)
    expect(ev.some((e: { duplicates: number }) => e.duplicates >= 1)).toBe(true)
    expect(s.app.db.get<{ n: number }>('SELECT COUNT(*) n FROM entitlements WHERE order_id = ?', o.id)!.n).toBeLessThanOrEqual(1)
  })

  it('refund revokes the entitlement; simulated money is reported separately', async () => {
    const p = await freshProduct()
    const o = (await checkout([p])).body.order
    await s.call(`/api/orders/${o.id}/simulate`, { body: { scenario: 'success' }, token })
    await settle(o.id)
    const r = (await s.call(`/api/orders/${o.id}/refund`, { body: {}, token })).body
    expect(r.status).toBe('refunded')
    expect((await s.call('/api/entitlements', { token })).body.some((e: { productId: string }) => e.productId === p)).toBe(false)
    const fin = (await s.call('/api/admin/finance', { token })).body
    expect(fin.simulated).toBe(true)
    expect(fin.totals[0].refunds).toBeGreaterThan(0)
    // Simulated purchases never count as real activity.
    const act = s.app.db.all<{ environment: string }>(`SELECT DISTINCT environment FROM activity_daily WHERE signal = 'purchase'`)
    expect(act.every(a => a.environment !== 'production')).toBe(true)
  })

  it('refuses purchase signals from clients', async () => {
    expect((await s.call('/api/events', { body: { bookKey: 'isbn:9780000000001', signal: 'purchase' }, token })).status).toBe(400)
  })
})
