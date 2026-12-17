// End-to-end test of accounts, the bookstore and the purchase flow against the
// Vite dev server and a real local Solaced service (simulation payments).
// Catalogue answers are the recorded real responses in tests/fixtures/catalogue,
// served by request interception in this test only. No real payment is made:
// the service runs in local simulation mode with a throwaway data directory.
// Usage: node tests/e2e/store.cjs [baseUrl] [outDir]
//   (the Vite dev server must run on baseUrl; port 8787 must be free)
const { chromium } = require('playwright')
const { spawn } = require('child_process')
const path = require('path')
const fs = require('fs')
const os = require('os')

const base = process.argv[2] || 'http://127.0.0.1:1420/'
const out = process.argv[3] || path.join(__dirname, 'out')
const service = 'http://127.0.0.1:8787'
fs.mkdirSync(out, { recursive: true })
const google = fs.readFileSync(path.join(__dirname, '../fixtures/catalogue/google-way-of-kings.json'), 'utf8')
// A small solid cover (2×3 px PNG).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFklEQVR4nGNkYGD4z8DAwMDEwMDAAAAhCwEDiCq3ZgAAAABJRU5ErkJggg==', 'base64')

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

async function startService() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solaced-e2e-'))
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'server/src/main.ts'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, SOLACED_ENV: 'development', SOLACED_DATA_DIR: dataDir, PORT: '8787', PAYMENT_MODE: 'simulation',
      POPULARITY_SYNC: 'off', SIM_DELAY_SECONDS: '1', TAX_RATE_PERCENT: '8.1', STRIPE_SECRET_KEY: '', STRIPE_PUBLISHABLE_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', d => { log += d }); child.stderr.on('data', d => { log += d })
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(service + '/api/health')).ok) return { child, dataDir } } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  child.kill()
  throw new Error('The Solaced service did not start:\n' + log)
}

