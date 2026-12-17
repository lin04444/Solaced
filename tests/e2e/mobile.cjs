// Smoke test of the phone web app in an emulated iPhone (Chromium, touch).
// Build and serve it first, e.g.:
//   npm run build:web && npx vite preview --mode web --outDir dist-web --port 4173
//   node tests/e2e/mobile.cjs http://127.0.0.1:4173/ [outDir]
const { chromium, devices } = require('playwright')
const path = require('path')
const toLibrary = async page => { await page.waitForSelector('.lib-nav', { timeout: 15000 }); await page.evaluate(() => [...document.querySelectorAll('.lib-nav .nav-item')].find(b => b.textContent.startsWith('All books'))?.click()); await page.waitForTimeout(300) }
const fs = require('fs')

const base = process.argv[2] || 'http://127.0.0.1:4173/'
const out = process.argv[3] || path.join(__dirname, 'out', 'mobile')
const fixtures = path.join(__dirname, '..', 'fixtures', 'out')
fs.mkdirSync(out, { recursive: true })

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

;(async () => {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ ...devices['iPhone 13'] })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const shot = n => page.screenshot({ path: path.join(out, n + '.png') })
  try {
    await page.goto(base)
    await page.waitForTimeout(1500)
    await toLibrary(page)
    const cls = await page.evaluate(() => document.documentElement.className)
    check('touch interface active', cls.includes('touch'), cls)
    check('service worker registered', await page.evaluate(async () => !!(await navigator.serviceWorker?.getRegistration())))
    await shot('m01-empty')

    const chooser = page.waitForEvent('filechooser')
    await page.locator('.empty button', { hasText: 'Import books' }).click()
    await (await chooser).setFiles(fs.readdirSync(fixtures).map(f => path.join(fixtures, f)))
    await page.waitForFunction(() => document.querySelectorAll('.grid-item').length >= 6, null, { timeout: 20000 }).catch(() => {})
    check('import from the file picker', (await page.locator('.grid-item').count()) === 6)
    await shot('m02-library')

    await page.locator('.lib-menu-btn').click(); await page.waitForTimeout(400)
    check('library sections open as a drawer', await page.locator('.lib-nav.open').count() === 1)
    await page.mouse.click(370, 400); await page.waitForTimeout(400)

    const box = await page.locator('.grid-item').first().boundingBox()
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 40, y: box.y + 60 }] })
    await page.waitForTimeout(800)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(300)
    check('long press opens the book menu', await page.locator('.menu').count() === 1)
    await page.keyboard.press('Escape'); await page.mouse.click(5, 5); await page.waitForTimeout(300)

    await page.locator('.grid-item', { hasText: 'The Quiet Hours' }).first().click()
    await page.waitForTimeout(3000)
    const loc0 = await page.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.cfi)
    await page.mouse.click(360, 420); await page.waitForTimeout(900)
    const loc1 = await page.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.cfi)
    check('tap on the right turns the page', !!loc1 && loc1 !== loc0)
    await page.mouse.click(30, 420); await page.waitForTimeout(900)
    const loc2 = await page.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.cfi)
    check('tap on the left turns back', loc2 === loc0, `${loc2}`)
    await page.mouse.click(195, 420); await page.waitForTimeout(600)
    check('tap in the middle shows the controls', await page.locator('.rbar.top.show').count() === 1)
    await shot('m03-reader-controls')
    await page.locator('.rbar.top [aria-label="Appearance"]').click(); await page.waitForTimeout(600)
    const sheet = await page.locator('.sheet').boundingBox()
    check('panels fill the screen', !!sheet && sheet.width >= 389, `${sheet?.width}`)
    await shot('m04-appearance')
    await page.locator('.sheet .sheet-head .icon-btn').last().click(); await page.waitForTimeout(400)

    await page.mouse.click(195, 420); await page.waitForTimeout(500)
    await page.locator('.rbar.top .segmented button', { hasText: 'Grand' }).click(); await page.waitForTimeout(3000)
    check('Grand Library opens', await page.locator('.grand-stage').count() === 1)
    await shot('m05-grand')

    await page.mouse.click(195, 420); await page.waitForTimeout(500)
    await page.locator('.rbar.top .back').click(); await page.waitForTimeout(800)
    await page.locator('.grid-item', { hasText: 'Field Notes' }).first().click()
    await page.waitForSelector('.pdf-page canvas', { timeout: 15000 }).catch(() => {})
    check('PDF renders', (await page.locator('.pdf-page canvas').count()) > 0)
    await shot('m06-pdf')

    const widths = await page.evaluate(() => document.documentElement.scrollWidth)
    check('no horizontal overflow', widths <= 390, String(widths))
    check('no page errors', errors.length === 0, errors.join(' | '))
  } catch (e) {
    check('unexpected error', false, String(e))
  } finally {
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2))
    await browser.close()
    process.exit(results.every(r => r.ok) ? 0 : 1)
  }
})()
