import { useMemo, useRef, useState, type KeyboardEvent as RKE } from 'react'
import { navigate, pickAndImport, updateSettings, useStore, type StoreTab } from '../lib/store'
import type { AppSettings, Book } from '../lib/types'
import { STATUS_LABELS, FORMAT_LABELS } from '../lib/defaults'
import { relativeDate } from '../lib/util'
import { Cover } from './Cover'
import { bookMenuItems, createCollection, NameDialog, openBook, RemoveDialog, saveCollection } from './actions'
import { useMenu } from '../ui/controls'
import { IconGrid, IconList, IconMenu, IconSearch, IconText, Mark } from '../ui/icons'
import { deviceNoun, isTouch } from '../lib/platform'
import { backend } from '../lib/backend'
import { chamberById } from '../grand/chambers'
import { runCommand } from '../lib/commands'
import { Store } from '../shop/ui/Store'
import { DownloadsButton } from '../discover/DownloadsButton'
import { IconChevron } from '../ui/icons'
import { useVisibleBooks } from '../account/library'
import { retryConnection, useAccount } from '../account/session'
import type { ReactNode } from 'react'

type Filter = 'all' | 'reading' | 'unread' | 'finished' | 'onhold' | 'archived' | 'favorites' | 'recent' | 'missing' | `c:${string}`

const SORTS: { key: AppSettings['librarySort']['key']; label: string }[] = [
  { key: 'opened', label: 'Recently opened' },
  { key: 'added', label: 'Recently added' },
  { key: 'title', label: 'Title' },
  { key: 'author', label: 'Author' },
  { key: 'progress', label: 'Reading progress' },
]

const sortTitle = (t: string) => t.replace(/^(the|a|an|der|die|das|le|la|les|el|los|las)\s+/i, '').toLocaleLowerCase()
const authorKey = (a: string) => {
  const first = a.split(/,|&| and /)[0].trim()
  const parts = first.split(/\s+/)
  return (parts.length > 1 ? parts[parts.length - 1] + ' ' + parts.slice(0, -1).join(' ') : first).toLocaleLowerCase()
}

function sortBooks(books: Book[], s: AppSettings['librarySort']) {
  const dir = s.dir === 'asc' ? 1 : -1
  const cmp: Record<string, (a: Book, b: Book) => number> = {
    title: (a, b) => sortTitle(a.title).localeCompare(sortTitle(b.title)),
    author: (a, b) => authorKey(a.author || '~').localeCompare(authorKey(b.author || '~')) || (a.series.localeCompare(b.series)) || ((a.seriesIndex ?? 0) - (b.seriesIndex ?? 0)) || sortTitle(a.title).localeCompare(sortTitle(b.title)),
    opened: (a, b) => (a.openedAt ?? 0) - (b.openedAt ?? 0),
    added: (a, b) => a.addedAt - b.addedAt,
    progress: (a, b) => a.progress - b.progress,
  }
  return [...books].sort((a, b) => cmp[s.key](a, b) * dir)
}

