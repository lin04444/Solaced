// Commercial partners and what each one can do today. A partner's status is
// never "connected" or "commercial" unless an agreement and credentials
// actually exist; the reasons below are what was found in each partner's
// public documentation (see docs/COMMERCE.md).
import type { Distributor, DistributorKind, Drm, ProviderState } from '../model'

export interface DistributorInfo extends Distributor {
  state: ProviderState
  /** Why it is in this state and what activating it requires */
  detail: string
  /** What the partner would deliver, once active */
  delivers: { offers: boolean; orders: boolean; files: Drm | null; territories: boolean; refunds: boolean }
  /** Public documentation used for the assessment */
  docs: string | null
  /** Where the merchant credentials would live: always the commerce service, never this app */
  credentials: string[]
}

const D = (id: string, name: string, kind: DistributorKind, homepage: string, state: ProviderState, detail: string, delivers: DistributorInfo['delivers'], docs: string | null, credentials: string[] = []): DistributorInfo =>
  ({ id, name, kind, homepage, state, detail, delivers, docs, credentials })

export const DISTRIBUTORS: DistributorInfo[] = [
  D('google-play-books', 'Google Play Books', 'external-retailer', 'https://play.google.com/store/books', 'connected',
    'Prices and official store links come with Google Books catalogue data for your country. Purchases happen on Google Play; Google Play Books titles are protected and are read in Google’s apps.',
    { offers: true, orders: false, files: null, territories: true, refunds: false }, 'https://developers.google.com/books/docs/v1/using'),
  D('publizon', 'Publizon', 'authorized-epub', 'https://publizon.com/', 'approval',
    'Publizon Retailer API (version 1.0.0-dev): catalogue by alpha/delta pull and ONIX metadata per ISBN, orders, cancellation before download, and download links. It requires a retailer agreement, an API key and account credentials from Publizon, and alpha pulls activated by Publizon. There is no refund endpoint; order currencies are DKK, EUR, SEK, NOK, GBP and USD. The adapter is prepared in the commerce service (server/) and stays inactive until then.',
    { offers: true, orders: true, files: 'unknown', territories: true, refunds: false }, 'https://retailer-api.dev.wedobooks.io/',
    ['PUBLIZON_API_KEY', 'PUBLIZON_EMAIL', 'PUBLIZON_PASSWORD', 'PUBLIZON_COMPANY_ID', 'PUBLIZON_API_BASE', 'PUBLIZON_AUTH_BASE']),
  D('bookwire', 'Bookwire', 'authorized-epub', 'https://www.bookwire.de/', 'approval',
    'Bookwire delivers catalogues and files to contracted shops (ONIX metadata and files by automated delivery after a signed agreement, configuration and a test exchange). No public retail API.',
    { offers: true, orders: true, files: 'unknown', territories: true, refunds: false }, 'https://www.bookwire.net/shops'),
  D('cantook', 'Cantook (De Marque)', 'authorized-epub', 'https://www.cantook.com/', 'approval',
    'Partner documentation describes declaring sales and delivery with a bearer token and organisation id issued by De Marque. Requires a partner agreement.',
    { offers: true, orders: true, files: 'unknown', territories: true, refunds: false }, 'https://cantook-cloud-partners-documentation-prod.pages.dev/'),
  D('libri', 'Libri', 'authorized-epub', 'https://www.libri.de/', 'approval',
    'German wholesale distribution (libri.digital) for contracted retailers, with ONIX-based delivery guidelines. Requires a retailer contract.',
    { offers: true, orders: true, files: 'unknown', territories: true, refunds: false }, 'https://www.libri.de/'),
  D('streetlib', 'StreetLib', 'publisher', 'https://www.streetlib.com/', 'approval',
    'Distributes independent publishers to partner stores. No public retailer API documentation; becoming a sales channel requires an agreement with StreetLib.',
    { offers: true, orders: true, files: 'unknown', territories: true, refunds: false }, 'https://streetlib.helpscoutdocs.com/'),
  D('j-novel-club', 'J-Novel Club', 'serial', 'https://j-novel.club/', 'unavailable',
    'Sells light novels on its own site and app. No official, documented retail or partner API was found; integration requires a partnership.',
    { offers: false, orders: false, files: null, territories: false, refunds: false }, 'https://j-novel.club/'),
  D('wuxiaworld', 'Wuxiaworld', 'serial', 'https://www.wuxiaworld.com/', 'unavailable',
    'Publishes licensed Chinese and Korean web novels on its own platform. No public partner or retail API was found; integration requires a partnership.',
    { offers: false, orders: false, files: null, territories: false, refunds: false }, 'https://www.wuxiaworld.com/'),
]

export const distributorById = (id: string) => DISTRIBUTORS.find(d => d.id === id)

/** True when any partner can sell inside Solaced (none until an agreement exists). */
export const commerceAvailable = (sandbox: boolean) => sandbox || DISTRIBUTORS.some(d => d.state === 'commercial' && d.delivers.orders)
