// The contract every commercial partner adapter fulfils inside the Solaced
// commerce service. Adapters run only on the server: merchant credentials are
// read from the environment there and never reach the desktop or web app.

export interface Money { amount: number; currency: string }

export interface DistributorProduct {
  /** The partner's own product id, or the ISBN where the partner uses ISBNs */
  productId: string
  isbn: string | null
  title: string
  authors: string[]
  publisher: string | null
  language: string | null
  /** Territories where the partner may sell the product (ISO 3166-1 alpha-2), null when not stated */
  territories: string[] | null
  price: Money | null
  format: 'epub' | 'pdf' | 'audio' | 'other'
  /** Technical protection as the partner reports it */
  protection: 'none' | 'watermark' | 'drm' | 'unknown'
  /** The partner removed or withdrew the product */
  withdrawn: boolean
}

export interface CatalogueChunk { products: DistributorProduct[]; cursor: string | null; nextDeltaFrom: string | null }

export interface DistributorOrder {
  partnerOrderId: string
  retailerOrderId: string
  state: 'processing' | 'fulfilled' | 'cancelled' | 'failed'
}

export interface DownloadLink { url: string; expiresAt: number | null }

export class NotSupported extends Error { kind = 'notSupported' }
export class NotConfigured extends Error { kind = 'notConfigured' }

export interface DistributorAdapter {
  id: string
  /** True only when every credential the partner requires is present */
  configured(): boolean
  /** Full catalogue, page by page (initial sync) */
  catalogue(cursor: string | null): Promise<CatalogueChunk>
  /** Changes since the given time (incremental sync) */
  changes(since: string, cursor: string | null): Promise<CatalogueChunk>
  product(isbn: string): Promise<DistributorProduct | null>
  createOrder(o: { retailerOrderId: string; productId: string; buyerId: string; price: Money | null }): Promise<DistributorOrder>
  order(partnerOrderId: string): Promise<DistributorOrder>
  cancel(partnerOrderId: string): Promise<DistributorOrder>
  downloadLink(partnerOrderId: string): Promise<DownloadLink>
  /** Refunds, where the partner supports them */
  refund(partnerOrderId: string): Promise<DistributorOrder>
}
