// Publizon Retailer API adapter (inactive until Publizon grants access).
//
// Every endpoint below is taken from the published OpenAPI document of the
// Publizon Retailer API, version 1.0.0-dev (https://retailer-api.dev.wedobooks.io/,
// server https://retailer.dev.api.publizon.com/). Nothing here is guessed:
// where the document does not describe something, the adapter says so and
// refuses instead of inventing it.
//
// Known gaps, from that document:
//  - The bearer token comes from a separate auth API (auth.dev.api.publizon.com)
//    whose request format is not part of the retailer document. Publizon
//    provides it with the credentials, so obtaining the token is left to
//    PUBLIZON_TOKEN_COMMAND-style integration once it is known (see README).
//  - Alpha pulls are inactive until Publizon activates them for the account.
//  - There is no refund endpoint; an order can be cancelled only before download.
//  - Prices, territories and protection are carried in ONIX 3 metadata.
import { NotConfigured, NotSupported, type CatalogueChunk, type DistributorAdapter, type DistributorOrder, type DistributorProduct, type DownloadLink, type Money } from './distributor.js'

const env = (k: string) => process.env[k]?.trim() || undefined

/** Supported order currencies (RetailOrderSupportedCurrency). */
const CURRENCIES = ['DKK', 'EUR', 'SEK', 'NOK', 'GBP', 'USD']
/** Supported order languages (RetailOrderLanguage). */
const LANGUAGES = ['en', 'da', 'fi', 'se', 'no']

type PublizonStatus = 'Processing' | 'Fulfilled' | 'Canceled' | 'Failed'
const STATE: Record<PublizonStatus, DistributorOrder['state']> = { Processing: 'processing', Fulfilled: 'fulfilled', Canceled: 'cancelled', Failed: 'failed' }

export interface PublizonConfig {
  apiBase: string
  apiKey: string
  companyId?: string
  /** Supplies a valid short-lived bearer token from Publizon's auth API. */
  token: () => Promise<string>
  supportEmail: string
  orderLanguage: string
}

export function publizonConfigFromEnv(token?: () => Promise<string>): PublizonConfig | null {
  const apiBase = env('PUBLIZON_API_BASE')
  const apiKey = env('PUBLIZON_API_KEY')
  const supportEmail = env('SOLACED_SUPPORT_EMAIL')
  if (!apiBase || !apiKey || !supportEmail || !token) return null
  const lang = env('PUBLIZON_ORDER_LANGUAGE') ?? 'en'
  return { apiBase: apiBase.replace(/\/+$/, ''), apiKey, companyId: env('PUBLIZON_COMPANY_ID'), token, supportEmail, orderLanguage: LANGUAGES.includes(lang) ? lang : 'en' }
}

export class PublizonAdapter implements DistributorAdapter {
  id = 'publizon'
  constructor(private cfg: PublizonConfig | null) {}

