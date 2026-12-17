// Home: a personal front page assembled from sections chosen for this reader
// and this day. Each section says where its books come from.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { navigate } from '../lib/store'
import { IconMenu, IconMore } from '../ui/icons'
import { useMenu } from '../ui/controls'
import { Cover } from '../library/Cover'
import { openBook } from '../library/actions'
import { RemoteCover } from '../discover/RemoteCover'
import { authorLine, year, type Edition } from '../shop/model'
import { rememberEditions, useStoreSearch } from '../shop/state'
import { Row } from '../shop/ui/Store'
import { addToWishlist } from '../shop/wishlist'
import { useAccount } from '../account/session'
import { useVisibleBooks } from '../account/library'
import { buildProfile, giveFeedback, loadFeedback, recKey, recordShown, undoFeedback, useFeedback } from '../recs/engine'
import { dedupeSections, homeEnv, selectSections, type HomeItem, type SectionData, type SectionDef, type SourceLabel } from '../recs/sections'
import type { ChartEntry } from '../account/types'
import { relativeDate } from '../lib/util'
import { toast } from '../lib/store'

/** Opens a recommended or charted book in the bookstore. */
export function openRec(e: Edition) {
  if (e.key.startsWith('chart:')) {
    // A list entry known only by ISBN or title: look it up in the bookstore.
    useStoreSearch.setState({ text: e.isbn13[0] ?? `${e.title} ${authorLine(e)}`, field: e.isbn13[0] ? 'isbn' : 'all' })
    navigate({ name: 'store' })
    return
  }
  rememberEditions([e])
  navigate({ name: 'storeBook', key: e.key })
}

function greeting(name: string | null) {
  const h = new Date().getHours()
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  return name ? `${part}, ${name.split(' ')[0]}` : part
}

type Loaded = { def: SectionDef; data: SectionData | null; error?: boolean }

export function Home({ onMenu }: { onMenu?: () => void }) {
  const user = useAccount(s => s.user)
  const status = useAccount(s => s.status)
  const books = useVisibleBooks()
  const feedbackLoaded = useFeedback(s => s.loaded)
  const [sections, setSections] = useState<Loaded[] | null>(null)
  const prefsKey = JSON.stringify(user?.preferences ?? null)

  useEffect(() => { if (!feedbackLoaded) loadFeedback().catch(() => useFeedback.setState({ loaded: true })) }, [feedbackLoaded])

  useEffect(() => {
    if (!feedbackLoaded || status === 'loading') return
    let live = true
    ;(async () => {
      const p = buildProfile()
      const env = await homeEnv(user?.id ?? 'device')
      const chosen = selectSections(p, env)
      if (!live) return
      setSections(chosen.map(def => ({ def, data: null })))
      await Promise.all(chosen.map(async (def, i) => {
        let data: SectionData | null = null, error = false
        try { data = await def.load(p, env) } catch { error = true }
        if (!live) return
        setSections(cur => cur && cur.map((s, j) => (j === i ? { def, data: data ?? { items: [], source: { text: '' } }, error } : s)))
        if (data && def.kind === 'personal') recordShown(def.id, data.items)
      }))
    })()
    return () => { live = false }
    // Recomputed when the account, its preferences or the set of books changes.
  }, [user?.id, prefsKey, feedbackLoaded, status, books.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (sections ? dedupeSections(sections) : []), [sections])
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div className="home">
      <header className="home-head">
        {onMenu && <button className="icon-btn lib-menu-btn" aria-label="Show library sections" onClick={onMenu}><IconMenu /></button>}
        <div>
          <div className="home-date">{date}</div>
          <h1>{greeting(user?.displayName ?? null)}</h1>
        </div>
        <div className="spacer" />
        {user && <button className="link-btn" onClick={() => navigate({ name: 'settings', section: 'personalization' })}>Tune your recommendations</button>}
        {!user && status !== 'unreachable' && <button className="btn" onClick={() => navigate({ name: 'auth', mode: 'signin' })}>Sign in for personal picks</button>}
      </header>
      <div className="home-scroll">
        {!sections && <div className="home-loading" aria-busy="true"><div className="home-skel hero" /><div className="home-skel row" /></div>}
        {shown.map(({ def, data }) => <Section key={def.id} def={def} data={data} />)}
        {sections && <HomeFooter online={status === 'signedIn' || status === 'signedOut'} />}
      </div>
    </div>
  )
}

