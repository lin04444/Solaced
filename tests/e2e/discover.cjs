// End-to-end test of Discover, URL import, edition updates and the journal,
// against the Vite dev server (browser backend) and a local OPDS catalogue.
// Usage: node tests/e2e/discover.cjs [baseUrl] [outDir]
const { chromium } = require('playwright')
const http = require('http')
const path = require('path')
const toLibrary = async page => { await page.waitForSelector('.lib-nav', { timeout: 15000 }); await page.evaluate(() => [...document.querySelectorAll('.lib-nav .nav-item')].find(b => b.textContent.startsWith('All books'))?.click()); await page.waitForTimeout(300) }
const fs = require('fs')
const { execFileSync } = require('child_process')
const os = require('os')

const base = process.argv[2] || 'http://127.0.0.1:1420/'
const out = process.argv[3] || path.join(__dirname, 'out')
const fixtures = path.join(__dirname, '..', 'fixtures', 'out')
fs.mkdirSync(out, { recursive: true })

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

// A newer edition of the fixture EPUB: the same book with one more chapter.
function makeNewEdition(src, dest) {
  const py = `
import sys, zipfile
src, dest = sys.argv[1], sys.argv[2]
zin = zipfile.ZipFile(src)
zout = zipfile.ZipFile(dest, 'w')
for item in zin.infolist():
    data = zin.read(item.filename)
    if item.filename.endswith('content.opf'):
        t = data.decode()
        t = t.replace('</manifest>', '<item id="ch7" href="ch7.xhtml" media-type="application/xhtml+xml"/></manifest>')
        t = t.replace('</spine>', '<itemref idref="ch7"/></spine>')
        data = t.encode()
    if item.filename.endswith('nav.xhtml'):
        data = data.decode().replace('</ol>', '<li><a href="ch7.xhtml">VII. A New Chapter</a></li></ol>', 1).encode()
    zout.writestr(item, data, compress_type=zipfile.ZIP_STORED if item.filename == 'mimetype' else zipfile.ZIP_DEFLATED)
zout.writestr('OEBPS/ch7.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>VII</title></head><body><h1>VII. A New Chapter</h1><p>The story continues, quietly.</p></body></html>')
zout.close()
`
  execFileSync('python3', ['-I', '-c', py, src, dest])
}

