// Catalogue requests: through the backend (Rust on the desktop, fetch in the
// web app), cached briefly in memory, de-duplicated while in flight and
// limited to a few at a time so storefront sections never flood a source.
import { backend, toError } from '../../lib/backend'
import { diagnostics } from '../../discover/providers'

const TTL = 15 * 60_000
const cache = new Map<string, { at: number; value: unknown }>()
const inflight = new Map<string, Promise<unknown>>()
const MAX_PARALLEL = 3
let running = 0
const waiting: (() => void)[] = []

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>(r => waiting.push(r))
  running++
  try { return await fn() } finally { running--; waiting.shift()?.() }
}

export async function getJson<T>(url: string, headers: [string, string][] = [], cacheKey = url): Promise<T> {
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < TTL) return hit.value as T
  const running = inflight.get(cacheKey)
  if (running) return running as Promise<T>
  const started = performance.now()
  const p = slot(() => backend.netFetchText(url, headers)).then(r => {
    const value = JSON.parse(r.text) as T
    cache.set(cacheKey, { at: Date.now(), value })
    if (cache.size > 400) cache.delete(cache.keys().next().value!)
    diagnostics.unshift({ at: Date.now(), url: redact(url), ms: Math.round(performance.now() - started), ok: true, detail: `${Math.round(r.text.length / 1024)} KB` })
    diagnostics.length = Math.min(diagnostics.length, 40)
    return value
  }, e => {
    const err = toError(e)
    diagnostics.unshift({ at: Date.now(), url: redact(url), ms: Math.round(performance.now() - started), ok: false, detail: `${err.kind}: ${err.message}` })
    diagnostics.length = Math.min(diagnostics.length, 40)
    throw err
  }).finally(() => inflight.delete(cacheKey))
  inflight.set(cacheKey, p)
  return p as Promise<T>
}

/** Never show API keys in diagnostics. */
const redact = (url: string) => url.replace(/([?&]key=)[^&]+/, '$1…')

export function clearCatalogueCache() { cache.clear() }
