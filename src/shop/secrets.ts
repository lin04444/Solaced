// API keys the reader enters (e.g. a Google Books key). Kept in the local
// database under a separate key that is never written to backups or to
// exported settings, and never shown in diagnostics.
import { saveKv, useStore } from '../lib/store'

export interface Secrets { googleBooksKey?: string }

export function secret<K extends keyof Secrets>(k: K): Secrets[K] {
  const s = useStore.getState().kv.secrets as Secrets | undefined
  return s?.[k]?.trim() || undefined
}

export async function setSecret<K extends keyof Secrets>(k: K, v: Secrets[K]) {
  const s = { ...((useStore.getState().kv.secrets as Secrets | undefined) ?? {}) }
  if (v) s[k] = v
  else delete s[k]
  await saveKv('secrets', s)
}
