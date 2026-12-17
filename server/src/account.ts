// Everything that belongs to one reader. Every query is scoped by the user id
// of the authenticated session; no route takes a user id from the client.
import { HttpError, bad, reply, type Router } from './http.js'
import { publicUser, requireUser, verifyPassword, type User } from './auth.js'
import type { Ctx } from './context.js'
import { json } from './db.js'
import { bool, int, obj, oneOf, str, strList } from './validate.js'

export const GENRES = ['fantasy', 'science-fiction', 'romance', 'historical-fiction', 'mystery', 'thriller', 'adventure', 'literary-fiction', 'classics',
  'philosophy', 'psychology', 'business', 'history', 'biography', 'light-novels', 'webnovels', 'progression-fantasy', 'cultivation', 'contemporary-fiction'] as const
export const FORMATS = ['novels', 'webnovels', 'light-novels', 'short-stories', 'non-fiction', 'series', 'standalone'] as const
export const LENGTHS = ['short', 'medium', 'long', 'epic'] as const

export function readPreferences(v: unknown) {
  const b = obj(v, 'preferences')
  return {
    genres: strList(b.genres, 'genres', { allowed: GENRES }),
    formats: strList(b.formats, 'formats', { allowed: FORMATS }),
    languages: strList(b.languages, 'languages', { max: 12, itemMax: 8 }).map(s => s.toLowerCase()).filter(s => /^[a-z]{2,3}$/.test(s)),
    lengths: strList(b.lengths, 'lengths', { allowed: LENGTHS }),
    seriesStatus: oneOf(b.seriesStatus, 'seriesStatus', ['ongoing', 'completed', 'any'] as const, 'any'),
    era: oneOf(b.era, 'era', ['modern', 'classic', 'both'] as const, 'both'),
    // 0 = familiar, 1 = experimental; 0 = popular, 1 = lesser known
    adventurousness: b.adventurousness === undefined ? 0.35 : int(b.adventurousness, 'adventurousness', { min: 0, max: 1 }),
    obscurity: b.obscurity === undefined ? 0.35 : int(b.obscurity, 'obscurity', { min: 0, max: 1 }),
    skipped: strList(b.skipped, 'skipped', { max: 10, itemMax: 20 }),
  }
}

