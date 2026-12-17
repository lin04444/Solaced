// Development administration: configuration status, test products, accounts
// overview. Every route requires an admin account and does not exist in production.
import { HttpError, bad, type Router } from './http.js'
import { requireAdmin } from './auth.js'
import type { Ctx } from './context.js'
import { bool, int, obj, str } from './validate.js'
import { publicProduct, type Product } from './commerce/products.js'
import type { Commerce } from './commerce/orders.js'
import { modeLabel } from './commerce/payments.js'

export function adminRoutes(r: Router, ctx: Ctx, c: Commerce) {
  r.get('/api/admin/status', req => {
    requireAdmin(ctx, req)
    const p = c.providers
    const count = (t: string) => ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM ${t}`)!.n
    return {
      environment: ctx.config.env,
      paymentMode: { configured: ctx.config.paymentMode, active: modeLabel(p.default), fallback: p.fallback ?? null, realPayments: false },
      // Presence only — values of secrets are never returned.
      stripe: {
        secretKey: !!ctx.config.stripe.secretKey, publishableKey: !!ctx.config.stripe.publishableKey, webhookSecret: !!ctx.config.stripe.webhookSecret,
        ready: p.stripe.ready, problem: p.stripe.problem ?? null,
      },
      production: { ready: false, note: 'Real payments are disabled: no production payment provider exists in this version.' },
      tax: ctx.config.taxRatePercent > 0 ? `${ctx.config.taxLabel} ${ctx.config.taxRatePercent}%` : 'Not configured',
      currency: ctx.config.currency,
      googleBooksKey: !!ctx.config.googleBooksKey,
      nyt: { key: !!ctx.config.nyt.apiKey, licenseConfirmed: ctx.config.nyt.licenseConfirmed },
      counts: { users: count('users'), orders: count('orders'), entitlements: count('entitlements'), products: count('products'), refunds: count('refunds') },
    }
  })

  r.get('/api/admin/products', req => {
    requireAdmin(ctx, req)
    return ctx.db.all<Product>('SELECT * FROM products ORDER BY kind, title').map(p => ({ ...publicProduct(p), fileSource: p.file_source, updatedAt: p.updated_at }))
  })

  r.patch('/api/admin/products/:id', req => {
    requireAdmin(ctx, req)
    const p = ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', req.params.id)
    if (!p) throw new HttpError(404, 'not_found', 'Unknown product')
    const b = obj(req.body)
    const price = b.priceMinor === undefined ? p.price_minor : int(b.priceMinor, 'priceMinor', { min: 0, max: 100000 })
    if (!Number.isInteger(price)) throw bad('priceMinor must be a whole number of minor units')
    const active = b.active === undefined ? !!p.active : bool(b.active, 'active')
    const title = b.title === undefined ? p.title : str(b.title, 'title', { max: 300 })
    ctx.db.run('UPDATE products SET price_minor = ?, active = ?, title = ?, updated_at = ? WHERE id = ?', price, active ? 1 : 0, title, ctx.now(), p.id)
    return publicProduct(ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', p.id)!)
  })

  /** A simulation-only test product (no file): for testing checkout with any title and price. */
  r.post('/api/admin/products', req => {
    requireAdmin(ctx, req)
    const b = obj(req.body)
    const title = str(b.title, 'title', { max: 300 })
    const author = str(b.author, 'author', { max: 200, optional: true })
    const price = int(b.priceMinor, 'priceMinor', { min: 0, max: 100000 })
    if (!Number.isInteger(price)) throw bad('priceMinor must be a whole number of minor units')
    const id = `test-${Date.now().toString(36)}`
    ctx.db.run(`INSERT INTO products (id, kind, title, authors, edition, format, description, price_minor, currency, file_source, created_at, updated_at)
      VALUES (?, 'catalogue', ?, ?, 'Test product (simulation only)', 'ebook', 'Created in the development administration.', ?, ?, NULL, ?, ?)`,
      id, title, JSON.stringify(author ? [author] : []), price, ctx.config.currency, ctx.now(), ctx.now())
    return publicProduct(ctx.db.get<Product>('SELECT * FROM products WHERE id = ?', id)!)
  })

  r.get('/api/admin/users', req => {
    requireAdmin(ctx, req)
    return ctx.db.all(`SELECT u.id, u.email, u.display_name AS displayName, u.role, u.created_at AS createdAt, u.onboarding_completed_at AS onboardingCompletedAt,
      (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orders, (SELECT COUNT(*) FROM library_items l WHERE l.user_id = u.id) AS library,
      (SELECT COUNT(*) FROM feedback f WHERE f.user_id = u.id) AS feedback FROM users u ORDER BY u.created_at DESC LIMIT 200`)
  })
}
