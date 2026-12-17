// Server configuration, read once from the environment (and server/.env when
// present). Secrets are read here and nowhere else; they are never sent to a
// client, logged or written to the database.
import fs from 'node:fs'
import path from 'node:path'

export type Environment = 'development' | 'test' | 'production'
export type PaymentMode = 'simulation' | 'stripe_sandbox' | 'production'

export interface Config {
  env: Environment
  host: string
  port: number
  databasePath: string
  dataDir: string
  /** Origins allowed to call the API from a browser or the desktop webview. */
  origins: string[]
  /** Public address of the reader app (password reset links, Stripe return URL). */
  appUrl: string
  paymentMode: PaymentMode
  currency: string
  taxRatePercent: number
  taxLabel: string
  stripe: { secretKey?: string; publishableKey?: string; webhookSecret?: string; apiHost?: string }
  googleBooksKey?: string
  openLibraryContact?: string
  nyt: { apiKey?: string; licenseConfirmed: boolean }
  adminEmails: string[]
  syncEnabled: boolean
  simulation: { feePercent: number; feeFixedMinor: number; distributorSharePercent: number; delaySeconds: number }
}

const DEFAULT_ORIGINS = ['http://127.0.0.1:1420', 'http://localhost:1420', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']

export function loadEnvFile(dir = path.dirname(new URL(import.meta.url).pathname)) {
  const file = path.resolve(dir, '..', '.env')
  if (fs.existsSync(file)) process.loadEnvFile(file)
}

function num(v: string | undefined, d: number) { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : d }
const list = (v: string | undefined) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean)

export function readConfig(env: Record<string, string | undefined> = process.env): Config {
  const e = (k: string) => env[k]?.trim() || undefined
  const environment = (e('SOLACED_ENV') ?? 'development') as Environment
  if (!['development', 'test', 'production'].includes(environment)) throw new Error(`SOLACED_ENV must be development, test or production (got ${environment})`)
  const dataDir = path.resolve(e('SOLACED_DATA_DIR') ?? path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data'))
  const requested = (e('PAYMENT_MODE') ?? 'simulation') as PaymentMode
  if (!['simulation', 'stripe_sandbox', 'production'].includes(requested)) throw new Error('PAYMENT_MODE must be simulation, stripe_sandbox or production')
  const secretKey = e('STRIPE_SECRET_KEY')
  const publishableKey = e('STRIPE_PUBLISHABLE_KEY')
  // Only Stripe test-mode keys are accepted. Live keys are refused outright so that
  // real payments cannot be switched on by pasting the wrong key.
  if (secretKey && !/^(sk|rk)_test_/.test(secretKey)) throw new Error('STRIPE_SECRET_KEY must be a test-mode key (sk_test_… or rk_test_…). Live keys are refused.')
  if (publishableKey && !/^pk_test_/.test(publishableKey)) throw new Error('STRIPE_PUBLISHABLE_KEY must be a test-mode key (pk_test_…).')
  return {
    env: environment,
    host: e('HOST') ?? '127.0.0.1',
    port: num(e('PORT'), 8787),
    dataDir,
    databasePath: path.resolve(e('DATABASE_PATH') ?? path.join(dataDir, 'solaced.db')),
    origins: [...DEFAULT_ORIGINS, ...list(e('APP_ORIGINS'))],
    appUrl: e('APP_URL') ?? 'http://127.0.0.1:1420',
    paymentMode: requested,
    currency: (e('STORE_CURRENCY') ?? 'CHF').toUpperCase(),
    taxRatePercent: num(e('TAX_RATE_PERCENT'), 0),
    taxLabel: e('TAX_LABEL') ?? 'VAT',
    stripe: { secretKey, publishableKey, webhookSecret: e('STRIPE_WEBHOOK_SECRET'), apiHost: e('STRIPE_API_HOST') },
    googleBooksKey: e('GOOGLE_BOOKS_API_KEY'),
    openLibraryContact: e('OPENLIBRARY_CONTACT'),
    nyt: { apiKey: e('NYT_API_KEY'), licenseConfirmed: e('NYT_LICENSE_CONFIRMED') === 'true' },
    adminEmails: list(e('ADMIN_EMAILS')).map(s => s.toLowerCase()),
    syncEnabled: e('POPULARITY_SYNC') ? e('POPULARITY_SYNC') !== 'off' : environment !== 'test',
    simulation: {
      feePercent: num(e('SIM_FEE_PERCENT'), 2.9),
      feeFixedMinor: num(e('SIM_FEE_FIXED_MINOR'), 30),
      distributorSharePercent: num(e('SIM_DISTRIBUTOR_SHARE_PERCENT'), 55),
      delaySeconds: num(e('SIM_DELAY_SECONDS'), 6),
    },
  }
}

/** True where testing tools (simulation scenarios, Test Centre, admin) may run. */
export const testingAllowed = (c: Config) => c.env !== 'production'
