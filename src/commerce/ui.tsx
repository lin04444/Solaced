// Small pieces shared by the commerce screens.
import { useEffect, useState } from 'react'
import type { CommerceConfig, Order } from '../account/types'
import { commerceConfig, formatMinor } from './api'

export function useCommerceConfig() {
  const [c, setC] = useState<CommerceConfig | null | undefined>(undefined)
  useEffect(() => { let live = true; commerceConfig().then(x => live && setC(x)); return () => { live = false } }, [])
  return c
}

/** Which payment environment is active. Production stays disabled. */
export function EnvBadge({ mode, label }: { mode: CommerceConfig['mode'] | Order['paymentMode']; label?: string }) {
  const text = label ?? (mode === 'simulation' ? 'Local Simulation' : mode === 'stripe_sandbox' ? 'Stripe Sandbox' : 'Production Disabled')
  return <span className={`env-badge env-${mode}`} title="No real money is moved in this environment">{text}</span>
}

export const money = (minor: number, currency: string) => formatMinor(minor, currency)

export const STATUS_LABEL: Record<Order['status'], string> = {
  awaiting_payment: 'Awaiting payment', requires_action: 'Authentication required', processing: 'Processing', paid: 'Paid',
  payment_failed: 'Payment failed', cancelled: 'Cancelled', expired: 'Expired', refunded: 'Refunded',
}

export function orderStatusText(o: Order): string {
  if (o.status === 'paid') {
    if (o.fulfilment?.status === 'pending') return 'Paid · delivery pending'
    if (o.fulfilment?.status === 'failed') return 'Paid · delivery failed'
    return 'Paid · delivered'
  }
  return STATUS_LABEL[o.status]
}
