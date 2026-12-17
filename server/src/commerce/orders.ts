// Carts, checkout, the order state machine, fulfilment, entitlements and refunds.
//
// Rules this module enforces:
//  - Prices come from the products table on the server, never from the client.
//  - A book is unlocked only after the server has seen the payment succeed
//    (a provider status check or a verified webhook), never because the app says so.
//  - Checkout is idempotent per (account, idempotency key); payment events are
//    idempotent per event id; entitlements are unique per (account, product, order).
import crypto from 'node:crypto'
import { HttpError, bad, file, reply, type Req, type Router } from '../http.js'
import { requireAdmin, requireUser, type User } from '../auth.js'
import { newId, randomToken, sha256, type Ctx } from '../context.js'
import { testingAllowed } from '../config.js'
import { bool, obj, oneOf, str } from '../validate.js'
import { catalogueProduct, getProduct, productFile, publicProduct, type Product } from './products.js'
import { DECLINES, SCENARIOS, modeLabel, type PaymentProvider, type Providers, type ScenarioId, type VerifiedEvent } from './payments.js'
import { recordSignal } from '../popularity/signals.js'

export type OrderStatus = 'awaiting_payment' | 'requires_action' | 'processing' | 'paid' | 'payment_failed' | 'cancelled' | 'expired' | 'refunded'
const OPEN: OrderStatus[] = ['awaiting_payment', 'requires_action', 'processing']

export interface OrderRow {
  id: string; reference: string; user_id: string; idempotency_key: string; status: OrderStatus; payment_mode: string; currency: string
  subtotal_minor: number; tax_minor: number; total_minor: number; tax_label: string; provider_ref: string | null; failure_code: string | null
  failure_message: string | null; scenario: string | null; resolve_at: number | null; simulated: number; created_at: number; updated_at: number; paid_at: number | null
}

export interface Commerce {
  providers: Providers
  fetcher: typeof fetch
}

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newReference = () => 'SOL-' + Array.from(crypto.randomBytes(8), b => REF_ALPHABET[b % REF_ALPHABET.length]).join('')

function providerFor(c: Commerce, mode: string): PaymentProvider {
  return mode === 'stripe_sandbox' ? c.providers.stripe : mode === 'simulation' ? c.providers.simulation : c.providers.production
}

// ---------------- events ----------------

/** Records an event once. Returns false for a duplicate delivery (which is counted and ignored). */
function recordEvent(ctx: Ctx, e: { id: string; orderId: string | null; provider: string; type: string; summary?: string }): boolean {
  const res = ctx.db.run('INSERT OR IGNORE INTO payment_events (event_id, order_id, provider, type, summary, received_at) VALUES (?, ?, ?, ?, ?, ?)',
    e.id, e.orderId, e.provider, e.type, (e.summary ?? '').slice(0, 400), ctx.now())
  if (Number(res.changes) === 0) {
    ctx.db.run('UPDATE payment_events SET duplicate_count = duplicate_count + 1 WHERE event_id = ?', e.id)
    return false
  }
  return true
}
const logEvent = (ctx: Ctx, orderId: string, provider: string, type: string, summary = '') =>
  recordEvent(ctx, { id: `log_${crypto.randomBytes(9).toString('base64url')}`, orderId, provider, type, summary })

// ---------------- reading orders ----------------

function orderFor(ctx: Ctx, id: string, userId?: string): OrderRow {
  const o = userId ? ctx.db.get<OrderRow>('SELECT * FROM orders WHERE id = ? AND user_id = ?', id, userId) : ctx.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', id)
  // Another account's order looks exactly like one that does not exist.
  if (!o) throw new HttpError(404, 'order_not_found', 'Order not found')
  return o
}

