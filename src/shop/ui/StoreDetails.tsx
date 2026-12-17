// A book's page in the store: what the catalogue knows, where it can be
// previewed or bought, and nothing that is not known.
import { useEffect, useMemo, useState } from 'react'
import { backend, toError } from '../../lib/backend'
import { navigate, reportError, useStore } from '../../lib/store'
import { IconBack } from '../../ui/icons'
import { RemoteCover } from '../../discover/RemoteCover'
import { DownloadsButton } from '../../discover/DownloadsButton'
import { authorLine, SOURCES, year, type CatalogueSourceId, type Edition } from '../model'
import { catalogueById, searchCatalogue } from '../catalogue'
import { editionByKey, rememberEditions, useStoreSearch } from '../state'
import { useWishlist } from '../wishlist'
import { ownedCopy } from '../owned'
import { liveOffers, offerPlace, priceLabel, statusChips } from '../status'
import { authorMatches } from '../resolve'
import { cachedProduct, catalogueProduct, commerceConfig, getProduct, productEdition } from '../../commerce/api'
import { BuyBox } from '../../commerce/BuyBox'
import { isSignedIn } from '../../account/session'
import type { Product } from '../../account/types'
import { BookTile, ErrorState, WishButton } from './Store'
import { PoweredByGoogle } from './PoweredByGoogle'

const LANGUAGE_NAMES = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }) } catch { return null } })()
const languageName = (code: string) => { try { return LANGUAGE_NAMES?.of(code) ?? code } catch { return code } }

function fromWishlist(key: string): Edition | null {
  const w = (useStore.getState().kv.wishlist as { key: string; title: string; author: string; cover: string | null; isbn: string | null }[] | undefined)?.find(x => x.key === key)
  if (!w) return null
  const [source, ...rest] = key.split(':')
  return {
    key, source: source as CatalogueSourceId, sourceId: rest.join(':'), title: w.title, subtitle: '', authors: w.author ? w.author.split(', ').map(name => ({ name })) : [],
    publisher: null, published: null, language: null, isbn13: w.isbn ? [w.isbn] : [], isbn10: [], pageCount: null, categories: [], description: '',
    cover: { thumb: w.cover, large: null }, series: null, isEbook: null, formats: { epub: null, pdf: null }, preview: { viewability: 'unknown', url: null, embeddable: false },
    infoUrl: null, offers: [], partial: true,
  }
}

