// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startService } from './helpers.js'

let s: Awaited<ReturnType<typeof startService>>
beforeAll(async () => { s = await startService() })
afterAll(async () => { await s.close() })

describe('accounts', () => {
  it('registers, rejects duplicates and weak passwords, stores no plain password', async () => {
    const a = await s.register('reader@example.test')
    expect(a.token).toMatch(/^sol_/)
    expect((await s.call('/api/auth/register', { body: { email: 'READER@example.test', password: 'a long enough password' } })).status).toBe(409)
    expect((await s.call('/api/auth/register', { body: { email: 'x@example.test', password: 'short' } })).status).toBe(400)
    const row = s.app.db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE email = ?', 'reader@example.test')!
    expect(row.password_hash).toMatch(/^scrypt\$/)
    expect(row.password_hash).not.toContain('a long enough password')
    const tok = s.app.db.get<{ token_hash: string }>('SELECT token_hash FROM sessions LIMIT 1')!
    expect(tok.token_hash).not.toBe(a.token)
  })

  it('signs in and out; a revoked session no longer works', async () => {
    const bad = await s.call('/api/auth/login', { body: { email: 'reader@example.test', password: 'wrong password!!' } })
    expect(bad.status).toBe(401)
    const r = await s.call('/api/auth/login', { body: { email: 'reader@example.test', password: 'a long enough password' } })
    expect(r.status).toBe(200)
    const me = await s.call('/api/auth/me', { token: r.body.token })
    expect(me.body.user.email).toBe('reader@example.test')
    await s.call('/api/auth/logout', { method: 'POST', token: r.body.token })
    expect((await s.call('/api/auth/me', { token: r.body.token })).status).toBe(401)
  })

  it('resets a password with a single-use token', async () => {
    await s.call('/api/auth/password-reset/request', { body: { email: 'reader@example.test' } })
    const mail = s.app.db.get<{ body: string }>('SELECT body FROM outbox ORDER BY id DESC LIMIT 1')!
    const token = /reset=([\w-]+)/.exec(mail.body)![1]
    expect((await s.call('/api/auth/password-reset/confirm', { body: { token, password: 'another long password' } })).status).toBeLessThan(300)
    expect((await s.call('/api/auth/password-reset/confirm', { body: { token, password: 'yet another password' } })).status).toBe(400)
    expect((await s.call('/api/auth/login', { body: { email: 'reader@example.test', password: 'another long password' } })).status).toBe(200)
  })

  it('keeps preferences, onboarding, library and wishlist per account', async () => {
    const a = await s.register('a@example.test'), b = await s.register('b@example.test')
    const prefs = { genres: ['fantasy', 'history'], formats: ['series'], languages: ['en', 'de'], lengths: ['long'], seriesStatus: 'any', era: 'both', adventurousness: 0.6, obscurity: 0.2, skipped: [] }
    const done = await s.call('/api/me/onboarding/complete', { body: { preferences: prefs }, token: a.token })
    expect(done.body.user.onboardingCompletedAt).toBeTruthy()
    expect(done.body.user.preferences.genres).toEqual(['fantasy', 'history'])
    expect((await s.call('/api/me/preferences', { method: 'PUT', body: { ...prefs, genres: ['not-a-genre'] }, token: a.token })).status).toBe(400)

    await s.call('/api/me/library/isbn:9780000000001', { method: 'PUT', body: { title: 'Private book', author: 'A', status: 'reading' }, token: a.token })
    await s.call('/api/me/progress/isbn:9780000000001', { method: 'PUT', body: { progress: 0.4, chapter: 'Two', location: 'epubcfi(/6/4)', updatedAt: Date.now() }, token: a.token })
    await s.call('/api/me/wishlist/google-books:abc', { method: 'PUT', body: { title: 'Wished', author: 'W' }, token: a.token })

    const libA = await s.call('/api/me/library', { token: a.token })
    expect(libA.body[0].progress).toBeCloseTo(0.4)
    const libB = await s.call('/api/me/library', { token: b.token })
    expect(libB.body).toEqual([])
    expect((await s.call('/api/me/wishlist', { token: b.token })).body).toEqual([])
    expect((await s.call('/api/me', { token: b.token })).body.user.onboardingCompletedAt).toBeNull()
    // B cannot change A's progress: the key is looked up within B's own library only.
    expect((await s.call('/api/me/progress/isbn:9780000000001', { method: 'PUT', body: { progress: 0.9, chapter: 'x', location: 'x', updatedAt: Date.now() }, token: b.token })).status).toBe(404)
    expect((await s.call('/api/me/library', { token: a.token })).body[0].progress).toBeCloseTo(0.4)
  })

  it('refuses requests without a session and from unknown origins', async () => {
    expect((await s.call('/api/me/library')).status).toBe(401)
    expect((await s.call('/api/health', { headers: { Origin: 'https://evil.example' } })).status).toBe(403)
    const ok = await s.call('/api/health', { headers: { Origin: 'http://localhost:1420' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:1420')
  })

  it('admin routes need an admin account', async () => {
    const first = s.app.db.get<{ role: string }>('SELECT role FROM users ORDER BY created_at LIMIT 1')!
    expect(first.role).toBe('admin')
    const reader = await s.register('plain@example.test')
    expect(reader.user.role).toBe('reader')
    expect((await s.call('/api/admin/status', { token: reader.token })).status).toBe(403)
  })
})
