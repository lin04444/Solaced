// Development-only purchase sandbox. It exists so the purchase and fulfilment
// pipeline can be exercised end to end without a merchant agreement: it sells
// exactly one synthetic product (a public-domain EPUB from Project Gutenberg),
// takes no payment, and is compiled out of production builds — every entry
// point checks `sandboxAllowed()`, which is a constant `false` there.
import { uid } from '../../lib/util'
import { useStore } from '../../lib/store'
import type { CommercialOffer, DownloadAuthorization, Edition, PurchaseEntitlement, PurchaseOrder } from '../model'
import type { CommerceClient } from './client'
import { allEntitlements, orders } from './orders'

export const sandboxAllowed = (): boolean => import.meta.env.DEV === true

export const sandboxActive = (): boolean => sandboxAllowed() && useStore.getState().settings.store.sandbox

/** End-to-end tests may point the sandbox at a local file server. */
function sandboxFile(): string {
  try { const o = localStorage.getItem('solaced.sandboxFile'); if (o) return o } catch { /* no storage */ }
  return 'https://www.gutenberg.org/ebooks/11.epub3.images'
}

export function sandboxEdition(): Edition {
  return {
    key: 'sandbox:alice', source: 'sandbox', sourceId: 'alice', title: "Alice's Adventures in Wonderland",
    subtitle: 'Sandbox test product', authors: [{ name: 'Lewis Carroll' }], publisher: { name: 'Project Gutenberg (public domain)' },
    published: '1865', language: 'en', isbn13: [], isbn10: [], pageCount: null, categories: ['Sandbox'],
    description: 'A synthetic product used only to test the purchase and fulfilment pipeline in development builds. No payment is taken; the file is a public-domain EPUB from Project Gutenberg.',
    cover: { thumb: 'https://www.gutenberg.org/cache/epub/11/pg11.cover.small.jpg', large: 'https://www.gutenberg.org/cache/epub/11/pg11.cover.medium.jpg' },
    series: null, isEbook: true, formats: { epub: true, pdf: false }, preview: { viewability: 'none', url: null, embeddable: false },
    infoUrl: 'https://www.gutenberg.org/ebooks/11', offers: [sandboxOffer()], partial: false,
  }
}

function sandboxOffer(): CommercialOffer {
  return {
    id: 'sandbox-offer-alice', distributorId: 'sandbox', editionKey: 'sandbox:alice', isbn: null, kind: 'direct',
    price: { amount: 0, currency: 'XTS' }, listPrice: null, url: null, territory: null, availability: 'available',
    formats: ['epub'], drm: 'none', checkedAt: Date.now(), sandbox: true,
  }
}

/** How the next sandbox payment ends; set from the purchase dialog. */
let nextOutcome: 'pay' | 'fail' = 'pay'
export function simulateNext(o: 'pay' | 'fail') { nextOutcome = o }

export const sandboxClient: CommerceClient = {
  id: 'sandbox', sandbox: true,
  offers: async e => (sandboxActive() && e.source === 'sandbox' ? [sandboxOffer()] : []),
  async createOrder(offer, edition) {
    if (!sandboxActive()) throw new Error('The sandbox is off.')
    const now = Date.now()
    const paid = nextOutcome === 'pay'
    return {
      id: 'sbx-' + uid().slice(0, 12), offerId: offer.id, distributorId: 'sandbox', editionKey: edition.key, title: edition.title,
      price: offer.price ?? { amount: 0, currency: 'XTS' }, state: paid ? 'paid' : 'failed', createdAt: now, updatedAt: now,
      checkoutUrl: null, sandbox: true, message: paid ? 'Sandbox: simulated payment' : 'Sandbox: simulated payment failure',
    }
  },
  async getOrder(id) {
    const o = orders().find(x => x.id === id)
    if (!o) throw new Error('Unknown sandbox order')
    return o
  },
  async cancelOrder(id) {
    const o = await this.getOrder(id)
    return { ...o, state: o.state === 'paid' ? o.state : 'cancelled', updatedAt: Date.now() }
  },
  entitlements: async () => allEntitlements().filter(e => e.sandbox),
  async authorizeDownload(ent: PurchaseEntitlement): Promise<DownloadAuthorization> {
    if (!sandboxActive()) throw new Error('The sandbox is off.')
    return { entitlementId: ent.id, url: sandboxFile(), format: 'epub', drm: 'none', expiresAt: Date.now() + 10 * 60_000 }
  },
  refundStatus: async () => 'none',
}

export function sandboxOrder(o: PurchaseOrder) { return o.sandbox }
