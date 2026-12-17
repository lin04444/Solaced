// @vitest-environment node
// Stripe sandbox mode without network access: a stand-in for the Stripe API
// client, and Stripe's own library to sign and verify webhooks.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Stripe from 'stripe'
import { key, sleep, startService } from './helpers.js'
import { readConfig } from '../../server/src/config.js'

const WHSEC = 'whsec_test_solaced_secret'
const real = new Stripe('sk_test_offline')
const sessions = new Map<string, { id: string; status: string; payment_status: string; client_secret: string; payment_intent: string | null; metadata: Record<string, string> }>()
const created: unknown[] = []
const fake = {
  checkout: { sessions: {
    create: async (p: { metadata: Record<string, string> }, opts: { idempotencyKey: string }) => {
      created.push({ p, opts })
      const id = 'cs_test_' + sessions.size
      const s = { id, status: 'open', payment_status: 'unpaid', client_secret: `${id}_secret_x`, payment_intent: null, metadata: p.metadata }
      sessions.set(id, s)
      return s
    },
    retrieve: async (id: string) => sessions.get(id)!,
  } },
  refunds: { create: async () => ({ id: 're_test_1' }) },
  webhooks: real.webhooks,
}

let s: Awaited<ReturnType<typeof startService>>
let token: string
beforeAll(async () => {
  s = await startService({ PAYMENT_MODE: 'stripe_sandbox', STRIPE_SECRET_KEY: 'sk_test_offline', STRIPE_PUBLISHABLE_KEY: 'pk_test_offline', STRIPE_WEBHOOK_SECRET: WHSEC }, { stripe: fake as never })
  token = (await s.register('card@example.test')).token
})
afterAll(async () => { await s.close() })

function webhook(event: object, secret = WHSEC) {
  const payload = JSON.stringify(event)
  const header = real.webhooks.generateTestHeaderString({ payload, secret })
  return s.call('/api/webhooks/stripe', { raw: payload, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header } })
}
const completed = (id: string, sessionId: string, orderId: string) => ({
  id, object: 'event', type: 'checkout.session.completed', api_version: '2026-11-18', created: Math.floor(Date.now() / 1000),
  data: { object: { id: sessionId, object: 'checkout.session', payment_status: 'paid', status: 'complete', payment_intent: 'pi_test_1', client_reference_id: orderId, metadata: { order_id: orderId } } },
})

describe('Stripe sandbox', () => {
  it('refuses live keys outright', () => {
    expect(() => readConfig({ SOLACED_ENV: 'test', STRIPE_SECRET_KEY: 'sk_live_abc' })).toThrow(/test-mode/)
    expect(() => readConfig({ SOLACED_ENV: 'test', STRIPE_PUBLISHABLE_KEY: 'pk_live_abc' })).toThrow(/test-mode/)
  })

  it('creates an Elements checkout session priced by the service; the secret key never reaches the client', async () => {
    const r = await s.call('/api/checkout', { body: { productIds: ['sol-quiet-rooms'], idempotencyKey: key() }, token })
    expect(r.status).toBe(201)
    expect(r.body.payment).toMatchObject({ provider: 'stripe', publishableKey: 'pk_test_offline' })
    expect(r.text).not.toContain('sk_test')
    const call = created.at(-1) as { p: { ui_mode: string; line_items: { price_data: { unit_amount: number } }[] }; opts: { idempotencyKey: string } }
    expect(call.p.ui_mode).toBe('elements')
    expect(call.p.line_items[0].price_data.unit_amount).toBe(200)
    expect(call.opts.idempotencyKey).toContain(r.body.order.id)
    // The client saying "paid" changes nothing.
    expect((await s.call(`/api/orders/${r.body.order.id}/simulate`, { body: { scenario: 'success' }, token })).status).toBeGreaterThanOrEqual(400)
    expect((await s.call(`/api/orders/${r.body.order.id}/verify`, { method: 'POST', token })).body.status).toBe('awaiting_payment')
  })

  it('rejects unsigned or wrongly signed webhooks', async () => {
    const o = (await s.call('/api/orders', { token })).body[0]
    const ev = completed('evt_bad', 'cs_test_0', o.id)
    expect((await s.call('/api/webhooks/stripe', { raw: JSON.stringify(ev), headers: { 'Content-Type': 'application/json' } })).status).toBe(400)
    expect((await webhook(ev, 'whsec_wrong')).status).toBe(400)
    expect((await s.call(`/api/orders/${o.id}`, { token })).body.status).toBe('awaiting_payment')
  })

  it('a verified webhook pays the order once, even when delivered twice', async () => {
    const o = (await s.call('/api/orders', { token })).body[0]
    const ev = completed('evt_ok_1', 'cs_test_0', o.id)
    const first = await webhook(ev)
    expect(first.body).toMatchObject({ received: true, duplicate: false })
    const second = await webhook(ev)
    expect(second.body.duplicate).toBe(true)
    await sleep(60)
    const after = (await s.call(`/api/orders/${o.id}`, { token })).body
    expect(after.status).toBe('paid')
    expect(s.app.db.get<{ n: number }>('SELECT COUNT(*) n FROM entitlements WHERE order_id = ?', o.id)!.n).toBe(1)
  })

  it('verification by session status works without webhooks', async () => {
    const r = await s.call('/api/checkout', { body: { productIds: ['sol-lantern-archive'], idempotencyKey: key() }, token })
    const sid = [...sessions.keys()].at(-1)!
    Object.assign(sessions.get(sid)!, { status: 'complete', payment_status: 'paid', payment_intent: { id: 'pi_test_2', status: 'succeeded' } })
    expect((await s.call(`/api/orders/${r.body.order.id}/verify`, { method: 'POST', token })).body.status).toBe('paid')
  })

  it('production mode never takes money', async () => {
    const p = await startService({ PAYMENT_MODE: 'production' })
    const t = (await p.register('prod@example.test')).token
    const r = await p.call('/api/checkout', { body: { productIds: ['sol-quiet-rooms'], idempotencyKey: key() }, token: t })
    expect(r.status).toBe(503)
    await p.close()
  })
})
