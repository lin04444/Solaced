// Payment providers. Three modes, chosen on the server (PAYMENT_MODE):
//   simulation      — Mode A: no third party, no card data, scenario-driven
//   stripe_sandbox  — Mode B: Stripe test mode (Checkout Sessions + Elements)
//   production      — Mode C: prepared interface only; real payments are disabled
import Stripe from 'stripe'
import { HttpError } from '../http.js'
import type { Config } from '../config.js'

export interface OrderForPayment {
  id: string; reference: string; currency: string; totalMinor: number; taxMinor: number; taxLabel: string
  items: { productId: string; title: string; unitMinor: number; description: string; coverUrl: string | null }[]
  email: string
}

/** What the app needs to collect a payment. Never contains a secret key. */
export type PaymentSession =
  | { provider: 'simulation' }
  | { provider: 'stripe'; clientSecret: string; publishableKey: string }

export type ProviderStatus =
  | { state: 'open' }
  | { state: 'processing' }
  | { state: 'paid'; reference: string }
  | { state: 'failed'; code: string; message: string }
  | { state: 'expired' }

/** A provider event in Solaced's own terms, after verification. */
export interface VerifiedEvent {
  id: string
  type: string
  orderId: string | null
  outcome: 'paid' | 'failed' | 'expired' | 'refunded' | 'processing' | 'ignored'
  code?: string
  message?: string
  reference?: string
}

export interface PaymentProvider {
  id: 'simulation' | 'stripe' | 'production'
  label: string
  ready: boolean
  /** Why it is not ready (missing keys, disabled). */
  problem?: string
  createSession(o: OrderForPayment, providerRef: string | null): Promise<{ session: PaymentSession; providerRef: string | null }>
  status(providerRef: string): Promise<ProviderStatus>
  refund(providerRef: string, amountMinor: number, orderId: string): Promise<{ refundRef: string }>
  verifyWebhook?(raw: Buffer, signature: string | undefined): VerifiedEvent
}

// ---------------- Mode A: local simulation ----------------

export const SCENARIOS = [
  { id: 'success', label: 'Successful payment' },
  { id: 'declined', label: 'Declined card' },
  { id: 'insufficient_funds', label: 'Insufficient funds' },
  { id: 'expired_card', label: 'Expired card' },
  { id: 'authentication_required', label: 'Authentication required' },
  { id: 'cancelled', label: 'Cancelled payment' },
  { id: 'processing', label: 'Delayed payment (processing)' },
  { id: 'network_failure', label: 'Network failure' },
  { id: 'fulfilment_failure', label: 'Fulfilment failure' },
  { id: 'distributor_unavailable', label: 'Distributor unavailable' },
  { id: 'duplicate_webhook', label: 'Duplicate webhook' },
] as const
export type ScenarioId = typeof SCENARIOS[number]['id']

export const DECLINES: Record<string, { code: string; message: string }> = {
  declined: { code: 'card_declined', message: 'The card was declined.' },
  insufficient_funds: { code: 'insufficient_funds', message: 'The card has insufficient funds.' },
  expired_card: { code: 'expired_card', message: 'The card has expired.' },
  authentication_failed: { code: 'authentication_failed', message: 'The payment could not be authenticated.' },
}

export function simulationProvider(): PaymentProvider {
  return {
    id: 'simulation', label: 'Local Simulation', ready: true,
    async createSession() { return { session: { provider: 'simulation' }, providerRef: null } },
    // The simulation keeps its state in the order itself (see orders.ts).
    async status() { return { state: 'open' } },
    async refund(_ref, _amount, orderId) { return { refundRef: `sim_re_${orderId}` } },
  }
}

// ---------------- Mode B: Stripe sandbox ----------------

