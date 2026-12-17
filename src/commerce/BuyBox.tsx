// Buying a book the Solaced service offers: price, environment, and the
// reader's current standing (owned, delivered, in the cart).
import { useEffect, useState } from 'react'
import type { Entitlement, Product } from '../account/types'
import { useAccount } from '../account/session'
import { navigate, reportError, useStore } from '../lib/store'
import { listEntitlements } from './api'
import { addToCart, loadCart, useCart } from './cart'
import { deliver, deliveredBook, useFulfilment } from '../shop/commerce/fulfillment'
import { EnvBadge, money, useCommerceConfig } from './ui'

export function BuyBox({ product }: { product: Product }) {
  const status = useAccount(s => s.status)
  const config = useCommerceConfig()
  const cart = useCart(s => s.cart)
  const job = useFulfilment(s => s.jobs[product.id])
  useStore(s => s.books)
  const [ent, setEnt] = useState<Entitlement | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (status !== 'signedIn') { setEnt(null); return }
    let live = true
    listEntitlements().then(l => live && setEnt(l.find(x => x.productId === product.id && x.readable) ?? null), () => live && setEnt(null))
    if (!cart) loadCart().catch(() => {})
    return () => { live = false }
  }, [status, product.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const book = deliveredBook(product.id)
  const inCart = !!cart?.items.some(i => i.id === product.id)
  const read = () => book && navigate({ name: 'reader', bookId: book.id, experience: useStore.getState().settings.defaultExperience })

  return (
    <div className="buy-box">
      <div className="buy-price">
        <div className="price">{money(product.price.amountMinor, product.price.currency)}</div>
        <div className="faint">{product.format.toUpperCase()} · DRM-free · {product.kind === 'original' ? 'Solaced Editions original' : product.kind === 'public_domain' ? 'Public-domain edition' : 'Catalogue edition'}</div>
        {config && <EnvBadge mode={config.mode} label={config.label} />}
      </div>
      {!product.readable && <p className="store-note">Simulation product: the purchase flow can be tested, but there is no licensed file to read, so nothing is delivered.</p>}
      <div className="buy-actions">
        {status !== 'signedIn' ? (
          <button className="btn primary" onClick={() => navigate({ name: 'auth', mode: 'signin' })}>Sign in to buy</button>
        ) : ent === undefined ? <span className="faint">Checking your library…</span>
          : ent ? (
            book ? <button className="btn primary" onClick={read}>Read now</button>
              : <button className="btn primary" disabled={job?.step === 'authorising' || job?.step === 'downloading' || job?.step === 'importing'}
                onClick={() => deliver(ent, { openWhenDone: true }).catch(e => reportError(e, 'The book could not be delivered'))}>
                {job?.step === 'downloading' ? 'Downloading…' : job?.step === 'importing' ? 'Adding to your library…' : 'Download to your library'}
              </button>
          ) : <>
            <button className="btn primary" onClick={() => navigate({ name: 'checkout', productIds: [product.id] })}>Buy now</button>
            {inCart ? <button className="btn" onClick={() => navigate({ name: 'cart' })}>In your cart</button>
              : <button className="btn" disabled={busy} onClick={async () => { setBusy(true); try { await addToCart(product.id) } catch (e) { reportError(e, 'Could not add to the cart') } finally { setBusy(false) } }}>Add to cart</button>}
          </>}
      </div>
      {ent && <p className="faint">You own this book{ent.simulated ? ' (test purchase)' : ''}.</p>}
      {job?.step === 'failed' && <p className="auth-error">{job.error}</p>}
    </div>
  )
}
