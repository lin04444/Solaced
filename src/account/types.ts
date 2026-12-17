// Shapes exchanged with the Solaced service.
export type GenreId = 'fantasy' | 'science-fiction' | 'romance' | 'historical-fiction' | 'mystery' | 'thriller' | 'adventure' | 'literary-fiction' | 'classics'
  | 'philosophy' | 'psychology' | 'business' | 'history' | 'biography' | 'light-novels' | 'webnovels' | 'progression-fantasy' | 'cultivation' | 'contemporary-fiction'
export type FormatId = 'novels' | 'webnovels' | 'light-novels' | 'short-stories' | 'non-fiction' | 'series' | 'standalone'
export type LengthId = 'short' | 'medium' | 'long' | 'epic'

export interface Preferences {
  genres: GenreId[]
  formats: FormatId[]
  languages: string[]
  lengths: LengthId[]
  seriesStatus: 'ongoing' | 'completed' | 'any'
  era: 'modern' | 'classic' | 'both'
  /** 0 familiar … 1 experimental */
  adventurousness: number
  /** 0 popular … 1 lesser known */
  obscurity: number
  skipped: string[]
}

export const EMPTY_PREFERENCES: Preferences = { genres: [], formats: [], languages: ['en'], lengths: [], seriesStatus: 'any', era: 'both', adventurousness: 0.35, obscurity: 0.35, skipped: [] }

export interface AccountUser {
  id: string
  email: string
  displayName: string
  role: 'reader' | 'admin'
  createdAt: number
  onboardingCompletedAt: number | null
  preferences: Partial<Preferences>
  privacy: { analytics: boolean }
}

export interface LibraryItem {
  bookKey: string; title: string; authors: string[]; coverUrl: string | null; source: 'device' | 'purchase'; status: string; favourite: boolean
  subjects: string[]; language: string | null; series: string | null; progress: number; chapter: string; location: string
  progressUpdatedAt: number; openedAt: number | null; finishedAt: number | null; addedAt: number; updatedAt: number
}

export interface Feedback { bookKey: string; action: 'more' | 'not_interested' | 'save' | 'hide'; meta: Record<string, unknown>; createdAt: number }

export interface Money { amountMinor: number; currency: string }
export interface Product {
  id: string; kind: 'original' | 'public_domain' | 'catalogue'; title: string; authors: string[]; edition: string; format: string; language: string | null
  description: string; coverUrl: string | null; isbn: string | null; price: Money; readable: boolean; simulationOnly: boolean; distributor: string; active: boolean
}
export type OrderStatus = 'awaiting_payment' | 'requires_action' | 'processing' | 'paid' | 'payment_failed' | 'cancelled' | 'expired' | 'refunded'
export interface Order {
  id: string; reference: string; status: OrderStatus; paymentMode: 'simulation' | 'stripe_sandbox' | 'production'; modeLabel: string
  currency: string; subtotalMinor: number; taxMinor: number; taxLabel: string; totalMinor: number
  items: { productId: string; title: string; unitMinor: number; product: Product | null }[]
  fulfilment: { status: 'pending' | 'fulfilled' | 'failed'; attempts: number; lastError: string | null; distributor: string; updatedAt: number } | null
  entitlements: { id: string; productId: string; status: string; readable: boolean; grantedAt: number }[]
  refunds: { id: string; amountMinor: number; status: string; createdAt: number; reason: string }[]
  failure: { code: string; message: string } | null
  scenario: string | null; resolveAt: number | null; simulated: boolean
  createdAt: number; updatedAt: number; paidAt: number | null
  email?: string; userId?: string; providerRef?: string | null
}
export type PaymentSession = { provider: 'simulation' } | { provider: 'stripe'; clientSecret: string; publishableKey: string }
export interface Entitlement { id: string; productId: string; orderId: string; readable: boolean; simulated: boolean; grantedAt: number; product: Product }
export interface Cart { items: Product[]; currency: string | null; subtotalMinor: number | null; taxMinor: number | null; taxLabel: string; totalMinor: number | null; mixedCurrencies: boolean }
export interface CommerceConfig {
  environment: 'development' | 'test' | 'production'
  mode: 'simulation' | 'stripe_sandbox' | 'production'
  label: string
  realPayments: false
  testing: boolean
  fallback: string | null
  currency: string
  tax: { ratePercent: number; label: string } | null
  modes: { id: 'simulation' | 'stripe_sandbox'; label: string; ready: boolean; problem?: string | null }[]
  scenarios: { id: string; label: string }[]
}

// ---- charts ----
export type Movement = 'up' | 'down' | 'same' | 'new' | 're-entry'
export interface ChartBook {
  id: string; title: string; authors: string[]; coverUrl: string | null; firstPublished: number | null; subjects: string[]; languages: string[]
  isbn13: string | null; pages: number | null; editionCount: number | null; publisher: string | null; description: string | null; sourceUrl: string | null
}
export interface ChartEntry {
  rank: number; previousRank: number | null; movement: Movement | null; movementSource: 'solaced-history' | 'provider' | null
  bestRank: number; firstSeen: number; lastSeen: number; daysOnChart: number; consecutiveDays: number; metrics: Record<string, number>; book: ChartBook
}
export interface Chart {
  provider: string; list: string; period: string; label?: string; fetchedAt: number | null; sourcePublishedAt: string | null; comparedWith: number | null
  historyDays: number; entries: ChartEntry[]; attribution: { text: string; url: string }; ageHours: number | null; stale: boolean; lastError: string | null; available: boolean
}
export interface ChartCatalogue {
  providers: { id: string; name: string; enabled: boolean; needs: string | null; attribution: { text: string; url: string }; terms: string }[]
  lists: { provider: string; list: string; period: string; label: string; fetchedAt: number; items: number; snapshots: number; since: number }[]
  genres: { id: string; label: string }[]
  internal: { ready: boolean; events: number; books: number; threshold: { books: number; events: number } }
}
