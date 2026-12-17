// Accounts and sessions.
//  - Passwords: scrypt (N=2^15, r=8, p=1) with a random 16-byte salt per account.
//  - Sessions: 256-bit random bearer tokens; only their SHA-256 is stored.
//  - Password reset: single-use tokens valid for 30 minutes. With no mail
//    provider configured the message goes to the development outbox.
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError, RateLimiter, bad, reply, type Req, type Router } from './http.js'
import { newId, randomToken, sha256, type Ctx } from './context.js'
import { EMAIL, obj, str } from './validate.js'
import { json } from './db.js'
import { testingAllowed } from './config.js'

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, o: crypto.ScryptOptions) => Promise<Buffer>
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const SESSION_DAYS = 30

export interface User {
  id: string
  email: string
  display_name: string
  role: 'reader' | 'admin'
  created_at: number
  onboarding_completed_at: number | null
  preferences: string
  privacy: string
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16)
  const key = await scrypt(pw.normalize('NFKC'), salt, 32, SCRYPT)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, key] = stored.split('$')
  if (alg !== 'scrypt') return false
  const expected = Buffer.from(key, 'base64')
  const got = await scrypt(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: +n, r: +r, p: +p, maxmem: SCRYPT.maxmem })
  return crypto.timingSafeEqual(expected, got)
}

// A fixed hash to compare against when the e-mail is unknown, so that response
// times do not reveal which addresses have accounts.
let dummyHash: Promise<string> | null = null

export function publicUser(u: User) {
  return {
    id: u.id, email: u.email, displayName: u.display_name, role: u.role, createdAt: u.created_at,
    onboardingCompletedAt: u.onboarding_completed_at,
    preferences: json(u.preferences, {}), privacy: json(u.privacy, { analytics: true }),
  }
}

function bearer(req: Req): string | null {
  const h = req.headers.authorization
  if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7).trim()
  return null
}

export function userFromRequest(ctx: Ctx, req: Req): User | null {
  const token = bearer(req)
  if (!token || token.length > 200) return null
  const hash = sha256(token)
  const now = ctx.now()
  const row = ctx.db.get<User & { expires_at: number; last_seen_at: number }>(
    'SELECT u.*, s.expires_at, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', hash)
  if (!row || row.expires_at < now) return null
  // Sliding expiry, written at most once an hour.
  if (now - row.last_seen_at > 3600_000)
    ctx.db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?', now, now + SESSION_DAYS * 86400_000, hash)
  return row
}

export function requireUser(ctx: Ctx, req: Req): User {
  const u = userFromRequest(ctx, req)
  if (!u) throw new HttpError(401, 'unauthenticated', 'Please sign in')
  return u
}

/** Administration exists only outside production and only for admin accounts. */
export function requireAdmin(ctx: Ctx, req: Req): User {
  if (!testingAllowed(ctx.config)) throw new HttpError(404, 'not_found', 'Not found')
  const u = requireUser(ctx, req)
  if (u.role !== 'admin') throw new HttpError(403, 'forbidden', 'This area is for administrators')
  return u
}

function createSession(ctx: Ctx, userId: string, client: string) {
  const token = randomToken('sol')
  const now = ctx.now()
  ctx.db.run('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, client) VALUES (?, ?, ?, ?, ?, ?)',
    sha256(token), userId, now, now, now + SESSION_DAYS * 86400_000, client.slice(0, 80))
  return token
}

const password = (v: unknown, name = 'Password') => {
  const s = typeof v === 'string' ? v : ''
  if (s.length < 10) throw bad(`${name} must be at least 10 characters`, 'weak_password')
  if (s.length > 200) throw bad(`${name} is too long`)
  return s
}
const email = (v: unknown) => str(v, 'E-mail address', { max: 254, pattern: EMAIL }).toLowerCase()