export function stripeProvider(config: Config, client?: Stripe): PaymentProvider {
  const { secretKey, publishableKey, webhookSecret, apiHost } = config.stripe
  const missing = [!secretKey && 'STRIPE_SECRET_KEY', !publishableKey && 'STRIPE_PUBLISHABLE_KEY'].filter(Boolean)
  const stripe = client ?? (secretKey ? new Stripe(secretKey, {
    maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: 'Solaced test store' },
    ...(apiHost ? { host: apiHost } : {}),
  }) : null)
  const need = () => { if (!stripe || !publishableKey) throw new HttpError(503, 'stripe_not_configured', `Stripe sandbox is not configured (${missing.join(', ')}).`) ; return stripe }

  return {
    id: 'stripe', label: 'Stripe Sandbox', ready: !!stripe && !!publishableKey,
    problem: missing.length ? `Missing ${missing.join(' and ')}` : !webhookSecret ? 'STRIPE_WEBHOOK_SECRET is not set: payments are confirmed by checking the session, webhooks are refused' : undefined,

    async createSession(o, providerRef) {
      const s = need()
      // Re-use an open session for the same order (a retry must not create a second charge).
      if (providerRef) {
        const existing = await s.checkout.sessions.retrieve(providerRef)
        if (existing.status === 'open' && existing.client_secret) return { session: { provider: 'stripe', clientSecret: existing.client_secret, publishableKey: publishableKey! }, providerRef }
      }
      const currency = o.currency.toLowerCase()
      const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = o.items.map(i => ({
        quantity: 1,
        price_data: {
          currency, unit_amount: i.unitMinor,
          product_data: { name: i.title.slice(0, 250), metadata: { product_id: i.productId }, ...(i.description ? { description: i.description.slice(0, 300) } : {}), ...(i.coverUrl?.startsWith('https://') ? { images: [i.coverUrl] } : {}) },
        },
      }))
      if (o.taxMinor > 0) lineItems.push({ quantity: 1, price_data: { currency, unit_amount: o.taxMinor, product_data: { name: o.taxLabel } } })
      const session = await s.checkout.sessions.create({
        ui_mode: 'elements',
        mode: 'payment',
        line_items: lineItems,
        customer_email: o.email,
        client_reference_id: o.id,
        metadata: { order_id: o.id, reference: o.reference },
        payment_intent_data: { metadata: { order_id: o.id, reference: o.reference } },
        return_url: `${config.appUrl.replace(/\/$/, '')}/?checkout=return&order=${encodeURIComponent(o.id)}&session_id={CHECKOUT_SESSION_ID}`,
      }, { idempotencyKey: `solaced-session-${o.id}-${providerRef ?? 'first'}` })
      if (!session.client_secret) throw new HttpError(502, 'stripe_error', 'Stripe did not return a client secret')
      return { session: { provider: 'stripe', clientSecret: session.client_secret, publishableKey: publishableKey! }, providerRef: session.id }
    },

    async status(ref) {
      const s = need()
      const session = await s.checkout.sessions.retrieve(ref, { expand: ['payment_intent'] })
      const pi = typeof session.payment_intent === 'object' ? session.payment_intent : null
      if (session.status === 'complete' && session.payment_status === 'paid') return { state: 'paid', reference: pi?.id ?? session.id }
      if (session.status === 'expired') return { state: 'expired' }
      if (pi?.status === 'processing') return { state: 'processing' }
      if (session.status === 'complete' && session.payment_status === 'unpaid') return { state: 'processing' }
      const err = pi?.last_payment_error
      if (err && pi?.status === 'requires_payment_method') return { state: 'failed', code: err.decline_code ?? err.code ?? 'payment_failed', message: err.message ?? 'The payment failed.' }
      return { state: 'open' }
    },

    async refund(ref, amountMinor, orderId) {
      const s = need()
      const session = await s.checkout.sessions.retrieve(ref)
      const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
      if (!pi) throw new HttpError(409, 'not_refundable', 'This order has no completed payment to refund')
      const r = await s.refunds.create({ payment_intent: pi, amount: amountMinor, metadata: { order_id: orderId } }, { idempotencyKey: `solaced-refund-${orderId}` })
      return { refundRef: r.id }
    },

    verifyWebhook(raw, signature) {
      const s = need()
      if (!webhookSecret) throw new HttpError(503, 'webhook_not_configured', 'STRIPE_WEBHOOK_SECRET is not set')
      if (!signature) throw new HttpError(400, 'invalid_signature', 'Missing Stripe-Signature header')
      let event: Stripe.Event
      try { event = s.webhooks.constructEvent(raw, signature, webhookSecret) }
      catch { throw new HttpError(400, 'invalid_signature', 'The webhook signature could not be verified') }
      return translateStripeEvent(event)
    },
  }
}

