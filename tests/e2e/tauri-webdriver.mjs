// End-to-end test of the real desktop application through tauri-driver
// (WebKitWebDriver on Linux). Usage:
//   tauri-driver &   then   node tests/e2e/tauri-webdriver.mjs <app-binary> <fixtures-dir> <out-dir>
import fs from 'node:fs'
import path from 'node:path'

const [app, fixtures, out] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const W = 'http://127.0.0.1:4444'
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const req = async (method, url, body) => {
  const r = await fetch(W + url, { signal: AbortSignal.timeout(45000), method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json()
  if (j.value?.error) throw new Error(`${j.value.error}: ${j.value.message}`)
  return j.value
}
const wait = ms => new Promise(r => setTimeout(r, ms))

const session = await req('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: app } } } })
const sid = session.sessionId
const S = `/session/${sid}`
const exec = (script, args = []) => req('POST', `${S}/execute/async`, { script, args })
const sync = (script, args = []) => req('POST', `${S}/execute/sync`, { script, args })
// WebKitWebDriver's screenshot endpoint can hang on a GPU-less X server, so capture
// the X display directly when it is available and fall back to WebDriver otherwise.
const shot = async name => {
  const file = path.join(out, name + '.png')
  if (process.env.DISPLAY) {
    const { execFileSync } = await import('node:child_process')
    try { execFileSync('import', ['-window', 'root', file], { timeout: 15000 }); return } catch { /* fall through */ }
  }
  try { fs.writeFileSync(file, Buffer.from(await req('GET', `${S}/screenshot`), 'base64')) } catch (e) { console.log(`(screenshot ${name} skipped: ${e.message})`) }
}
const invoke = (cmd, args) => exec(`const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v => done({ ok: v }), e => done({ err: e }))`, [cmd, args])

try {
  await wait(4000)
  const ready = await sync('return !!document.querySelector(".library")')
  check('app starts and shows the library', ready)
  const info = await invoke('app_info', {})
  check('app_info', !!info.ok?.dataDir, JSON.stringify(info.err ?? info.ok?.version))
  await shot('t01-start')

  const files = fs.readdirSync(fixtures).map(f => path.resolve(fixtures, f))
  const rep = await invoke('import_paths', { paths: files, options: { mode: 'managed', libraryDir: null, duplicates: 'skip' } })
  const imported = rep.ok?.imported?.length ?? 0
  check('import through Rust backend', imported + (rep.ok?.duplicates?.length ?? 0) === files.length, rep.err ? JSON.stringify(rep.err) : `${imported} imported, ${rep.ok?.duplicates?.length} duplicates, ${JSON.stringify(rep.ok?.failed)}`)
  const books = (await invoke('list_books', {})).ok ?? []
  const epub = books.find(b => b.format === 'epub')
  check('EPUB metadata', epub?.title === 'The Quiet Hours' && epub?.author === 'Ada Testwright' && epub?.hasCover && epub?.seriesIndex === 2, JSON.stringify(epub && { t: epub.title, a: epub.author, c: epub.hasCover, s: epub.series, i: epub.seriesIndex }))
  const txt = books.find(b => b.format === 'txt' && b.title.startsWith('Letters'))
  check('TXT title and author', txt?.title === 'Letters from the Coast' && txt?.author === 'C. Placeholder', JSON.stringify(txt && [txt.title, txt.author]))

  // The UI finishes PDF metadata and cover extraction (pdf.js) after startup.
  await sync('location.reload()')
  let pdf
  for (let i = 0; i < 20; i++) {
    await wait(500)
    pdf = ((await invoke('list_books', {})).ok ?? []).find(b => b.format === 'pdf')
    if (pdf?.hasCover) break
  }
  check('PDF metadata and cover (pdf.js in the webview)', pdf?.title === 'Field Notes from a Small Town' && pdf?.author === 'B. Example' && pdf?.hasCover, JSON.stringify(pdf && [pdf.title, pdf.author, pdf.hasCover]))
  await sync('location.reload()')
  await wait(3000)
  await shot('t02-library')
  // Open the EPUB through the UI.
  await sync(`const el = [...document.querySelectorAll('.grid-item')].find(e => e.textContent.includes('The Quiet Hours')); el.click()`)
  await wait(4000)
  const opened = await sync('return !!document.querySelector(".reader foliate-view")')
  check('EPUB opens in the desktop webview', opened, opened ? '' : await sync(`return document.querySelectorAll('.grid-item').length + ' items; ' + document.body.innerText.slice(0, 200)`))
  await shot('t03-epub')
  const blocked = await sync(`const v = document.querySelector('foliate-view'); const docs = v?.renderer?.getContents?.().map(c => c.doc) ?? []; return !docs.some(d => d.defaultView.__scriptRan)`)
  check('book scripts blocked (CSP + sanitiser)', blocked)

  // Turn pages and save progress.
  await sync(`document.querySelector('foliate-view').next()`); await wait(800)
  await sync(`document.querySelector('foliate-view').next()`); await wait(1500)
  await sync(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, bubbles: true }))`)
  await wait(1500)
  const after = ((await invoke('list_books', {})).ok ?? []).find(b => b.id === epub.id)
  check('progress persisted in SQLite', after?.progress > 0 && after?.location?.startsWith('epubcfi('), `${after?.progress} ${after?.location?.slice(0, 40)}`)

  // PDF via streaming asset protocol.
  await sync(`const el = [...document.querySelectorAll('.grid-item')].find(e => e.textContent.includes('Field Notes')); el.click()`)
  await wait(4000)
  check('PDF renders in the desktop webview', await sync('return document.querySelectorAll(".pdf-page canvas").length > 0'))
  await shot('t04-pdf')
  await sync(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, bubbles: true }))`)
  await wait(1000)

  // Annotations, collections, backup round trip.
  const ann = { id: 'a1', bookId: epub.id, kind: 'bookmark', location: after.location, text: 't', note: '', color: '', chapter: 'c', progress: 0.1, createdAt: 1, updatedAt: 1 }
  check('save annotation', !(await invoke('save_annotation', { annotation: ann })).err)
  check('list annotations', ((await invoke('list_annotations', { bookId: epub.id })).ok ?? []).length === 1)
  const backupDir = path.resolve(out, 'backup')
  fs.mkdirSync(backupDir, { recursive: true })
  const bk = await invoke('create_backup', { dir: backupDir, includeCovers: true })
  check('create backup', !!bk.ok, JSON.stringify(bk.err ?? bk.ok))
  const sum = bk.ok ? await invoke('inspect_backup', { path: bk.ok }) : { err: 'no backup' }
  check('inspect backup', sum.ok?.books === books.length && sum.ok?.annotations === 1, JSON.stringify(sum.err ?? sum.ok))
  const fonts = await invoke('list_system_fonts', {})
  check('system fonts listed', Array.isArray(fonts.ok), `${fonts.ok?.length} fonts`)
  const html = books.find(b => b.format === 'html')
  const rm = await invoke('remove_books', { ids: [html.id], deleteFiles: false })
  const gone = !((await invoke('list_books', {})).ok ?? []).some(b => b.id === html.id)
  check('remove from library keeps the file on disk', !rm.err && gone && fs.existsSync(html.filePath), JSON.stringify(rm.err ?? html.filePath))

  // Personal records (sessions, journal) live in SQLite and follow their book.
  const rec = { id: 'journal-wd', kind: 'journal', bookId: epub.id, createdAt: 1, updatedAt: 1, data: { text: 'A note', tags: ['x'] } }
  const saved = await invoke('save_record', { record: rec })
  const listed = (await invoke('list_records', { kind: 'journal', bookId: epub.id })).ok ?? []
  check('journal record saved in SQLite', !saved.err && listed.length === 1 && listed[0].data.text === 'A note', JSON.stringify(saved.err ?? listed))
  const badKind = await invoke('save_record', { record: { ...rec, id: 'bad', kind: 'nonsense' } })
  check('unknown record kinds are refused', !!badKind.err)

  // Bookstore safeguards in the native layer (no network needed).
  const badHeader = await invoke('net_fetch_text', { url: 'https://www.googleapis.com/books/v1/volumes?q=dune', headers: [['Authorization', 'Bearer x']] })
  check('only allow-listed API headers are sent', !!badHeader.err, JSON.stringify(badHeader.err))
  const badLink = await invoke('open_external', { url: 'https://example.com/' })
  const plainLink = await invoke('open_external', { url: 'http://play.google.com/store/books' })
  check('external links are limited to official https pages', !!badLink.err && !!plainLink.err)

  // Network (only when SOLACED_NET_TESTS=1; needs www.gutenberg.org and www.googleapis.com).
  if (process.env.SOLACED_NET_TESTS === '1') {
    const feed = await invoke('net_fetch_text', { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=austen' })
    check('fetch Gutenberg OPDS feed', /<feed/.test(feed.ok?.text ?? ''), JSON.stringify(feed.err ?? feed.ok?.contentType))
    const probe = await invoke('net_probe', { url: 'https://www.gutenberg.org/ebooks/1342.epub3.images' })
    check('probe follows redirects and sniffs EPUB', probe.ok?.kind === 'ebook' && probe.ok?.format === 'epub', JSON.stringify(probe.err ?? probe.ok))
    const dl = await invoke('download_start', { id: 'wd-test', url: 'https://www.gutenberg.org/ebooks/1342.epub3.images', name: 'Pride and Prejudice', maxBytes: null })
    check('download, validate and name an EPUB', dl.ok?.format === 'epub' && /Pride and Prejudice\.epub$/.test(dl.ok?.path ?? ''), JSON.stringify(dl.err ?? dl.ok))
    const page = await invoke('download_start', { id: 'wd-page', url: 'https://www.gutenberg.org/ebooks/1342', name: 'page', maxBytes: null })
    check('a web page is refused as a book', !!page.err, JSON.stringify(page.err ?? page.ok))
    await invoke('download_discard', { id: 'wd-test' })
    // Google Books through the native client. In the cloud test environment the
    // proxy supplies the real key for this header; elsewhere set GOOGLE_BOOKS_TEST_KEY.
    const g = await invoke('net_fetch_text', { url: 'https://www.googleapis.com/books/v1/volumes?q=intitle:%22The%20Way%20of%20Kings%22%20inauthor:Sanderson&country=CH&maxResults=5', headers: [['X-Goog-Api-Key', process.env.GOOGLE_BOOKS_TEST_KEY || 'supplied-by-proxy']] })
    let items = []
    try { items = JSON.parse(g.ok?.text ?? '{}').items ?? [] } catch { /* not JSON */ }
    check('Google Books answers through the native client', items.some(v => v.volumeInfo?.title === 'The Way of Kings'), JSON.stringify(g.err ?? items.length))
  }
} catch (e) {
  check('unexpected error', false, String(e))
} finally {
  await req('DELETE', S).catch(() => {})
  fs.writeFileSync(path.join(out, 'tauri-results.json'), JSON.stringify(results, null, 2))
  process.exit(results.every(r => r.ok) ? 0 : 1)
}