export function Library({ store, page, section }: { store?: { tab: StoreTab; genre?: string; series?: string; book?: string }; page?: (onMenu: () => void) => ReactNode; section?: 'home' | 'charts' }) {
  const discover = !!store
  const books = useVisibleBooks()
  const account = useAccount()
  const collections = useStore(s => s.collections)
  const settings = useStore(s => s.settings)
  const q = useStore(s => s.libraryQuery)
  const [filter, setFilterState] = useState<Filter>('all')
  const [navOpen, setNavOpen] = useState(false)
  const setFilter = (f: Filter) => { setFilterState(f); setNavOpen(false); if (discover || page) navigate({ name: 'library' }) }
  const [removing, setRemoving] = useState<Book[] | null>(null)
  const [naming, setNaming] = useState<{ title: string; initial?: string; confirm: string; submit: (n: string) => void } | null>(null)
  const menu = useMenu()
  const chamber = settings.grand.libraryStyling ? chamberById(settings.grand.activeChamberId) : null

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: books.length, favorites: 0, missing: 0, recent: 0 }
    for (const b of books) {
      c[b.status] = (c[b.status] ?? 0) + 1
      if (b.favorite) c.favorites++
      if (b.missing) c.missing++
      if (b.openedAt) c.recent++
    }
    return c
  }, [books])

  const visible = useMemo(() => {
    let list = books
    if (filter === 'favorites') list = list.filter(b => b.favorite)
    else if (filter === 'recent') list = list.filter(b => b.openedAt).sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).slice(0, 30)
    else if (filter === 'missing') list = list.filter(b => b.missing)
    else if (filter.startsWith('c:')) {
      const c = collections.find(c => c.id === filter.slice(2))
      list = c ? list.filter(b => c.bookIds.includes(b.id)) : []
    } else if (filter !== 'all') list = list.filter(b => b.status === filter)
    else list = list.filter(b => b.status !== 'archived')
    const query = q.trim().toLocaleLowerCase()
    if (query) list = list.filter(b => `${b.title} ${b.author} ${b.series} ${b.publisher}`.toLocaleLowerCase().includes(query))
    return filter === 'recent' ? list : sortBooks(list, settings.librarySort)
  }, [books, collections, filter, q, settings.librarySort])

  const continueReading = useMemo(() =>
    books.filter(b => b.status === 'reading' && b.openedAt && !b.missing).sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).slice(0, 3),
  [books])

  const title = filter === 'all' ? 'Library' : filter === 'favorites' ? 'Favorites' : filter === 'recent' ? 'Recently opened' : filter === 'missing' ? 'Missing files'
    : filter.startsWith('c:') ? collections.find(c => c.id === filter.slice(2))?.name ?? 'Collection' : STATUS_LABELS[filter as keyof typeof STATUS_LABELS]

  const onContext = (e: React.MouseEvent | { clientX: number; clientY: number }, b: Book) => {
    if ('preventDefault' in e) e.preventDefault()
    menu.open(e, bookMenuItems(b, bk => setRemoving([bk]), bk => setNaming({
      title: 'New collection', confirm: 'Create', submit: n => createCollection(n, [bk.id]),
    })))
  }

  const collectionMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault()
    const c = collections.find(c => c.id === id)!
    menu.open(e, [
      { label: 'Rename…', onSelect: () => setNaming({ title: 'Rename collection', initial: c.name, confirm: 'Rename', submit: n => saveCollection({ ...c, name: n }) }) },
      { label: 'Delete collection', danger: true, onSelect: async () => {
        if (await backend.confirm(`Delete the collection “${c.name}”? The books themselves stay in your library.`, { okLabel: 'Delete' })) {
          await backend.deleteCollection(c.id)
          useStore.setState({ collections: useStore.getState().collections.filter(x => x.id !== c.id) })
          if (filter === `c:${c.id}`) setFilter('all')
        }
      } },
    ])
  }

  const showContinue = filter === 'all' && !q && continueReading.length > 0 && settings.libraryView !== 'text'
  const styleVars = chamber ? {
    '--bg': chamber.palette.surface, '--fg': chamber.palette.text, '--fg-2': `color-mix(in srgb, ${chamber.palette.text} 60%, ${chamber.palette.surface})`,
    '--line': `color-mix(in srgb, ${chamber.palette.accent} 30%, ${chamber.palette.surface})`, '--bg-2': `color-mix(in srgb, ${chamber.palette.text} 5%, ${chamber.palette.surface})`,
    '--font-display': `"${chamber.typography.heading}", serif`,
  } as React.CSSProperties : undefined

  return (
    <div className={`library ${chamber ? 'chambered' : ''}`} style={styleVars}>
      {navOpen && <div className="lib-nav-scrim" onClick={() => setNavOpen(false)} />}
      <nav className={`lib-nav ${navOpen ? 'open' : ''}`} aria-label="Library">
        <div className="wordmark"><Mark />Solaced</div>
        <div className="group">
          <button className="nav-item" aria-current={section === 'home'} onClick={() => { setNavOpen(false); navigate({ name: 'home' }) }}><span>Home</span></button>
          <button className="nav-item" aria-current={discover} onClick={() => { setNavOpen(false); navigate({ name: 'store' }) }}><span>Bookstore</span></button>
          <button className="nav-item" aria-current={section === 'charts'} onClick={() => { setNavOpen(false); navigate({ name: 'charts' }) }}><span>Charts</span></button>
        </div>
        <div className="group">
          {([['all', 'All books'], ['reading', 'Reading'], ['unread', 'Unread'], ['finished', 'Finished'], ['onhold', 'On hold'], ['archived', 'Archived'], ['favorites', 'Favorites'], ['recent', 'Recently opened']] as [Filter, string][]).map(([f, l]) => (
            <button key={f} className="nav-item" aria-current={!discover && !page && filter === f} onClick={() => setFilter(f)}>
              <span>{l}</span><span className="count">{f === 'recent' ? '' : counts[f] || ''}</span>
            </button>
          ))}
          {counts.missing > 0 && <button className="nav-item" aria-current={filter === 'missing'} onClick={() => setFilter('missing')}><span>Missing files</span><span className="count">{counts.missing}</span></button>}
        </div>
        <div className="group">
          <div className="label">Collections
            <button className="link-btn" style={{ textDecoration: 'none' }} aria-label="New collection" onClick={() => setNaming({ title: 'New collection', confirm: 'Create', submit: n => createCollection(n) })}>+</button>
          </div>
          {collections.map(c => (
            <button key={c.id} className="nav-item" aria-current={filter === `c:${c.id}`} onClick={() => setFilter(`c:${c.id}`)} onContextMenu={e => collectionMenu(e, c.id)}>
              <span>{c.name}</span><span className="count">{c.bookIds.length || ''}</span>
            </button>
          ))}
          {!collections.length && <span className="faint" style={{ fontSize: 12, padding: '0 12px' }}>None yet</span>}
        </div>
        <div className="bottom">
          {account.status === 'unreachable' && <button className="nav-item nav-offline" onClick={() => retryConnection()} title={account.message ?? ''}><span>Service offline · retry</span></button>}
          {account.user
            ? <button className="nav-item" onClick={() => navigate({ name: 'settings', section: 'account' })}><span className="nav-account">{account.user.displayName || account.user.email}</span></button>
            : account.status === 'signedOut' && <button className="nav-item" onClick={() => navigate({ name: 'auth', mode: 'signin' })}><span>Sign in</span></button>}
          {account.user?.role === 'admin' && <button className="nav-item" onClick={() => navigate({ name: 'admin' })}><span>Administration</span></button>}
          <button className="nav-item" onClick={() => navigate({ name: 'cabinet' })}><span>The Grand Library</span></button>
          <button className="nav-item" onClick={() => navigate({ name: 'settings' })}><span>Settings</span></button>
        </div>
      </nav>

      <main className="lib-main">
        {page ? page(() => setNavOpen(true)) : store ? <Store tab={store.tab} genre={store.genre} series={store.series} book={store.book} onMenu={() => setNavOpen(true)} /> : <>
        <header className="lib-head">
          <button className="icon-btn lib-menu-btn" aria-label="Show library sections" aria-expanded={navOpen} onClick={() => setNavOpen(true)}><IconMenu /></button>
          <h1>{title}<span className="count">{visible.length}</span></h1>
          <div className="spacer" />
          <div className="lib-tools">
            <div className="search-field">
              <IconSearch />
              <input id="library-search" className="input" type="search" placeholder="Search" value={q} aria-label="Search library"
                onChange={e => useStore.setState({ libraryQuery: e.target.value })}
                onKeyDown={e => { if (e.key === 'Escape' && q) { e.stopPropagation(); useStore.setState({ libraryQuery: '' }) } }} />
            </div>
            <select className="select" aria-label="Sort by" value={`${settings.librarySort.key}:${settings.librarySort.dir}`}
              onChange={e => { const [key, dir] = e.target.value.split(':'); updateSettings({ librarySort: { key: key as never, dir: dir as never } }) }}>
              {SORTS.map(s => <option key={s.key} value={`${s.key}:${s.key === 'title' || s.key === 'author' ? 'asc' : 'desc'}`}>{s.label}</option>)}
              {SORTS.map(s => <option key={s.key + 'r'} value={`${s.key}:${s.key === 'title' || s.key === 'author' ? 'desc' : 'asc'}`}>{s.label} (reversed)</option>)}
            </select>
            <div className="segmented" role="group" aria-label="View">
              {([['covers', <IconGrid key="g" width={15} height={15} />, 'Covers'], ['list', <IconList key="l" width={15} height={15} />, 'List'], ['text', <IconText key="t" width={15} height={15} />, 'Text']] as const).map(([v, icon, label]) => (
                <button key={v} aria-pressed={settings.libraryView === v} title={`${label} view`} aria-label={`${label} view`} onClick={() => updateSettings({ libraryView: v })}>{icon}</button>
              ))}
            </div>
            <DownloadsButton />
            <div className="split-btn">
              <button className="btn primary" onClick={() => pickAndImport(false)} title="Import books (Ctrl+O)">Import</button>
              <button className="btn primary" aria-label="More ways to import" onClick={e => menu.open(e.currentTarget.getBoundingClientRect(), [
                { label: 'Import books…', hint: 'Ctrl+O', onSelect: () => pickAndImport(false) },
                ...(isTouch ? [] : [{ label: 'Import a folder…', onSelect: () => pickAndImport(true) }]),
                { label: 'Import from a web address…', onSelect: () => runCommand('importUrl') },
              ])}><IconChevron width={14} height={14} /></button>
            </div>
          </div>
        </header>

        <div className="lib-scroll">
          {books.length === 0 ? <EmptyLibrary /> : (
            <>
              {showContinue && (
                <section className="continue" aria-label="Continue reading">
                  <div className="label">Continue reading</div>
                  <div className="continue-row">
                    {continueReading.map(b => (
                      <button key={b.id} className="continue-item" onClick={() => openBook(b)} onContextMenu={e => onContext(e, b)}>
                        <Cover book={b} className="mini-cover" />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="t">{b.title}</div>
                          <div className="meta">{Math.round(b.progress * 100)}% · {relativeDate(b.openedAt)}</div>
                          <div className="progress-line"><i style={{ width: `${b.progress * 100}%` }} /></div>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {visible.length === 0 && <p className="muted">{q ? `Nothing in this view matches “${q}”.` : 'No books here yet.'}</p>}
              {settings.libraryView === 'covers' && <CoverGrid books={visible} onContext={onContext} />}
              {settings.libraryView === 'list' && <ListView books={visible} onContext={onContext} />}
              {settings.libraryView === 'text' && <TextView books={visible} onContext={onContext} sortKey={settings.librarySort.key} />}
            </>
          )}
        </div>
        </>}
      </main>
      {menu.node}
      {removing && <RemoveDialog books={removing} onClose={() => setRemoving(null)} />}
      {naming && <NameDialog title={naming.title} initial={naming.initial} confirm={naming.confirm} onSubmit={naming.submit} onClose={() => setNaming(null)} />}
    </div>
  )
}

type CtxFn = (e: React.MouseEvent | { clientX: number; clientY: number }, b: Book) => void

function gridKeys(e: RKE, container: HTMLElement | null, selector: string) {
  if (!container) return
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector))
  const i = items.indexOf(document.activeElement as HTMLElement)
  if (i < 0) return
  let cols = 1
  if (items.length > 1) {
    const top = items[0].offsetTop
    cols = items.findIndex(el => el.offsetTop !== top)
    if (cols < 1) cols = items.length
  }
  const move: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }
  if (e.key in move) {
    e.preventDefault()
    e.stopPropagation()
    items[Math.max(0, Math.min(items.length - 1, i + move[e.key]))]?.focus()
  } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
    e.preventDefault()
    const r = (document.activeElement as HTMLElement).getBoundingClientRect()
    ;(document.activeElement as HTMLElement).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 20 }))
  }
}

