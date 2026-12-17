// Registry of partner adapters in the commerce service. Partners without a
// documented, agreed interface are listed so the service can report their
// state, but they implement nothing: no scraping, no private endpoints.
import { NotConfigured, type DistributorAdapter } from './distributor.js'
import { PublizonAdapter, publizonConfigFromEnv } from './publizon.js'

function pending(id: string, why: string): DistributorAdapter {
  const no = async (): Promise<never> => { throw new NotConfigured(why) }
  return { id, configured: () => false, catalogue: no, changes: no, product: no, createOrder: no, order: no, cancel: no, downloadLink: no, refund: no }
}

export function adapters(token?: () => Promise<string>): DistributorAdapter[] {
  return [
    new PublizonAdapter(publizonConfigFromEnv(token)),
    pending('bookwire', 'Bookwire delivers ONIX metadata and files to contracted shops after an agreement and a test exchange. Implement once the delivery channel is agreed.'),
    pending('cantook', 'Cantook (De Marque) partner access requires an agreement; the bearer token and organisation id are issued by De Marque.'),
    pending('libri', 'libri.digital delivery requires a retailer contract with Libri.'),
    pending('streetlib', 'StreetLib has no public retailer API; becoming a sales channel requires an agreement.'),
    pending('j-novel-club', 'No official partner or retail API is documented.'),
    pending('wuxiaworld', 'No official partner or retail API is documented.'),
  ]
}
