import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fromGoogle, googleQuery } from '../../src/shop/catalogue/googleBooks'
import { fromOpenLibrary } from '../../src/shop/catalogue/openLibrary'
import { dedupe, identity } from '../../src/shop/catalogue'
import { authorMatches, scoreCandidate, volumeNumber } from '../../src/shop/resolve'
import { isbn13, validIsbn13, type Edition } from '../../src/shop/model'
import { liveOffers, statusChips } from '../../src/shop/status'
import { checkAuthorization, matchesEdition } from '../../src/shop/commerce/fulfillment'
import { onixProducts } from '../../server/src/publizon'

const json = (name: string) => JSON.parse(readFileSync(join(__dirname, '../fixtures/catalogue', name), 'utf8'))

function edition(p: Partial<Edition>): Edition {
  return {
    key: 'x:' + (p.title ?? 't'), source: 'google-books', sourceId: 'x', title: 'Untitled', subtitle: '', authors: [], publisher: null, published: null,
    language: 'en', isbn13: [], isbn10: [], pageCount: null, categories: [], description: '', cover: { thumb: 'https://x/c.jpg', large: null }, series: null,
    isEbook: null, formats: { epub: null, pdf: null }, preview: { viewability: 'unknown', url: null, embeddable: false }, infoUrl: null, offers: [], partial: true, ...p,
  }
}

describe('ISBN handling', () => {
  it('converts ISBN-10 to ISBN-13 and validates check digits', () => {
    expect(isbn13('0-7653-2635-1')).toBe('9780765326355')
    expect(isbn13('978-0-7653-2635-5')).toBe('9780765326355')
    expect(isbn13('9780765326354')).toBeNull()
    expect(validIsbn13('9780765326355')).toBe(true)
  })
})

describe('Google Books mapping (real response)', () => {
  const data = json('google-way-of-kings.json')
  const editions = data.items.map((v: unknown) => fromGoogle(v as never, true)).filter(Boolean) as Edition[]

  it('keeps what Google returned and invents nothing', () => {
    expect(editions.length).toBe(data.items.length)
    for (const [i, e] of editions.entries()) {
      const v = data.items[i]
      expect(e.title).toBe(v.volumeInfo.title)
      expect(e.publisher?.name ?? null).toBe(v.volumeInfo.publisher ?? null)
      // Offers exist only where Google sells the book, with Google's own price and link.
      if (v.saleInfo.saleability === 'FOR_SALE') {
        expect(e.offers).toHaveLength(1)
        expect(e.offers[0].price).toEqual({ amount: v.saleInfo.retailPrice.amount, currency: v.saleInfo.retailPrice.currencyCode })
        expect(e.offers[0].url).toBe(v.saleInfo.buyLink)
      } else expect(e.offers).toHaveLength(0)
      if (!v.volumeInfo.imageLinks) expect(e.cover.thumb).toBeNull()
      expect(e.cover.thumb ?? 'https:').toMatch(/^https:/)
    }
  })

  it('builds structured queries', () => {
    expect(googleQuery({ text: 'Dune', field: 'title', author: 'Frank Herbert' })).toBe('intitle:"Dune" inauthor:"Frank Herbert"')
    expect(googleQuery({ text: '978-0-7653-2635-5', field: 'isbn' })).toBe('isbn:9780765326355')
    expect(googleQuery({ text: '', subject: 'light novels', publisher: 'Yen On' })).toBe('subject:"light novels" inpublisher:"Yen On"')
  })
})

describe('Open Library mapping (real response)', () => {
  const docs = json('openlibrary-mistborn.json').docs
  const editions = docs.map(fromOpenLibrary).filter(Boolean) as Edition[]
  it('maps works without prices or invented publishers', () => {
    expect(editions.length).toBeGreaterThan(3)
    for (const e of editions) {
      expect(e.offers).toEqual([])
      expect(e.publisher).toBeNull()
      expect(e.source).toBe('open-library')
    }
  })
  it('selects the novel, not games or box sets, for a curated target', () => {
    const target = { title: 'Mistborn', author: 'Brandon Sanderson' }
    const scored = editions.map(e => ({ e, s: scoreCandidate(target, e, 'en') })).filter(x => x.s != null).sort((a, b) => b.s! - a.s!)
    expect(scored[0].e.title).toBe('Mistborn')
    expect(scored.some(x => /Adventure Game|Collection Set/.test(x.e.title))).toBe(false)
  })
})

