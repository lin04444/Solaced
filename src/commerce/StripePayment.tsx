// Stripe test-mode payment: Stripe's own Payment Element and Express Checkout
// Element (Apple Pay / Google Pay where the device and browser support them),
// on a Checkout Session the service created. Card details go straight to
// Stripe; the service learns the outcome from Stripe (webhook or verification),
// never from this component.
import { useMemo, useState } from 'react'
import { loadStripe, type Appearance } from '@stripe/stripe-js'
import { CheckoutElementsProvider, ExpressCheckoutElement, PaymentElement, useCheckoutElements } from '@stripe/react-stripe-js/checkout'
import type { Order, PaymentSession } from '../account/types'
import { money } from './ui'

const stripeFor = new Map<string, ReturnType<typeof loadStripe>>()

/** Stripe's Appearance API, matched to Solaced's design tokens. */
function appearance(dark: boolean): Appearance {
  const css = getComputedStyle(document.documentElement)
  const v = (n: string, f: string) => css.getPropertyValue(n).trim() || f
  return {
    theme: dark ? 'night' : 'stripe',
    variables: {
      colorPrimary: v('--fg', dark ? '#F5F5F5' : '#171717'),
      colorBackground: v('--bg', dark ? '#101010' : '#FFFFFF'),
      colorText: v('--fg', dark ? '#F5F5F5' : '#171717'),
      colorTextSecondary: v('--fg-2', '#737373'),
      colorDanger: v('--danger', '#A3261F'),
      fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif',
      fontSizeBase: '14px',
      borderRadius: '6px',
      spacingUnit: '4px',
    },
    rules: {
      '.Input': { border: `1px solid ${v('--line-strong', '#D4D4D4')}`, boxShadow: 'none' },
      '.Input:focus': { border: `1px solid ${v('--fg', '#171717')}`, boxShadow: 'none' },
      '.Tab': { border: `1px solid ${v('--line', '#E8E8E8')}`, boxShadow: 'none' },
      '.Tab--selected': { border: `1px solid ${v('--fg', '#171717')}` },
      '.Label': { fontWeight: '500' },
    },
  }
}

export function StripePayment({ session, order, dark, onSubmitted, onError }: { session: Extract<PaymentSession, { provider: 'stripe' }>; order: Order; dark: boolean; onSubmitted: () => void; onError: (m: string) => void }) {
  const stripe = useMemo(() => {
    if (!stripeFor.has(session.publishableKey)) stripeFor.set(session.publishableKey, loadStripe(session.publishableKey))
    return stripeFor.get(session.publishableKey)!
  }, [session.publishableKey])
  const options = useMemo(() => ({ clientSecret: session.clientSecret, elementsOptions: { appearance: appearance(dark) } }), [session.clientSecret, dark])
  return (
    <CheckoutElementsProvider stripe={stripe} options={options}>
      <StripeForm order={order} onSubmitted={onSubmitted} onError={onError} />
    </CheckoutElementsProvider>
  )
}

function StripeForm({ order, onSubmitted, onError }: { order: Order; onSubmitted: () => void; onError: (m: string) => void }) {
  const state = useCheckoutElements()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  if (state.type === 'loading') return <div className="checkout-wait" aria-busy="true">Loading Stripe’s secure payment form…</div>
  if (state.type === 'error') return <div className="checkout-fail" role="alert"><p>Stripe could not be loaded: {state.error.message}</p></div>
  const checkout = state.checkout

  const confirm = async (extra: Parameters<typeof checkout.confirm>[0] = {}) => {
    setBusy(true); setMessage(null)
    try {
      // 3-D Secure challenges open in Stripe's own frame; no redirect unless a method needs one.
      const r = await checkout.confirm({ redirect: 'if_required', ...extra })
      if (r.type === 'error') { setMessage(r.error.message); return }
      onSubmitted()
    } catch (e) { onError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="stripe-form">
      <ExpressCheckoutElement onConfirm={ev => confirm({ expressCheckoutConfirmEvent: ev })} />
      <div className="stripe-or"><span>or pay with card</span></div>
      <PaymentElement options={{ layout: 'tabs' }} />
      {message && <p className="auth-error" role="alert">{message}</p>}
      <button className="btn primary pay-btn" disabled={busy || !checkout.canConfirm} onClick={() => confirm()}>
        {busy ? 'Confirming…' : `Pay ${money(order.totalMinor, order.currency)}`}
      </button>
    </div>
  )
}
