// Bookstore UI state: editions seen this session (so a detail page opens
// instantly), shelf loading with de-duplication, and the store's own search.
import { create } from 'zustand'
import { useStore } from '../lib/store'
import { secret } from './secrets'
import type { Edition } from './model'
import type { SearchField } from './catalogue/types'
import { googleUsable } from './catalogue'

const seen = new Map<string, Edition>()
export function rememberEditions(list: Edition[]) {
  for (const e of list) {
    const prev = seen.get(e.key)
    if (!prev || prev.partial || !e.partial) seen.set(e.key, e)
  }
  if (seen.size > 3000) for (const k of [...seen.keys()].slice(0, 1000)) seen.delete(k)
}
export const editionByKey = (key: string) => seen.get(key)

export type ShelfState = { items: Edition[]; state: 'loading' | 'done' | 'error'; error: string | null }
export const useShelves = create<Record<string, ShelfState>>(() => ({}))
const pending = new Map<string, Promise<void>>()

/** A key for everything that changes what curated shelves contain. */
export function catalogueSignature() {
  const s = useStore.getState().settings.store
  return [googleUsable() ? 'g' : '', secret('googleBooksKey') ? 'k' : '', s.language, s.region ?? '', s.disabled.join(',')].join('|')
}

export function loadShelf(id: string, load: (progress: (items: Edition[]) => void) => Promise<Edition[]>, force = false) {
  const key = `${id}@${catalogueSignature()}`
  const cur = useShelves.getState()[key]
  if (!force && (pending.has(key) || cur?.state === 'done')) return key
  const set = (p: ShelfState) => useShelves.setState({ [key]: p })
  set({ items: cur?.items ?? [], state: 'loading', error: null })
  const job = load(items => { rememberEditions(items); set({ items, state: 'loading', error: null }) })
    .then(items => { rememberEditions(items); set({ items, state: 'done', error: null }) },
      e => set({ items: useShelves.getState()[key]?.items ?? [], state: 'error', error: e instanceof Error ? e.message : String(e) }))
    .finally(() => pending.delete(key))
  pending.set(key, job)
  return key
}

export function resetShelves() { useShelves.setState({}, true) }

export interface StoreFilters {
  language: string
  fromYear: number | null
  ebooksOnly: boolean
  price: 'any' | 'free' | 'paid'
  source: 'all' | 'google-books' | 'open-library'
  purchasable: boolean
  genre: string
}

export const DEFAULT_FILTERS: StoreFilters = { language: '', fromYear: null, ebooksOnly: false, price: 'any', source: 'all', purchasable: false, genre: '' }

export const useStoreSearch = create<{ text: string; field: SearchField; filters: StoreFilters }>(() => ({ text: '', field: 'all', filters: DEFAULT_FILTERS }))
