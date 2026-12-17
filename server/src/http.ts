// A small HTTP layer: routing, JSON bodies with size limits, CORS for the
// reader app's origins, rate limits and uniform errors. No framework needed.
import type { IncomingMessage, ServerResponse } from 'node:http'

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: Record<string, unknown>) { super(message) }
}
export const bad = (message: string, code = 'invalid') => new HttpError(400, code, message)
export const notFound = (what = 'Not found') => new HttpError(404, 'not_found', what)

export interface Req {
  method: string
  path: string
  query: URLSearchParams
  params: Record<string, string>
  headers: IncomingMessage['headers']
  ip: string
  /** Raw body bytes (webhooks need them unchanged for signature checks). */
  raw: Buffer
  body: unknown
}
/** A response with an explicit status, a raw body or headers. Anything else a handler returns is sent as JSON. */
export class Reply {
  constructor(public status: number, public json?: unknown, public body?: Buffer | string, public type?: string, public headers?: Record<string, string>) {}
}
export type Handler = (req: Req) => Promise<unknown> | unknown

interface Route { method: string; parts: string[]; handler: Handler; raw: boolean }

export class Router {
  private routes: Route[] = []
  on(method: string, pattern: string, handler: Handler, opts: { raw?: boolean } = {}) {
    this.routes.push({ method, parts: pattern.split('/').filter(Boolean), handler, raw: !!opts.raw })
    return this
  }
  get(p: string, h: Handler) { return this.on('GET', p, h) }
  post(p: string, h: Handler, o?: { raw?: boolean }) { return this.on('POST', p, h, o) }
  put(p: string, h: Handler) { return this.on('PUT', p, h) }
  patch(p: string, h: Handler) { return this.on('PATCH', p, h) }
  delete(p: string, h: Handler) { return this.on('DELETE', p, h) }
  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const segs = path.split('/').filter(Boolean)
    let allowed = false
    for (const r of this.routes) {
      if (r.parts.length !== segs.length) continue
      const params: Record<string, string> = {}
      let ok = true
      for (let i = 0; i < segs.length; i++) {
        const p = r.parts[i]
        if (p.startsWith(':')) {
          try { params[p.slice(1)] = decodeURIComponent(segs[i]) } catch { ok = false; break }
        } else if (p !== segs[i]) { ok = false; break }
      }
      if (!ok) continue
      if (r.method !== method) { allowed = true; continue }
      return { route: r, params }
    }
    if (allowed) throw new HttpError(405, 'method_not_allowed', 'Method not allowed')
    return null
  }
}

const MAX_BODY = 256 * 1024

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY) throw new HttpError(413, 'too_large', 'Request body too large')
    chunks.push(c as Buffer)
  }
  return Buffer.concat(chunks)
}

export function createHandler(router: Router, opts: { origins: string[]; log?: (line: string) => void }) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin
    const corsOk = !!origin && opts.origins.includes(origin)
    const headers: Record<string, string> = {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    }
    if (corsOk) Object.assign(headers, {
      'Access-Control-Allow-Origin': origin!,
      Vary: 'Origin',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Max-Age': '600',
    })
    const send = (status: number, body: Buffer | string, type = 'application/json; charset=utf-8', extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': type, ...extra })
      res.end(body)
    }
    const started = Date.now()
    const url = new URL(req.url ?? '/', 'http://localhost')
    try {
      if (req.method === 'OPTIONS') { res.writeHead(corsOk ? 204 : 403, headers); res.end(); return }
      // A browser request from an origin that is not the reader app is refused.
      if (origin && !corsOk) throw new HttpError(403, 'origin_not_allowed', 'This origin may not use the Solaced API')
      const m = router.match(req.method ?? 'GET', url.pathname)
      if (!m) throw notFound()
      const raw = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req)
      let body: unknown = undefined
      if (!m.route.raw && raw.length) {
        if (!String(req.headers['content-type'] ?? '').includes('application/json')) throw new HttpError(415, 'unsupported_media_type', 'Send JSON')
        try { body = JSON.parse(raw.toString('utf8')) } catch { throw bad('The request body is not valid JSON') }
      }
      const out = await m.route.handler({
        method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, params: m.params,
        headers: req.headers, ip: req.socket.remoteAddress ?? '', raw, body,
      })
      if (out instanceof Reply) {
        if (out.body !== undefined) send(out.status, out.body, out.type ?? 'application/octet-stream', out.headers)
        else if (out.json === undefined) { res.writeHead(out.status, { ...headers, ...out.headers }); res.end() }
        else send(out.status, JSON.stringify(out.json), undefined, out.headers)
      } else if (out === undefined) { res.writeHead(204, headers); res.end() }
      else send(200, JSON.stringify(out))
    } catch (e) {
      const err = e instanceof HttpError ? e : new HttpError(500, 'internal', 'Something went wrong on the server')
      if (!(e instanceof HttpError)) opts.log?.(`error ${req.method} ${url.pathname}: ${(e as Error)?.stack ?? e}`)
      send(err.status, JSON.stringify({ error: { code: err.code, message: err.message, ...err.extra } }))
    } finally {
      opts.log?.(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`)
    }
  }
}

/** Fixed-window rate limiter kept in memory. */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>()
  constructor(private limit: number, private windowMs: number) {}
  check(key: string) {
    const now = Date.now()
    const h = this.hits.get(key)
    if (!h || h.reset < now) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); return }
    if (++h.n > this.limit) throw new HttpError(429, 'rate_limited', 'Too many attempts. Please wait a moment and try again.', { retryAfterSeconds: Math.ceil((h.reset - now) / 1000) })
    if (this.hits.size > 10000) for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k)
  }
}

export const reply = (status: number, json?: unknown) => new Reply(status, json)
export const file = (body: Buffer, type: string, headers?: Record<string, string>) => new Reply(200, undefined, body, type, headers)
