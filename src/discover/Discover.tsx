// Discover: native, editorial browsing and search across content providers.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toError } from '../lib/backend'
import { navigate, updateSettings, useStore } from '../lib/store'
import { IconSearch } from '../ui/icons'
import { enabledProviders, providerById } from './providers'
import { addSearch, rememberBooks, recentlyViewed, searchHistory, useDiscover, clearDiscoverHistory } from './state'
import type { ContentProvider, RemoteBook, SearchResult } from './types'
import { RemoteCover } from './RemoteCover'
import { ownedBook } from './downloads'
import { DownloadsButton } from './DownloadsButton'

const openRemote = (b: RemoteBook) => { rememberBooks([b]); navigate({ name: 'remote', providerId: b.providerId, remoteId: b.id }) }

type Load = { state: 'idle' } | { state: 'loading' } | { state: 'error'; message: string; kind: string } | { state: 'done' }

/** Fetches a list (search, shelf or feed) with paging and stale-response protection. */
function usePaged(fetchPage: ((cursor: string | null) => Promise<SearchResult>) | null, key: string) {
  const [items, setItems] = useState<RemoteBook[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [load, setLoad] = useState<Load>({ state: 'idle' })
  const token = useRef(0)
  const run = useCallback((cursor: string | null) => {
    if (!fetchPage) return
    const t = ++token.current
    setLoad({ state: 'loading' })
    fetchPage(cursor).then(r => {
      if (t !== token.current) return // a newer request replaced this one
      rememberBooks(r.items)
      setItems(prev => {
        const list = cursor ? [...prev, ...r.items] : r.items
        const seen = new Set<string>()
        return list.filter(b => !seen.has(b.id) && (seen.add(b.id), true))
      })
      setNext(r.next)
      setLoad({ state: 'done' })
    }, e => {
      if (t !== token.current) return
      const err = toError(e)
      setLoad({ state: 'error', message: err.message, kind: err.kind })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => {
    setItems([]); setNext(null)
    if (fetchPage) run(null); else { token.current++; setLoad({ state: 'idle' }) }
    return () => { token.current++ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { items, next, load, more: () => next && load.state !== 'loading' && run(next), retry: () => run(null) }
}

export function Discover({ title = 'Discover', embedded = false }: { title?: string; embedded?: boolean } = {}) {
  const sources = useStore(s => s.settings.sources)
  useStore(s => s.kv.discoverRecent)
  useStore(s => s.kv.discoverSearches)
  const providers = useMemo(() => enabledProviders(), [sources])
  const provider = providers.find(p => p.id === sources.provider) ?? providers[0]
  const query = useDiscover(s => s.query)
  const shelf = useDiscover(s => s.shelf)
  const [debounced, setDebounced] = useState(query)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 450)
    return () => clearTimeout(t)
  }, [query])
  useEffect(() => { if (debounced) addSearch(debounced) }, [debounced])
  const setQuery = (q: string) => useDiscover.setState({ query: q, shelf: null })
  // Some providers (OPDS catalogues) learn their shelves and search from their root feed.
  const [prepared, setPrepared] = useState<{ id: string; error: unknown } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!provider?.prepare) return
    let live = true
    setPrepared(null)
    provider.prepare().then(() => live && setPrepared({ id: provider.id, error: null }), e => live && setPrepared({ id: provider.id, error: e }))
    return () => { live = false }
  }, [provider, attempt])
  const preparing = !!provider?.prepare && prepared?.id !== provider.id

  if (!provider) {
    return (
      <div className="discover">
        <DiscoverHead title={title} embedded={embedded} provider={null} providers={[]} query="" setQuery={() => {}} />
        <div className="lib-scroll"><div className="empty">
          <h2>No sources are switched on.</h2>
          <p>Discover finds books in catalogues you allow. Turn on Project Gutenberg or add an OPDS catalogue in Settings.</p>
          <div className="actions"><button className="btn primary" onClick={() => navigate({ name: 'settings', section: 'sources' })}>Content sources</button></div>
        </div></div>
      </div>
    )
  }

  return (
    <div className="discover">
      <DiscoverHead title={title} embedded={embedded} provider={provider} providers={providers} query={query} setQuery={setQuery} />
      <div className="lib-scroll">
        {preparing ? <GridSkeleton />
          : prepared?.error ? <LoadError message={toError(prepared.error).message} kind={toError(prepared.error).kind} retry={() => setAttempt(a => a + 1)} provider={provider} />
          : debounced && provider.capabilities.search ? <SearchResults provider={provider} query={debounced} />
          : shelf ? <ShelfList provider={providerById(shelf.providerId) ?? provider} shelf={shelf} />
          : <Home provider={provider} setQuery={setQuery} />}
      </div>
    </div>
  )
}

function DiscoverHead({ title, embedded, provider, providers, query, setQuery }: { title: string; embedded: boolean; provider: ContentProvider | null; providers: ContentProvider[]; query: string; setQuery: (q: string) => void }) {
  const canSearch = !!provider?.capabilities.search
  return (
    <header className="lib-head">
      {embedded ? <h2 className="discover-sub">{title}</h2> : <h1>{title}</h1>}
      <div className="spacer" />
      <div className="lib-tools">
        {provider && (
          <div className="search-field">
            <IconSearch />
            <input id="discover-search" className="input" type="search" value={query} disabled={!canSearch}
              placeholder={canSearch ? `Search ${provider.displayName}` : 'This source cannot be searched'} aria-label={`Search ${provider.displayName}`}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery('') } }} />
          </div>
        )}
        {providers.length > 1 && (
          <select className="select" aria-label="Source" value={provider?.id} onChange={e => { useDiscover.setState({ shelf: null }); updateSettings({ sources: { ...useStore.getState().settings.sources, provider: e.target.value } }) }}>
            {providers.map(p => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
        )}
        {!embedded && <DownloadsButton />}
      </div>
    </header>
  )
}

