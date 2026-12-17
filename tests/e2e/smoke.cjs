// UI smoke test against the Vite dev server (browser backend). Usage:
//   node tests/e2e/smoke.cjs [baseUrl] [outDir]
const { chromium } = require('playwright')
const path = require('path')
const toLibrary = async page => { await page.waitForSelector('.lib-nav', { timeout: 15000 }); await page.evaluate(() => [...document.querySelectorAll('.lib-nav .nav-item')].find(b => b.textContent.startsWith('All books'))?.click()); await page.waitForTimeout(300) }
const fs = require('fs')

const base = process.argv[2] || 'http://127.0.0.1:1420/'
const out = process.argv[3] || path.join(__dirname, 'out')
const fixtures = path.join(__dirname, '..', 'fixtures', 'out')
fs.mkdirSync(out, { recursive: true })

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  const errors = []
  page.on('pageerror', e => errors.push('pageerror: ' + e.message))
  page.on('console', async m => {
    if (m.type() !== 'error') return
    let text = m.text()
    try { if (text.includes('%s')) text = (await Promise.all(m.args().map(a => a.jsonValue()))).map(String).join(' ').slice(0, 600) } catch {}
    // Expected here: no Solaced service (the app works offline), hosts this test network blocks, and Google Books' anonymous quota.
    if (/ERR_CONNECTION_REFUSED|ERR_TUNNEL_CONNECTION_FAILED/.test(text) || (/429/.test(text) && (m.location()?.url ?? '').includes('googleapis.com'))) return
    errors.push('console: ' + text)
  })
  const shot = name => page.screenshot({ path: path.join(out, name + '.png') })

  await page.goto(base)
  await page.waitForSelector('.library', { timeout: 15000 })
  await toLibrary(page)
  await shot('01-empty-library')

  // Import all fixtures through the file chooser.
  const files = fs.readdirSync(fixtures).map(f => path.join(fixtures, f))
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')])
  await chooser.setFiles(files)
  await page.waitForFunction(n => document.querySelectorAll('.grid-item, .list-row, .cat-entry').length >= n, files.length, { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(1500)
  const count = await page.locator('.grid-item').count()
  check('import all fixtures', count === files.length, `${count}/${files.length} visible`)
  await shot('02-library')

  // Duplicate detection
  const [chooser2] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')])
  await chooser2.setFiles([files.find(f => f.endsWith('.epub'))])
  await page.waitForTimeout(1200)
  check('duplicate skipped', (await page.locator('.grid-item').count()) === files.length)

  // Open the EPUB
  await page.locator('.grid-item', { hasText: 'The Quiet Hours' }).first().dblclick()
  await page.waitForSelector('.reader foliate-view', { timeout: 15000 })
  await page.waitForTimeout(2500)
  await shot('03-epub-reader')
  const scriptRan = await page.evaluate(() => {
    const v = document.querySelector('foliate-view')
    const docs = v?.renderer?.getContents?.().map(c => c.doc) ?? []
    return docs.some(d => d.defaultView?.__scriptRan || d.title === 'SCRIPT RAN') || !!window.__scriptRan
  })
  check('EPUB scripts blocked', !scriptRan)

  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(600)
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(600)
  await shot('04-epub-page3')

  await page.keyboard.press('Control+t'); await page.waitForTimeout(500)
  check('TOC opens', await page.locator('.toc-list button').count() >= 6)
  await shot('05-toc')
  await page.locator('.toc-list button', { hasText: 'The River' }).click(); await page.waitForTimeout(1200)
  const chapter = await page.evaluate(() => document.querySelector('.reader')?.getAttribute('aria-label'))
  await shot('06-chapter3')

  await page.keyboard.press('Control+f'); await page.waitForTimeout(300)
  await page.keyboard.type('pewter'); await page.waitForTimeout(2500)
  const hits = await page.locator('.result').count()
  check('in-book search', hits >= 3, `${hits} results`)
  await shot('07-search')
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)

  await page.keyboard.press('Control+Shift+A'); await page.waitForTimeout(400)
  await shot('08-appearance')
  await page.locator('.theme-swatch', { hasText: 'Ivory' }).click(); await page.waitForTimeout(800)
  await shot('09-ivory')
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)

  await page.keyboard.press('Control+b'); await page.waitForTimeout(500)
  await page.keyboard.press('Control+Shift+B'); await page.waitForTimeout(400)
  check('bookmark added', (await page.locator('.ann').count()) >= 1)
  await shot('10-annotations')
  await page.keyboard.press('Escape')

  // Pure Mode
  await page.keyboard.press('F10'); await page.waitForTimeout(800)
  check('pure mode', (await page.locator('.reader[data-experience="pure"]').count()) === 1)
  await shot('11-pure')
  await page.keyboard.press('Escape'); await page.waitForTimeout(600)
  check('pure mode exits with Esc', (await page.locator('.reader[data-experience="pure"]').count()) === 0)

  // Grand Library
  await page.keyboard.press('F9'); await page.waitForTimeout(2500)
  check('grand library', (await page.locator('.reader.grand .grand-stage').count()) === 1)
  await shot('12-grand-versailles')

  // Reader controls reveal
  await page.mouse.move(640, 5); await page.waitForTimeout(600)
  await shot('13-grand-bars')
  await page.mouse.move(640, 400); await page.waitForTimeout(3500)

  // Back to library and check progress persisted
  await page.keyboard.press('Control+l'); await page.waitForTimeout(1200)
  await shot('14-library-after')

  // Continuous (scrolled) reading: the position must keep advancing while the
  // reading position is saved (regression: it used to jump back to the start).
  await page.locator('.grid-item', { hasText: 'The Quiet Hours' }).first().dblclick()
  await page.waitForSelector('.reader foliate-view', { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(2000)
  await page.mouse.move(640, 2); await page.waitForTimeout(500)
  await page.locator('.rbar.top [aria-label="Appearance"]').click(); await page.waitForTimeout(500)
  await page.locator('.sheet button', { hasText: 'Continuous' }).first().click(); await page.waitForTimeout(800)
  await page.keyboard.press('Escape'); await page.waitForTimeout(1200)
  await page.mouse.move(640, 420)
  const frac = () => page.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? 0)
  const f0 = await frac()
  for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, 60); await page.waitForTimeout(40) }
  await page.waitForTimeout(1500)
  const f1 = await frac()
  check('continuous mode keeps its scroll position', f1 > f0 + 0.02, `${f0.toFixed(3)} → ${f1.toFixed(3)}`)
  await page.mouse.move(640, 2); await page.waitForTimeout(500)
  await page.locator('.rbar.top [aria-label="Appearance"]').click(); await page.waitForTimeout(500)
  await page.locator('.sheet button', { hasText: /^(Paginated|Page by page)$/ }).first().click().catch(() => {}); await page.waitForTimeout(500)
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  await page.keyboard.press('Control+l'); await page.waitForTimeout(1000)

  // PDF
  await page.locator('.grid-item', { hasText: 'Field Notes' }).first().dblclick()
  await page.waitForSelector('.pdf-page canvas', { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(2000)
  check('PDF renders', (await page.locator('.pdf-page canvas').count()) >= 1)
  await shot('15-pdf')
  await page.keyboard.press('Control+l'); await page.waitForTimeout(800)

  for (const [name, title] of [['16-txt', 'Letters'], ['17-md', 'Garden'], ['18-html', 'Evening']]) {
    await page.locator('.grid-item', { hasText: title }).first().dblclick()
    await page.waitForSelector('.reader foliate-view', { timeout: 15000 }).catch(() => {})
    await page.waitForTimeout(2000)
    await shot(name)
    await page.keyboard.press('Control+l'); await page.waitForTimeout(800)
  }

  // Settings and cabinet
  await page.keyboard.press('Control+Comma'); await page.waitForTimeout(600)
  await shot('19-settings')
  await page.locator('.nav-item', { hasText: /^Reading$/ }).click(); await page.waitForTimeout(500)
  await shot('20-settings-reading')
  await page.keyboard.press('Control+Shift+G'); await page.waitForTimeout(1500)
  await shot('21-cabinet')

  check('no page errors', errors.length === 0, errors.slice(0, 8).join(' | '))
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results, errors }, null, 2))
  await browser.close()
  process.exit(results.every(r => r.ok) ? 0 : 1)
})().catch(e => { console.error(e); process.exit(2) })
