// Assembles the Solaced service. `createApp` is used by main.ts and by tests.
import http from 'node:http'
import type Stripe from 'stripe'
import { readConfig, type Config } from './config.js'
import { Db, migrate } from './db.js'
import { Router, createHandler } from './http.js'
import type { Ctx } from './context.js'
import { authRoutes } from './auth.js'
import { accountRoutes } from './account.js'
import { seedProducts } from './commerce/products.js'
import { commerceRoutes, type Commerce } from './commerce/orders.js'
import { createProviders } from './commerce/payments.js'
import { popularityRoutes } from './popularity/routes.js'
import { PopularitySync } from './popularity/sync.js'
import { adminRoutes } from './admin.js'

export interface AppOptions { config?: Config; fetcher?: typeof fetch; stripe?: Stripe; now?: () => number; log?: (l: string) => void }

export function createApp(o: AppOptions = {}) {
  const config = o.config ?? readConfig()
  const db = new Db(config.databasePath)
  migrate(db)
  const ctx: Ctx = { db, config, now: o.now ?? Date.now, log: o.log ?? (l => console.log(`[solaced] ${l}`)) }
  seedProducts(ctx)
  const fetcher = o.fetcher ?? fetch
  const commerce: Commerce = { providers: createProviders(config, o.stripe), fetcher }
  const sync = new PopularitySync(ctx, fetcher)
  const router = new Router()
  router.get('/api/health', () => ({ ok: true, service: 'solaced', environment: config.env, version: 1 }))
  authRoutes(router, ctx)
  accountRoutes(router, ctx)
  commerceRoutes(router, ctx, commerce)
  popularityRoutes(router, ctx, sync)
  adminRoutes(router, ctx, commerce)
  const quietLog = (l: string) => { if (!/^(GET|POST|PUT|PATCH|DELETE|OPTIONS) .* [23]\d\d \d+ms$/.test(l) || config.env === 'development') ctx.log(l) }
  const server = http.createServer(createHandler(router, { origins: config.origins, log: config.env === 'test' ? (l => { if (l.startsWith('error')) ctx.log(l) }) : quietLog }))
  return { ctx, db, config, server, router, sync, commerce }
}
