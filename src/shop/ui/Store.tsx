// The Solaced bookstore: an editorial storefront over real catalogue data.
// Everything shown comes from a catalogue response; empty sections are hidden.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { navigate, updateSettings, useStore, type StoreTab } from '../../lib/store'
import { toError } from '../../lib/backend'
import { IconBack, IconHeart, IconMenu, IconSearch } from '../../ui/icons'
import { Discover } from '../../discover/Discover'
import { DownloadsButton } from '../../discover/DownloadsButton'
import { RemoteCover } from '../../discover/RemoteCover'
import { authorLine, SOURCES, year, type Edition } from '../model'
import { COLLECTIONS, GENRES, recentReleases, STARTING_TARGETS, suggestionPool, type Collection, type Target } from '../curation'
import { resolveCollection, resolveRecipe, resolveSeries, resolveTarget } from '../resolve'
import { catalogueChain, googleUsable, searchCatalogue, type MultiCursor } from '../catalogue'
import { useHealth } from '../catalogue/health'
import { secret } from '../secrets'
import { loadShelf, rememberEditions, useShelves, useStoreSearch, DEFAULT_FILTERS, type StoreFilters } from '../state'
import { removeFromWishlist, toggleWishlist, useWishlist } from '../wishlist'
import { liveOffers, priceLabel } from '../status'
import { ownedCopy } from '../owned'
import { sandboxActive, sandboxEdition } from '../commerce/sandbox'
import { Purchases } from './Purchases'
import { PoweredByGoogle } from './PoweredByGoogle'
import type { SearchField } from '../catalogue/types'

const StoreDetails = lazy(() => import('./StoreDetails').then(m => ({ default: m.StoreDetails })))

export const openEdition = (e: Edition) => { rememberEditions([e]); navigate({ name: 'storeBook', key: e.key }) }

const TABS: { id: StoreTab; label: string }[] = [
  { id: 'discover', label: 'Discover' },
  { id: 'genres', label: 'Genres' },
  { id: 'wishlist', label: 'Wishlist' },
  { id: 'heritage', label: 'Heritage Collection' },
  { id: 'purchases', label: 'Purchases' },
]

export function Store({ tab = 'discover', genre, series, book, onMenu }: { tab?: StoreTab; genre?: string; series?: string; book?: string; onMenu?: () => void }) {
  if (book) return <Suspense fallback={null}><StoreDetails key={book} editionKey={book} /></Suspense>
  return <StoreFront tab={tab} genre={genre} series={series} onMenu={onMenu} />
}