function Home({ provider, setQuery }: { provider: ContentProvider; setQuery: (q: string) => void }) {
  const shelves = provider.shelves?.() ?? []
  const recent = recentlyViewed()
  const history = searchHistory()
  return (
    <div className="discover-home">
      {shelves[0] && <Featured provider={provider} shelfId={shelves[0].id} />}
      {history.length > 0 && provider.capabilities.search && (
        <div className="recent-searches">
          <span className="label">Recent searches</span>
          {history.map(h => <button key={h} className="link-btn" onClick={() => { setQuery(h); setTimeout(() => document.getElementById('discover-search')?.focus(), 0) }}>{h}</button>)}
          <button className="link-btn faint" onClick={() => clearDiscoverHistory()}>Clear</button>
        </div>
      )}
      {recent.length > 0 && (
        <section className="shelf">
          <div className="shelf-head"><h2 className="section-title">Recently viewed</h2></div>
          <BookRow books={recent.slice(0, 8)} />
        </section>
      )}
      {shelves.map(s => <Shelf key={s.id} provider={provider} shelfId={s.id} title={s.title} note={s.note} />)}
      {!shelves.length && !recent.length && (
        <p className="muted">{provider.capabilities.search ? `Search ${provider.displayName} above.` : `${provider.displayName} has no browsable sections.`}</p>
      )}
      <p className="attribution">Books on this page come from {provider.displayName} ({provider.attribution}). Solaced only downloads what you choose.</p>
    </div>
  )
}

/** One restrained featured title: the first not-yet-owned book of the provider's first shelf. */
function Featured({ provider, shelfId }: { provider: ContentProvider; shelfId: string }) {
  const { items, load } = usePaged(provider.browse ? c => provider.browse!(shelfId, { cursor: c }) : null, `${provider.id}:${shelfId}`)
  const pick = items.find(b => !ownedBook(b.providerId, b.id, b.title, b.authors[0]))
  const [full, setFull] = useState<RemoteBook | null>(null)
  useEffect(() => {
    setFull(null)
    if (!pick || !provider.getBookDetails) return
    let live = true
    provider.getBookDetails(pick).then(b => { if (live) { setFull(b); rememberBooks([b]) } }, () => {})
    return () => { live = false }
  }, [pick?.id, provider])
  if (load.state === 'error') return null
  if (!pick) return <div className="featured placeholder" aria-hidden="true" />
  const b = full ?? pick
  return (
    <section className="featured" aria-label="Featured">
      <button className="featured-cover" onClick={() => openRemote(b)} tabIndex={-1} aria-hidden="true"><RemoteCover url={b.coverUrl} title={b.title} author={b.authors[0] ?? ''} /></button>
      <div className="featured-text">
        <div className="label">Featured · {provider.shelves?.().find(s => s.id === shelfId)?.note ?? provider.displayName}</div>
        <h2><button className="link-plain" onClick={() => openRemote(b)}>{b.title}</button></h2>
        {b.authors.length > 0 && <div className="author">{b.authors.join(', ')}</div>}
        {b.description && <p className="desc">{b.description}</p>}
        <div><button className="btn" onClick={() => openRemote(b)}>View book</button></div>
      </div>
    </section>
  )
}

function Shelf({ provider, shelfId, title, note }: { provider: ContentProvider; shelfId: string; title: string; note?: string }) {
  const { items, load, retry } = usePaged(provider.browse ? c => provider.browse!(shelfId, { cursor: c }) : null, `${provider.id}:${shelfId}`)
  if (load.state === 'done' && !items.length) return null
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2 className="section-title">{title}</h2>
        {note && <span className="faint">{note}</span>}
        <div className="spacer" />
        {items.length > 0 && <button className="link-btn" onClick={() => useDiscover.setState({ shelf: { providerId: provider.id, id: shelfId, title } })}>Show all</button>}
      </div>
      {load.state === 'error' ? <LoadError message={load.message} kind={load.kind} retry={retry} provider={provider} />
        : items.length ? <BookRow books={items.slice(0, 8)} /> : <RowSkeleton />}
    </section>
  )
}

