// Books the Solaced service offers. In the current environments these are
// Solaced's own original test books and public-domain editions; payments are
// simulated or in Stripe test mode.
import { useEffect, useState } from 'react'
import type { Product } from '../account/types'
import { useAccount } from '../account/session'
import { listProducts, productEdition } from './api'
import { BookTile, Row } from '../shop/ui/Store'
import { rememberEditions } from '../shop/state'
import { EnvBadge, useCommerceConfig } from './ui'
import { navigate } from '../lib/store'

export function ServiceShelf() {
  const status = useAccount(s => s.status)
  const config = useCommerceConfig()
  const [items, setItems] = useState<Product[] | null>(null)
  useEffect(() => {
    if (status !== 'signedIn' && status !== 'signedOut') return
    let live = true
    listProducts().then(l => live && setItems(l), () => live && setItems([]))
    return () => { live = false }
  }, [status])
  if (!items?.length || !config) return null
  const editions = items.map(productEdition)
  rememberEditions(editions)
  return (
    <section className="store-section service-shelf" aria-label="Solaced Editions">
      <div className="store-section-head">
        <h2>Solaced Editions</h2>
        <p>Original and public-domain books, delivered DRM-free to your library.</p>
        <EnvBadge mode={config.mode} label={config.label} />
      </div>
      <Row>{editions.map(e => <BookTile key={e.key} e={e} onOpen={() => navigate({ name: 'storeBook', key: e.key })} />)}</Row>
      <p className="faint service-note">{config.realPayments ? '' : 'Payments are not real in this environment: ' + (config.mode === 'simulation' ? 'checkout is simulated on your Solaced service and no card details are requested.' : 'Stripe runs in test mode; use Stripe’s test cards.')}</p>
    </section>
  )
}
