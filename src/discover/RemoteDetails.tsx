// The native detail page of a remote book.
import { useEffect, useState } from 'react'
import { toError } from '../lib/backend'
import { navigate, useStore } from '../lib/store'
import { formatBytes } from '../lib/util'
import { IconBack } from '../ui/icons'
import { openBook } from '../library/actions'
import { providerById } from './providers'
import { addRecentlyViewed, rememberBooks, remoteBook, useDiscover } from './state'
import type { BookUpdate, RemoteBook } from './types'
import { RemoteCover } from './RemoteCover'
import { bookSources, cancelDownload, enqueue, etaSeconds, isActive, ownedBook, useDownloads } from './downloads'
import { DownloadsButton } from './DownloadsButton'

const LANG = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language' }) : null
const language = (code: string) => { try { return (code && LANG?.of(code)) || code } catch { return code } }
const date = (iso: string | null) => {
  if (!iso) return ''
  const t = Date.parse(iso)
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : iso
}

export function RemoteDetails({ providerId, remoteId }: { providerId: string; remoteId: string }) {
  const provider = providerById(providerId)
  const known = useDiscover(s => s.books[`${providerId}:${remoteId}`]) ?? remoteBook(providerId, remoteId)
  const [book, setBook] = useState<RemoteBook | undefined>(known)
  const [error, setError] = useState<string | null>(null)
  const [update, setUpdate] = useState<BookUpdate | null>(null)
  const [format, setFormat] = useState(0)
  useStore(s => s.books)
  useStore(s => s.kv.bookSources)
  const downloads = useDownloads(s => s.items)

  useEffect(() => {
    if (!provider || !known) return
    let live = true
    setError(null)
    const load = known.partial && provider.getBookDetails ? provider.getBookDetails(known) : Promise.resolve(known)
    load.then(b => {
      if (!live) return
      setBook(b)
      rememberBooks([b])
      addRecentlyViewed({ ...b, description: b.description.slice(0, 600) })
    }, e => { if (live) setError(toError(e).message) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, remoteId, provider])

  const owned = book ? ownedBook(providerId, remoteId, book.title, book.authors[0]) : undefined
  const link = owned ? bookSources()[owned.id] : undefined

  // Look for a newer edition of a book downloaded from a provider that reports updates.
  useEffect(() => {
    setUpdate(null)
    if (!book || !owned || !link || book.partial || !provider?.checkForUpdates || !provider.capabilities.updates) return
    let live = true
    provider.checkForUpdates(book, { updated: link.updated, chapterCount: link.chapterCount }).then(u => { if (live) setUpdate(u) }, () => {})
    return () => { live = false }
  }, [book, owned?.id, link?.updated, provider])

  const back = () => {
    const prev = useStore.getState().previousView
    navigate(prev && prev.name !== 'remote' && prev.name !== 'reader' ? prev : { name: 'discover' })
  }

  if (!provider || !known) {
    return (
      <div className="page">
        <div className="page-bar"><button className="back" onClick={back}><IconBack />Discover</button></div>
        <div className="empty"><p>This book is no longer available here. Search for it again in Discover.</p></div>
      </div>
    )
  }
  const b = book ?? known
  const readable = b.formats.filter(f => f.format)
  const chosen = readable[Math.min(format, readable.length - 1)]
  const active = downloads.find(d => d.url === chosen?.url && (isActive(d) || d.state === 'failed'))
  const autoImport = useStore.getState().settings.sources.autoImport
  const author = b.authors.join(', ')

  const download = (updateBookId: string | null = null) => {
    if (!chosen) return
    enqueue({
      url: chosen.url, title: b.title, author, coverUrl: b.thumbUrl ?? b.coverUrl, updateBookId,
      source: { providerId, remoteId, title: b.title, author, url: b.pageUrl ?? chosen.url, updated: b.updated, chapterCount: b.chapterCount },
    })
  }

  return (
    <div className="page">
      <div className="page-bar">
        <button className="back" onClick={back}><IconBack />Back</button>
        <div className="spacer" style={{ flex: 1 }} />
        <DownloadsButton />
      </div>
      <div className="details remote">
        <aside>
          <RemoteCover url={b.coverUrl} title={b.title} author={author} />
          <div className="side-actions">
            {owned ? (
              <>
                <button className="btn primary" onClick={() => openBook(owned)}>{owned.progress > 0 ? 'Continue reading' : 'Start reading'}</button>
                <button className="btn" onClick={() => navigate({ name: 'details', bookId: owned.id })}>Show in library</button>
                {update && chosen && !active && <button className="btn" onClick={() => download(owned.id)}>Update book</button>}
              </>
            ) : active ? (
              <DownloadProgress item={active} />
            ) : b.partial && !error ? (
              <button className="btn primary" disabled>Loading…</button>
            ) : chosen ? (
              <button className="btn primary" onClick={() => download()}>{autoImport ? 'Add to library' : 'Download EPUB'}{chosen.size ? <span className="btn-note">{formatBytes(chosen.size)}</span> : null}</button>
            ) : (
              <p className="muted small">{b.formats.length ? 'This source offers no format Solaced can open.' : 'This source offers no download for this book.'}</p>
            )}
            {owned && update && <p className="muted small">{update.summary}</p>}
          </div>
        </aside>
        <main>
          <h1>{b.title}</h1>
          {author && <div className="author">{author}</div>}
          {error && <div className="notice warn" role="alert">The details could not be loaded. {error}</div>}
          {b.description ? <div className="desc">{b.description}</div> : !b.partial && <p className="muted desc-missing">No description is available from {provider.displayName}.</p>}
          {b.partial && !error && <div className="desc skeleton-text" aria-busy="true"><i /><i /><i /></div>}

          <dl className="facts">
            {b.genres.length > 0 && <><dt>Subjects</dt><dd>{b.genres.slice(0, 6).join(' · ')}</dd></>}
            {b.chapterCount != null && <><dt>Chapters</dt><dd>{b.chapterCount.toLocaleString()}</dd></>}
            {b.status && <><dt>Status</dt><dd>{b.status === 'completed' ? 'Complete' : 'Ongoing'}</dd></>}
            {b.updated && provider.capabilities.updates && <><dt>Last updated</dt><dd>{date(b.updated)}</dd></>}
            {b.published && <><dt>Published</dt><dd>{date(b.published)}</dd></>}
            {b.language && <><dt>Language</dt><dd>{language(b.language)}</dd></>}
            {readable.length > 0 && <><dt>Formats</dt><dd>{[...new Set(readable.map(f => f.format!.toUpperCase()))].join(', ')}</dd></>}
          </dl>

          {(readable.length > 1 || b.rights || b.altTitles.length > 0) && (
            <details className="more">
              <summary>Edition and file</summary>
              {b.altTitles.length > 0 && <p className="small">Also known as {b.altTitles.join('; ')}</p>}
              {readable.length > 1 && (
                <fieldset className="format-choice">
                  <legend className="small muted">File to download</legend>
                  {readable.map((f, i) => (
                    <label key={f.url} className="check-row">
                      <input type="radio" name="format" checked={i === format} onChange={() => setFormat(i)} />
                      <span>{f.label}{f.size ? <span className="faint"> · {formatBytes(f.size)}</span> : null}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {b.rights && <p className="small muted">{b.rights}</p>}
            </details>
          )}

          {b.related.length > 0 && provider.openFeed && (
            <div className="block">
              <h3 className="section-title">Related</h3>
              <div className="tags">
                {b.related.slice(0, 8).map(r => (
                  <button key={r.url} className="tag" onClick={() => { useDiscover.setState({ shelf: { providerId, id: r.url, title: r.title, feed: true }, query: '' }); navigate({ name: 'discover' }) }}>{r.title}</button>
                ))}
              </div>
            </div>
          )}

          <p className="attribution">From {provider.displayName}{b.pageUrl ? <> · <span className="selectable">{b.pageUrl.replace(/^https?:\/\//, '')}</span> <button className="link-btn" onClick={() => navigator.clipboard.writeText(b.pageUrl!).catch(() => {})}>Copy address</button></> : ` · ${provider.attribution}`}</p>
        </main>
      </div>
    </div>
  )
}

export function DownloadProgress({ item }: { item: ReturnType<typeof useDownloads.getState>['items'][number] }) {
  const pct = item.total ? Math.min(100, (item.received / item.total) * 100) : null
  const eta = etaSeconds(item)
  return (
    <div className="dl-progress" role="status" aria-live="polite">
      <div className="dl-line">
        {item.state === 'queued' && 'Waiting…'}
        {item.state === 'downloading' && (pct != null ? `${Math.round(pct)}%` : formatBytes(item.received))}
        {item.state === 'downloading' && item.speed > 0 && <span className="faint"> · {formatBytes(item.speed)}/s{eta != null ? ` · ${eta < 60 ? `${Math.ceil(eta)} s` : `${Math.ceil(eta / 60)} min`} left` : ''}</span>}
        {item.state === 'importing' && 'Adding to your library…'}
        {item.state === 'failed' && <span className="error-text">{item.error}</span>}
      </div>
      <div className="progress-line"><i style={{ width: `${item.state === 'importing' ? 100 : pct ?? 8}%` }} /></div>
      <div className="dl-actions">
        {item.state === 'failed'
          ? <><button className="link-btn" onClick={() => import('./downloads').then(m => m.retryDownload(item.id))}>Retry</button> <button className="link-btn" onClick={() => cancelDownload(item.id)}>Dismiss</button></>
          : item.state !== 'importing' && <button className="link-btn" onClick={() => cancelDownload(item.id)}>Cancel</button>}
      </div>
    </div>
  )
}
