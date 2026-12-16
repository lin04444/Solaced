import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { atomText, downloadOptions, entryToBook, feedToResult, fillTemplate, naturalName, parseOpds, parseOpenSearch } from '../../src/discover/opds'
import { fileNameFrom, looksLikeHtml, looksLikeOpds, sanitizeName, sniffFormat } from '../../src/discover/sniff'
import { setBackend, type Backend } from '../../src/lib/backend'
import { useStore } from '../../src/lib/store'
import type { Book } from '../../src/lib/types'
import { cfiSection, chapterFor, findEditionCandidate, findText, mapSection, normTitle, rebaseCfi } from '../../src/library/editions'
import { chapterCount, currentRow, flattenToc, formatPosition, initiallyCollapsed, parseJump, searchToc, visibleRows } from '../../src/reader/tocModel'
import { activeDays, countWords, forecast, newMilestones, totals, wordsPerMinute, type Session } from '../../src/stats/stats'
import { orderEvents, searchNotes, tagsIn, type Note, type StoryEvent } from '../../src/journal/records'

const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/opds', name), 'utf8')
const bytes = (s: string) => new TextEncoder().encode(s)

// ---------------- OPDS ----------------

describe('OPDS parsing (Project Gutenberg feeds)', () => {
  const base = 'https://www.gutenberg.org/ebooks/search.opds/?query=austen'

  it('reads a search feed with paging and skips navigation entries', () => {
    const feed = parseOpds(fixture('gutenberg-search.xml'), base)
    expect(feed.title).toMatch(/austen/i)
    expect(feed.next).toMatch(/^https:\/\/www\.gutenberg\.org\/.*start_index=/)
    expect(feed.entries.length).toBeGreaterThan(20)
    // Gutenberg's search entries carry no acquisition links; the generic reader
    // must not invent books from them (the Gutenberg provider resolves them).
    const titles = feedToResult(feed, 'x').items.map(b => b.title)
    expect(titles).not.toContain('Authors')
    expect(titles).not.toContain('Subjects')
  })

  it('reads a book entry with acquisition links, preferring EPUB', () => {
    const feed = parseOpds(fixture('gutenberg-book.xml'), 'https://www.gutenberg.org/ebooks/1342.opds')
    const entry = feed.entries.find(e => downloadOptions(e).length > 0)!
    expect(entry).toBeTruthy()
    const book = entryToBook(entry, 'gutenberg')!
    expect(book.title).toBe('Pride and Prejudice')
    expect(book.authors.join()).toMatch(/Austen/)
    const epubs = book.formats.filter(f => f.format === 'epub')
    expect(epubs.length).toBeGreaterThan(0)
    for (const f of book.formats) expect(f.url).toMatch(/^https:\/\//)
    expect(book.coverUrl).toMatch(/cover/)
  })

  it('never trusts unsafe link schemes', () => {
    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>
      <entry><title>Bad</title><id>x</id><author><name>A</name></author>
        <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="javascript:alert(1)"/>
        <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="file:///etc/passwd"/>
        <link rel="http://opds-spec.org/image" type="image/png" href="data:text/html,hi"/>
      </entry></feed>`
    const feed = parseOpds(xml, 'https://example.org/feed')
    const all = feed.entries.flatMap(e => e.links.map(l => l.href))
    expect(all.some(h => /^(javascript|file):/.test(h))).toBe(false)
    expect(all.some(h => h.startsWith('data:text'))).toBe(false)
  })

  it('skips buy, borrow and sample links', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>B</title><id>1</id>
      <link rel="http://opds-spec.org/acquisition/buy" type="application/epub+zip" href="/buy.epub"/>
      <link rel="http://opds-spec.org/acquisition/sample" type="application/epub+zip" href="/sample.epub"/>
      <link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="/free.epub"/>
    </entry></feed>`
    const e = parseOpds(xml, 'https://example.org/').entries[0]
    expect(downloadOptions(e).map(o => o.url)).toEqual(['https://example.org/free.epub'])
  })

  it('turns xhtml content into paragraphs', () => {
    const doc = new DOMParser().parseFromString('<content xmlns="http://www.w3.org/2005/Atom" type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>One</p><p>Two <b>bold</b></p></div></content>', 'application/xml')
    expect(atomText(doc.documentElement)).toBe('One\n\nTwo bold')
  })

  it('fills search templates and reads OpenSearch descriptions', () => {
    expect(fillTemplate('https://x.org/s?q={searchTerms}&p={startPage?}', 'a b')).toBe('https://x.org/s?q=a%20b&p=')
    const os = `<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><Url type="application/atom+xml" template="/search?q={searchTerms}"/></OpenSearchDescription>`
    expect(parseOpenSearch(os, 'https://x.org/os.xml')).toBe('https://x.org/search?q={searchTerms}')
  })

  it('turns "Last, First" into natural names', () => {
    expect(naturalName('Austen, Jane')).toBe('Jane Austen')
    expect(naturalName('Homer')).toBe('Homer')
  })
})

// ---------------- sniffing ----------------

describe('download sniffing', () => {
  it('trusts bytes, not headers', () => {
    expect(sniffFormat(bytes('%PDF-1.7 …'), 'text/html', 'x.epub')).toBe('pdf')
    expect(sniffFormat(bytes('<!DOCTYPE html><html>'), 'application/epub+zip', 'x.epub')).not.toBe('epub')
    expect(looksLikeHtml(bytes('  <!doctype html><html>'))).toBe(true)
    expect(looksLikeOpds(bytes('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">'), 'application/xml')).toBe(true)
  })
  it('makes safe file names', () => {
    expect(sanitizeName('../../etc/passwd')).not.toMatch(/[\\/]/)
    expect(sanitizeName('CON')).not.toBe('CON')
    expect(fileNameFrom('attachment; filename="Pride.epub"', 'https://x.org/a')).toBe('Pride.epub')
    expect(fileNameFrom(null, 'https://x.org/books/pg1342.epub?x=1')).toBe('pg1342.epub')
  })
})

// ---------------- contents navigation ----------------

const novel = (volumes: number, per: number) => Array.from({ length: volumes }, (_, v) => ({
  label: `Volume ${v + 1}`, href: `v${v}.xhtml`,
  subitems: Array.from({ length: per }, (_, c) => ({ label: `Chapter ${v * per + c + 1}: The ${c % 2 ? 'Storm' : 'Calm'}`, href: `c${v * per + c + 1}.xhtml` })),
}))

describe('long contents', () => {
  const toc = novel(4, 50)
  const rows = flattenToc(toc)

  it('numbers chapters and keeps volumes apart', () => {
    expect(rows).toHaveLength(204)
    expect(chapterCount(rows)).toBe(200)
    expect(rows[0].isVolume).toBe(true)
    expect(rows[1].chapter).toBe(1)
    expect(rows.find(r => r.item.href === 'c120.xhtml')!.chapter).toBe(120)
  })

  it('finds the current row, also by file when the fragment differs', () => {
    expect(currentRow(rows, 'c77.xhtml')!.chapter).toBe(77)
    expect(currentRow(rows, 'c77.xhtml#p3')!.chapter).toBe(77)
    expect(currentRow(rows, 'missing.xhtml')).toBeNull()
  })

  it('reads chapter numbers and percentages', () => {
    expect(parseJump('1843')).toEqual({ chapter: 1843 })
    expect(parseJump('ch. 12')).toEqual({ chapter: 12 })
    expect(parseJump('Chapter 7')).toEqual({ chapter: 7 })
    expect(parseJump('87.5%')).toEqual({ percent: 87.5 })
    expect(parseJump('87,5 %')).toEqual({ percent: 87.5 })
    expect(parseJump('120%')).toBeNull()
    expect(parseJump('soon')).toBeNull()
    expect(parseJump('0')).toBeNull()
  })

  it('searches titles and numbers', () => {
    expect(searchToc(rows, 'storm').every(r => /Storm/.test(r.item.label))).toBe(true)
    expect(searchToc(rows, '150').map(r => r.chapter)).toContain(150)
    expect(searchToc(rows, '')).toBe(rows)
  })

  it('collapses finished volumes', () => {
    const cur = currentRow(rows, 'c120.xhtml')
    const collapsed = initiallyCollapsed(rows, cur)
    expect(collapsed.size).toBe(2)
    const visible = visibleRows(rows, collapsed)
    expect(visible.some(r => r.chapter === 10)).toBe(false)
    expect(visible.some(r => r.chapter === 120)).toBe(true)
    expect(visible.filter(r => r.isVolume)).toHaveLength(4)
  })

  it('formats the position line', () => {
    expect(formatPosition(1843, 2107, 0.875)).toMatch(/^Chapter 1,?843 of 2,?107 · 87[.,]5%$/)
  })

  it('leaves short books alone', () => {
    const small = flattenToc([{ label: 'One', href: '1' }, { label: 'Two', href: '2' }])
    expect(initiallyCollapsed(small, small[1]).size).toBe(0)
  })
})

// ---------------- editions ----------------

const book = (p: Partial<Book>): Book => ({
  id: 'b', title: 'T', author: 'A', format: 'epub', fingerprint: 'f', identifier: '', progress: 0,
  ...p,
} as Book)

describe('edition matching and anchors', () => {
  it('ignores volume and chapter ranges in titles', () => {
    expect(normTitle('Lord of Mysteries (Chapters 1-1394)')).toBe(normTitle('Lord of Mysteries'))
    expect(normTitle('Lord of Mysteries Vol. 3')).toBe('lord of mysteries')
  })

  it('finds an older edition by identifier, by source, then by title and author', () => {
    const old = book({ id: 'old', title: 'Reverend Insanity', author: 'Gu Zhen Ren', identifier: 'urn:isbn:9781234567890', fingerprint: 'a' })
    const other = book({ id: 'o2', title: 'Something else', fingerprint: 'c' })
    useStore.setState({ books: [old, other], kv: { bookSources: { old: { providerId: 'p', remoteId: '7' }, neu: { providerId: 'p', remoteId: '7' } } } } as never)
    expect(findEditionCandidate(book({ id: 'x', identifier: 'urn:isbn:9781234567890', fingerprint: 'b', title: 'Other' }))?.id).toBe('old')
    expect(findEditionCandidate(book({ id: 'neu', fingerprint: 'b', title: 'Renamed' }))?.id).toBe('old')
    expect(findEditionCandidate(book({ id: 'y', title: 'Reverend Insanity (1-2000)', author: 'Gu Zhen Ren', fingerprint: 'b' }))?.id).toBe('old')
    // The same file is not a new edition, and PDFs are never matched.
    expect(findEditionCandidate(book({ id: 'z', title: 'Reverend Insanity', author: 'Gu Zhen Ren', fingerprint: 'a' }))).toBeUndefined()
    expect(findEditionCandidate(book({ id: 'w', title: 'Reverend Insanity', format: 'pdf', fingerprint: 'q' }))).toBeUndefined()
  })

  it('moves CFIs between spine positions', () => {
    const cfi = 'epubcfi(/6/14[c6]!/4/2/1:10)'
    expect(cfiSection(cfi)).toBe(6)
    expect(rebaseCfi(cfi, 'epubcfi(/6/20[c6])')).toBe('epubcfi(/6/20[c6]!/4/2/1:10)')
  })

  it('maps sections by file, then by chapter title', () => {
    const oldE = { sections: ['a', 'b', 'c', 'd'], chapters: [{ label: 'One', href: 'a', section: 0 }, { label: 'Two', href: 'c', section: 2 }] }
    const newE = { sections: ['x', 'a', 'y', 'z', 'w'], chapters: [{ label: 'One', href: 'a', section: 1 }, { label: 'two', href: 'z', section: 3 }] }
    expect(mapSection(oldE, newE, 0)).toBe(1)
    expect(mapSection(oldE, newE, 2)).toBe(3)
    expect(mapSection(oldE, newE, 3)).toBe(4)
    expect(chapterFor(oldE.chapters, 3)?.label).toBe('Two')
  })

  it('finds highlighted text across elements and whitespace', () => {
    const doc = new DOMParser().parseFromString('<html><body><p>It is a truth</p>\n<p>universally   acknowledged, that</p></body></html>', 'text/html')
    const r = findText(doc, 'truth universally acknowledged')!
    expect(r).toBeTruthy()
    expect(r.toString().replace(/\s+/g, ' ')).toBe('truth universally acknowledged')
    expect(findText(doc, 'not in this book')).toBeNull()
  })
})

// ---------------- reading intelligence ----------------

const DAY = 86_400_000
const now = Date.UTC(2026, 5, 30, 12)
const session = (i: number, p: Partial<Session['data']> & { bookId?: string } = {}): Session => ({
  id: `s${i}`, kind: 'session', bookId: p.bookId ?? 'b', createdAt: 0, updatedAt: 0,
  data: { startedAt: now - i * DAY, endedAt: now - i * DAY + 1800_000, seconds: 1800, startProgress: 0, endProgress: 0.05, words: 9000, chapters: 3, ...p },
})

describe('reading statistics', () => {
  const sessions = Array.from({ length: 10 }, (_, i) => session(i))

  it('adds up sessions', () => {
    const t = totals(sessions)
    expect(t).toMatchObject({ seconds: 18000, words: 90000, chapters: 30, sessions: 10, days: 10 })
    expect(activeDays(sessions, now)).toBe(10)
  })

  it('needs enough history for a pace', () => {
    expect(wordsPerMinute(sessions, now)).toBeCloseTo(300)
    expect(wordsPerMinute([session(0, { seconds: 120, words: 600 })], now)).toBeNull()
    expect(wordsPerMinute([session(0, { seconds: 3600, words: 999_999 })], now)).toBeNull()
  })

  it('forecasts from words when the book is indexed, else from the book itself', () => {
    const b = book({ id: 'b', progress: 0.5 })
    const idx = { fingerprint: 'f', words: 200_000, chapters: 100, sections: 100, sectionStarts: [], builtAt: 0 }
    const withWords = forecast(b, sessions, sessions, idx, now)
    expect(withWords.basis).toBe('words')
    expect(withWords.minutesLeft).toBeCloseTo(100_000 / 300)
    expect(withWords.daysLeft).toBeGreaterThan(0)
    const own = forecast(b, sessions, sessions, null, now)
    expect(own.basis).toBe('book')
    expect(own.minutesLeft).toBeCloseTo((0.5 / 0.5) * 300)
    expect(forecast(book({ progress: 1 }), sessions, sessions, idx, now).minutesLeft).toBe(0)
    expect(forecast(b, [], [], null, now).minutesLeft).toBeNull()
  })

  it('records milestones once', () => {
    const t = { ...totals(sessions), finished: 1 }
    expect(newMilestones(t, {}).map(m => m.id)).toContain('first-book')
    expect(newMilestones(t, { 'first-book': 1 }).map(m => m.id)).not.toContain('first-book')
  })

  it('counts words in Latin and CJK text', () => {
    expect(countWords("It's a truth — universally acknowledged.")).toBe(5)
    expect(countWords('我是一个学生')).toBe(4)
  })
})

// ---------------- journal ----------------

describe('journal', () => {
  const note = (id: string, text: string, createdAt: number, tags: string[] = []): Note => ({ id, kind: 'journal', bookId: 'b', createdAt, updatedAt: createdAt, data: { text, chapter: 'Ch 1', location: '', progress: 0, tags } })

  it('collects #tags', () => {
    expect(tagsIn('A #theory about #Klein-bottle and #theory')).toEqual(['theory', 'klein-bottle'])
    expect(tagsIn('no tags here, just C# code')).toEqual([])
  })

  it('searches notes by text and tag, newest first', () => {
    const list = [note('1', 'The tower is a lie', 1, ['theory']), note('2', 'Lovely prose', 2), note('3', 'Tower again', 3)]
    expect(searchNotes(list, '').map(n => n.id)).toEqual(['3', '2', '1'])
    expect(searchNotes(list, 'tower').map(n => n.id)).toEqual(['3', '1'])
    expect(searchNotes(list, '#theory').map(n => n.id)).toEqual(['1'])
  })

  it('orders the timeline by story or by book', () => {
    const ev = (id: string, order: number, progress: number): StoryEvent => ({ id, kind: 'event', bookId: 'b', createdAt: 0, updatedAt: 0, data: { title: id, description: '', chapter: '', progress, characters: [], category: '', worldDate: '', order } })
    const list = [ev('flashback', 1, 0.6), ev('opening', 2, 0.1), ev('end', 3, 0.9)]
    expect(orderEvents(list, 'story').map(e => e.id)).toEqual(['flashback', 'opening', 'end'])
    expect(orderEvents(list, 'book').map(e => e.id)).toEqual(['opening', 'flashback', 'end'])
  })
})

// ---------------- providers ----------------

describe('Project Gutenberg provider', () => {
  const requested: string[] = []
  beforeAll(() => {
    setBackend({
      netFetchText: async (url: string) => {
        requested.push(url)
        const text = /\/ebooks\/\d+\.opds/.test(url) ? fixture('gutenberg-book.xml') : fixture('gutenberg-search.xml')
        return { url, text, contentType: 'application/atom+xml' }
      },
    } as unknown as Backend)
  })

  it('searches through the official catalogue and reads details', async () => {
    const { providerById } = await import('../../src/discover/providers')
    const pg = providerById('gutenberg')!
    const r = await pg.search('austen')
    expect(requested[0]).toBe('https://www.gutenberg.org/ebooks/search.opds/?query=austen')
    expect(r.items.length).toBeGreaterThan(5)
    expect(r.next).toBeTruthy()
    const first = r.items.find(b => b.title === 'Pride and Prejudice')!
    expect(first.partial).toBe(true)
    const full = await pg.getBookDetails!(first)
    expect(full.formats[0].format).toBe('epub')
    expect(full.authors).toContain('Jane Austen')
  })

  it('refuses feeds from other sites', async () => {
    const { providerById } = await import('../../src/discover/providers')
    const r = await providerById('gutenberg')!.openFeed!('https://evil.example/feed.opds')
    expect(r.items).toEqual([])
  })

  it('keeps 9Kafe disabled with an explanation', async () => {
    const { providerById } = await import('../../src/discover/providers')
    const k = providerById('9kafe')!
    expect(k.blocked).toBeTruthy()
  })
})
