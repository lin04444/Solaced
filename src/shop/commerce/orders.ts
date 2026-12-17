// Local record of orders and entitlements. The commerce service is the source
// of truth; this copy lets the purchase history and "owned" state work offline.
import { saveKv, useStore } from '../../lib/store'
import type { PurchaseEntitlement, PurchaseOrder } from '../model'

export function orders(): PurchaseOrder[] {
  const v = useStore.getState().kv.orders
  return Array.isArray(v) ? (v as PurchaseOrder[]) : []
}

export const useOrders = () => (useStore(s => s.kv.orders) as PurchaseOrder[] | undefined) ?? []
export const useEntitlements = () => (useStore(s => s.kv.entitlements) as PurchaseEntitlement[] | undefined) ?? []

export async function saveOrder(o: PurchaseOrder) {
  const list = orders().filter(x => x.id !== o.id)
  await saveKv('orders', [o, ...list].slice(0, 500))
}

export function allEntitlements(): PurchaseEntitlement[] {
  const v = useStore.getState().kv.entitlements
  return Array.isArray(v) ? (v as PurchaseEntitlement[]) : []
}

export async function saveEntitlement(e: PurchaseEntitlement) {
  const list = allEntitlements().filter(x => x.id !== e.id)
  await saveKv('entitlements', [e, ...list])
}

/** Remove sandbox records (they are never mixed with real purchases). */
export async function clearSandboxRecords() {
  await saveKv('orders', orders().filter(o => !o.sandbox))
  await saveKv('entitlements', allEntitlements().filter(e => !e.sandbox))
}
