// End-to-end test of the bookstore against the Vite dev server (browser
// backend). Catalogue answers are the recorded real responses in
// tests/fixtures/catalogue, served by request interception in this test only;
// the development sandbox buys a local test EPUB.
// Usage: node tests/e2e/store.cjs [baseUrl] [outDir]
const { chromium } = require('playwright')
const http = require('http')
const path = require('path')
const fs = require('fs')

const base = process.argv[2] || 'http://127.0.0.1:1420/'
const out = process.argv[3] || path.join(__dirname, 'out')
fs.mkdirSync(out, { recursive: true })
const google = fs.readFileSync(path.join(__dirname, '../fixtures/catalogue/google-way-of-kings.json'), 'utf8')
const epub = path.join(__dirname, '../fixtures/out/the-quiet-hours.epub')
// A small solid cover (2×3 px PNG).
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFklEQVR4nGNkYGD4z8DAwMDEwMDAAAAhCwEDiCq3ZgAAAABJRU5ErkJggg==', 'base64')

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

function startFiles() {
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition, Content-Type')
    if (req.url === '/files/sandbox.epub') {
      res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Content-Length': fs.statSync(epub).size })
      return fs.createReadStream(epub).pipe(res)
    }
    res.writeHead(404); res.end()
  })
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)))
}