;(async () => {
  const { child, dataDir } = await startService()
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
  const errors = []
  page.on('pageerror', e => errors.push('pageerror: ' + e.message))
  await page.route('https://www.googleapis.com/books/v1/volumes**', route => {
    const u = new URL(route.request().url())
    const q = u.searchParams.get('q') || ''
    if (/failcase/.test(q)) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":500,"message":"Backend Error"}}' })
    if (/zzzz/.test(q)) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"kind":"books#volumes","totalItems":0}' })
    if (/\/volumes\/[^/?]+$/.test(u.pathname)) {
      const id = decodeURIComponent(u.pathname.split('/').pop())
      const item = JSON.parse(google).items.find(i => i.id === id)
      return route.fulfill({ status: item ? 200 : 404, contentType: 'application/json', body: JSON.stringify(item ?? { error: { code: 404, message: 'Not found' } }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: google })
  })
  await page.route(/https:\/\/(openlibrary\.org)\/.*/, route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"numFound":0,"docs":[],"entries":[],"works":[]}' }))
  await page.route(/https:\/\/(books\.google\.com|covers\.openlibrary\.org|www\.gutenberg\.org)\/.*/, route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  const shot = name => page.screenshot({ path: path.join(out, 'store-' + name + '.png') })

  try {
    // ---- Account: a visitor is offered sign-in; registering leads to onboarding.
    await page.goto(base)
    await page.waitForSelector('.auth-field', { timeout: 15000 })
    check('signed-out visitor sees sign-in', true)
    await page.getByRole('button', { name: 'Create an account' }).click()
    await page.getByLabel(/Name/).fill('Test Reader')
    await page.getByLabel('E-mail address').fill('reader@example.test')
    await page.getByLabel('Password').fill('a quiet reading room')
    await shot('01-register')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await page.waitForSelector('text=Skip setup', { timeout: 10000 })
    check('new account starts onboarding', true)
    await shot('02-onboarding')
    await page.getByRole('button', { name: 'Skip setup' }).click()
    await page.waitForSelector('.lib-nav', { timeout: 10000 })
    check('onboarding can be skipped and leads home', await page.locator('.lib-nav .nav-item[aria-current="true"]', { hasText: 'Home' }).count() === 1)
    check('home never claims invented activity', !/people are reading|readers right now/i.test(await page.textContent('body')))
    await shot('03-home')

    // ---- Storefront and catalogue details
    await page.getByRole('button', { name: 'Bookstore' }).click()
    await page.waitForSelector('.store-hero h2', { timeout: 20000 })
    check('featured section shows a catalogue book', (await page.textContent('.store-hero h2')).includes('The Way of Kings'))
    check('Google attribution next to search', await page.locator('.store-search .powered-by-google').count() === 1)
    await page.waitForSelector('.service-shelf .store-tile', { timeout: 10000 })
    check('Solaced Editions shelf says payments are not real', /Payments are not real/.test(await page.textContent('.service-shelf')))
    await page.locator('.store-hero .btn.primary').click()
    await page.waitForSelector('.store-detail h1', { timeout: 10000 })
    const detail = await page.textContent('.store-detail')
    check('catalogue book shows its real price and retailer', /CHF/.test(detail) && /Google Play Books/.test(detail), detail.match(/CHF[^a-z]*/)?.[0])
    check('catalogue book is offered only as a test purchase', !/Buy now/.test(detail) || /test|simulat/i.test(detail))
    await shot('04-detail')
    await page.keyboard.press('Escape')

    // ---- Search: results, empty, error
    await page.waitForSelector('#store-search', { timeout: 10000 })
    await page.fill('#store-search', 'zzzz')
    await page.waitForSelector('text=Nothing found.', { timeout: 10000 })
    check('empty search state', true)
    await page.fill('#store-search', 'failcase')
    await page.waitForSelector('text=The catalogue could not be reached.', { timeout: 10000 })
    check('error state with retry', await page.getByRole('button', { name: 'Try again' }).count() === 1)
    await page.fill('#store-search', '')
    await page.waitForSelector('.service-shelf .store-tile', { timeout: 10000 })

    // ---- Purchase: a declined card first, then a successful payment.
    await page.locator('.service-shelf .store-tile', { hasText: 'Quiet Rooms' }).first().click()
    await page.waitForSelector('.buy-box', { timeout: 10000 })
    await page.locator('.buy-box').getByRole('button', { name: 'Buy now' }).click()
    await page.waitForSelector('.pay-btn', { timeout: 10000 })
    const summary = await page.textContent('.checkout-summary')
    check('checkout shows server prices with tax', /2\.16/.test(summary) && /VAT/.test(summary), summary.match(/Total[^O]*/)?.[0])
    check('simulation asks for no card details', await page.locator('.checkout input[autocomplete^="cc-"], .checkout input[name*="card" i]').count() === 0)
    await shot('05-checkout')
    await page.getByLabel('Outcome to simulate').selectOption('declined')
    await page.locator('.pay-btn').click()
    await page.waitForSelector('.checkout-fail[role="alert"]', { timeout: 10000 })
    check('declined payment is not shown as a purchase', await page.locator('text=is yours').count() === 0)
    await shot('06-declined')
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.waitForSelector('.pay-btn', { timeout: 10000 })
    await page.getByLabel('Outcome to simulate').selectOption('success')
    await page.locator('.pay-btn').click()
    await page.waitForSelector('text=is yours', { timeout: 20000 })
    check('paid order is confirmed by the service', /test purchase, no real money/.test(await page.textContent('.order-ref')))
    await shot('07-success')
    await page.getByRole('button', { name: 'Start reading' }).click()
    await page.waitForSelector('.reader', { timeout: 20000 })
    check('bought book opens in the reader', true)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)

    // ---- Purchase history and isolation from other accounts
    await page.keyboard.press('Control+,')
    await page.getByRole('button', { name: 'Purchases', exact: true }).click()
    await page.waitForSelector('.purchases', { timeout: 10000 })
    const history = await page.textContent('.purchases')
    check('purchase history lists the paid order', /Quiet Rooms/.test(history) && /Paid|Delivered/.test(history))
    await shot('08-purchases')
    const other = await fetch(service + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:1420' },
      body: JSON.stringify({ email: 'other@example.test', password: 'another quiet room' }) }).then(r => r.json())
    const theirs = await fetch(service + '/api/entitlements', { headers: { Authorization: 'Bearer ' + other.token, Origin: 'http://127.0.0.1:1420' } }).then(r => r.json())
    check('another account owns nothing', Array.isArray(theirs) ? theirs.length === 0 : (theirs.entitlements ?? []).length === 0, JSON.stringify(theirs).slice(0, 120))
  } catch (e) {
    check('flow completed', false, e.message.split('\n')[0])
    await shot('error').catch(() => {})
  } finally {
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
    await browser.close()
    child.kill()
    fs.rmSync(dataDir, { recursive: true, force: true })
    const failed = results.filter(r => !r.ok).length
    console.log(`\n${results.length - failed}/${results.length} checks passed`)
    process.exit(failed ? 1 : 0)
  }
})()