describe('Curation safeguards', () => {
  const t = { title: 'Solo Leveling', author: 'Chugong' }
  it('reads volume numbers', () => {
    expect(volumeNumber(edition({ title: 'Solo Leveling, Vol. 3 (novel)' }))).toBe(3)
    expect(volumeNumber(edition({ title: 'The Primal Hunter 15' }))).toBe(15)
    expect(volumeNumber(edition({ title: 'Overlord (Vol. 1)' }))).toBe(1)
    expect(volumeNumber(edition({ title: 'Dune' }))).toBeNull()
  })
  it('rejects unofficial, derivative and mismatched editions', () => {
    expect(scoreCandidate(t, edition({ title: 'Solo Leveling Volume 5 Novel', authors: [{ name: 'Hinjuke' }] }))).toBeNull()
    expect(scoreCandidate(t, edition({ title: 'Solo Leveling, Vol. 1 (comic)', authors: [{ name: 'Chugong' }] }))).toBeNull()
    expect(scoreCandidate(t, edition({ title: 'Summary of Solo Leveling', authors: [{ name: 'Chugong' }] }))).toBeNull()
    expect(scoreCandidate(t, edition({ title: 'Solo Leveling', authors: [{ name: 'Chugong' }], publisher: { name: 'Independently Published' } }))).toBeNull()
    expect(scoreCandidate({ title: 'The Three-Body Problem', author: 'Cixin Liu' }, edition({ title: 'The Three-Body Problem Series', authors: [{ name: 'Cixin Liu' }] }))).toBeNull()
  })
  it('prefers the first volume', () => {
    const v1 = scoreCandidate(t, edition({ title: 'Solo Leveling, Vol. 1 (novel)', authors: [{ name: 'Chugong' }] }))!
    const v4 = scoreCandidate(t, edition({ title: 'Solo Leveling, Vol. 4 (novel)', authors: [{ name: 'Chugong' }] }))!
    expect(v1).toBeGreaterThan(v4)
  })
  it('matches transliterated author names', () => {
    expect(authorMatches(edition({ authors: [{ name: "Ch'ugong" }] }), 'Chugong')).toBe(true)
    expect(authorMatches(edition({ authors: [{ name: 'Liu Cixin' }] }), 'Cixin Liu')).toBe(true)
    expect(authorMatches(edition({ authors: [{ name: 'Hinjuke' }] }), 'Chugong')).toBe(false)
  })
})

describe('Duplicates across sources', () => {
  it('recognises the same book by ISBN or title and author, keeping the first', () => {
    const a = edition({ key: 'google-books:1', title: 'Dune', authors: [{ name: 'Frank Herbert' }], isbn13: ['9780441013593'] })
    const b = edition({ key: 'open-library:OL1W', source: 'open-library', title: 'Dune', authors: [{ name: 'Frank Herbert' }], isbn13: ['9780441013593'] })
    const c = edition({ key: 'open-library:OL2W', source: 'open-library', title: 'DUNE', authors: [{ name: 'F. Herbert' }] })
    expect(identity(a)).toContain('isbn:9780441013593')
    expect(dedupe([a, b, c]).map(e => e.key)).toEqual(['google-books:1'])
  })
})

describe('Availability statuses', () => {
  it('never claims Solaced can sell a book without a direct offer', () => {
    const e = edition({ offers: [{ id: 'o', distributorId: 'google-play-books', editionKey: 'x', isbn: null, kind: 'external', price: { amount: 8.74, currency: 'CHF' }, listPrice: null, url: 'https://play.google.com/store/books/details?id=x', territory: 'CH', availability: 'available', formats: ['epub'], drm: 'unknown', checkedAt: 0 }] })
    const ids = statusChips(e, false).map(c => c.id)
    expect(ids).toContain('external')
    expect(ids).toContain('unavailable')
    expect(ids).not.toContain('coming')
    expect(liveOffers(edition({}))).toEqual([])
    expect(statusChips(edition({}), false).map(c => c.id)).toEqual(['discover', 'unavailable'])
  })
})

