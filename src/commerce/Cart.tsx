// The cart: products held on the service, priced by it.
import { useEffect } from 'react'
import { navigate } from '../lib/store'
import { RemoteCover } from '../discover/RemoteCover'
import { loadCart, removeFromCart, useCart } from './cart'
import { money } from './ui'
import { IconBack } from '../ui/icons'

export function CartPage() {
  const cart = useCart(s => s.cart)
  useEffect(() => { loadCart().catch(() => {}) }, [])
  return (
    <div className="checkout">
      <header className="store-head"><button className="link-btn store-back" onClick={() => navigate({ name: 'store' })}><IconBack width={14} height={14} /> Bookstore</button></header>
      <div className="lib-scroll checkout-scroll">
        <h1 className="store-page-title">Your cart</h1>
        {!cart ? <div className="checkout-wait" aria-busy="true">Loading…</div> : !cart.items.length ? (
          <div className="store-empty"><h3>Your cart is empty.</h3><button className="btn" onClick={() => navigate({ name: 'store' })}>Browse the bookstore</button></div>
        ) : <>
          <ul className="cart-list">
            {cart.items.map(p => (
              <li key={p.id}>
                <RemoteCover url={p.coverUrl} title={p.title} author={p.authors.join(', ')} />
                <div><strong>{p.title}</strong><em>{p.authors.join(', ')}</em><small>{p.edition} · {p.format.toUpperCase()}</small></div>
                <span>{money(p.price.amountMinor, p.price.currency)}</span>
                <button className="link-btn" onClick={() => removeFromCart(p.id)}>Remove</button>
              </li>
            ))}
          </ul>
          {cart.mixedCurrencies ? <p className="store-note">These books are priced in different currencies and cannot be paid together. Buy them one at a time.</p> : (
            <dl className="checkout-totals">
              <div><dt>Subtotal</dt><dd>{money(cart.subtotalMinor!, cart.currency!)}</dd></div>
              {!!cart.taxMinor && <div><dt>{cart.taxLabel}</dt><dd>{money(cart.taxMinor, cart.currency!)}</dd></div>}
              <div className="total"><dt>Total</dt><dd>{money(cart.totalMinor!, cart.currency!)}</dd></div>
            </dl>
          )}
          <div className="buy-actions"><button className="btn primary" disabled={cart.mixedCurrencies} onClick={() => navigate({ name: 'checkout', fromCart: true })}>Checkout</button></div>
        </>}
      </div>
    </div>
  )
}
