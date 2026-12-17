// The signed-in reader's cart, as the service holds it.
import { create } from 'zustand'
import type { Cart } from '../account/types'
import { isSignedIn, onAccountChange } from '../account/session'
import { addToCart as add, getCart, removeFromCart as remove } from './api'

export const useCart = create<{ cart: Cart | null }>(() => ({ cart: null }))

export async function loadCart() {
  if (!isSignedIn()) { useCart.setState({ cart: null }); return null }
  const cart = await getCart().catch(() => null)
  useCart.setState({ cart })
  return cart
}
export async function addToCart(productId: string) { const cart = await add(productId); useCart.setState({ cart }); return cart }
export async function removeFromCart(productId: string) { const cart = await remove(productId); useCart.setState({ cart }); return cart }

onAccountChange(() => { loadCart().catch(() => {}) })
