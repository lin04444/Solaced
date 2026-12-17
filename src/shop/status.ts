// What the store can truthfully say about a book's availability.
import { distributorById } from './commerce/distributors'
import { formatMoney, type CommercialOffer, type Edition } from './model'

export type StatusId = 'discover' | 'preview' | 'external' | 'coming' | 'unavailable' | 'owned'
export interface StatusChip { id: StatusId; label: string; title: string }

/** Offers someone can act on today, best first (direct sale, then external retailers). */
export function liveOffers(e: Edition): CommercialOffer[] {
  return e.offers
    .filter(o => o.availability !== 'unavailable' && (o.kind === 'direct' || !!o.url))
    .sort((a, b) => (a.kind === 'direct' ? 0 : 1) - (b.kind === 'direct' ? 0 : 1))
}

export function priceLabel(o: CommercialOffer, locale?: string): string | null {
  if (o.availability === 'free') return 'Free'
  if (!o.price) return null
  return formatMoney(o.price, locale) + (o.sandbox ? ' · test price' : '')
}

export function offerPlace(o: CommercialOffer): string {
  const d = distributorById(o.distributorId)
  const name = o.distributorId === 'solaced' || o.sandbox ? 'Solaced' : d?.name ?? o.distributorId
  return o.territory && !o.sandbox ? `${name} (${o.territory})` : name
}

export function statusChips(e: Edition, owned: boolean): StatusChip[] {
  const chips: StatusChip[] = []
  if (owned) chips.push({ id: 'owned', label: 'In your library', title: 'A copy of this book is in your library.' })
  const offers = liveOffers(e)
  const direct = offers.find(o => o.kind === 'direct')
  if (direct) chips.push({ id: 'coming', label: direct.sandbox ? 'Test purchase · no real payment' : 'Available in Solaced', title: direct.sandbox ? 'Offered by your Solaced service in a test environment: payments are simulated or in Stripe test mode.' : 'An authorised distributor offers this edition through Solaced.' })
  if (e.preview.url && (e.preview.viewability === 'partial' || e.preview.viewability === 'full'))
    chips.push({ id: 'preview', label: e.preview.viewability === 'full' ? 'Full view' : 'Preview available', title: 'The provider offers a preview on its own website.' })
  if (offers.some(o => o.kind !== 'direct'))
    chips.push({ id: 'external', label: 'Available externally', title: 'Sold by an external retailer on its own website.' })
  if (!direct) chips.push({ id: 'unavailable', label: 'Purchase integration unavailable', title: 'Solaced cannot sell this book yet: no authorised distributor is connected.' })
  if (!chips.some(c => c.id !== 'unavailable' && c.id !== 'owned')) chips.unshift({ id: 'discover', label: 'Discover', title: 'Catalogue information only.' })
  return chips
}