export function authRoutes(r: Router, ctx: Ctx) {
  const limiter = new RateLimiter(ctx.config.env === 'test' ? 1000 : 10, 60_000)

  r.post('/api/auth/register', async req => {
    limiter.check(`register:${req.ip}`)
    const b = obj(req.body)
    const mail = email(b.email)
    const pw = password(b.password)
    const name = str(b.displayName, 'Name', { max: 80, optional: true })
    const hash = await hashPassword(pw)
    const now = ctx.now()
    const id = newId('usr')
    // The first account on a development server administers it; ADMIN_EMAILS adds others.
    const first = !ctx.db.get('SELECT 1 FROM users LIMIT 1')
    const role = ctx.config.adminEmails.includes(mail) || (first && testingAllowed(ctx.config)) ? 'admin' : 'reader'
    try {
      ctx.db.run('INSERT INTO users (id, email, password_hash, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, mail, hash, name, role, now, now)
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new HttpError(409, 'email_taken', 'An account with this e-mail address already exists. Sign in instead.')
      throw e
    }
    const token = createSession(ctx, id, String(req.headers['user-agent'] ?? ''))
    return reply(201, { token, user: publicUser(ctx.db.get<User>('SELECT * FROM users WHERE id = ?', id)!) })
  })

  r.post('/api/auth/login', async req => {
    limiter.check(`login:${req.ip}`)
    const b = obj(req.body)
    const mail = email(b.email)
    const pw = typeof b.password === 'string' ? b.password : ''
    limiter.check(`login:${mail}`)
    const u = ctx.db.get<User & { password_hash: string }>('SELECT * FROM users WHERE email = ?', mail)
    dummyHash ??= hashPassword('not-a-real-password')
    const ok = await verifyPassword(pw, u?.password_hash ?? await dummyHash)
    if (!u || !ok) throw new HttpError(401, 'invalid_credentials', 'The e-mail address or password is not correct')
    const token = createSession(ctx, u.id, String(req.headers['user-agent'] ?? ''))
    return { token, user: publicUser(u) }
  })

  r.post('/api/auth/logout', req => {
    const t = bearer(req)
    if (t) ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(t))
    return reply(204)
  })

  r.get('/api/auth/me', req => ({ user: publicUser(requireUser(ctx, req)) }))

  r.post('/api/auth/password-reset/request', req => {
    limiter.check(`reset:${req.ip}`)
    const mail = email(obj(req.body).email)
    const u = ctx.db.get<User>('SELECT * FROM users WHERE email = ?', mail)
    if (u) {
      const token = randomToken('rst')
      const now = ctx.now()
      ctx.db.run('INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', sha256(token), u.id, now, now + 30 * 60_000)
      const link = `${ctx.config.appUrl.replace(/\/$/, '')}/?reset=${encodeURIComponent(token)}`
      ctx.db.run('INSERT INTO outbox (recipient, subject, body, created_at) VALUES (?, ?, ?, ?)', u.email, 'Reset your Solaced password',
        `Someone asked to reset the password of your Solaced account.\n\nOpen this link within 30 minutes to choose a new password:\n${link}\n\nReset code: ${token}\n\nIf this was not you, ignore this message.`, now)
      // No mail provider: outside production the developer finds the link in the server console and the admin outbox.
      if (testingAllowed(ctx.config)) ctx.log(`password reset link for ${u.email}: ${link}`)
    }
    // The same answer whether or not the address has an account.
    return { ok: true, delivery: 'outbox' }
  })

  r.post('/api/auth/password-reset/confirm', async req => {
    limiter.check(`reset-confirm:${req.ip}`)
    const b = obj(req.body)
    const token = str(b.token, 'Reset code', { max: 200 })
    const pw = password(b.password, 'New password')
    const row = ctx.db.get<{ user_id: string; expires_at: number; used_at: number | null }>('SELECT * FROM password_resets WHERE token_hash = ?', sha256(token))
    if (!row || row.used_at || row.expires_at < ctx.now()) throw new HttpError(400, 'invalid_token', 'This reset link has expired or was already used. Ask for a new one.')
    const hash = await hashPassword(pw)
    ctx.db.tx(() => {
      ctx.db.run('UPDATE password_resets SET used_at = ? WHERE token_hash = ?', ctx.now(), sha256(token))
      ctx.db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hash, ctx.now(), row.user_id)
      ctx.db.run('DELETE FROM sessions WHERE user_id = ?', row.user_id)
    })
    return { ok: true }
  })

  r.post('/api/auth/password', async req => {
    const u = requireUser(ctx, req)
    limiter.check(`password:${u.id}`)
    const b = obj(req.body)
    const full = ctx.db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', u.id)!
    if (!await verifyPassword(typeof b.currentPassword === 'string' ? b.currentPassword : '', full.password_hash))
      throw new HttpError(400, 'invalid_credentials', 'The current password is not correct')
    const hash = await hashPassword(password(b.newPassword, 'New password'))
    const keep = sha256(bearer(req)!)
    ctx.db.tx(() => {
      ctx.db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hash, ctx.now(), u.id)
      ctx.db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', u.id, keep)
    })
    return { ok: true }
  })

  r.get('/api/auth/sessions', req => {
    const u = requireUser(ctx, req)
    const mine = sha256(bearer(req)!)
    return ctx.db.all<{ token_hash: string; created_at: number; last_seen_at: number; client: string }>(
      'SELECT token_hash, created_at, last_seen_at, client FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC', u.id)
      .map(s => ({ id: s.token_hash.slice(0, 12), current: s.token_hash === mine, createdAt: s.created_at, lastSeenAt: s.last_seen_at, client: s.client }))
  })

  r.post('/api/auth/sessions/revoke-others', req => {
    const u = requireUser(ctx, req)
    ctx.db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', u.id, sha256(bearer(req)!))
    return { ok: true }
  })

  // Development outbox (reset messages). Admin only, never in production.
  r.get('/api/dev/outbox', req => {
    requireAdmin(ctx, req)
    return ctx.db.all('SELECT id, recipient, subject, body, created_at AS createdAt FROM outbox ORDER BY id DESC LIMIT 50')
  })
}