export function orderView(ctx: Ctx, o: OrderRow, opts: { admin?: boolean } = {}) {
  const items = ctx.db.all<{ product_id: string; title: string; unit_minor: number }>('SELECT * FROM order_items WHERE order_id = ?', o.id)
  const products = new Map(items.map(i => [i.product_id, ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', i.product_id)]))
  const f = ctx.db.get<{ status: string; attempts: number; last_error: string | null; distributor: string; updated_at: number }>('SELECT * FROM fulfilments WHERE order_id = ?', o.id)
  const ents = ctx.db.all<{ id: string; product_id: string; status: string; readable: number; granted_at: number }>('SELECT * FROM entitlements WHERE order_id = ?', o.id)
  const refunds = ctx.db.all<{ id: string; amount_minor: number; status: string; created_at: number; reason: string }>('SELECT * FROM refunds WHERE order_id = ? ORDER BY created_at', o.id)
  return {
    id: o.id, reference: o.reference, status: o.status, paymentMode: o.payment_mode,
    modeLabel: o.payment_mode === 'stripe_sandbox' ? 'Stripe Sandbox' : o.payment_mode === 'simulation' ? 'Local Simulation' : 'Production Disabled',
    currency: o.currency, subtotalMinor: o.subtotal_minor, taxMinor: o.tax_minor, taxLabel: o.tax_label, totalMinor: o.total_minor,
    items: items.map(i => ({ productId: i.product_id, title: i.title, unitMinor: i.unit_minor, product: products.get(i.product_id) ? publicProduct(products.get(i.product_id)!) : null })),
    fulfilment: f ? { status: f.status, attempts: f.attempts, lastError: f.last_error, distributor: f.distributor, updatedAt: f.updated_at } : null,
    entitlements: ents.map(e => ({ id: e.id, productId: e.product_id, status: e.status, readable: !!e.readable, grantedAt: e.granted_at })),
    refunds: refunds.map(r => ({ id: r.id, amountMinor: r.amount_minor, status: r.status, createdAt: r.created_at, reason: r.reason })),
    failure: o.failure_code ? { code: o.failure_code, message: o.failure_message ?? '' } : null,
    scenario: testingAllowed(ctx.config) ? o.scenario : null,
    resolveAt: o.resolve_at, simulated: !!o.simulated,
    createdAt: o.created_at, updatedAt: o.updated_at, paidAt: o.paid_at,
    ...(opts.admin ? { userId: o.user_id, providerRef: o.provider_ref } : {}),
  }
}

// ---------------- state transitions ----------------

function setStatus(ctx: Ctx, o: OrderRow, status: OrderStatus, extra: Partial<Pick<OrderRow, 'failure_code' | 'failure_message' | 'resolve_at' | 'paid_at' | 'provider_ref'>> = {}) {
  ctx.db.run(`UPDATE orders SET status = ?, failure_code = ?, failure_message = ?, resolve_at = ?, paid_at = COALESCE(?, paid_at), provider_ref = COALESCE(?, provider_ref), updated_at = ? WHERE id = ?`,
    status, extra.failure_code ?? null, extra.failure_message ?? null, extra.resolve_at ?? null, extra.paid_at ?? null, extra.provider_ref ?? null, ctx.now(), o.id)
  logEvent(ctx, o.id, o.payment_mode, `order.${status}`, extra.failure_code ?? '')
}

/** Applies a verified payment outcome. Safe to call any number of times. */
export function applyOutcome(ctx: Ctx, c: Commerce, orderId: string, ev: Pick<VerifiedEvent, 'outcome' | 'code' | 'message' | 'reference'>) {
  ctx.db.tx(() => {
    const o = orderFor(ctx, orderId)
    switch (ev.outcome) {
      case 'paid':
        if (o.status === 'paid' || o.status === 'refunded') return
        if (o.status === 'cancelled' || o.status === 'expired') { logEvent(ctx, o.id, o.payment_mode, 'payment.after_close', 'Paid after the order was closed; needs a refund'); }
        setStatus(ctx, o, 'paid', { paid_at: ctx.now() })
        ctx.db.run(`INSERT OR IGNORE INTO fulfilments (order_id, status, distributor, updated_at) VALUES (?, 'pending', 'mock', ?)`, o.id, ctx.now())
        // Cart entries for bought books are done with.
        ctx.db.run('DELETE FROM cart_items WHERE user_id = ? AND product_id IN (SELECT product_id FROM order_items WHERE order_id = ?)', o.user_id, o.id)
        break
      case 'failed':
        if (!OPEN.includes(o.status)) return
        setStatus(ctx, o, 'payment_failed', { failure_code: ev.code ?? 'payment_failed', failure_message: ev.message ?? 'The payment failed.' })
        break
      case 'expired':
        if (!OPEN.includes(o.status)) return
        setStatus(ctx, o, 'expired')
        break
      case 'processing':
        if (o.status === 'awaiting_payment' || o.status === 'requires_action') setStatus(ctx, o, 'processing', { resolve_at: o.resolve_at })
        break
      case 'refunded':
        if (o.status !== 'paid') return
        revoke(ctx, o, 'Refunded by the payment provider')
        break
    }
  })
  scheduleFulfilment(ctx, c, orderId)
}

function revoke(ctx: Ctx, o: OrderRow, reason: string) {
  ctx.db.run(`UPDATE orders SET status = 'refunded', updated_at = ? WHERE id = ?`, ctx.now(), o.id)
  ctx.db.run(`UPDATE entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND status = 'active'`, ctx.now(), o.id)
  ctx.db.run(`DELETE FROM library_items WHERE user_id = ? AND source = 'purchase' AND book_key IN (SELECT 'product:' || product_id FROM order_items WHERE order_id = ?)
    AND NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = ? AND e.status = 'active' AND 'product:' || e.product_id = library_items.book_key)`, o.user_id, o.id, o.user_id)
  logEvent(ctx, o.id, o.payment_mode, 'order.refunded', reason)
}

// ---------------- fulfilment (mock distributor) ----------------

const timers = new Map<string, NodeJS.Timeout>()

function scheduleFulfilment(ctx: Ctx, c: Commerce, orderId: string) {
  const f = ctx.db.get<{ status: string }>('SELECT status FROM fulfilments WHERE order_id = ?', orderId)
  if (!f || f.status !== 'pending' || timers.has(orderId)) return
  const latency = ctx.db.get<{ latency_ms: number }>('SELECT latency_ms FROM mock_distributor WHERE id = 1')?.latency_ms ?? 0
  const t = setTimeout(() => { timers.delete(orderId); try { fulfil(ctx, c, orderId) } catch (e) { ctx.log(`fulfilment ${orderId}: ${e}`) } }, ctx.config.env === 'test' ? 5 : latency)
  t.unref?.()
  timers.set(orderId, t)
}

/** One delivery attempt. Grants entitlements on success. */
export function fulfil(ctx: Ctx, _c: Commerce, orderId: string) {
  ctx.db.tx(() => {
    const o = orderFor(ctx, orderId)
    const f = ctx.db.get<{ status: string; attempts: number }>('SELECT * FROM fulfilments WHERE order_id = ?', orderId)
    if (!f || f.status === 'fulfilled' || o.status !== 'paid') return
    const mock = ctx.db.get<{ available: number; fail_next: number }>('SELECT * FROM mock_distributor WHERE id = 1')!
    const attempt = f.attempts + 1
    const fail = (status: 'pending' | 'failed', error: string) => {
      ctx.db.run('UPDATE fulfilments SET status = ?, attempts = ?, last_error = ?, updated_at = ? WHERE order_id = ?', status, attempt, error, ctx.now(), orderId)
      logEvent(ctx, orderId, 'mock-distributor', status === 'pending' ? 'fulfilment.waiting' : 'fulfilment.failed', error)
    }
    if (o.scenario === 'distributor_unavailable' && (o.resolve_at ?? 0) > ctx.now()) return fail('pending', 'The distributor is temporarily unavailable. Solaced will try again.')
    if (!mock.available) return fail('pending', 'The distributor is unavailable (switched off in the development administration).')
    if (mock.fail_next) { ctx.db.run('UPDATE mock_distributor SET fail_next = 0 WHERE id = 1'); return fail('failed', 'The distributor rejected the order (simulated failure).') }
    if (o.scenario === 'fulfilment_failure' && attempt === 1) return fail('failed', 'The distributor could not deliver the file (simulated failure).')
    const items = ctx.db.all<{ product_id: string; title: string }>('SELECT product_id, title FROM order_items WHERE order_id = ?', orderId)
    for (const i of items) {
      const p = ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', i.product_id)!
      ctx.db.run(`INSERT OR IGNORE INTO entitlements (id, user_id, product_id, order_id, status, readable, simulated, granted_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        newId('ent'), o.user_id, p.id, o.id, p.file_source ? 1 : 0, o.simulated, ctx.now())
      ctx.db.run(`INSERT INTO library_items (user_id, book_key, title, authors, cover_url, language, source, status, added_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'purchase', 'unread', ?, ?) ON CONFLICT (user_id, book_key) DO UPDATE SET source = 'purchase', updated_at = excluded.updated_at`,
        o.user_id, `product:${p.id}`, p.title, p.authors, p.cover_url, p.language, ctx.now(), ctx.now())
      recordSignal(ctx, `product:${p.id}`, 'purchase', 'simulation')
    }
    ctx.db.run(`UPDATE fulfilments SET status = 'fulfilled', attempts = ?, last_error = NULL, updated_at = ? WHERE order_id = ?`, attempt, ctx.now(), orderId)
    logEvent(ctx, orderId, 'mock-distributor', 'fulfilment.fulfilled', `${items.length} item(s)`)
  })
}

/** Moves time-based simulation states forward (delayed payments, waiting distributor). */
function advance(ctx: Ctx, c: Commerce, o: OrderRow): OrderRow {
  if (o.payment_mode === 'simulation' && o.status === 'processing' && o.resolve_at && o.resolve_at <= ctx.now()) {
    const id = `sim_evt_${o.id}_paid`
    if (recordEvent(ctx, { id, orderId: o.id, provider: 'simulation', type: 'payment.succeeded', summary: 'Delayed payment completed' })) applyOutcome(ctx, c, o.id, { outcome: 'paid' })
  }
  const f = ctx.db.get<{ status: string }>('SELECT status FROM fulfilments WHERE order_id = ?', o.id)
  if (f?.status === 'pending') {
    const r = orderFor(ctx, o.id)
    if (!(r.scenario === 'distributor_unavailable' && (r.resolve_at ?? 0) > ctx.now())) scheduleFulfilment(ctx, c, o.id)
  }
  return orderFor(ctx, o.id)
}

// ---------------- checkout ----------------

function priceOrder(ctx: Ctx, products: Product[]) {
  const currencies = new Set(products.map(p => p.currency))
  if (currencies.size > 1) throw bad('These books are priced in different currencies. Please buy them separately.', 'mixed_currency')
  const subtotal = products.reduce((s, p) => s + p.price_minor, 0)
  const tax = ctx.config.taxRatePercent > 0 ? Math.round(subtotal * ctx.config.taxRatePercent / 100) : 0
  return { currency: products[0].currency, subtotal, tax, total: subtotal + tax, taxLabel: tax ? `${ctx.config.taxLabel} ${ctx.config.taxRatePercent}%` : '' }
}

async function paymentSession(ctx: Ctx, c: Commerce, o: OrderRow, user: User) {
  const provider = providerFor(c, o.payment_mode)
  const items = ctx.db.all<{ product_id: string; title: string; unit_minor: number }>('SELECT * FROM order_items WHERE order_id = ?', o.id)
  const { session, providerRef } = await provider.createSession({
    id: o.id, reference: o.reference, currency: o.currency, totalMinor: o.total_minor, taxMinor: o.tax_minor, taxLabel: o.tax_label, email: user.email,
    items: items.map(i => { const p = ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', i.product_id)!; return { productId: i.product_id, title: i.title, unitMinor: i.unit_minor, description: p.edition, coverUrl: p.cover_url } }),
  }, o.provider_ref)
  if (providerRef && providerRef !== o.provider_ref) ctx.db.run('UPDATE orders SET provider_ref = ?, updated_at = ? WHERE id = ?', providerRef, ctx.now(), o.id)
  return session
}

export function commerceRoutes(r: Router, ctx: Ctx, c: Commerce) {
  const testing = () => testingAllowed(ctx.config)

  r.get('/api/commerce/config', () => {
    const p = c.providers
    return {
      environment: ctx.config.env,
      mode: p.default.id === 'stripe' ? 'stripe_sandbox' : p.default.id,
      label: modeLabel(p.default),
      realPayments: false,
      testing: testing(),
      fallback: p.fallback ?? null,
      currency: ctx.config.currency,
      tax: ctx.config.taxRatePercent > 0 ? { ratePercent: ctx.config.taxRatePercent, label: ctx.config.taxLabel } : null,
      modes: testing() ? [
        { id: 'simulation', label: 'Local Simulation', ready: true },
        { id: 'stripe_sandbox', label: 'Stripe Sandbox', ready: p.stripe.ready, problem: p.stripe.problem ?? null },
      ] : [],
      scenarios: testing() ? SCENARIOS : [],
    }
  })

  // ---- products ----
  r.get('/api/products', () => ctx.db.all<Product>(`SELECT * FROM products WHERE active = 1 AND kind <> 'catalogue' ORDER BY kind DESC, title`).map(publicProduct))
  r.get('/api/products/:id', req => publicProduct(getProduct(ctx, str(req.params.id, 'id', { max: 80 }))))
  r.post('/api/products/catalogue/:volumeId', async req => {
    requireUser(ctx, req)
    if (!testing()) throw new HttpError(404, 'not_found', 'Not found')
    return publicProduct(await catalogueProduct(ctx, req.params.volumeId, c.fetcher))
  })

  // ---- cart ----
  const cartView = (u: User) => {
    const rows = ctx.db.all<Product & { added_at: number }>('SELECT p.*, c.added_at FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = ? ORDER BY c.added_at', u.id)
    const priced = rows.length && new Set(rows.map(p => p.currency)).size === 1 ? priceOrder(ctx, rows) : null
    return { items: rows.map(publicProduct), currency: priced?.currency ?? null, subtotalMinor: priced?.subtotal ?? null, taxMinor: priced?.tax ?? null, taxLabel: priced?.taxLabel ?? '', totalMinor: priced?.total ?? null, mixedCurrencies: !!rows.length && !priced }
  }
  r.get('/api/cart', req => cartView(requireUser(ctx, req)))
  r.put('/api/cart/:productId', req => {
    const u = requireUser(ctx, req)
    const p = getProduct(ctx, str(req.params.productId, 'product', { max: 80 }))
    if (ownsProduct(ctx, u.id, p.id)) throw new HttpError(409, 'already_owned', 'This book is already in your library')
    const n = ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM cart_items WHERE user_id = ?', u.id)!.n
    if (n >= 50) throw bad('Your cart is full')
    ctx.db.run('INSERT OR IGNORE INTO cart_items (user_id, product_id, added_at) VALUES (?, ?, ?)', u.id, p.id, ctx.now())
    return cartView(u)
  })
  r.delete('/api/cart/:productId', req => {
    const u = requireUser(ctx, req)
    ctx.db.run('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', u.id, req.params.productId)
    return cartView(u)
  })

  // ---- checkout ----
  r.post('/api/checkout', async req => {
    const u = requireUser(ctx, req)
    const b = obj(req.body)
    const key = str(b.idempotencyKey ?? req.headers['idempotency-key'], 'idempotencyKey', { min: 8, max: 100, pattern: /^[\w-]+$/ })
    const existing = ctx.db.get<OrderRow>('SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ?', u.id, key)
    if (existing) {
      // The same checkout submitted again: same order, same payment session, no second charge.
      const o = advance(ctx, c, existing)
      return { order: orderView(ctx, o), payment: OPEN.includes(o.status) ? await paymentSession(ctx, c, o, u) : null, replayed: true }
    }
    let ids: string[]
    if (b.fromCart === true) ids = ctx.db.all<{ product_id: string }>('SELECT product_id FROM cart_items WHERE user_id = ? ORDER BY added_at', u.id).map(r => r.product_id)
    else {
      if (!Array.isArray(b.productIds) || !b.productIds.length || b.productIds.length > 50) throw bad('Choose at least one book')
      ids = [...new Set(b.productIds.map((x, i) => str(x, `productIds[${i}]`, { max: 80 })))]
    }
    if (!ids.length) throw bad('Your cart is empty', 'empty_cart')
    const products = ids.map(id => getProduct(ctx, id))
    for (const p of products) if (ownsProduct(ctx, u.id, p.id)) throw new HttpError(409, 'already_owned', `“${p.title}” is already in your library`)
    let mode: string = c.providers.default.id === 'stripe' ? 'stripe_sandbox' : c.providers.default.id
    if (b.mode !== undefined && testing()) mode = oneOf(b.mode, 'mode', ['simulation', 'stripe_sandbox'] as const)
    const provider = providerFor(c, mode)
    if (!provider.ready) throw new HttpError(503, mode === 'production' ? 'payments_disabled' : 'provider_not_ready', provider.problem ?? 'Payments are not available')
    const price = priceOrder(ctx, products)
    const o = ctx.db.tx(() => {
      const id = newId('ord')
      const t = ctx.now()
      ctx.db.run(`INSERT INTO orders (id, reference, user_id, idempotency_key, status, payment_mode, currency, subtotal_minor, tax_minor, total_minor, tax_label, simulated, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'awaiting_payment', ?, ?, ?, ?, ?, ?, 1, ?, ?)`, id, newReference(), u.id, key, mode, price.currency, price.subtotal, price.tax, price.total, price.taxLabel, t, t)
      for (const p of products) ctx.db.run('INSERT INTO order_items (order_id, product_id, title, unit_minor) VALUES (?, ?, ?, ?)', id, p.id, p.title, p.price_minor)
      logEvent(ctx, id, mode, 'order.created', `${products.length} item(s), ${price.total} ${price.currency}`)
      return orderFor(ctx, id)
    })
    let payment
    try { payment = await paymentSession(ctx, c, o, u) }
    catch (e) {
      logEvent(ctx, o.id, mode, 'payment.session_error', String((e as Error).message).slice(0, 200))
      if (e instanceof HttpError) throw e
      throw new HttpError(502, 'payment_provider_error', 'The payment provider could not be reached. You have not been charged. Please try again.')
    }
    return reply(201, { order: orderView(ctx, orderFor(ctx, o.id)), payment, replayed: false })
  })

  /** Resume paying for an open order (for example after the app was closed). */
  r.post('/api/orders/:id/payment', async req => {
    const u = requireUser(ctx, req)
    const o = advance(ctx, c, orderFor(ctx, req.params.id, u.id))
    if (!OPEN.includes(o.status)) throw new HttpError(409, 'not_open', 'This order is no longer waiting for payment')
    return { order: orderView(ctx, o), payment: await paymentSession(ctx, c, o, u) }
  })

  r.get('/api/orders', req => {
    const u = requireUser(ctx, req)
    return ctx.db.all<OrderRow>('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 200', u.id).map(o => orderView(ctx, o))
  })
  r.get('/api/orders/:id', req => {
    const u = requireUser(ctx, req)
    return orderView(ctx, advance(ctx, c, orderFor(ctx, req.params.id, u.id)))
  })

  /** Asks the payment provider for the order's real state (the app never decides it). */
  r.post('/api/orders/:id/verify', async req => {
    const u = requireUser(ctx, req)
    let o = advance(ctx, c, orderFor(ctx, req.params.id, u.id))
    if (o.payment_mode === 'stripe_sandbox' && o.provider_ref && OPEN.includes(o.status)) {
      const s = await c.providers.stripe.status(o.provider_ref)
      if (s.state === 'paid') applyOutcome(ctx, c, o.id, { outcome: 'paid', reference: s.reference })
      else if (s.state === 'expired') applyOutcome(ctx, c, o.id, { outcome: 'expired' })
      else if (s.state === 'processing') applyOutcome(ctx, c, o.id, { outcome: 'processing' })
      else if (s.state === 'failed') logEvent(ctx, o.id, 'stripe', 'payment.attempt_failed', `${s.code}: ${s.message}`)
      o = orderFor(ctx, o.id)
    }
    return orderView(ctx, o)
  })

  // ---- Mode A: simulated payment ----
  r.post('/api/orders/:id/simulate', req => {
    const u = requireUser(ctx, req)
    if (!testing()) throw new HttpError(404, 'not_found', 'Not found')
    const o = orderFor(ctx, req.params.id, u.id)
    if (o.payment_mode !== 'simulation') throw bad('This order is not a simulated order')
    if (!['awaiting_payment', 'payment_failed'].includes(o.status)) throw new HttpError(409, 'not_open', 'This order is not waiting for payment')
    const scenario = oneOf(req.body && (req.body as Record<string, unknown>).scenario, 'scenario', SCENARIOS.map(s => s.id), 'success') as ScenarioId
    ctx.db.run('UPDATE orders SET scenario = ?, updated_at = ? WHERE id = ?', scenario, ctx.now(), o.id)
    const attempt = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM payment_events WHERE order_id = ? AND type LIKE 'simulation.%'`, o.id)!.n + 1
    const evId = `sim_evt_${o.id}_${attempt}`
    if (o.status === 'payment_failed') ctx.db.run(`UPDATE orders SET status = 'awaiting_payment', failure_code = NULL, failure_message = NULL WHERE id = ?`, o.id)
    recordEvent(ctx, { id: `${evId}_attempt`, orderId: o.id, provider: 'simulation', type: `simulation.${scenario}`, summary: SCENARIOS.find(s => s.id === scenario)!.label })
    switch (scenario) {
      case 'network_failure':
        // Nothing reaches the payment side: the order stays open and nothing is charged.
        throw new HttpError(503, 'network_failure', 'The connection to the payment service was lost. You have not been charged. Please try again.', { simulated: true })
      case 'declined': case 'insufficient_funds': case 'expired_card':
        applyOutcome(ctx, c, o.id, { outcome: 'failed', ...DECLINES[scenario] })
        break
      case 'authentication_required':
        ctx.db.tx(() => setStatus(ctx, orderFor(ctx, o.id), 'requires_action'))
        break
      case 'cancelled':
        ctx.db.tx(() => setStatus(ctx, orderFor(ctx, o.id), 'cancelled', { failure_code: 'cancelled', failure_message: 'You cancelled the payment.' }))
        break
      case 'processing':
        ctx.db.tx(() => setStatus(ctx, orderFor(ctx, o.id), 'processing', { resolve_at: ctx.now() + ctx.config.simulation.delaySeconds * 1000 }))
        break
      case 'distributor_unavailable':
        ctx.db.run('UPDATE orders SET resolve_at = ? WHERE id = ?', ctx.now() + ctx.config.simulation.delaySeconds * 2000, o.id)
        if (recordEvent(ctx, { id: evId, orderId: o.id, provider: 'simulation', type: 'payment.succeeded' })) applyOutcome(ctx, c, o.id, { outcome: 'paid' })
        break
      case 'duplicate_webhook':
        // The same event delivered twice: the second delivery is recorded and ignored.
        for (let i = 0; i < 2; i++) if (recordEvent(ctx, { id: evId, orderId: o.id, provider: 'simulation', type: 'payment.succeeded' })) applyOutcome(ctx, c, o.id, { outcome: 'paid' })
        break
      default:
        if (recordEvent(ctx, { id: evId, orderId: o.id, provider: 'simulation', type: 'payment.succeeded' })) applyOutcome(ctx, c, o.id, { outcome: 'paid' })
    }
    return orderView(ctx, orderFor(ctx, o.id))
  })

  r.post('/api/orders/:id/authenticate', req => {
    const u = requireUser(ctx, req)
    if (!testing()) throw new HttpError(404, 'not_found', 'Not found')
    const o = orderFor(ctx, req.params.id, u.id)
    if (o.status !== 'requires_action' || o.payment_mode !== 'simulation') throw new HttpError(409, 'not_open', 'This order is not waiting for authentication')
    const approve = bool(obj(req.body).approve, 'approve')
    if (approve) { if (recordEvent(ctx, { id: `sim_evt_${o.id}_3ds`, orderId: o.id, provider: 'simulation', type: 'payment.succeeded', summary: 'Authenticated' })) applyOutcome(ctx, c, o.id, { outcome: 'paid' }) }
    else applyOutcome(ctx, c, o.id, { outcome: 'failed', ...DECLINES.authentication_failed })
    return orderView(ctx, orderFor(ctx, o.id))
  })

  r.post('/api/orders/:id/cancel', req => {
    const u = requireUser(ctx, req)
    const o = orderFor(ctx, req.params.id, u.id)
    if (!['awaiting_payment', 'requires_action', 'payment_failed'].includes(o.status)) throw new HttpError(409, 'not_open', 'This order can no longer be cancelled')
    ctx.db.tx(() => setStatus(ctx, o, 'cancelled', { failure_code: 'cancelled', failure_message: 'You cancelled the payment.' }))
    return orderView(ctx, orderFor(ctx, o.id))
  })

  r.post('/api/orders/:id/retry-fulfilment', req => {
    const u = requireUser(ctx, req)
    const o = orderFor(ctx, req.params.id, u.id)
    ctx.db.run(`UPDATE fulfilments SET status = 'pending', updated_at = ? WHERE order_id = ? AND status = 'failed'`, ctx.now(), o.id)
    fulfil(ctx, c, o.id)
    return orderView(ctx, orderFor(ctx, o.id))
  })

  const refund = async (o: OrderRow, reason: string) => {
    if (o.status !== 'paid') throw new HttpError(409, 'not_refundable', 'Only paid orders can be refunded')
    const provider = providerFor(c, o.payment_mode)
    const id = newId('ref')
    ctx.db.run(`INSERT INTO refunds (id, order_id, amount_minor, status, reason, created_at) VALUES (?, ?, ?, 'pending', ?, ?)`, id, o.id, o.total_minor, reason, ctx.now())
    try {
      const { refundRef } = await provider.refund(o.provider_ref ?? '', o.total_minor, o.id)
      ctx.db.tx(() => {
        ctx.db.run(`UPDATE refunds SET status = 'succeeded', provider_ref = ? WHERE id = ?`, refundRef, id)
        revoke(ctx, orderFor(ctx, o.id), reason || 'Refund requested')
      })
    } catch (e) {
      ctx.db.run(`UPDATE refunds SET status = 'failed' WHERE id = ?`, id)
      throw e
    }
    return orderView(ctx, orderFor(ctx, o.id))
  }

  /** Refunds are available in the test modes, where no real money moves. */
  r.post('/api/orders/:id/refund', async req => {
    const u = requireUser(ctx, req)
    if (!testing()) throw new HttpError(404, 'not_found', 'Not found')
    const o = orderFor(ctx, req.params.id, u.id)
    return refund(o, str(req.body && (req.body as Record<string, unknown>).reason, 'reason', { max: 200, optional: true }))
  })

  // ---- Stripe webhooks (signature-verified; raw body) ----
  r.post('/api/webhooks/stripe', async req => {
    const ev = c.providers.stripe.verifyWebhook!(req.raw, req.headers['stripe-signature'] as string | undefined)
    const fresh = recordEvent(ctx, { id: ev.id, orderId: ev.orderId, provider: 'stripe', type: ev.type, summary: [ev.outcome, ev.code].filter(Boolean).join(' ') })
    if (fresh && ev.orderId && ctx.db.get('SELECT 1 FROM orders WHERE id = ?', ev.orderId) && ev.outcome !== 'ignored') applyOutcome(ctx, c, ev.orderId, ev)
    return { received: true, duplicate: !fresh }
  }, { raw: true })

  // ---- entitlements and downloads ----
  r.get('/api/entitlements', req => {
    const u = requireUser(ctx, req)
    return ctx.db.all<{ id: string; product_id: string; order_id: string; status: string; readable: number; simulated: number; granted_at: number }>(
      `SELECT * FROM entitlements WHERE user_id = ? AND status = 'active' ORDER BY granted_at DESC`, u.id)
      .map(e => ({ id: e.id, productId: e.product_id, orderId: e.order_id, readable: !!e.readable, simulated: !!e.simulated, grantedAt: e.granted_at,
        product: publicProduct(ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', e.product_id)!) }))
  })

  r.post('/api/entitlements/:id/download', req => {
    const u = requireUser(ctx, req)
    const e = ctx.db.get<{ id: string; readable: number; status: string }>('SELECT * FROM entitlements WHERE id = ? AND user_id = ?', req.params.id, u.id)
    if (!e || e.status !== 'active') throw new HttpError(404, 'not_found', 'This purchase was not found')
    if (!e.readable) throw new HttpError(409, 'no_file', 'This was a simulation purchase: there is no licensed file to read.')
    const token = randomToken('dl')
    const expiresAt = ctx.now() + 10 * 60_000
    ctx.db.run('INSERT INTO download_tokens (token_hash, entitlement_id, expires_at) VALUES (?, ?, ?)', sha256(token), e.id, expiresAt)
    return { path: `/api/files/${token}`, expiresAt, format: 'epub', drm: 'none' }
  })

  r.get('/api/files/:token', async req => {
    const row = ctx.db.get<{ entitlement_id: string; expires_at: number; used_at: number | null }>('SELECT * FROM download_tokens WHERE token_hash = ?', sha256(req.params.token))
    if (!row || row.used_at || row.expires_at < ctx.now()) throw new HttpError(410, 'expired', 'This download link has expired. Start the download again from your library.')
    const e = ctx.db.get<{ product_id: string; status: string }>('SELECT * FROM entitlements WHERE id = ?', row.entitlement_id)
    if (!e || e.status !== 'active') throw new HttpError(410, 'expired', 'This purchase is no longer active')
    ctx.db.run('UPDATE download_tokens SET used_at = ? WHERE token_hash = ?', ctx.now(), sha256(req.params.token))
    const p = ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', e.product_id)!
    const f = await productFile(ctx, p, c.fetcher)
    return file(f.bytes, 'application/epub+zip', { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` })
  })

  // ---- administration of orders (development only) ----
  r.get('/api/admin/orders', req => {
    requireAdmin(ctx, req)
    return ctx.db.all<OrderRow>('SELECT * FROM orders ORDER BY created_at DESC LIMIT 300').map(o => ({ ...orderView(ctx, o, { admin: true }), email: ctx.db.get<{ email: string }>('SELECT email FROM users WHERE id = ?', o.user_id)?.email }))
  })
  r.get('/api/admin/events', req => {
    requireAdmin(ctx, req)
    return ctx.db.all('SELECT event_id AS id, order_id AS orderId, provider, type, summary, duplicate_count AS duplicates, received_at AS receivedAt FROM payment_events ORDER BY received_at DESC, rowid DESC LIMIT 400')
  })
  r.post('/api/admin/orders/:id/refund', async req => { requireAdmin(ctx, req); return refund(orderFor(ctx, req.params.id), 'Refunded by an administrator') })
  r.post('/api/admin/orders/:id/fulfil', req => {
    requireAdmin(ctx, req)
    const o = orderFor(ctx, req.params.id)
    ctx.db.run(`UPDATE fulfilments SET status = 'pending' WHERE order_id = ? AND status = 'failed'`, o.id)
    ctx.db.run('UPDATE orders SET resolve_at = NULL WHERE id = ? AND scenario = ?', o.id, 'distributor_unavailable')
    fulfil(ctx, c, o.id)
    return orderView(ctx, orderFor(ctx, o.id), { admin: true })
  })
  r.get('/api/admin/distributor', req => { requireAdmin(ctx, req); return mockDistributor(ctx) })
  r.put('/api/admin/distributor', req => {
    requireAdmin(ctx, req)
    const b = obj(req.body)
    const cur = mockDistributor(ctx)
    const available = b.available === undefined ? cur.available : bool(b.available, 'available')
    const failNext = b.failNext === undefined ? cur.failNext : bool(b.failNext, 'failNext')
    const latency = b.latencyMs === undefined ? cur.latencyMs : Math.max(0, Math.min(10000, Number(b.latencyMs) || 0))
    ctx.db.run('UPDATE mock_distributor SET available = ?, fail_next = ?, latency_ms = ? WHERE id = 1', available ? 1 : 0, failNext ? 1 : 0, latency)
    return mockDistributor(ctx)
  })
  r.get('/api/admin/finance', req => { requireAdmin(ctx, req); return finance(ctx) })
}

const mockDistributor = (ctx: Ctx) => {
  const m = ctx.db.get<{ available: number; fail_next: number; latency_ms: number }>('SELECT * FROM mock_distributor WHERE id = 1')!
  return { available: !!m.available, failNext: !!m.fail_next, latencyMs: m.latency_ms }
}

export function ownsProduct(ctx: Ctx, userId: string, productId: string) {
  return !!ctx.db.get(`SELECT 1 FROM entitlements WHERE user_id = ? AND product_id = ? AND status = 'active'`, userId, productId)
}

/** Simulated finances: kept apart from any real accounting, and labelled as such. */
export function finance(ctx: Ctx) {
  const s = ctx.config.simulation
  const rows = ctx.db.all<{ currency: string; status: string; payment_mode: string; total_minor: number; tax_minor: number; refunded: number }>(
    `SELECT o.currency, o.status, o.payment_mode, o.total_minor, o.tax_minor, (SELECT COALESCE(SUM(amount_minor), 0) FROM refunds r WHERE r.order_id = o.id AND r.status = 'succeeded') AS refunded
     FROM orders o WHERE o.simulated = 1 AND o.paid_at IS NOT NULL`)
  const by = new Map<string, { currency: string; orders: number; gross: number; tax: number; refunds: number; fees: number; distributorCost: number; margin: number }>()
  for (const r of rows) {
    const t = by.get(r.currency) ?? { currency: r.currency, orders: 0, gross: 0, tax: 0, refunds: 0, fees: 0, distributorCost: 0, margin: 0 }
    t.orders++
    t.gross += r.total_minor
    t.tax += r.status === 'refunded' ? 0 : r.tax_minor
    t.refunds += r.refunded
    // Card fees are not returned on refunds (as with most providers).
    t.fees += Math.round(r.total_minor * s.feePercent / 100 + s.feeFixedMinor)
    const net = r.status === 'refunded' ? 0 : r.total_minor - r.tax_minor
    t.distributorCost += Math.round(net * s.distributorSharePercent / 100)
    by.set(r.currency, t)
  }
  for (const t of by.values()) t.margin = t.gross - t.refunds - t.tax - t.fees - t.distributorCost
  return {
    simulated: true,
    note: 'Simulated figures from test orders. No real money has moved. Real financial records would be kept separately.',
    assumptions: { paymentFeePercent: s.feePercent, paymentFeeFixedMinor: s.feeFixedMinor, distributorSharePercent: s.distributorSharePercent },
    totals: [...by.values()],
  }
}

export type { Req }
