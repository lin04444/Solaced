// The last known state of each catalogue source, shown in Settings and used to
// choose which source fills the storefront.
import { create } from 'zustand'
import type { ProviderState } from '../model'

interface Health { state: ProviderState; message: string; at: number }
export const useHealth = create<Record<string, Health>>(() => ({}))

export function setHealth(id: string, state: ProviderState, message: string) {
  const prev = useHealth.getState()[id]
  if (prev && prev.state === state && prev.message === message && Date.now() - prev.at < 5000) return
  useHealth.setState({ [id]: { state, message, at: Date.now() } })
}

export const providerHealth = (id: string): Health => useHealth.getState()[id] ?? { state: 'metadata', message: '', at: 0 }