function HomeFooter({ online }: { online: boolean }) {
  return (
    <footer className="home-foot">
      <p>Recommendations are calculated on this device from your preferences, your library and your feedback. Popularity sections show Open Library’s published community trends as stored by your Solaced service; they are reading activity, not sales.</p>
      {!online && <p>The Solaced service is not reachable, so charts and popularity sections are hidden.</p>}
    </footer>
  )
}

// ---------------------------------------------------------------- one section

function Section({ def, data }: { def: SectionDef; data: SectionData | null }) {
  const title = data?.title ?? def.title
  const note = data?.note ?? def.note
  if (data && !data.items.length && !data.books?.length && !data.tabs?.length) return null
  const body = !data ? <SectionSkeleton layout={def.layout} /> : <Layout def={def} data={data} />
  return (
    <section className={`home-section layout-${def.layout}`} aria-label={title}>
      <div className="home-section-head">
        <h2>{title}</h2>
        {note && <p>{note}</p>}
        {data?.link && <button className="link-btn" onClick={() => navigate(data.link!.view === 'charts' ? { name: 'charts', period: data.link!.period } : { name: data.link!.view })}>{data.link.label}</button>}
      </div>
      {body}
      {data && data.source.text && <Source s={data.source} />}
    </section>
  )
}

export function Source({ s }: { s: SourceLabel }) {
  return (
    <div className="home-source">
      {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.text}</a> : <span>{s.text}</span>}
      {s.updatedAt && <span> · Updated {relativeDate(s.updatedAt)}</span>}
      {s.stale && <span className="stale"> · Not current: the last refresh did not succeed</span>}
    </div>
  )
}

function SectionSkeleton({ layout }: { layout: SectionDef['layout'] }) {
  if (layout === 'feature' || layout === 'hero') return <div className="home-skel hero" aria-busy="true" />
  return <div className="home-skel-row" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <div key={i} className="store-tile skeleton"><div className="cover" /></div>)}</div>
}

function useVisibleItems(items: HomeItem[]) {
  const fb = useFeedback(s => s.items)
  const gone = useMemo(() => new Set(fb.filter(f => f.action === 'hide' || f.action === 'not_interested').map(f => f.bookKey)), [fb])
  return items.filter(i => !gone.has(recKey(i.e)))
}

function Layout({ def, data }: { def: SectionDef; data: SectionData }) {
  const items = useVisibleItems(data.items)
  const personal = def.kind === 'personal'
  switch (def.layout) {
    case 'continue': return <ContinueReading books={data.books ?? []} />
    case 'shelf': return <Row>{(data.books ?? []).map(b => <button key={b.id} className="store-tile" onClick={() => openBook(b)}><Cover book={b} /><div className="t">{b.title}</div><div className="a">{b.author}</div><div className="m">{b.status === 'onhold' ? 'On hold' : 'Unread'}</div></button>)}</Row>
    case 'hero': return <Hero items={items} />
    case 'feature': return <Feature items={items} />
    case 'numbered': return <Numbered items={items} />
    case 'list': return <CompactList items={items} />
    case 'grid': return <Grid items={items} />
    case 'carousel': return <Carousel tabs={data.tabs ?? []} personal={personal} />
    case 'chartRow': return <Row>{items.map(i => <Tile key={i.e.key} i={i} feedback={false} />)}</Row>
    default: return <Row>{items.map(i => <Tile key={i.e.key} i={i} feedback={personal} />)}</Row>
  }
}

// ---------------------------------------------------------------- pieces

function Movement({ x }: { x?: ChartEntry }) {
  if (!x?.movement) return null
  const by = x.previousRank != null ? Math.abs(x.previousRank - x.rank) : 0
  const label = x.movement === 'up' ? `Up ${by} from ${x.previousRank}` : x.movement === 'down' ? `Down ${by} from ${x.previousRank}` : x.movement === 'same' ? 'Unchanged' : x.movement === 'new' ? 'New entry' : 'Back on the list'
  const text = x.movement === 'up' ? `▲ ${by}` : x.movement === 'down' ? `▼ ${by}` : x.movement === 'same' ? '–' : x.movement === 'new' ? 'New' : 'Re-entry'
  return <span className={`move move-${x.movement}`} title={label} aria-label={label}>{text}</span>
}