export function StoreDetails({ editionKey }: { editionKey: string }) {
  const base = useMemo(() => { const p = editionKey.startsWith('solaced:') ? cachedProduct(editionKey.slice(8)) : null; return p ? productEdition(p) : editionByKey(editionKey) ?? fromWishlist(editionKey) }, [editionKey])
  const [e, setE] = useState<Edition | null>(base)
  const [state, setState] = useState<{ s: 'loading' | 'done' | 'error'; msg?: string }>({ s: base && !base.partial ? 'done' : 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [product, setProduct] = useState<Product | null>(null)
  useStore(s => s.books)
  useWishlist()

  useEffect(() => {
    if (editionKey.startsWith('solaced:')) {
      let live = true
      getProduct(editionKey.slice(8)).then(p => { if (live) { setProduct(p); setE(productEdition(p)); setState({ s: 'done' }) } },
        err => live && setState({ s: 'error', msg: toError(err).message }))
      return () => { live = false }
    }
    const [source, ...rest] = editionKey.split(':')
    const provider = catalogueById(source)
    if (!provider) { setState({ s: 'error', msg: 'This catalogue is not available.' }); return }
    let live = true
    setState(st => ({ s: st.s === 'done' && base && !base.partial ? 'done' : 'loading' }))
    provider.details(rest.join(':'), base ?? undefined).then(full => {
      if (!live) return
      rememberEditions([full]); setE(full); setState({ s: 'done' })
    }, err => {
      if (!live) return
      // Keep what the list already showed; say that details could not be loaded.
      setState({ s: 'error', msg: toError(err).message })
    })
    return () => { live = false }
  }, [editionKey, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!e) return
    let live = true
    // A Google Books volume that is for sale becomes a simulation-only test
    // product on development and test services; nothing is sold for real.
    if (e.source === 'solaced' || e.source !== 'google-books' || !isSignedIn() || !e.offers.some(o => o.price)) return
    commerceConfig().then(c => c?.testing ? catalogueProduct(e.sourceId) : null).then(p => live && p && setProduct(p), () => {})
    return () => { live = false }
  }, [e])

  const back = () => {
    const p = useStore.getState().previousView
    navigate(p && p.name !== 'storeBook' && p.name !== 'reader' ? p : { name: 'store' })
  }

  if (!e) return (
    <div className="store store-details-page"><div className="lib-scroll store-scroll">
      <button className="link-btn store-back" onClick={back}><IconBack width={14} height={14} /> Back</button>
      {state.s === 'error' ? <ErrorState message={state.msg ?? ''} retry={() => setAttempt(a => a + 1)} /> : <div className="store-detail skeleton-detail" aria-busy="true" />}
    </div></div>
  )

  const full: Edition = e
  const owned = ownedCopy(full)
  const chips = statusChips(full, !!owned)
  const offers = liveOffers(full)
  const cover = full.cover.large ?? full.cover.thumb
  const source = SOURCES[full.source]
  const searchAuthor = (name: string) => { useStoreSearch.setState({ text: name, field: 'author' }); navigate({ name: 'store' }) }
  const meta: [string, string | null][] = [
    ['Publisher', full.publisher?.name ?? null],
    ['Published', full.editionPublished ?? full.published],
    ['Language', full.language ? languageName(full.language) : null],
    ['Pages', full.pageCount ? String(full.pageCount) : null],
    ['ISBN', full.isbn13.slice(0, 2).join(', ') || null],
    ['Series', full.series?.name ? `${full.series.name}${full.series.number ? ` · ${full.series.number}` : ''}` : full.series?.number ? `Volume ${full.series.number}` : null],
    ['Formats', [full.formats.epub ? 'EPUB' : null, full.formats.pdf ? 'PDF' : null].filter(Boolean).join(', ') || null],
    ['Ebook', full.isEbook == null ? null : full.isEbook ? 'Yes' : 'Not as an ebook in this listing'],
    ['Catalogue', source.name],
  ]
  return (
    <div className="store store-details-page" data-store-theme={useStore.getState().settings.store.theme === 'app' ? undefined : useStore.getState().settings.store.theme}>
      <header className="store-head">
        <button className="link-btn store-back" onClick={back}><IconBack width={14} height={14} /> Back</button>
        <div className="spacer" /><DownloadsButton />
      </header>
      <div className="lib-scroll store-scroll">
        <article className="store-detail">
          <div className="store-detail-backdrop" aria-hidden="true"><RemoteCover url={cover} title="" author="" /></div>
          <div className={`store-detail-cover ${full.cover.large ? '' : 'lowres'}`}><RemoteCover url={cover} title={full.title} author={authorLine(full)} /></div>
          <div className="store-detail-main">
            <h1>{full.title}</h1>
            {full.subtitle && <div className="sub">{full.subtitle}</div>}
            <div className="by">{full.authors.map((a, i) => <span key={a.name}>{i > 0 && ', '}<button className="link-btn" onClick={() => searchAuthor(a.name)}>{a.name}</button></span>)}
              {year(full.published) && <span className="faint"> · {year(full.published)}</span>}</div>
            <ul className="store-chips" aria-label="Availability">
              {chips.map(c => <li key={c.id} className={`chip chip-${c.id}`} title={c.title}>{c.label}</li>)}
            </ul>
            <div className="store-buy">
              {owned && <button className="btn primary" onClick={() => navigate({ name: 'reader', bookId: owned.id, experience: useStore.getState().settings.defaultExperience })}>Read now</button>}
              {product && <BuyBox product={product} />}
              {offers.filter(o => o.kind !== 'direct').map(o => (
                <div key={o.id} className="store-offer">
                  <div>
                    <div className="price">{priceLabel(o) ?? 'Price on the retailer’s site'}</div>
                    <div className="faint">{o.kind === 'direct' ? 'Sold through Solaced' : `at ${offerPlace(o)}`}{o.availability === 'preorder' ? ' · pre-order' : ''}
                      {o.listPrice && o.price && o.listPrice.amount > o.price.amount ? ` · list price ${priceLabel({ ...o, price: o.listPrice, availability: 'available' })}` : ''}</div>
                  </div>
                  <button className="btn" onClick={() => openOut(o.url!)} title="Opens the retailer’s website">View at {offerPlace(o).replace(/ \(.*\)$/, '')} ↗</button>
                </div>
              ))}
              {!offers.length && !product && <p className="store-note">{full.source === 'google-books' ? 'Google Books lists no ebook for sale for this edition in your region.' : 'No price information: this catalogue lists books, not offers.'}</p>}
              <div className="store-buy-row">
                <WishButton e={full} />
                {full.preview.url && <button className="btn" onClick={() => openOut(full.preview.url!)} title={full.preview.viewability === 'full' ? 'Full view' : 'Limited preview'}>{full.source === 'google-books' ? 'Google Preview' : 'Preview'} ↗</button>}
                {full.infoUrl && <button className="btn" onClick={() => openOut(full.infoUrl!)}>View on {source.name} ↗</button>}
              </div>
              {!product && <p className="faint store-fineprint">Solaced cannot sell this book: no authorised distributor is connected yet. Bought elsewhere as a DRM-free EPUB, it can be added to your library with Import or by dropping the file here.</p>}
            </div>
            {state.s === 'loading' && <p className="faint">Loading details…</p>}
            {state.s === 'error' && <p className="store-note">Full details could not be loaded: {state.msg} <button className="link-btn" onClick={() => setAttempt(a => a + 1)}>Try again</button></p>}
          </div>
        </article>
        <div className="store-detail-body">
          {full.description && <section className="store-description"><h2>About this book</h2>{full.description.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</section>}
          <section className="store-meta">
            <h2>Details</h2>
            <dl>{meta.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            {full.categories.length > 0 && <div className="store-cats">{full.categories.slice(0, 8).map(c => <button key={c} className="tag" onClick={() => { useStoreSearch.setState({ text: c, field: 'genre' }); navigate({ name: 'store' }) }}>{c}</button>)}</div>}
            {full.source === 'google-books' && <PoweredByGoogle />}
            <p className="faint store-fineprint">{source.attribution}. Information as supplied by the catalogue{full.offers.some(o => o.checkedAt) ? '; prices can change at the retailer' : ''}.</p>
          </section>
        </div>
        {full.source !== 'solaced' && <Related e={full} />}
      </div>
    </div>
  )
}

function openOut(url: string) { backend.openExternal(url).catch(e => reportError(e, 'The page could not be opened')) }

function Related({ e }: { e: Edition }) {
  const [byAuthor, setByAuthor] = useState<Edition[]>([])
  const [editions, setEditions] = useState<Edition[]>([])
  const author = e.authors[0]?.name
  useEffect(() => {
    if (!author) return
    let live = true
    const lang = useStore.getState().settings.store.language || undefined
    searchCatalogue({ text: author, field: 'author', language: lang }, e.source === 'open-library' ? 'open-library' : 'all', null, new Set([e.key])).then(r => {
      if (!live) return
      rememberEditions(r.items)
      const sameTitle = (x: Edition) => x.title.toLocaleLowerCase() === e.title.toLocaleLowerCase()
      setByAuthor(r.items.filter(x => authorMatches(x, author) && !sameTitle(x) && (x.cover.thumb)).slice(0, 14))
    }, () => {})
    searchCatalogue({ text: e.title, field: 'title', author }, e.source, null, new Set([e.key])).then(r => {
      if (!live) return
      rememberEditions(r.items)
      setEditions(r.items.filter(x => authorMatches(x, author) && x.key !== e.key).slice(0, 10))
    }, () => {})
    return () => { live = false }
  }, [e.key, author]) // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    {e.series?.name && <div className="store-detail-body"><button className="btn" onClick={() => navigate({ name: 'store', tab: 'discover', series: `${e.series!.name}|${author ?? ''}` })}>All volumes of {e.series.name}</button></div>}
    {editions.length > 0 && <section className="store-section"><div className="store-section-head"><h2>Other editions</h2></div><div className="store-row">{editions.map(x => <BookTile key={x.key} e={x} />)}</div></section>}
    {byAuthor.length > 0 && <section className="store-section"><div className="store-section-head"><h2>More by {author}</h2></div><div className="store-row">{byAuthor.map(x => <BookTile key={x.key} e={x} />)}</div></section>}
  </>
}