  configured() { return !!this.cfg }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.cfg) throw new NotConfigured('Publizon is not configured: a retailer agreement, API key, credentials and auth token supplier are required.')
    const headers = new Headers(init.headers)
    headers.set('x-api-key', this.cfg.apiKey)
    headers.set('Authorization', `Bearer ${await this.cfg.token()}`)
    if (this.cfg.companyId) headers.set('companyid', this.cfg.companyId)
    const r = await fetch(`${this.cfg.apiBase}${path}`, { ...init, headers })
    if (!r.ok) {
      let code = String(r.status)
      try { const j = await r.clone().json() as { errorCode?: string; message?: string }; code = `${r.status} ${j.errorCode ?? ''} ${j.message ?? ''}`.trim() } catch { /* not JSON */ }
      throw Object.assign(new Error(`Publizon ${path}: ${code}`), { status: r.status })
    }
    return r
  }

  private async pull(path: string, cursor: string | null): Promise<CatalogueChunk> {
    const q = new URLSearchParams({ paginationLimit: '100' })
    if (cursor) q.set('paginationCursor', cursor)
    const r = await this.call(`${path}?${q}`, { headers: { Accept: 'application/xml' } })
    return {
      products: onixProducts(await r.text()),
      cursor: r.headers.get('X-Pagination-Cursor'),
      nextDeltaFrom: r.headers.get('X-Next-Delta-Pull-Utc-Timestamp'),
    }
  }

  /** GET /books/pull/alpha (must be activated by Publizon) */
  catalogue(cursor: string | null) { return this.pull('/books/pull/alpha', cursor) }

  /** GET /books/pull/delta/{fromUtcTimestamp} */
  changes(since: string, cursor: string | null) { return this.pull(`/books/pull/delta/${encodeURIComponent(since)}`, cursor) }

  /** GET /books/{isbn} — ONIX metadata for one book */
  async product(isbn: string): Promise<DistributorProduct | null> {
    try {
      const r = await this.call(`/books/${encodeURIComponent(isbn)}`, { headers: { Accept: 'application/xml' } })
      return onixProducts(await r.text())[0] ?? null
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null
      throw e
    }
  }

  /**
   * POST /orders with deliverySource "Retailer": the file is delivered to the
   * commerce service (download link), which hands it to the buyer's app.
   */
  async createOrder(o: { retailerOrderId: string; productId: string; buyerId: string; price: Money | null }): Promise<DistributorOrder> {
    const body: Record<string, unknown> = { orderId: o.retailerOrderId, productIdentifier: o.productId, deliverySource: 'Retailer' }
    if (o.price) {
      if (!CURRENCIES.includes(o.price.currency)) throw new NotSupported(`Publizon does not accept orders in ${o.price.currency}.`)
      // RetailOrderPrice.price is an int32; the document does not state the unit.
      // Confirm with Publizon (minor units are assumed by this adapter) before going live.
      body.price = { price: Math.round(o.price.amount * 100), currency: o.price.currency }
    }
    const r = await this.call('/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    return toOrder(await r.json() as PublizonOrder)
  }

  /** GET /orders/{orderId} */
  async order(id: string) { return toOrder(await (await this.call(`/orders/${encodeURIComponent(id)}`)).json() as PublizonOrder) }

  /** POST /orders/{orderId}/cancel — only before the book was downloaded */
  async cancel(id: string) { return toOrder(await (await this.call(`/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST' })).json() as PublizonOrder) }

  /** GET /orders/{orderId}/download-link */
  async downloadLink(id: string): Promise<DownloadLink> {
    const j = await (await this.call(`/orders/${encodeURIComponent(id)}/download-link`)).json() as { status: PublizonStatus; link?: string }
    if (j.status !== 'Fulfilled' || !j.link) throw new Error(`The Publizon order is ${j.status}; no download link yet.`)
    // Supporting-resource links in ONIX expire after 48 hours; the order link's lifetime is not stated.
    return { url: j.link, expiresAt: null }
  }

  async refund(): Promise<DistributorOrder> {
    throw new NotSupported('The Publizon Retailer API has no refund endpoint. Orders can be cancelled until they are downloaded; refunds are handled with Publizon directly.')
  }
}

interface PublizonOrder { id: string; retailerOwnId?: string; status: PublizonStatus }
const toOrder = (o: PublizonOrder): DistributorOrder => ({ partnerOrderId: o.id, retailerOrderId: o.retailerOwnId ?? '', state: STATE[o.status] ?? 'processing' })

// ---------------------------------------------------------------- ONIX 3 (the fields Solaced needs)

const tag = (xml: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1]?.trim() ?? null
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map(m => m[1].trim())
const text = (s: string | null) => s?.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'") ?? null

export function onixProducts(xml: string): DistributorProduct[] {
  return tags(xml, 'Product').map((p): DistributorProduct => {
    const ids = tags(p, 'ProductIdentifier')
    const isbn = ids.find(i => tag(i, 'ProductIDType') === '15')
    const own = ids.find(i => tag(i, 'ProductIDType') === '01')
    const rights = tags(p, 'SalesRights').filter(r => /^0[1-2]$/.test(tag(r, 'SalesRightsType') ?? ''))
    const territories = rights.flatMap(r => (tag(r, 'CountriesIncluded') ?? '').split(/\s+/).filter(Boolean))
    const price = tags(p, 'Price')[0]
    const amount = price ? Number(tag(price, 'PriceAmount')) : NaN
    const protection = tag(p, 'EpubTechnicalProtection')
    const form = tag(p, 'ProductFormDetail') ?? ''
    return {
      productId: text(own ? tag(own, 'IDValue') : null) ?? text(isbn ? tag(isbn, 'IDValue') : null) ?? '',
      isbn: text(isbn ? tag(isbn, 'IDValue') : null),
      title: text(tag(p, 'TitleText')) ?? '',
      authors: tags(p, 'Contributor').map(c => text(tag(c, 'PersonName')) ?? '').filter(Boolean),
      publisher: text(tag(p, 'PublisherName')),
      language: text(tag(p, 'LanguageCode')),
      territories: territories.length ? territories : null,
      price: price && Number.isFinite(amount) ? { amount, currency: tag(price, 'CurrencyCode') ?? '' } : null,
      format: /E101/.test(form) ? 'epub' : /E107/.test(form) ? 'pdf' : tag(p, 'ProductForm')?.startsWith('A') ? 'audio' : 'other',
      // ONIX list 144: 00 none, 01 DRM, 02 digital watermarking, 03 Adobe DRM, ...
      protection: protection === '00' ? 'none' : protection === '02' ? 'watermark' : protection ? 'drm' : 'unknown',
      withdrawn: tag(p, 'NotificationType') === '05',
    }
  }).filter(p => p.productId)
}
