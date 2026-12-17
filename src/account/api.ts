// Client for the Solaced service (accounts, purchases, charts). The service
// address comes from Settings → Account, then VITE_SOLACED_API, then the local
// default. Requests carry the session token; nothing else identifies the reader.
import { useStore } from '../lib/store'

export const DEFAULT_SERVER = (import.meta.env.VITE_SOLACED_API as string | undefined) || 'http://127.0.0.1:8787'

export function serverUrl(): string {
  const s = useStore.getState().settings.account?.serverUrl?.trim()
  return (s || DEFAULT_SERVER).replace(/\/+$/, '')
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message) }
  /** The service could not be reached at all. */
  get offline() { return this.status === 0 }
}

let token: string | null = null
export const setToken = (t: string | null) => { token = t }
export const getToken = () => token

export async function api<T = unknown>(path: string, o: { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...o.headers }
  if (o.body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 20_000)
  o.signal?.addEventListener('abort', () => ctl.abort())
  let res: Response
  try {
    res = await fetch(serverUrl() + path, { method: o.method ?? (o.body === undefined ? 'GET' : 'POST'), headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch (e) {
    if (o.signal?.aborted) throw e
    throw new ApiError(0, 'offline', 'The Solaced service cannot be reached. Check that it is running (npm run server) and the address in Settings → Account.')
  } finally { clearTimeout(timer) }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `The service answered ${res.status}`, (err ?? {}) as Record<string, unknown>)
  }
  return data as T
}

export const absoluteUrl = (path: string) => serverUrl() + path