;(async () => {
  const server = await startFiles()
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
  const errors = []
  page.on('pageerror', e => errors.push('pageerror: ' + e.message))
  const requests = []
  await page.route('https://www.googleapis.com/books/v1/volumes**', route => {
    const u = new URL(route.request().url())
    requests.push(u.searchParams.get('q') || u.pathname)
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
  await page.route(/https:\/\/(openlibrary\.org)\/.*/, route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"numFound":0,"docs":[],"entries":[]}' }))
  await page.route(/https:\/\/(books\.google\.com|covers\.openlibrary\.org|www\.gutenberg\.org)\/.*\.(png|jpg)|https:\/\/books\.google\.com\/books\/(content|publisher).*/, route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  const shot = name => page.screenshot({ path: path.join(out, 'store-' + name + '.png') })

  try {
    await page.goto(base)
    await page.waitForSelector('.library', { timeout: 15000 })
    await page.evaluate(u => localStorage.setItem('solaced.sandboxFile', u), origin + '/files/sandbox.epub')

    // ---- Storefront
    await page.getByRole('button', { name: 'Bookstore' }).click()
    await page.waitForSelector('.store-hero h2', { timeout: 20000 })
    check('featured section shows a catalogue book', (await page.textContent('.store-hero h2')).includes('The Way of Kings'))
    check('Google attribution next to search', await page.locator('.store-search .powered-by-google').count() === 1)
    for (let i = 0; i < 10; i++) { await page.locator('.store-scroll').evaluate(el => el.scrollBy(0, 800)); await page.waitForTimeout(250) }
    await page.waitForTimeout(1500)
    const tiles = await page.$$eval('.store-section:not([hidden]) .store-tile:not(.skeleton) .t', t => [...new Set(t.map(x => x.textContent))])
    const known = new Set(JSON.parse(google).items.map(i => i.volumeInfo.title))
    check('only books the catalogue returned are shown', tiles.length > 0 && tiles.every(t => known.has(t)), tiles.join(' | '))
    check('sections without results are hidden', await page.locator('section[hidden]').count() > 0 && await page.locator('section[aria-label="Contemporary Fiction"]').count() === 0)
    await page.locator('.store-scroll').evaluate(el => el.scrollTo(0, 0))
    await shot('01-home')

    // ---- Details
    await page.locator('.store-hero .btn.primary').click()
    await page.waitForSelector('.store-detail h1', { timeout: 10000 })
    const detail = await page.textContent('.store-detail')
    check('detail page shows the real price and retailer', /CHF/.test(detail) && /Google Play Books/.test(detail), detail.match(/CHF[^a-z]*/)?.[0])
    check('purchase status is honest', /Purchase integration unavailable/.test(detail) && await page.getByRole('button', { name: /^Buy/ }).count() === 0)
    check('prominent link to Google Books', await page.getByRole('button', { name: /View on Google Books/ }).count() === 1)
    await page.getByRole('button', { name: 'Wishlist', exact: true }).first().click()
    check('wishlist toggles', await page.locator('.store-buy-row button[aria-pressed="true"]').count() === 1)
    await shot('02-detail')

    // ---- Wishlist
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Wishlist', exact: true }).first().click()
    await page.waitForSelector('.store-wish', { timeout: 5000 })
    check('wishlist lists the book', (await page.textContent('.store-grid')).includes('The Way of Kings'))

    // ---- Search: results, empty, error
    await page.getByRole('button', { name: 'Discover', exact: true }).click()
    await page.fill('#store-search', 'kings')
    await page.waitForSelector('.store-results .store-tile:not(.skeleton)', { timeout: 10000 })
    check('search shows Google Books search results', /Google Books search results/.test(await page.textContent('.store-results-title')))
    const order = await page.$$eval('.store-results .store-tile .t', t => t.length)
    check('search results keep every catalogue result', order === JSON.parse(google).items.length, String(order))
    await page.fill('#store-search', 'zzzz')
    await page.waitForSelector('text=Nothing found.', { timeout: 10000 })
    check('empty search state', true)
    await page.fill('#store-search', 'failcase')
    await page.waitForSelector('text=The catalogue could not be reached.', { timeout: 10000 })
    check('error state with retry', await page.getByRole('button', { name: 'Try again' }).count() === 1)
    await page.fill('#store-search', '')
    await page.waitForSelector('.store-hero', { timeout: 10000 })

    // ---- Settings: partner statuses and the development sandbox
    await page.keyboard.press('Control+,')
    await page.getByRole('button', { name: 'Bookstore', exact: true }).click()
    const settings = await page.textContent('.settings .content')
    check('partner statuses are shown', /Publizon · Merchant approval required/.test(settings) && /J-Novel Club · Unavailable/.test(settings))
    await page.getByRole('switch', { name: 'Development sandbox' }).click()
    await page.keyboard.press('Escape')

    // ---- Sandbox purchase: failure, then success through to the reader
    await page.getByRole('button', { name: 'Bookstore' }).click()
    await page.waitForSelector('.sandbox-shelf .store-tile', { timeout: 10000 })
    await page.locator('.sandbox-shelf .store-tile').click()
    await page.getByRole('button', { name: 'Buy (sandbox)' }).click()
    check('sandbox is clearly labelled', /SANDBOX/.test(await page.textContent('.modal')))
    await page.getByLabel('Failed payment').check()
    await page.getByRole('button', { name: 'Run sandbox purchase' }).click()
    await page.waitForSelector('text=Purchase not completed', { timeout: 5000 })
    check('failed payment is not shown as a purchase', await page.locator('.modal >> text=Read now').count() === 0)
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.getByLabel('Successful payment').check()
    await page.getByRole('button', { name: 'Run sandbox purchase' }).click()
    await page.waitForSelector('.modal >> text=Read now', { timeout: 20000 })
    await shot('03-purchase')
    await page.locator('.modal').getByRole('button', { name: 'Read now' }).click()
    await page.waitForSelector('.reader', { timeout: 15000 })
    check('bought book opens in the reader', true)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    await page.evaluate(() => window.history.length)
    await page.keyboard.press('Control+Shift+O')
    await page.getByRole('button', { name: 'Purchases' }).click()
    const rows = await page.$$eval('.purchases tbody tr', r => r.map(x => x.textContent))
    check('purchase history records both attempts', rows.length === 2 && rows.some(r => /Paid/.test(r)) && rows.some(r => /Payment failed/.test(r)), rows.join(' / '))
    await shot('04-purchases')
  } catch (e) {
    check('flow completed', false, e.message.split('\n')[0])
    await shot('error').catch(() => {})
  } finally {
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
    await browser.close()
    server.close()
    const failed = results.filter(r => !r.ok).length
    console.log(`\n${results.length - failed}/${results.length} checks passed`)
    process.exit(failed ? 1 : 0)
  }
})()
