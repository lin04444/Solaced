// Starts a Solaced service on a free port with its own temporary database.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createApp, type AppOptions } from '../../server/src/app.js'
import { readConfig } from '../../server/src/config.js'

export async function startService(env: Record<string, string> = {}, o: Omit<AppOptions, 'config'> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solaced-test-'))
  const config = readConfig({ SOLACED_ENV: 'test', SOLACED_DATA_DIR: dir, POPULARITY_SYNC: 'off', ...env })
  const app = createApp({ config, log: () => {}, ...o })
  await new Promise<void>(r => app.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const call = async <T = any>(p: string, init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string>; raw?: string } = {}) => {
    const headers: Record<string, string> = { ...init.headers }
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    if (init.token) headers.Authorization = `Bearer ${init.token}`
    const res = await fetch(base + p, { method: init.method ?? (init.body !== undefined || init.raw !== undefined ? 'POST' : 'GET'), headers, body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)) })
    const text = await res.text()
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T, headers: res.headers, text }
  }
  const register = async (email: string, password = 'a long enough password') => {
    const r = await call('/api/auth/register', { body: { email, password, displayName: email.split('@')[0] } })
    if (r.status !== 201) throw new Error(`register failed: ${r.status} ${r.text}`)
    return r.body as { token: string; user: { id: string; role: string } }
  }
  const close = async () => { await new Promise(r => app.server.close(r)); app.db.close(); fs.rmSync(dir, { recursive: true, force: true }) }
  return { app, base, call, register, close }
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export const key = () => 'k-' + Math.random().toString(36).slice(2, 12)