function StoreFront({ tab, genre, series, onMenu }: { tab: StoreTab; genre?: string; series?: string; onMenu?: () => void }) {
  const theme = useStore(s => s.settings.store.theme)
  const text = useStoreSearch(s => s.text)
  const searching = text.trim().length > 0 && (tab === 'discover' || tab === 'genres')
  return (
    <div className="store" data-store-theme={theme === 'app' ? undefined : theme}>
      <header className="store-head">
        {onMenu && <button className="icon-btn lib-menu-btn" aria-label="Show library sections" onClick={onMenu}><IconMenu /></button>}
        <nav className="store-tabs" aria-label="Bookstore">
          {TABS.map(t => (
            <button key={t.id} className="store-tab" aria-current={tab === t.id && !genre && !series ? 'page' : undefined}
              onClick={() => { useStoreSearch.setState({ text: '' }); navigate(t.id === 'heritage' ? { name: 'discover' } : { name: 'store', tab: t.id }) }}>{t.label}</button>
          ))}
        </nav>
        <div className="spacer" />
        {tab !== 'heritage' && <StoreSearchField />}
        <DownloadsButton />
      </header>
      {tab === 'heritage' ? <Discover title="Heritage Collection" embedded /> : (
        <div className="lib-scroll store-scroll">
          {searching ? <SearchResults />
            : series ? <SeriesPage seriesKey={series} />
            : genre ? <GenrePage id={genre} />
            : tab === 'genres' ? <GenreIndex />
            : tab === 'wishlist' ? <Wishlist />
            : tab === 'purchases' ? <Purchases />
            : <StoreHome />}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- search

const FIELDS: { id: SearchField; label: string }[] = [
  { id: 'all', label: 'Everything' }, { id: 'title', label: 'Title' }, { id: 'author', label: 'Author' }, { id: 'series', label: 'Series' },
  { id: 'isbn', label: 'ISBN' }, { id: 'publisher', label: 'Publisher' }, { id: 'genre', label: 'Genre' },
]

function StoreSearchField() {
  const { text, field } = useStoreSearch()
  const [draft, setDraft] = useState(text)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  useEffect(() => setDraft(text), [text])
  useEffect(() => {
    const t = setTimeout(() => { if (draft !== useStoreSearch.getState().text) useStoreSearch.setState({ text: draft }) }, 400)
    return () => clearTimeout(t)
  }, [draft])
  const pool = useMemo(() => suggestionPool(), [])
  const history = useStore(s => s.kv.storeSearches) as string[] | undefined
  const suggestions = useMemo(() => {
    const q = draft.trim().toLocaleLowerCase()
    if (!q) return (history ?? []).slice(0, 6).map(label => ({ label, kind: 'recent' as const }))
    return pool.filter(s => s.label.toLocaleLowerCase().includes(q) && s.label.toLocaleLowerCase() !== q)
      .sort((a, b) => Number(!a.label.toLocaleLowerCase().startsWith(q)) - Number(!b.label.toLocaleLowerCase().startsWith(q))).slice(0, 7)
  }, [draft, pool, history])
  const pick = (s: { label: string; kind: string }) => {
    const f: SearchField = s.kind === 'author' ? 'author' : s.kind === 'series' ? 'series' : s.kind === 'title' ? 'title' : field
    setDraft(s.label); setOpen(false)
    useStoreSearch.setState({ text: s.label, field: f })
  }
  return (
    <div className="store-search" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}>
      <div className="search-field">
        <IconSearch />
        <input id="store-search" className="input" type="search" value={draft} placeholder="Search books, authors, series, ISBN" aria-label="Search the bookstore"
          role="combobox" aria-expanded={open && suggestions.length > 0} aria-controls="store-suggest" aria-autocomplete="list"
          onFocus={() => setOpen(true)}
          onChange={e => { setDraft(e.target.value); setOpen(true); setActive(-1) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' && suggestions.length) { e.preventDefault(); setActive(a => Math.min(suggestions.length - 1, a + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(-1, a - 1)) }
            else if (e.key === 'Enter') { if (active >= 0 && suggestions[active]) pick(suggestions[active]); else { useStoreSearch.setState({ text: draft }); setOpen(false) } }
            else if (e.key === 'Escape') { e.stopPropagation(); if (open) setOpen(false); else { setDraft(''); useStoreSearch.setState({ text: '' }) } }
          }} />
      </div>
      {catalogueChain().some(p => p.id === 'google-books') && <PoweredByGoogle />}
      <select className="select" aria-label="Search in" value={field} onChange={e => useStoreSearch.setState({ field: e.target.value as SearchField })}>
        {FIELDS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
      {open && suggestions.length > 0 && (
        <ul id="store-suggest" className="store-suggest" role="listbox">
          {suggestions.map((s, i) => (
            <li key={s.kind + s.label} role="option" aria-selected={i === active}>
              <button tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => pick(s)}>
                <span>{s.label}</span><span className="faint">{s.kind === 'recent' ? 'Recent search' : s.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function rememberSearch(q: string) {
  const prev = (useStore.getState().kv.storeSearches as string[] | undefined) ?? []
  const list = [q, ...prev.filter(x => x.toLocaleLowerCase() !== q.toLocaleLowerCase())].slice(0, 12)
  import('../../lib/store').then(m => m.saveKv('storeSearches', list))
}

function applyFilters(items: Edition[], f: StoreFilters) {
  return items.filter(e => {
    const offers = liveOffers(e)
    if (f.price === 'free' && !offers.some(o => o.availability === 'free')) return false
    if (f.price === 'paid' && !offers.some(o => o.price && o.price.amount > 0)) return false
    if (f.purchasable && !offers.length) return false
    if (f.ebooksOnly && e.isEbook === false) return false
    if (f.fromYear && (Number(year(e.published)) || 0) < f.fromYear) return false
    if (f.language && e.language && e.language !== f.language) return false
    return true
  })
}

const LANGS: [string, string][] = [['', 'Any language'], ['en', 'English'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese']]

function SearchResults() {
  const { text, field, filters } = useStoreSearch()
  const [items, setItems] = useState<Edition[]>([])
  const [next, setNext] = useState<MultiCursor | null>(null)
  const [state, setState] = useState<{ s: 'loading' | 'done' | 'error'; msg?: string; partial?: string }>({ s: 'loading' })
  const [total, setTotal] = useState<number | null>(null)
  const seen = useRef(new Set<string>())
  const token = useRef(0)
  const query = useMemo(() => ({
    text: text.trim(), field, subject: filters.genre || undefined, language: filters.language || undefined,
    ebooksOnly: filters.ebooksOnly, fromYear: filters.fromYear ?? undefined,
  }), [text, field, filters])
  const run = useCallback((cursor: MultiCursor | null) => {
    const t = ++token.current
    if (!cursor) { seen.current = new Set(); setItems([]) }
    setState({ s: 'loading' })
    searchCatalogue(query, filters.source, cursor, seen.current).then(r => {
      if (t !== token.current) return
      rememberEditions(r.items)
      setItems(prev => cursor ? [...prev, ...r.items] : r.items)
      setNext(r.next); setTotal(r.total)
      const failed = r.errors.map(x => `${SOURCES[x.source as 'google-books']?.name ?? x.source}: ${toError(x.error).message}`)
      if (!r.items.length && failed.length && !cursor) setState({ s: 'error', msg: failed.join(' · ') })
      else setState({ s: 'done', partial: failed.length ? failed.join(' · ') : undefined })
    })
  }, [query, filters.source])
  useEffect(() => { run(null); if (query.text.length > 1) rememberSearch(query.text) }, [run, query.text])
  const shown = applyFilters(items, filters)
  const setF = (p: Partial<StoreFilters>) => useStoreSearch.setState({ filters: { ...filters, ...p } })
  const thisYear = new Date().getFullYear()
  return (
    <div className="store-results">
      <div className="store-filters" role="group" aria-label="Filters">
        <select className="select" aria-label="Genre" value={filters.genre} onChange={e => setF({ genre: e.target.value })}>
          <option value="">Any genre</option>
          {GENRES.map(g => <option key={g.id} value={g.subject}>{g.title}</option>)}
        </select>
        <select className="select" aria-label="Language" value={filters.language} onChange={e => setF({ language: e.target.value })}>
          {LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="select" aria-label="Published" value={filters.fromYear ?? ''} onChange={e => setF({ fromYear: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Any date</option>
          <option value={thisYear - 1}>Last two years</option>
          <option value={thisYear - 5}>Last five years</option>
          <option value={2000}>Since 2000</option>
        </select>
        <select className="select" aria-label="Price" value={filters.price} onChange={e => setF({ price: e.target.value as StoreFilters['price'] })}>
          <option value="any">Any price</option><option value="free">Free</option><option value="paid">With a price</option>
        </select>
        <select className="select" aria-label="Provider" value={filters.source} onChange={e => setF({ source: e.target.value as StoreFilters['source'] })}>
          <option value="all">All providers</option>
          {catalogueChain().map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <label className="store-check"><input type="checkbox" checked={filters.ebooksOnly} onChange={e => setF({ ebooksOnly: e.target.checked })} />Ebooks</label>
        <label className="store-check"><input type="checkbox" checked={filters.purchasable} onChange={e => setF({ purchasable: e.target.checked })} />Can be bought</label>
        {JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS) && <button className="link-btn" onClick={() => useStoreSearch.setState({ filters: DEFAULT_FILTERS })}>Clear filters</button>}
      </div>
      <h2 className="store-results-title">{filters.source === 'open-library' ? 'Open Library results' : catalogueChain()[0]?.id === 'google-books' ? 'Google Books search results' : 'Results'} for “{text.trim()}”{total != null && state.s === 'done' && <span className="faint"> · {shown.length}{next ? '+' : ''}</span>}</h2>
      {state.partial && <p className="store-note">Some sources did not answer: {state.partial}</p>}
      {state.s === 'error' ? <ErrorState message={state.msg ?? ''} retry={() => run(null)} />
        : shown.length ? <div className="store-grid">{shown.map(e => <BookTile key={e.key} e={e} />)}</div>
        : state.s === 'done' ? <div className="store-empty"><h3>Nothing found.</h3><p>Try another spelling, search in a different field, or clear the filters.</p></div>
        : null}
      {state.s === 'loading' && <GridSkeleton count={items.length ? 6 : 12} />}
      {next && state.s === 'done' && <div className="store-more"><button className="btn" onClick={() => run(next)}>Show more</button></div>}
    </div>
  )
}

// ---------------------------------------------------------------- home

function StoreHome() {
  const heritage = useStore(s => s.settings.store.heritageOnFront)
  useHealth()
  const chain = catalogueChain()
  const featuredKey = loadShelfKey('featured', p => resolveCollection(COLLECTIONS[0], p))
  const featured = useShelves(s => s[featuredKey])
  if (!chain.length) return (
    <div className="store-empty">
      <h3>No catalogues are switched on.</h3>
      <p>Turn on Google Books or Open Library in Settings to browse the bookstore.</p>
      <button className="btn primary" onClick={() => navigate({ name: 'settings', section: 'store' })}>Bookstore settings</button>
    </div>
  )
  const recent = recentReleases()
  return (
    <div className="store-home">
      <KeyNotice />
      <Hero items={featured?.items ?? []} loading={featured?.state === 'loading'} error={featured?.state === 'error' ? featured.error : null} />
      {COLLECTIONS.filter(c => !c.series).map(c => <CollectionShelf key={c.id} c={c} />)}
      <Shelf id="recent" title={recent.title} note={recent.note} load={() => resolveRecipe(recent.recipe!, 18)} />
      <SeriesShelf c={COLLECTIONS.find(c => c.series)!} />
      <section className="store-section">
        <div className="store-section-head"><h2>Discover by Genre</h2></div>
        <GenreTiles />
      </section>
      {import.meta.env.DEV && sandboxActive() && (
        <section className="store-section sandbox-shelf">
          <div className="store-section-head"><h2>Development sandbox</h2><p>Visible only in development builds with the sandbox switched on.</p></div>
          <div className="store-row"><BookTile e={sandboxEdition()} /></div>
        </section>
      )}
      {heritage && <HeritageTeaser />}
      <Attribution />
    </div>
  )
}

function KeyNotice() {
  const health = useHealth(s => s['google-books'])
  const disabled = useStore(s => s.settings.store.disabled.includes('google-books'))
  if (disabled || googleUsable() && health?.state !== 'configuration') return null
  return (
    <div className="store-notice" role="status">
      <div>
        <strong>Prices and previews need a Google Books API key.</strong>
        <span> {secret('googleBooksKey') ? health?.message || 'Google Books rejected the key.' : 'Without one, Google’s shared quota is often used up, so the store shows Open Library’s catalogue (no prices).'}</span>
      </div>
      <button className="btn" onClick={() => navigate({ name: 'settings', section: 'store' })}>Add a key</button>
    </div>
  )
}

function Attribution() {
  const chain = catalogueChain()
  return (
    <footer className="store-attribution">
      {chain.some(p => p.id === 'google-books') && <PoweredByGoogle />}
      {chain.map(p => <span key={p.id}>{SOURCES[p.id as 'google-books'].attribution}</span>)}
      <span>Covers, descriptions and prices are shown as the providers supply them. Solaced does not sell these books; purchases happen at the retailers linked on each page.</span>
    </footer>
  )
}

function loadShelfKey(id: string, load: Parameters<typeof loadShelf>[1]) {
  const [key, setKey] = useState<string | null>(null)
  useEffect(() => { setKey(loadShelf(id, load)) }, [id, useStore.getState().settings.store.language]) // eslint-disable-line react-hooks/exhaustive-deps
  return key ?? ''
}

function Hero({ items, loading, error }: { items: Edition[]; loading: boolean; error: string | null }) {
  const withCovers = items.filter(e => e.cover.large || e.cover.thumb).slice(0, 6)
  const [i, setI] = useState(0)
  const e = withCovers[Math.min(i, withCovers.length - 1)]
  if (!e) {
    if (error) return <ErrorState message={error} retry={() => loadShelf('featured', p => resolveCollection(COLLECTIONS[0], p), true)} />
    return loading ? <div className="store-hero skeleton" aria-busy="true" aria-label="Loading featured books" /> : null
  }
  const cover = e.cover.large ?? e.cover.thumb
  const offer = liveOffers(e)[0]
  return (
    <section className="store-hero" aria-roledescription="carousel" aria-label="Featured Novels">
      <HeroBackdrop url={cover} />
      <div className="store-hero-inner">
        <button className={`store-hero-cover ${e.cover.large ? '' : 'lowres'}`} onClick={() => openEdition(e)} aria-label={`${e.title}, details`}>
          <RemoteCover url={cover} title={e.title} author={authorLine(e)} />
        </button>
        <div className="store-hero-text" aria-live="polite">
          <div className="eyebrow">Featured Novels</div>
          <h2>{e.title}</h2>
          <div className="by">{authorLine(e)}{year(e.published) && <span> · {year(e.published)}</span>}</div>
          {e.description && <p>{clip(e.description, 280)}</p>}
          <div className="store-hero-actions">
            <button className="btn primary" onClick={() => openEdition(e)}>View details</button>
            <WishButton e={e} />
            {offer && priceLabel(offer) && <span className="price">{priceLabel(offer)}</span>}
          </div>
        </div>
      </div>
      {withCovers.length > 1 && (
        <div className="store-hero-dots" role="group" aria-label="Choose a featured book">
          {withCovers.map((x, n) => <button key={x.key} aria-label={x.title} aria-current={n === i} onClick={() => setI(n)} />)}
        </div>
      )}
    </section>
  )
}

function HeroBackdrop({ url }: { url: string | null }) {
  // The same cover, blurred, as atmosphere; never enlarged as a picture.
  return <div className="store-hero-backdrop" aria-hidden="true"><RemoteCover url={url} title="" author="" /></div>
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, s.lastIndexOf(' ', n)) + '…' : s)

function CollectionShelf({ c }: { c: Collection }) {
  return <Shelf id={c.id} title={c.title} note={c.note} load={p => resolveCollection(c, p)} />
}

function Shelf({ id, title, note, load, action }: { id: string; title: string; note?: string; load: Parameters<typeof loadShelf>[1]; action?: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const [visible, setVisible] = useState(false)
  const [key, setKey] = useState('')
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { setVisible(true); io.disconnect() } }, { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => { if (visible) setKey(loadShelf(id, load)) }, [visible, id]) // eslint-disable-line react-hooks/exhaustive-deps
  const shelf = useShelves(s => s[key])
  const items = shelf?.items ?? []
  if (shelf && shelf.state !== 'loading' && !items.length) return <section ref={ref} hidden />
  return (
    <section className="store-section" ref={ref} aria-label={title}>
      <div className="store-section-head"><h2>{title}</h2>{note && <p>{note}</p>}{action}</div>
      <Row>
        {items.map(e => <BookTile key={e.key} e={e} />)}
        {(!shelf || shelf.state === 'loading') && Array.from({ length: Math.max(2, 7 - items.length) }, (_, i) => <div key={'s' + i} className="store-tile skeleton" aria-hidden="true"><div className="cover" /></div>)}
      </Row>
    </section>
  )
}

function Row({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const scroll = (d: number) => ref.current?.scrollBy({ left: d * ref.current.clientWidth * 0.8, behavior: 'smooth' })
  return (
    <div className="store-row-wrap">
      <button className="store-row-btn prev" aria-label="Scroll left" tabIndex={-1} onClick={() => scroll(-1)}>‹</button>
      <div className="store-row" ref={ref}>{children}</div>
      <button className="store-row-btn next" aria-label="Scroll right" tabIndex={-1} onClick={() => scroll(1)}>›</button>
    </div>
  )
}

export function BookTile({ e, onOpen }: { e: Edition; onOpen?: () => void }) {
  const offer = liveOffers(e)[0]
  const price = offer ? priceLabel(offer) : null
  const owned = !!ownedCopy(e)
  return (
    <button className="store-tile" onClick={onOpen ?? (() => openEdition(e))} aria-label={`${e.title} by ${authorLine(e)}`}>
      <RemoteCover url={e.cover.thumb ?? e.cover.large} title={e.title} author={authorLine(e)} />
      <div className="t">{e.title}</div>
      <div className="a">{authorLine(e)}</div>
      <div className="m">{owned ? 'In your library' : price ?? (year(e.published) ?? '')}</div>
    </button>
  )
}

function WishButton({ e }: { e: Edition }) {
  const list = useWishlist()
  const on = list.some(w => w.key === e.key)
  return (
    <button className="btn" aria-pressed={on} onClick={() => toggleWishlist(e)}>
      <IconHeart width={15} height={15} filled={on} /> {on ? 'On your wishlist' : 'Wishlist'}
    </button>
  )
}
export { WishButton }

// ---------------------------------------------------------------- series

export const seriesKey = (t: Target) => `${t.series ?? t.title}|${t.author}`

function SeriesShelf({ c }: { c: Collection }) {
  return <Shelf id={'series-firsts'} title={c.title} note={c.note} load={async p => {
    const out: Edition[] = []
    await Promise.all(c.targets.map(async t => { const e = await resolveTarget(t).catch(() => null); if (e) { out.push({ ...e, series: e.series?.name ? e.series : { name: t.series ?? t.title, number: e.series?.number } }); p([...out]) } }))
    return out
  }} />
}

function SeriesPage({ seriesKey: key }: { seriesKey: string }) {
  const [name, author] = key.split('|')
  const target = [...STARTING_TARGETS, ...COLLECTIONS.flatMap(c => c.targets)].find(t => (t.series ?? t.title) === name && t.author === author) ?? { title: name, author, series: name }
  const k = loadShelfKey('series:' + key, async () => resolveSeries(target))
  const shelf = useShelves(s => s[k])
  return (
    <div className="store-page">
      <button className="link-btn store-back" onClick={() => history.length > 1 ? navigate(useStore.getState().previousView ?? { name: 'store' }) : navigate({ name: 'store' })}><IconBack width={14} height={14} /> Back</button>
      <h1 className="store-page-title">{name}</h1>
      <p className="muted">{author} · volumes as the catalogue lists them</p>
      {shelf?.state === 'error' ? <ErrorState message={shelf.error ?? ''} retry={() => loadShelf('series:' + key, async () => resolveSeries(target), true)} />
        : shelf?.items.length ? <div className="store-grid">{shelf.items.map(e => <BookTile key={e.key} e={e} />)}</div>
        : shelf?.state === 'done' ? <div className="store-empty"><h3>No volumes found.</h3><p>The catalogue did not return volumes for this series.</p></div>
        : <GridSkeleton count={8} />}
    </div>
  )
}

// ---------------------------------------------------------------- genres

function GenreTiles() {
  return (
    <div className="store-genres">
      {GENRES.map(g => <button key={g.id} className="store-genre" onClick={() => navigate({ name: 'store', tab: 'genres', genre: g.id })}>{g.title}</button>)}
    </div>
  )
}

function GenreIndex() {
  return (
    <div className="store-page">
      <h1 className="store-page-title">Discover by Genre</h1>
      <GenreTiles />
      {GENRES.slice(0, 4).map(g => <Shelf key={g.id} id={'genre-seeds:' + g.id} title={g.title} load={p => resolveCollection({ id: g.id, title: g.title, targets: g.seeds }, p)}
        action={<button className="link-btn" onClick={() => navigate({ name: 'store', tab: 'genres', genre: g.id })}>See all</button>} />)}
    </div>
  )
}

function GenrePage({ id }: { id: string }) {
  const g = GENRES.find(x => x.id === id)
  const [more, setMore] = useState<Edition[]>([])
  const [cursor, setCursor] = useState<MultiCursor | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const seen = useRef(new Set<string>())
  const k = loadShelfKey('genre-seeds:' + id, p => g ? resolveCollection({ id, title: g.title, targets: g.seeds }, p) : Promise.resolve([]))
  const seeds = useShelves(s => s[k])
  const fetchMore = (c: MultiCursor | null) => {
    if (!g) return
    setState('loading')
    for (const e of seeds?.items ?? []) seen.current.add(e.key)
    searchCatalogue({ text: '', subject: g.subject, order: 'newest', language: useStore.getState().settings.store.language || undefined }, 'all', c, seen.current)
      .then(r => { rememberEditions(r.items); setMore(m => [...m, ...r.items.filter(e => e.cover.thumb)]); setCursor(r.next); setState('done') }, () => setState('error'))
  }
  useEffect(() => { seen.current = new Set(); setMore([]); fetchMore(null) }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!g) return <div className="store-empty"><h3>This genre does not exist.</h3></div>
  return (
    <div className="store-page">
      <button className="link-btn store-back" onClick={() => navigate({ name: 'store', tab: 'genres' })}><IconBack width={14} height={14} /> All genres</button>
      <h1 className="store-page-title">{g.title}</h1>
      {!!seeds?.items.length && <section className="store-section"><div className="store-section-head"><h2>Start here</h2></div><Row>{seeds.items.map(e => <BookTile key={e.key} e={e} />)}</Row></section>}
      {(seeds?.state === 'loading' || !seeds) && <GridSkeleton count={6} />}
      {more.length > 0 && <section className="store-section"><div className="store-section-head"><h2>Newest in {g.title}</h2><p>Catalogue results for the subject “{g.subject}”</p></div>
        <div className="store-grid">{more.map(e => <BookTile key={e.key} e={e} />)}</div></section>}
      {state === 'loading' && more.length > 0 && <GridSkeleton count={6} />}
      {state === 'error' && <p className="store-note">More books could not be loaded. <button className="link-btn" onClick={() => fetchMore(cursor)}>Try again</button></p>}
      {cursor && state === 'done' && <div className="store-more"><button className="btn" onClick={() => fetchMore(cursor)}>Show more</button></div>}
    </div>
  )
}

// ---------------------------------------------------------------- wishlist & heritage

function Wishlist() {
  const list = useWishlist()
  if (!list.length) return (
    <div className="store-empty">
      <h3>Your wishlist is empty.</h3>
      <p>Books you mark with the heart on their page are kept here, on this device.</p>
      <button className="btn" onClick={() => navigate({ name: 'store' })}>Browse the bookstore</button>
    </div>
  )
  return (
    <div className="store-page">
      <h1 className="store-page-title">Wishlist<span className="faint"> · {list.length}</span></h1>
      <div className="store-grid">
        {list.map(w => (
          <div key={w.key} className="store-wish">
            <button className="store-tile" onClick={() => navigate({ name: 'storeBook', key: w.key })} aria-label={`${w.title} by ${w.author}`}>
              <RemoteCover url={w.cover} title={w.title} author={w.author} />
              <div className="t">{w.title}</div>
              <div className="a">{w.author}</div>
            </button>
            <button className="link-btn" onClick={() => removeFromWishlist(w.key)}>Remove</button>
          </div>
        ))}
      </div>
    </div>
  )
}

function HeritageTeaser() {
  return (
    <section className="store-section store-heritage">
      <div className="store-section-head"><h2>Heritage Collection</h2><p>Public-domain classics from Project Gutenberg and your own catalogues, free to download.</p></div>
      <button className="btn" onClick={() => navigate({ name: 'discover' })}>Open the Heritage Collection</button>
    </section>
  )
}

// ---------------------------------------------------------------- small parts

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return <div className="store-grid" aria-busy="true" aria-label="Loading">{Array.from({ length: count }, (_, i) => <div key={i} className="store-tile skeleton" aria-hidden="true"><div className="cover" /></div>)}</div>
}

export function ErrorState({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="store-empty" role="alert">
      <h3>The catalogue could not be reached.</h3>
      <p>{message}</p>
      <div className="actions">
        <button className="btn primary" onClick={retry}>Try again</button>
        <button className="btn" onClick={() => navigate({ name: 'settings', section: 'store' })}>Bookstore settings</button>
      </div>
    </div>
  )
}

export const setStoreTheme = (theme: 'app' | 'light' | 'dark') => updateSettings({ store: { ...useStore.getState().settings.store, theme } })