function FeedbackButton({ e }: { e: Edition }) {
  const menu = useMenu()
  const say = (m: string) => toast(m)
  return (
    <>
      <span role="button" tabIndex={0} className="rec-more" aria-label={`Options for ${e.title}`}
        onClick={ev => { ev.stopPropagation(); menu.open(ev.currentTarget.getBoundingClientRect(), [
          { label: 'More like this', onSelect: () => { giveFeedback(e, 'more').catch(() => {}); say('You’ll see more like this.') } },
          { label: 'Save for later', onSelect: () => { giveFeedback(e, 'save').catch(() => {}); addToWishlist({ key: e.key, title: e.title, author: authorLine(e), cover: e.cover.thumb ?? e.cover.large, isbn: e.isbn13[0] ?? null, addedAt: Date.now() }).catch(() => {}); say('Saved to your wishlist.') } },
          { label: 'Not interested', onSelect: () => { giveFeedback(e, 'not_interested').catch(() => {}); say('Noted. Similar books will appear less often.') } },
          { label: 'Hide this book', onSelect: () => { giveFeedback(e, 'hide').catch(() => {}); toast('Hidden from your recommendations.', 'info', { label: 'Undo', run: () => { undoFeedback(e).catch(() => {}) } }) } },
        ]) }}
        onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); (ev.currentTarget as HTMLElement).click() } }}>
        <IconMore width={16} height={16} />
      </span>
      {menu.node}
    </>
  )
}

function Tile({ i, feedback }: { i: HomeItem; feedback: boolean }) {
  const e = i.e
  return (
    <div className="rec-tile">
      <button className="store-tile" onClick={() => openRec(e)} aria-label={`${e.title} by ${authorLine(e)}`}>
        {i.rank != null && <span className="rank-badge">{i.rank}</span>}
        <RemoteCover url={e.cover.thumb ?? e.cover.large} title={e.title} author={authorLine(e)} />
        <div className="t">{e.title}</div>
        <div className="a">{authorLine(e)}</div>
        <div className="m">{i.entry ? <Movement x={i.entry} /> : i.reason ?? year(e.published) ?? ''}</div>
      </button>
      {feedback && <FeedbackButton e={e} />}
    </div>
  )
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, s.lastIndexOf(' ', n))) + '…' : s)

function Hero({ items }: { items: HomeItem[] }) {
  const [lead, ...rest] = items
  if (!lead) return null
  return (
    <div className="home-hero">
      <div className="home-hero-lead">
        <button className="home-hero-cover" onClick={() => openRec(lead.e)} aria-label={`${lead.e.title}, details`}>
          <RemoteCover url={lead.e.cover.large ?? lead.e.cover.thumb} title={lead.e.title} author={authorLine(lead.e)} />
        </button>
        <div className="home-hero-text">
          {lead.reason && <div className="eyebrow">{lead.reason}</div>}
          <h3>{lead.e.title}</h3>
          <div className="by">{authorLine(lead.e)}{year(lead.e.published) && <span> · {year(lead.e.published)}</span>}</div>
          {lead.e.description && <p>{clip(lead.e.description, 260)}</p>}
          <div className="actions"><button className="btn primary" onClick={() => openRec(lead.e)}>View details</button><FeedbackButton e={lead.e} /></div>
        </div>
      </div>
      <Row>{rest.map(i => <Tile key={i.e.key} i={i} feedback />)}</Row>
    </div>
  )
}