describe('Fulfilment checks', () => {
  const ok = { entitlementId: 'e', url: 'https://cdn.example.org/b.epub', format: 'epub' as const, drm: 'none' as const, expiresAt: Date.now() + 60_000 }
  it('accepts only secure, current, DRM-free downloads', () => {
    expect(checkAuthorization(ok)).toBeNull()
    expect(checkAuthorization({ ...ok, url: 'ftp://x/b.epub' })).toMatch(/secure/)
    expect(checkAuthorization({ ...ok, url: 'https://user:pw@x/b.epub' })).toMatch(/not valid/)
    expect(checkAuthorization({ ...ok, expiresAt: Date.now() - 1 })).toMatch(/expired/)
    expect(checkAuthorization({ ...ok, drm: 'adobe' })).toMatch(/DRM/)
    expect(checkAuthorization({ ...ok, drm: 'watermark' })).toBeNull()
  })
  it('matches the imported file to the purchased edition', () => {
    const e = edition({ title: 'The Way of Kings', isbn13: ['9780765326355'] })
    expect(matchesEdition({ identifier: 'urn:isbn:9780765326355', title: 'Anything', author: '' }, e)).toBe('isbn')
    expect(matchesEdition({ identifier: '', title: 'The Way of Kings', author: 'Brandon Sanderson' }, e)).toBe('title')
    expect(matchesEdition({ identifier: '', title: 'Words of Radiance', author: '' }, e)).toBeNull()
  })
})

describe('Publizon ONIX reading', () => {
  it('reads identifiers, price, territories, protection and withdrawals', () => {
    const xml = `<ONIXMessage><Product><NotificationType>03</NotificationType>
      <ProductIdentifier><ProductIDType>01</ProductIDType><IDValue>PZ-1</IDValue></ProductIdentifier>
      <ProductIdentifier><ProductIDType>15</ProductIDType><IDValue>9788700000001</IDValue></ProductIdentifier>
      <DescriptiveDetail><ProductForm>ED</ProductForm><ProductFormDetail>E101</ProductFormDetail><EpubTechnicalProtection>02</EpubTechnicalProtection>
      <TitleDetail><TitleElement><TitleText>Synthetic &amp; Test</TitleText></TitleElement></TitleDetail>
      <Contributor><PersonName>Ada Example</PersonName></Contributor><Language><LanguageCode>dan</LanguageCode></Language></DescriptiveDetail>
      <PublishingDetail><Publisher><PublisherName>Test Press</PublisherName></Publisher><SalesRights><SalesRightsType>01</SalesRightsType><Territory><CountriesIncluded>DK SE</CountriesIncluded></Territory></SalesRights></PublishingDetail>
      <ProductSupply><SupplyDetail><Price><PriceAmount>79.00</PriceAmount><CurrencyCode>DKK</CurrencyCode></Price></SupplyDetail></ProductSupply></Product>
      <Product><NotificationType>05</NotificationType><ProductIdentifier><ProductIDType>15</ProductIDType><IDValue>9788700000002</IDValue></ProductIdentifier></Product></ONIXMessage>`
    const [p, gone] = onixProducts(xml)
    expect(p).toMatchObject({ productId: 'PZ-1', isbn: '9788700000001', title: 'Synthetic & Test', authors: ['Ada Example'], publisher: 'Test Press',
      territories: ['DK', 'SE'], price: { amount: 79, currency: 'DKK' }, format: 'epub', protection: 'watermark', withdrawn: false })
    expect(gone.withdrawn).toBe(true)
  })
})

describe('Light novels versus comics', () => {
  it('keeps light novels that Google files under comics, and drops manga', async () => {
    const { isComic } = await import('../../src/shop/resolve')
    const cat = ['Comics & Graphic Novels']
    expect(isComic(edition({ title: 'Lord of Mysteries, Vol. 2', categories: cat, publisher: { name: 'Yen On' } }))).toBe(false)
    expect(isComic(edition({ title: 'Solo Leveling, Vol. 1 (novel)', categories: cat, publisher: { name: 'Yen Press LLC' } }))).toBe(false)
    expect(isComic(edition({ title: 'Solo Leveling, Vol. 6 (comic)', categories: cat }))).toBe(true)
    expect(isComic(edition({ title: 'Overlord, Vol. 2', categories: cat, publisher: { name: 'Yen Press' } }))).toBe(true)
  })
})