function CoverGrid({ books, onContext }: { books: Book[]; onContext: CtxFn }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className="grid" ref={ref} role="list" onKeyDown={e => gridKeys(e, ref.current, '.grid-item')}>
      {books.map(b => (
        <button key={b.id} role="listitem" className="grid-item" onClick={() => openBook(b)} onContextMenu={e => onContext(e, b)}
          aria-label={`${b.title}${b.author ? ' by ' + b.author : ''}${b.progress > 0 ? `, ${Math.round(b.progress * 100)}% read` : ''}`}>
          <Cover book={b} showFormat />
          <div>
            <div className="t">{b.title}</div>
            <div className="a">{b.author || ' '}</div>
            {b.progress > 0 && b.status !== 'finished' && <div className="p"><i style={{ width: `${b.progress * 100}%` }} /></div>}
          </div>
        </button>
      ))}
    </div>
  )
}

function ListView({ books, onContext }: { books: Book[]; onContext: CtxFn }) {
  const sort = useStore(s => s.settings.librarySort)
  const head = (key: AppSettings['librarySort']['key'], label: string) => (
    <button onClick={() => updateSettings({ librarySort: { key, dir: sort.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : key === 'title' || key === 'author' ? 'asc' : 'desc' } })}>
      {label}{sort.key === key ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
    </button>
  )
  return (
    <table className="list">
      <thead><tr><th>{head('title', 'Title')}</th><th>{head('author', 'Author')}</th><th>Status</th><th>{head('progress', 'Progress')}</th><th>{head('opened', 'Opened')}</th><th>Format</th></tr></thead>
      <tbody>
        {books.map(b => (
          <tr key={b.id} tabIndex={0} onClick={() => openBook(b)} onContextMenu={e => onContext(e, b)}
            onKeyDown={e => {
              if (e.key === 'Enter') openBook(b)
              if (e.key === 'ArrowDown') { e.preventDefault(); (e.currentTarget.nextElementSibling as HTMLElement)?.focus() }
              if (e.key === 'ArrowUp') { e.preventDefault(); (e.currentTarget.previousElementSibling as HTMLElement)?.focus() }
              if (e.key === 'ContextMenu') { const r = e.currentTarget.getBoundingClientRect(); onContext({ clientX: r.left + 40, clientY: r.bottom }, b) }
            }}>
            <td><div className="tcell"><Cover book={b} /><span className="tt">{b.title}</span>{b.favorite && <span className="faint" aria-label="Favorite">♥</span>}</div></td>
            <td className="dim">{b.author}</td>
            <td className="dim">{b.missing ? 'File missing' : STATUS_LABELS[b.status]}</td>
            <td className="dim num">{b.progress > 0 ? `${Math.round(b.progress * 100)}%` : '—'}</td>
            <td className="dim">{relativeDate(b.openedAt) || '—'}</td>
            <td className="dim">{FORMAT_LABELS[b.format]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function TextView({ books, onContext, sortKey }: { books: Book[]; onContext: CtxFn; sortKey: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => {
    if (sortKey !== 'title' && sortKey !== 'author') return [{ letter: '', books }]
    const out: { letter: string; books: Book[] }[] = []
    for (const b of books) {
      const k = sortKey === 'title' ? sortTitle(b.title) : authorKey(b.author || '')
      const letter = (k[0] ?? '#').toLocaleUpperCase()
      const l = /\p{L}/u.test(letter) ? letter : '#'
      if (out.at(-1)?.letter !== l) out.push({ letter: l, books: [] })
      out.at(-1)!.books.push(b)
    }
    return out
  }, [books, sortKey])
  return (
    <div className="catalogue" ref={ref} onKeyDown={e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      gridKeys({ ...e, key: e.key === 'ArrowDown' ? 'ArrowRight' : 'ArrowLeft', preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() } as RKE, ref.current, '.cat-entry')
    }}>
      {groups.map(g => (
        <section key={g.letter || 'all'}>
          {g.letter && <div className="cat-letter" aria-hidden="true">{g.letter}</div>}
          {g.books.map(b => (
            <button key={b.id} className="cat-entry" onClick={() => openBook(b)} onContextMenu={e => onContext(e, b)}>
              <span className="ct">{b.title}{b.author && <em> — {b.author}</em>}{b.series && <em> · {b.series}{b.seriesIndex != null ? ` ${b.seriesIndex}` : ''}</em>}</span>
              <span className="cm">{b.status === 'finished' ? 'finished' : b.progress > 0 ? `${Math.round(b.progress * 100)}%` : b.published ? b.published.slice(0, 4) : ''}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}

function EmptyLibrary() {
  return (
    <div className="empty">
      <h2>A quiet place for reading.</h2>
      <p>Add your DRM-free books — EPUB, PDF, plain text, Markdown or HTML. They stay on this {deviceNoun}.</p>
      <div className="actions">
        <button className="btn primary" onClick={() => pickAndImport(false)}>Import books</button>
        {!isTouch && <button className="btn" onClick={() => pickAndImport(true)}>Import a folder</button>}
        <button className="btn" onClick={() => navigate({ name: 'discover' })}>Discover free books</button>
      </div>
      {isTouch
        ? <p className="hint">Choose books from the Files app, iCloud Drive or any folder on this device. Touch and hold a book for more options.</p>
        : <p className="hint">You can also drop files anywhere in this window. Press Ctrl + Shift + P for all commands.</p>}
    </div>
  )
}