const KEY = { max: 300, pattern: /^[\w:./@#+-]+$/ }
const now = (ctx: Ctx) => ctx.now()

interface LibraryRow {
  book_key: string; title: string; authors: string; cover_url: string | null; source: string; status: string; favourite: number
  subjects: string; language: string | null; series: string | null; progress: number; chapter: string; location: string
  progress_updated_at: number; opened_at: number | null; finished_at: number | null; added_at: number; updated_at: number
}
const libraryItem = (r: LibraryRow) => ({
  bookKey: r.book_key, title: r.title, authors: json<string[]>(r.authors, []), coverUrl: r.cover_url, source: r.source, status: r.status,
  favourite: !!r.favourite, subjects: json<string[]>(r.subjects, []), language: r.language, series: r.series, progress: r.progress,
  chapter: r.chapter, location: r.location, progressUpdatedAt: r.progress_updated_at, openedAt: r.opened_at, finishedAt: r.finished_at,
  addedAt: r.added_at, updatedAt: r.updated_at,
})

export function accountRoutes(r: Router, ctx: Ctx) {
  r.get('/api/me', req => {
    const u = requireUser(ctx, req)
    return { user: publicUser(u) }
  })

  r.patch('/api/me/profile', req => {
    const u = requireUser(ctx, req)
    const b = obj(req.body)
    const name = str(b.displayName, 'Name', { max: 80, optional: true })
    ctx.db.run('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?', name, now(ctx), u.id)
    return { user: publicUser(ctx.db.get<User>('SELECT * FROM users WHERE id = ?', u.id)!) }
  })

  r.put('/api/me/preferences', req => {
    const u = requireUser(ctx, req)
    const prefs = readPreferences(req.body)
    ctx.db.run('UPDATE users SET preferences = ?, updated_at = ? WHERE id = ?', JSON.stringify(prefs), now(ctx), u.id)
    return { preferences: prefs }
  })

  r.post('/api/me/onboarding/complete', req => {
    const u = requireUser(ctx, req)
    const b = req.body === undefined ? {} : obj(req.body)
    if (b.preferences !== undefined) ctx.db.run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify(readPreferences(b.preferences)), u.id)
    ctx.db.run('UPDATE users SET onboarding_completed_at = COALESCE(onboarding_completed_at, ?), updated_at = ? WHERE id = ?', now(ctx), now(ctx), u.id)
    return { user: publicUser(ctx.db.get<User>('SELECT * FROM users WHERE id = ?', u.id)!) }
  })

  r.put('/api/me/privacy', req => {
    const u = requireUser(ctx, req)
    const b = obj(req.body)
    const privacy = { analytics: bool(b.analytics, 'analytics') }
    ctx.db.run('UPDATE users SET privacy = ?, updated_at = ? WHERE id = ?', JSON.stringify(privacy), now(ctx), u.id)
    return { privacy }
  })

  // ---- library and reading progress ----
  r.get('/api/me/library', req => {
    const u = requireUser(ctx, req)
    return ctx.db.all<LibraryRow>('SELECT * FROM library_items WHERE user_id = ? ORDER BY updated_at DESC', u.id).map(libraryItem)
  })

  r.put('/api/me/library/:key', req => {
    const u = requireUser(ctx, req)
    const key = str(req.params.key, 'book key', KEY)
    const b = obj(req.body)
    const t = now(ctx)
    const status = oneOf(b.status, 'status', ['unread', 'reading', 'finished', 'onhold', 'archived'] as const, 'unread')
    const existing = ctx.db.get<LibraryRow>('SELECT * FROM library_items WHERE user_id = ? AND book_key = ?', u.id, key)
    const vals = {
      title: str(b.title, 'title', { max: 400 }),
      authors: JSON.stringify(strList(b.authors, 'authors', { max: 12, itemMax: 200 })),
      cover: str(b.coverUrl, 'coverUrl', { max: 600, optional: true }) || null,
      subjects: JSON.stringify(strList(b.subjects, 'subjects', { max: 30, itemMax: 120 })),
      language: str(b.language, 'language', { max: 12, optional: true }) || null,
      series: str(b.series, 'series', { max: 300, optional: true }) || null,
      favourite: b.favourite === undefined ? (existing?.favourite ?? 0) : bool(b.favourite, 'favourite') ? 1 : 0,
      openedAt: b.openedAt === undefined || b.openedAt === null ? existing?.opened_at ?? null : int(b.openedAt, 'openedAt', { min: 0 }),
    }
    const finishedAt = status === 'finished' ? existing?.finished_at ?? t : existing?.finished_at ?? null
    if (existing) ctx.db.run(`UPDATE library_items SET title = ?, authors = ?, cover_url = ?, subjects = ?, language = ?, series = ?, status = ?, favourite = ?, opened_at = ?, finished_at = ?, updated_at = ?
      WHERE user_id = ? AND book_key = ?`, vals.title, vals.authors, vals.cover, vals.subjects, vals.language, vals.series, status, vals.favourite, vals.openedAt, finishedAt, t, u.id, key)
    else ctx.db.run(`INSERT INTO library_items (user_id, book_key, title, authors, cover_url, subjects, language, series, status, favourite, opened_at, finished_at, source, added_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'device', ?, ?)`, u.id, key, vals.title, vals.authors, vals.cover, vals.subjects, vals.language, vals.series, status, vals.favourite, vals.openedAt, finishedAt, t, t)
    return libraryItem(ctx.db.get<LibraryRow>('SELECT * FROM library_items WHERE user_id = ? AND book_key = ?', u.id, key)!)
  })

  r.delete('/api/me/library/:key', req => {
    const u = requireUser(ctx, req)
    const key = str(req.params.key, 'book key', KEY)
    const row = ctx.db.get<LibraryRow>('SELECT * FROM library_items WHERE user_id = ? AND book_key = ?', u.id, key)
    if (row?.source === 'purchase') throw bad('Purchased books stay in your library. Hide them on this device instead.', 'purchased')
    ctx.db.run('DELETE FROM library_items WHERE user_id = ? AND book_key = ?', u.id, key)
    return reply(204)
  })

  /** Progress: the newest update wins, so two devices never move a reader backwards by accident. */
  r.put('/api/me/progress/:key', req => {
    const u = requireUser(ctx, req)
    const key = str(req.params.key, 'book key', KEY)
    const b = obj(req.body)
    const progress = int(b.progress, 'progress', { min: 0, max: 1 })
    const updatedAt = int(b.updatedAt, 'updatedAt', { min: 0, max: now(ctx) + 300_000 })
    const res = ctx.db.run(`UPDATE library_items SET progress = ?, chapter = ?, location = ?, progress_updated_at = ?, opened_at = ?,
      status = CASE WHEN status = 'unread' AND ? > 0 THEN 'reading' ELSE status END, updated_at = ?
      WHERE user_id = ? AND book_key = ? AND progress_updated_at <= ?`,
      progress, str(b.chapter, 'chapter', { max: 300, optional: true }), str(b.location, 'location', { max: 2000, optional: true }), updatedAt, updatedAt,
      progress, now(ctx), u.id, key, updatedAt)
    if (!ctx.db.get('SELECT 1 FROM library_items WHERE user_id = ? AND book_key = ?', u.id, key)) throw new HttpError(404, 'not_found', 'This book is not in your library')
    return { applied: Number(res.changes) > 0 }
  })

  // ---- wishlist ----
  r.get('/api/me/wishlist', req => {
    const u = requireUser(ctx, req)
    return ctx.db.all<{ edition: string; added_at: number }>('SELECT edition, added_at FROM wishlist WHERE user_id = ? ORDER BY added_at DESC', u.id)
      .map(w => ({ ...json<Record<string, unknown>>(w.edition, {}), addedAt: w.added_at }))
  })
  r.put('/api/me/wishlist/:key', req => {
    const u = requireUser(ctx, req)
    const key = str(req.params.key, 'edition key', KEY)
    const edition = JSON.stringify(obj(req.body, 'edition'))
    if (edition.length > 20000) throw bad('Edition data too large')
    ctx.db.run('INSERT INTO wishlist (user_id, edition_key, edition, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, edition_key) DO UPDATE SET edition = excluded.edition',
      u.id, key, edition, now(ctx))
    return reply(204)
  })
  r.delete('/api/me/wishlist/:key', req => {
    const u = requireUser(ctx, req)
    ctx.db.run('DELETE FROM wishlist WHERE user_id = ? AND edition_key = ?', u.id, str(req.params.key, 'edition key', KEY))
    return reply(204)
  })

  // ---- recommendation feedback and history ----
  r.get('/api/me/feedback', req => {
    const u = requireUser(ctx, req)
    return ctx.db.all<{ book_key: string; action: string; meta: string; created_at: number }>(
      'SELECT book_key, action, meta, created_at FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 1000', u.id)
      .map(f => ({ bookKey: f.book_key, action: f.action, meta: json(f.meta, {}), createdAt: f.created_at }))
  })
  r.post('/api/me/feedback', req => {
    const u = requireUser(ctx, req)
    const b = obj(req.body)
    const action = oneOf(b.action, 'action', ['more', 'not_interested', 'save', 'hide'] as const)
    const key = str(b.bookKey, 'bookKey', KEY)
    const meta = b.meta === undefined ? {} : obj(b.meta, 'meta')
    const m = JSON.stringify(meta)
    if (m.length > 4000) throw bad('Feedback details too large')
    ctx.db.run('INSERT INTO feedback (user_id, book_key, action, meta, created_at) VALUES (?, ?, ?, ?, ?)', u.id, key, action, m, now(ctx))
    return reply(204)
  })
  r.delete('/api/me/feedback/:key', req => {
    const u = requireUser(ctx, req)
    ctx.db.run('DELETE FROM feedback WHERE user_id = ? AND book_key = ?', u.id, str(req.params.key, 'book key', KEY))
    return reply(204)
  })

  r.get('/api/me/recommendations/history', req => {
    const u = requireUser(ctx, req)
    const limit = Math.min(500, Number(req.query.get('limit')) || 200)
    return ctx.db.all<{ book_key: string; title: string; section: string; reason: string; shown_at: number }>(
      'SELECT book_key, title, section, reason, shown_at FROM rec_history WHERE user_id = ? ORDER BY shown_at DESC LIMIT ?', u.id, limit)
      .map(h => ({ bookKey: h.book_key, title: h.title, section: h.section, reason: h.reason, shownAt: h.shown_at }))
  })
  r.post('/api/me/recommendations/history', req => {
    const u = requireUser(ctx, req)
    const b = obj(req.body)
    if (!Array.isArray(b.items) || b.items.length > 200) throw bad('items must be a list of up to 200 entries')
    const t = now(ctx)
    ctx.db.tx(() => {
      for (const raw of b.items as unknown[]) {
        const i = obj(raw, 'item')
        ctx.db.run('INSERT INTO rec_history (user_id, book_key, title, section, reason, shown_at) VALUES (?, ?, ?, ?, ?, ?)',
          u.id, str(i.bookKey, 'bookKey', KEY), str(i.title, 'title', { max: 400 }), str(i.section, 'section', { max: 60 }), str(i.reason, 'reason', { max: 200, optional: true }), t)
      }
      // Keep the most recent 3000 entries per reader.
      ctx.db.run('DELETE FROM rec_history WHERE user_id = ? AND id NOT IN (SELECT id FROM rec_history WHERE user_id = ? ORDER BY id DESC LIMIT 3000)', u.id, u.id)
    })
    return reply(204)
  })

  /** Reset recommendations: forget feedback and what was shown; preferences stay. */
  r.post('/api/me/recommendations/reset', req => {
    const u = requireUser(ctx, req)
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM feedback WHERE user_id = ?', u.id)
      ctx.db.run('DELETE FROM rec_history WHERE user_id = ?', u.id)
    })
    return { ok: true }
  })

  // ---- privacy: export and delete ----
  r.get('/api/me/export', req => {
    const u = requireUser(ctx, req)
    const all = (sql: string) => ctx.db.all(sql, u.id)
    return {
      exportedAt: new Date(now(ctx)).toISOString(),
      account: publicUser(u),
      library: all('SELECT * FROM library_items WHERE user_id = ?').map(r => libraryItem(r as unknown as LibraryRow)),
      wishlist: all('SELECT edition, added_at FROM wishlist WHERE user_id = ?'),
      feedback: all('SELECT book_key, action, created_at FROM feedback WHERE user_id = ?'),
      recommendationHistory: all('SELECT book_key, title, section, shown_at FROM rec_history WHERE user_id = ?'),
      orders: all('SELECT reference, status, payment_mode, currency, total_minor, created_at FROM orders WHERE user_id = ?'),
      entitlements: all('SELECT product_id, status, granted_at FROM entitlements WHERE user_id = ?'),
    }
  })

  r.post('/api/me/delete', async req => {
    const u = requireUser(ctx, req)
    const b = obj(req.body)
    const full = ctx.db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', u.id)!
    if (!await verifyPassword(typeof b.password === 'string' ? b.password : '', full.password_hash))
      throw new HttpError(400, 'invalid_credentials', 'The password is not correct')
    ctx.db.tx(() => {
      // Orders are kept as anonymous accounting records only in a real shop; in
      // this test environment everything belonging to the account is removed.
      for (const t of ['download_tokens WHERE entitlement_id IN (SELECT id FROM entitlements WHERE user_id = ?)', 'entitlements WHERE user_id = ?',
        'refunds WHERE order_id IN (SELECT id FROM orders WHERE user_id = ?)', 'fulfilments WHERE order_id IN (SELECT id FROM orders WHERE user_id = ?)',
        'order_items WHERE order_id IN (SELECT id FROM orders WHERE user_id = ?)', 'payment_events WHERE order_id IN (SELECT id FROM orders WHERE user_id = ?)',
        'orders WHERE user_id = ?', 'users WHERE id = ?'])
        ctx.db.run(`DELETE FROM ${t}`, u.id)
    })
    return reply(204)
  })
}