function startCatalogue(files) {
  const feed = (title, entries) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
  <id>urn:test:${title}</id><title>${title}</title><updated>2026-01-01T00:00:00Z</updated>
  <link rel="search" type="application/atom+xml" href="/opds/search?q={searchTerms}"/>
  ${entries}
</feed>`
  const book = `<entry><title>The Quiet Hours</title><id>urn:test:quiet</id><updated>2026-01-01T00:00:00Z</updated>
    <author><name>Test Author</name></author><summary>A small book used for testing.</summary>
    <link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="/files/quiet.epub" length="${fs.statSync(files.epub).size}"/></entry>`
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Content-Disposition, Content-Type')
    res.setHeader('Access-Control-Allow-Headers', 'Range')
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
    if (u.pathname === '/opds' || u.pathname === '/opds/') {
      res.writeHead(200, { 'Content-Type': 'application/atom+xml;profile=opds-catalog;kind=navigation' })
      return res.end(feed('Test Catalogue', `<entry><title>New books</title><id>urn:test:new</id><updated>2026-01-01T00:00:00Z</updated><link rel="subsection" type="application/atom+xml;profile=opds-catalog;kind=acquisition" href="/opds/new"/></entry>`))
    }
    if (u.pathname === '/opds/new' || u.pathname === '/opds/search') {
      const q = (u.searchParams.get('q') || '').toLowerCase()
      res.writeHead(200, { 'Content-Type': 'application/atom+xml;profile=opds-catalog;kind=acquisition' })
      return res.end(feed('Results', !q || 'the quiet hours'.includes(q) ? book : ''))
    }
    const file = u.pathname === '/files/quiet.epub' ? files.epub : u.pathname === '/files/quiet-2.epub' ? files.epub2 : null
    if (file) {
      res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Content-Length': fs.statSync(file).size })
      return fs.createReadStream(file).pipe(res)
    }
    if (u.pathname === '/page.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><html><body>Not a book</body></html>') }
    res.writeHead(404); res.end()
  })
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)))
}

;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'solaced-e2e-'))
  const files = { epub: path.join(fixtures, 'the-quiet-hours.epub'), epub2: path.join(tmp, 'quiet-2.epub') }
  makeNewEdition(files.epub, files.epub2)
  const server = await startCatalogue(files)
  const origin = `http://127.0.0.1:${server.address().port}`

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  const errors = []
  page.on('pageerror', e => errors.push('pageerror: ' + e.message))
  page.on('console', m => { if (m.type() === 'error' && !/ERR_CONNECTION_REFUSED|ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()) && !(m.text().includes('429') && (m.location()?.url ?? '').includes('googleapis.com'))) errors.push('console: ' + m.text() + ' ' + (m.location()?.url ?? '')) })
  const shot = name => page.screenshot({ path: path.join(out, 'discover-' + name + '.png') })
  const book = () => page.locator('.grid-item', { hasText: 'The Quiet Hours' })

  try {
    await page.goto(base)
    await page.waitForSelector('.library', { timeout: 15000 })
    await toLibrary(page)

    // ---- Settings → Content sources: switch off Gutenberg (no internet in tests), add the catalogue.
    await page.keyboard.press('Control+,')
    await page.getByRole('button', { name: 'Content sources' }).click()
    const gutenberg = page.locator('.source-list > *', { hasText: 'Project Gutenberg' }).locator('input[role="switch"]')
    if (await gutenberg.isChecked()) await gutenberg.click()
    await page.getByLabel('Catalogue address').fill(origin + '/opds')
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.waitForSelector('.source-list >> text=Test Catalogue', { timeout: 8000 })
    check('OPDS catalogue added as a source', true)
    check('9Kafe is shown as unavailable', await page.locator('.source-list', { hasText: '9Kafe' }).count() > 0)
    await shot('01-sources')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.library')
    await toLibrary(page)

    // ---- Heritage Collection (OPDS catalogues): search, details, download into the library.
    await page.keyboard.press('Control+Shift+O')
    await page.waitForSelector('.store', { timeout: 8000 })
    await page.getByRole('button', { name: 'Heritage Collection' }).click()
    await page.waitForSelector('.discover', { timeout: 8000 })
    const select = page.locator('.discover select[aria-label="Source"]')
    if (await select.count()) await select.selectOption({ label: 'Test Catalogue' })
    await page.waitForSelector('.discover .grid-item:has-text("The Quiet Hours")', { timeout: 8000 })
    check('catalogue shelf shows its books', true)
    const search = page.locator('.discover input[type="search"]')
    await search.fill('quiet')
    await page.waitForSelector('.discover .grid-item:has-text("The Quiet Hours")', { timeout: 8000 })
    check('Discover search finds the book', true)
    await search.fill('zzzz-nothing')
    await page.waitForTimeout(900)
    check('Discover shows an empty state', await page.locator('.discover .grid-item:not(.skeleton)').count() === 0)
    await search.fill('quiet')
    await page.locator('.discover .grid-item', { hasText: 'The Quiet Hours' }).first().click()
    await page.waitForSelector('.remote-details, .details', { timeout: 8000 })
    await shot('02-details')
    await page.getByRole('button', { name: /Add to library|Download EPUB/ }).first().click()
    await page.waitForSelector('text=/Continue reading|Start reading/', { timeout: 15000 })
    check('download adds the book to the library', true)
    await page.keyboard.press('Escape'); await page.waitForTimeout(300)
    await page.keyboard.press('Escape'); await page.waitForTimeout(300)
    await page.getByRole('button', { name: 'All books' }).first().click().catch(() => {})
    await page.waitForTimeout(500)
    check('library holds one copy', await book().count() === 1, `${await book().count()}`)
    await shot('03-library')

    // ---- URL import: a web page is refused, a newer edition is recognised.
    const importUrl = async (url) => {
      await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      await page.locator('.split-btn button').last().click()
      await page.getByText('Import from a web address…').click()
      await page.locator('#url-input').fill(url)
      await page.getByRole('button', { name: 'Check address' }).click()
    }
    await importUrl(origin + '/page.html')
    await page.waitForSelector('text=This address leads to a web page', { timeout: 8000 })
    check('URL import explains a web page', true)
    await page.getByRole('button', { name: 'Cancel' }).click()

    await importUrl(origin + '/files/quiet-2.epub')
    await page.getByRole('button', { name: 'Download and add' }).click({ timeout: 8000 })
    await page.waitForSelector('text=Update book', { timeout: 15000 })
    const compare = await page.locator('.edition-compare').innerText().catch(() => '')
    check('newer edition is recognised and compared', /7/.test(compare) && /6/.test(compare), compare.replace(/\s+/g, ' '))
    await shot('04-edition')
    await page.getByRole('button', { name: 'Update book' }).click()
    await page.waitForSelector('text=Update book', { state: 'detached', timeout: 15000 })
    await page.waitForTimeout(800)
    check('edition update keeps a single book', await book().count() === 1, `${await book().count()}`)

    // ---- Book workspace: Progress and Journal.
    await book().first().click({ button: 'right' })
    await page.getByText('Details', { exact: true }).click()
    await page.getByRole('tab', { name: 'Progress' }).click()
    check('progress tab', await page.locator('.details .facts').first().isVisible())
    await page.getByRole('tab', { name: 'Journal' }).click()
    await page.getByLabel('New note').fill('The lighthouse matters #theory')
    await page.getByRole('button', { name: 'Add note' }).click()
    await page.waitForSelector('.journal-list >> text=The lighthouse matters')
    check('journal note saved with tag', await page.locator('.journal-tag', { hasText: '#theory' }).count() === 1)
    await shot('05-journal')

    // ---- Reader: the contents now include the new chapter; journal sheet opens with Ctrl+J.
    await page.getByRole('button', { name: /Continue reading|Start reading/ }).first().click()
    await page.waitForSelector('.reader foliate-view', { timeout: 15000 })
    await page.waitForTimeout(1500)
    await page.keyboard.press('Control+t')
    await page.waitForSelector('.toc-list')
    check('new chapter in contents', await page.locator('.toc-list button', { hasText: 'A New Chapter' }).count() === 1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+j')
    await page.waitForSelector('.sheet .journal', { timeout: 5000 })
    check('journal opens in the reader', await page.locator('.sheet .journal-list >> text=The lighthouse matters').count() === 1)
    await page.waitForTimeout(500)
    await shot('06-reader-journal')
    await page.keyboard.press('Escape')
  } catch (e) {
    check('flow completed', false, e.message.split('\n')[0])
    await shot('error').catch(() => {})
  }

  const relevant = errors.filter(e => !/favicon|ERR_NAME_NOT_RESOLVED|gutenberg\.org/.test(e))
  check('no page errors', relevant.length === 0, relevant.slice(0, 6).join(' | '))
  await browser.close()
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true })
  const failed = results.filter(r => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exit(failed.length ? 1 : 0)
})()