function Feature({ items }: { items: HomeItem[] }) {
  const [lead, ...rest] = items
  if (!lead) return null
  return (
    <div className="home-feature">
      <button className="home-feature-cover" onClick={() => openRec(lead.e)} aria-label={`${lead.e.title}, details`}>
        <RemoteCover url={lead.e.cover.large ?? lead.e.cover.thumb} title={lead.e.title} author={authorLine(lead.e)} />
      </button>
      <div className="home-feature-text">
        <h3>{lead.e.title}</h3>
        <div className="by">{authorLine(lead.e)}</div>
        {lead.e.description ? <p>{clip(lead.e.description, 420)}</p> : lead.e.categories.length > 0 && <p className="muted">{lead.e.categories.slice(0, 4).join(' · ')}</p>}
        {lead.reason && <div className="why">{lead.reason}</div>}
        <div className="actions"><button className="btn primary" onClick={() => openRec(lead.e)}>View details</button><FeedbackButton e={lead.e} /></div>
      </div>
      {rest.length > 0 && (
        <div className="home-feature-more">
          <div className="label">Also for you</div>
          {rest.slice(0, 4).map(i => (
            <button key={i.e.key} className="mini-rec" onClick={() => openRec(i.e)}>
              <RemoteCover url={i.e.cover.thumb ?? i.e.cover.large} title={i.e.title} author={authorLine(i.e)} />
              <span><strong>{i.e.title}</strong><em>{authorLine(i.e)}</em></span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Numbered({ items }: { items: HomeItem[] }) {
  return (
    <ol className="home-numbered">
      {items.map(i => (
        <li key={i.e.key}>
          <button onClick={() => openRec(i.e)} aria-label={`Number ${i.rank}: ${i.e.title} by ${authorLine(i.e)}`}>
            <span className="num">{i.rank}</span>
            <RemoteCover url={i.e.cover.thumb ?? i.e.cover.large} title={i.e.title} author={authorLine(i.e)} />
            <span className="txt"><strong>{i.e.title}</strong><em>{authorLine(i.e)}</em><Movement x={i.entry} /></span>
          </button>
        </li>
      ))}
    </ol>
  )
}

function CompactList({ items }: { items: HomeItem[] }) {
  return (
    <ol className="home-list">
      {items.map((i, n) => (
        <li key={i.e.key}>
          <button onClick={() => openRec(i.e)}>
            <span className="num">{i.rank ?? n + 1}</span>
            <RemoteCover url={i.e.cover.thumb ?? i.e.cover.large} title={i.e.title} author={authorLine(i.e)} />
            <span className="txt"><strong>{i.e.title}</strong><em>{authorLine(i.e)}</em>{i.reason && !i.entry && <small>{i.reason}</small>}</span>
            <Movement x={i.entry} />
          </button>
        </li>
      ))}
    </ol>
  )
}

function Grid({ items }: { items: HomeItem[] }) {
  return (
    <div className="home-grid">
      {items.map(i => (
        <article key={i.e.key} className="home-grid-item">
          <button className="cover-btn" onClick={() => openRec(i.e)} aria-label={`${i.e.title}, details`}>
            <RemoteCover url={i.e.cover.thumb ?? i.e.cover.large} title={i.e.title} author={authorLine(i.e)} />
          </button>
          <div>
            <h3><button className="plain" onClick={() => openRec(i.e)}>{i.e.title}</button></h3>
            <div className="by">{authorLine(i.e)}</div>
            {i.e.description ? <p>{clip(i.e.description, 150)}</p> : <p className="muted">{i.e.categories.slice(0, 3).join(' · ')}</p>}
            {i.reason && <div className="why">{i.reason}</div>}
          </div>
          <FeedbackButton e={i.e} />
        </article>
      ))}
    </div>
  )
}

function Carousel({ tabs, personal }: { tabs: { id: string; label: string; items: HomeItem[] }[]; personal: boolean }) {
  const [cur, setCur] = useState(tabs[0]?.id)
  const t = tabs.find(x => x.id === cur) ?? tabs[0]
  const items = useVisibleItems(t?.items ?? [])
  if (!t) return null
  return (
    <div className="home-carousel">
      <div className="store-tabs" role="tablist">
        {tabs.map(x => <button key={x.id} role="tab" className="store-tab" aria-selected={x.id === t.id} aria-current={x.id === t.id ? 'page' : undefined} onClick={() => setCur(x.id)}>{x.label}</button>)}
      </div>
      <Row>{items.map(i => <Tile key={i.e.key} i={i} feedback={personal} />)}</Row>
    </div>
  )
}

function ContinueReading({ books }: { books: import('../lib/types').Book[] }) {
  const [lead, ...rest] = books
  if (!lead) return null
  return (
    <div className="home-continue">
      <button className="home-continue-lead" onClick={() => openBook(lead)}>
        <Cover book={lead} />
        <span className="txt">
          <strong>{lead.title}</strong>
          <em>{lead.author}</em>
          {lead.chapter && <small>{lead.chapter}</small>}
          <span className="bar" aria-label={`${Math.round(lead.progress * 100)}% read`}><i style={{ width: `${Math.round(lead.progress * 100)}%` }} /></span>
          <span className="resume">Resume · {Math.round(lead.progress * 100)}%</span>
        </span>
      </button>
      {rest.map(b => (
        <button key={b.id} className="home-continue-item" onClick={() => openBook(b)}>
          <Cover book={b} className="mini-cover" />
          <span className="txt"><strong>{b.title}</strong><em>{Math.round(b.progress * 100)}%</em></span>
        </button>
      ))}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) { return <div className="store-empty">{children}</div> }
