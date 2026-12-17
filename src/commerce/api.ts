// Client for the Solaced service's commerce API. Prices, totals, payment
// state, fulfilment and entitlements are all decided on the service; this
// module only asks and displays. Nothing here unlocks a book.
import { api } from '../account/api'
import type { Cart, CommerceConfig, Entitlement, Order, PaymentSession, Product } from '../account/types'
import type { Edition } from '../shop/model'

let configP: Promise<CommerceConfig | null> | null = null
export function commerceConfig(force = false): Promise<CommerceConfig | null> {
  if (!configP || force) configP = api<CommerceConfig>('/api/commerce/config').catch(() => { configP = null; return null })
  return configP
}

const productCache = new Map<string, Product>()
export const cachedProduct = (id: string) => productCache.get(id)
const remember = (p: Product) => { productCache.set(p.id, p); return p }

export const listProducts = () => api<Product[]>('/api/products').then(l => l.map(remember))
export const getProduct = (id: string) => api<Product>(`/api/products/${encodeURIComponent(id)}`).then(remember)
/** A Google Books volume for sale, as a simulation-only test product (development and test services only). */
export const catalogueProduct = (volumeId: string) => api<Product>(`/api/products/catalogue/${encodeURIComponent(volumeId)}`, { method: 'POST' }).then(remember)

export const getCart = () => api<Cart>('/api/cart')
export const addToCart = (productId: string) => api<Cart>(`/api/cart/${encodeURIComponent(productId)}`, { method: 'PUT' })
export const removeFromCart = (productId: string) => api<Cart>(`/api/cart/${encodeURIComponent(productId)}`, { method: 'DELETE' })

export interface CheckoutResult { order: Order; payment: PaymentSession | null; replayed: boolean }
export const startCheckout = (body: { productIds?: string[]; fromCart?: boolean; idempotencyKey: string; mode?: 'simulation' | 'stripe_sandbox' }) =>
  api<CheckoutResult>('/api/checkout', { body })
export const paymentFor = (orderId: string) => api<{ order: Order; payment: PaymentSession | null }>(`/api/orders/${orderId}/payment`, { method: 'POST' })
export const getOrder = (id: string) => api<Order>(`/api/orders/${id}`)
export const listOrders = () => api<Order[]>('/api/orders')
export const verifyOrder = (id: string) => api<Order>(`/api/orders/${id}/verify`, { method: 'POST' })
export const simulate = (id: string, scenario: string) => api<Order>(`/api/orders/${id}/simulate`, { body: { scenario } })
export const authenticate = (id: string, approve: boolean) => api<Order>(`/api/orders/${id}/authenticate`, { body: { approve } })
export const cancelOrder = (id: string) => api<Order>(`/api/orders/${id}/cancel`, { method: 'POST' })
export const retryFulfilment = (id: string) => api<Order>(`/api/orders/${id}/retry-fulfilment`, { method: 'POST' })
export const refundOrder = (id: string, reason = 'requested_by_customer') => api<Order>(`/api/orders/${id}/refund`, { body: { reason } })
export const listEntitlements = () => api<Entitlement[]>('/api/entitlements')
export const downloadLink = (entitlementId: string) => api<{ path: string; expiresAt: number; format: 'epub' | 'pdf'; drm: 'none' }>(`/api/entitlements/${entitlementId}/download`, { method: 'POST' })

/** A fresh idempotency key for one checkout attempt (reused when the same attempt is retried). */
export const idempotencyKey = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36))

const minorDigits = (currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
export function formatMinor(amountMinor: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountMinor / 10 ** minorDigits(currency))
}

/** A service product as a bookstore edition, so it has a normal book page. */
export function productEdition(p: Product): Edition {
  return {
    key: `solaced:${p.id}`, source: 'solaced', sourceId: p.id, title: p.title, subtitle: p.edition, authors: p.authors.map(name => ({ name })),
    publisher: p.kind === 'original' ? { name: 'Solaced Editions' } : null, published: null, language: p.language, isbn13: p.isbn ? [p.isbn] : [], isbn10: [],
    pageCount: null, categories: [], description: p.description, cover: { thumb: p.coverUrl, large: p.coverUrl }, series: null, isEbook: true,
    formats: { epub: p.format === 'epub', pdf: p.format === 'pdf' }, preview: { viewability: 'unknown', url: null, embeddable: false }, infoUrl: null,
    offers: [productOffer(p)], partial: false,
  }
}

export function productOffer(p: Product): import('../shop/model').CommercialOffer {
  return {
    id: p.id, distributorId: p.distributor, editionKey: `solaced:${p.id}`, isbn: p.isbn, kind: 'direct',
    price: { amount: p.price.amountMinor / 10 ** minorDigits(p.price.currency), currency: p.price.currency }, listPrice: null, url: null, territory: null,
    availability: 'available', sandbox: p.simulationOnly, drm: 'none', formats: [p.format === 'pdf' ? 'pdf' : 'epub'], checkedAt: Date.now(),
  }
}