export function translateStripeEvent(event: Stripe.Event): VerifiedEvent {
  const base = { id: event.id, type: event.type }
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object
      const orderId = s.metadata?.order_id ?? s.client_reference_id ?? null
      if (s.payment_status === 'paid') return { ...base, orderId, outcome: 'paid', reference: typeof s.payment_intent === 'string' ? s.payment_intent : s.id }
      return { ...base, orderId, outcome: 'processing' }
    }
    case 'checkout.session.async_payment_failed':
      return { ...base, orderId: event.data.object.metadata?.order_id ?? null, outcome: 'failed', code: 'payment_failed', message: 'The payment did not go through.' }
    case 'checkout.session.expired':
      return { ...base, orderId: event.data.object.metadata?.order_id ?? null, outcome: 'expired' }
    case 'payment_intent.payment_failed': {
      const pi = event.data.object
      const err = pi.last_payment_error
      // The customer can try another card in the same session: record it, do not close the order.
      return { ...base, orderId: pi.metadata?.order_id ?? null, outcome: 'ignored', code: err?.decline_code ?? err?.code ?? 'payment_failed', message: err?.message ?? 'The payment failed.' }
    }
    case 'charge.refunded': {
      const ch = event.data.object
      return { ...base, orderId: ch.metadata?.order_id ?? null, outcome: ch.refunded ? 'refunded' : 'ignored' }
    }
    default:
      return { ...base, orderId: null, outcome: 'ignored' }
  }
}

// ---------------- Mode C: production (disabled) ----------------

/** The interface a real payment provider will implement. Nothing here can take money. */
export function productionProvider(): PaymentProvider {
  const refuse = async (): Promise<never> => { throw new HttpError(503, 'payments_disabled', 'Real payments are disabled. No production payment provider is configured.') }
  return { id: 'production', label: 'Production Disabled', ready: false, problem: 'Real payments are disabled in this version.', createSession: refuse, status: refuse, refund: refuse }
}

export interface Providers {
  simulation: PaymentProvider
  stripe: PaymentProvider
  production: PaymentProvider
  /** The provider new checkouts use unless a test mode is chosen explicitly. */
  default: PaymentProvider
  /** Why the configured mode is not the one in use, if so. */
  fallback?: string
}

export function createProviders(config: Config, stripeClient?: Stripe): Providers {
  const simulation = simulationProvider()
  const stripe = stripeProvider(config, stripeClient)
  const production = productionProvider()
  // Test modes never run on a production server; there, only the disabled production provider exists.
  if (config.env === 'production' || config.paymentMode === 'production') return { simulation, stripe, production, default: production }
  if (config.paymentMode === 'stripe_sandbox' && !stripe.ready)
    return { simulation, stripe, production, default: simulation, fallback: `Stripe sandbox requested but not configured (${stripe.problem}). Using Local Simulation.` }
  return { simulation, stripe, production, default: config.paymentMode === 'stripe_sandbox' ? stripe : simulation }
}

export const modeLabel = (p: PaymentProvider) => p.id === 'production' ? 'Production Disabled' : p.id === 'stripe' ? 'Stripe Sandbox' : 'Local Simulation'
