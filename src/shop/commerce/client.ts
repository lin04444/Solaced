// The app's side of commerce. Merchant credentials, payment sessions and
// distributor APIs live only in the separate Solaced commerce service
// (server/, described by server/openapi.yaml); this client knows its address
// and nothing secret. Until that service exists and a distributor has agreed
// to sell through it, the client reports that purchasing is unavailable.
import type { CommercialOffer, DownloadAuthorization, Edition, PurchaseEntitlement, PurchaseOrder } from '../model'

export class CommerceUnavailable extends Error {
  kind = 'commerceUnavailable'
}

export interface CommerceClient {
  id: string
  sandbox: boolean
  /** Offers an authorised distributor makes for these ISBNs in a territory. */
  offers(edition: Edition, territory: string | null): Promise<CommercialOffer[]>
  /** Create an order; the result carries a hosted checkout page, or is already paid (sandbox). */
  createOrder(offer: CommercialOffer, edition: Edition): Promise<PurchaseOrder>
  /** Current order state, as verified by the service with the payment provider and distributor. */
  getOrder(id: string): Promise<PurchaseOrder>
  cancelOrder(id: string): Promise<PurchaseOrder>
  /** Entitlements of the signed-in account (purchase restoration). */
  entitlements(): Promise<PurchaseEntitlement[]>
  /** A short-lived, verified download for an entitlement. */
  authorizeDownload(entitlement: PurchaseEntitlement): Promise<DownloadAuthorization>
  refundStatus(orderId: string): Promise<'none' | 'requested' | 'refunded' | 'declined'>
}

const NOT_YET = 'Purchasing in Solaced is not available yet: no authorised distributor is connected. Books can be bought from the official stores linked on each page.'

/** The client used when no commerce service is configured. */
export const unavailableClient: CommerceClient = {
  id: 'none',
  sandbox: false,
  offers: async () => [],
  createOrder: async () => { throw new CommerceUnavailable(NOT_YET) },
  getOrder: async () => { throw new CommerceUnavailable(NOT_YET) },
  cancelOrder: async () => { throw new CommerceUnavailable(NOT_YET) },
  entitlements: async () => { throw new CommerceUnavailable('Purchases can be restored once the Solaced commerce service is available. Books you bought elsewhere can be imported as files.') },
  authorizeDownload: async () => { throw new CommerceUnavailable(NOT_YET) },
  refundStatus: async () => 'none',
}

/**
 * The client for a deployed commerce service (see server/openapi.yaml). It is
 * selected only when an address is configured; the service then decides which
 * distributors are live. Write requests need the service's account session,
 * which is not part of this version.
 */
export function serviceClient(baseUrl: string): CommerceClient {
  const unavailable = async () => { throw new CommerceUnavailable(`The commerce service at ${new URL(baseUrl).host} is configured, but account sign-in is not part of this version of Solaced.`) }
  return {
    id: 'service', sandbox: false,
    offers: async () => [],
    createOrder: unavailable, getOrder: unavailable, cancelOrder: unavailable, entitlements: unavailable, authorizeDownload: unavailable,
    refundStatus: async () => 'none',
  }
}
