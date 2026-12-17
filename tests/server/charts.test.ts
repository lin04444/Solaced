// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startService } from './helpers.js'

let clock = Date.UTC(2026, 11, 1, 8)
let order = ['A', 'B', 'C', 'D']
let fail = false
const calls: string[] = []
const work = (id: string, i: number) => ({ key: `/works/OL${id.charCodeAt(0)}W`, title: `Book ${id}`, author_name: ['Author ' + id], cover_i: 100 + i, first_publish_year: 2000, subject: ['Fantasy'], language: ['eng'], isbn: ['9780000000' + String(id.charCodeAt(0)).padStart(3, '0')], trending_score_daily_0: 10 - i })
const fetcher = (async (url: string | URL, init?: RequestInit) => {
  calls.push(String(url))
  const ua = new Headers(init?.headers).get('user-agent') ?? ''
  if (!/Solaced/.test(ua)) throw new Error('missing user agent')
  if (fail) return new Response('busy', { status: 503 })
  const body = String(url).includes('/trending/') ? { works: order.map(work) } : { docs: order.map(work) }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch

let s: Awaited<ReturnType<typeof startService>>
let admin: string
beforeAll(async () => {
  s = await startService({}, { fetcher, now: () => clock })
  admin = (await s.register('admin@example.test')).token
  // A faster pace for tests.
  s.app.sync.paceMs = 0
})
afterAll(async () => { await s.close() })

const daily = () => s.call('/api/charts/openlibrary/trending?period=daily&limit=10').then(r => r.body)

describe('popularity charts', () => {
  it('shows nothing before the first sync rather than an invented list', async () => {
    const c = await daily()
    expect(c.available).toBe(false)
    expect(c.entries).toEqual([])
  })

  it('stores a dated snapshot with attribution; no movement without history', async () => {
    await s.app.sync.sync(['openlibrary:trending:daily'])
    const c = await daily()
    expect(c.available).toBe(true)
    expect(c.entries.map((e: { book: { title: string } }) => e.book.title)).toEqual(['Book A', 'Book B', 'Book C', 'Book D'])
    expect(c.entries.every((e: { movement: unknown }) => e.movement === null)).toBe(true)
    expect(c.attribution.url).toContain('openlibrary.org')
    expect(c.fetchedAt).toBe(clock)
    expect(calls.some(u => u.includes('/trending/daily.json'))).toBe(true)
  })

  it('derives movement from its own earlier snapshot', async () => {
    clock += 24 * 3600_000
    order = ['C', 'A', 'E', 'B']
    await s.app.sync.sync(['openlibrary:trending:daily'])
    const c = await daily()
    const by = Object.fromEntries(c.entries.map((e: { book: { title: string }; movement: string; previousRank: number | null }) => [e.book.title, e]))
    expect(by['Book C']).toMatchObject({ movement: 'up', previousRank: 3 })
    expect(by['Book A']).toMatchObject({ movement: 'down', previousRank: 1 })
    expect(by['Book E'].movement).toBe('new')
    expect(c.comparedWith).toBe(clock - 24 * 3600_000)
  })

  it('keeps the last good data and its age when a refresh fails', async () => {
    clock += 24 * 3600_000
    fail = true
    await s.app.sync.sync(['openlibrary:trending:daily'])
    fail = false
    const c = await daily()
    expect(c.entries[0].book.title).toBe('Book C')
    expect(c.ageHours).toBeCloseTo(24, 0)
    expect(c.lastError).toBeTruthy()
  })

  it('does not fetch on reads', async () => {
    const n = calls.length
    await daily(); await daily(); await s.call('/api/charts')
    expect(calls.length).toBe(n)
  })

  it('internal charts need real production activity and ignore test activity', async () => {
    for (let i = 0; i < 5; i++) await s.call('/api/events', { body: { bookKey: 'isbn:9780000000001', signal: 'view' }, token: admin })
    const env = s.app.db.all<{ environment: string }>('SELECT DISTINCT environment FROM activity_daily')
    expect(env.map(e => e.environment)).not.toContain('production')
    expect((await s.call('/api/charts-internal')).body.ready).toBe(false)
  })

  it('NYT stays off without key and licence confirmation', async () => {
    const cat = (await s.call('/api/charts')).body
    const nyt = cat.providers.find((p: { id: string }) => p.id === 'nyt')
    expect(nyt.enabled).toBe(false)
    expect(cat.providers.find((p: { id: string }) => p.id === 'webnovel-platforms').enabled).toBe(false)
  })
})
