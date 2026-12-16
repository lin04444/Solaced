// Discover session state: remote books seen in this session, recently viewed
// titles and search history (both stored locally, never sent anywhere).
import { create } from 'zustand'
import { saveKv, useStore } from '../lib/store'
import type { RemoteBook } from './types'

const key = (providerId: string, id: string) => `${providerId}:${id}`

export const useDiscover = create<{ books: Record<string, RemoteBook>; shelf: { providerId: string; id: string; title: string; feed?: boolean } | null; query: string }>(() => ({
  books: {}, shelf: null, query: '',
}))

export function rememberBooks(list: RemoteBook[]) {
  const books = { ...useDiscover.getState().books }
  for (const b of list) {
    const k = key(b.providerId, b.id)
    // Never replace full details with a summary.
    if (!books[k] || books[k].partial || !b.partial) books[k] = b
  }
  useDiscover.setState({ books })
}

export function remoteBook(providerId: string, id: string): RemoteBook | undefined {
  return useDiscover.getState().books[key(providerId, id)] ?? recentlyViewed().find(b => b.providerId === providerId && b.id === id)
}

export function recentlyViewed(): RemoteBook[] {
  const v = useStore.getState().kv.discoverRecent
  return Array.isArray(v) ? (v as RemoteBook[]) : []
}

export function addRecentlyViewed(b: RemoteBook) {
  const list = [b, ...recentlyViewed().filter(x => !(x.providerId === b.providerId && x.id === b.id))].slice(0, 12)
  return saveKv('discoverRecent', list)
}

export function searchHistory(): string[] {
  const v = useStore.getState().kv.discoverSearches
  return Array.isArray(v) ? (v as string[]) : []
}

export function addSearch(q: string) {
  const t = q.trim()
  if (t.length < 2) return
  const list = [t, ...searchHistory().filter(x => x.toLocaleLowerCase() !== t.toLocaleLowerCase())].slice(0, 8)
  return saveKv('discoverSearches', list)
}

export function clearDiscoverHistory() {
  saveKv('discoverSearches', [])
  return saveKv('discoverRecent', [])
}
