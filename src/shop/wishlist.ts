// The wishlist: catalogue books with just enough of each entry to show it
// offline. With an account it belongs to the account (kept on the Solaced
// service); without one it stays on this device.
import { saveKv, useStore } from '../lib/store'
import { authorLine, type Edition } from './model'

export interface WishItem {
  key: string
  title: string
  author: string
  cover: string | null
  isbn: string | null
  addedAt: number
}

export function wishlist(): WishItem[] {
  const v = useStore.getState().kv.wishlist
  return Array.isArray(v) ? (v as WishItem[]) : []
}

export const useWishlist = () => (useStore(s => s.kv.wishlist) as WishItem[] | undefined) ?? []

export const inWishlist = (key: string) => wishlist().some(w => w.key === key)

async function remote(fn: (api: typeof import('../account/api').api) => Promise<unknown>) {
  const [{ api }, { isSignedIn }] = await Promise.all([import('../account/api'), import('../account/session')])
  if (isSignedIn()) await fn(api).catch(() => {})
}

export async function addToWishlist(item: WishItem) {
  if (inWishlist(item.key)) return
  await saveKv('wishlist', [item, ...wishlist()].slice(0, 500))
  await remote(api => api(`/api/me/wishlist/${encodeURIComponent(item.key)}`, { method: 'PUT', body: item }))
  import('../account/session').then(m => m.signal(item.key, 'wishlist')).catch(() => {})
}

export async function toggleWishlist(e: Edition) {
  if (inWishlist(e.key)) return removeFromWishlist(e.key)
  return addToWishlist({ key: e.key, title: e.title, author: authorLine(e), cover: e.cover.thumb, isbn: e.isbn13[0] ?? null, addedAt: Date.now() })
}

export async function removeFromWishlist(key: string) {
  await saveKv('wishlist', wishlist().filter(w => w.key !== key))
  await remote(api => api(`/api/me/wishlist/${encodeURIComponent(key)}`, { method: 'DELETE' }))
}

/** On sign-in the account's wishlist replaces the device's (which is kept aside); on sign-out it comes back. */
export async function switchWishlist(signedIn: boolean) {
  const { api } = await import('../account/api')
  if (signedIn) {
    const kv = useStore.getState().kv
    if (!Array.isArray(kv.wishlistDevice)) await saveKv('wishlistDevice', wishlist())
    const items = await api<(WishItem & { addedAt: number })[]>('/api/me/wishlist').catch(() => null)
    if (items) await saveKv('wishlist', items.filter(i => i && typeof i.key === 'string'))
  } else {
    const device = useStore.getState().kv.wishlistDevice
    await saveKv('wishlist', Array.isArray(device) ? device : [])
    await saveKv('wishlistDevice', null)
  }
}
