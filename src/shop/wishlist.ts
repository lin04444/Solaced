// The wishlist: a small local list of catalogue books, with just enough of
// each entry to show it offline. Refreshed from the catalogue when opened.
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

export async function toggleWishlist(e: Edition) {
  const list = wishlist()
  if (list.some(w => w.key === e.key)) await saveKv('wishlist', list.filter(w => w.key !== e.key))
  else await saveKv('wishlist', [{ key: e.key, title: e.title, author: authorLine(e), cover: e.cover.thumb, isbn: e.isbn13[0] ?? null, addedAt: Date.now() }, ...list].slice(0, 500))
}

export async function removeFromWishlist(key: string) { await saveKv('wishlist', wishlist().filter(w => w.key !== key)) }