function ShelfList({ provider, shelf }: { provider: ContentProvider; shelf: { providerId: string; id: string; title: string; feed?: boolean } }) {
  const fetchPage = shelf.feed ? (c: string | null) => provider.openFeed!(shelf.id, { cursor: c }) : (c: string | null) => provider.browse!(shelf.id, { cursor: c })
  const p = usePaged(fetchPage, `${provider.id}:${shelf.id}`)
  return (
    <div>
      <div className="shelf-head">
        <button className="link-btn" onClick={() => useDiscover.setState({ shelf: null })}>Discover</button>
        <span className="faint">/</span>
        <h2 className="section-title">{shelf.title}</h2>
      </div>
      <PagedGrid {...p} provider={provider} empty={`${shelf.title} is empty.`} />
    </div>
  )
}

function SearchResults({ provider, query }: { provider: ContentProvider; query: string }) {
  const p = usePaged(c => provider.search!(query, { cursor: c }), `${provider.id}:search:${query}`)
  // Keep the provider's relevance order, but lift exact title matches to the top.
  const q = query.toLocaleLowerCase()
  const items = useMemo(() => [...p.items].sort((a, b) => Number(b.title.toLocaleLowerCase() === q) - Number(a.title.toLocaleLowerCase() === q)), [p.items, q])
  return <PagedGrid {...p} items={items} provider={provider} empty={`Nothing on ${provider.displayName} matches “${query}”. Check the spelling, or try fewer words or an author’s surname.`} />
}

function PagedGrid({ items, next, load, more, retry, provider, empty }: ReturnType<typeof usePaged> & { provider: ContentProvider; empty: string }) {
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !next) return
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more() }, { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [next, more])
  if (load.state === 'error' && !items.length) return <LoadError message={load.message} kind={load.kind} retry={retry} provider={provider} />
  if (load.state === 'done' && !items.length) return <p className="muted discover-empty">{empty}</p>
  return (
    <>
      {items.length ? <BookGrid books={items} /> : <GridSkeleton />}
      <div ref={sentinel} className="paging" aria-live="polite">
        {load.state === 'loading' && items.length > 0 && <span className="faint">Loading more…</span>}
        {load.state === 'error' && items.length > 0 && <><span className="faint">{load.message}</span> <button className="link-btn" onClick={() => more()}>Try again</button></>}
        {next && load.state === 'done' && <button className="btn small" onClick={() => more()}>More results</button>}
      </div>
    </>
  )
}

function LoadError({ message, kind, retry, provider }: { message: string; kind: string; retry: () => void; provider: ContentProvider }) {
  return (
    <div className="notice discover-error" role="alert">
      <p>{kind === 'offline' ? 'You appear to be offline. Your library and everything you downloaded still work.' : `${provider.displayName} could not be reached.`}</p>
      <p className="muted small">{message}</p>
      <button className="btn small" onClick={retry}>Try again</button>
    </div>
  )
}

function BookGrid({ books }: { books: RemoteBook[] }) {
  return <div className="grid" role="list">{books.map(b => <RemoteItem key={`${b.providerId}:${b.id}`} book={b} />)}</div>
}
function BookRow({ books }: { books: RemoteBook[] }) {
  return <div className="grid book-row" role="list">{books.map(b => <RemoteItem key={`${b.providerId}:${b.id}`} book={b} />)}</div>
}

function RemoteItem({ book }: { book: RemoteBook }) {
  useStore(s => s.books.length)
  const owned = ownedBook(book.providerId, book.id, book.title, book.authors[0])
  const author = book.authors.join(', ')
  return (
    <button role="listitem" className="grid-item" onClick={() => openRemote(book)} aria-label={`${book.title}${author ? ' by ' + author : ''}${owned ? ', in your library' : ''}`}>
      <RemoteCover url={book.thumbUrl ?? book.coverUrl} title={book.title} author={author} />
      <div>
        <div className="t">{book.title}</div>
        <div className="a">{author || ' '}</div>
        {owned && <div className="owned">In your library</div>}
      </div>
    </button>
  )
}

function RowSkeleton() {
  return <div className="grid book-row" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <div key={i} className="grid-item skeleton"><div className="cover" /><div className="line" /></div>)}</div>
}
function GridSkeleton() {
  return <div className="grid" aria-busy="true" aria-label="Loading">{Array.from({ length: 12 }, (_, i) => <div key={i} className="grid-item skeleton"><div className="cover" /><div className="line" /></div>)}</div>
}
