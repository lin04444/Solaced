// A discreet download indicator that opens a compact popover.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { navigate } from '../lib/store'
import { formatBytes, relativeDate } from '../lib/util'
import { IconDownload } from '../ui/icons'
import { downloadHistory, isActive, useDownloads, type DownloadItem } from './downloads'
import { RemoteCover } from './RemoteCover'
import { DownloadProgress } from './RemoteDetails'

export function DownloadsButton() {
  const items = useDownloads(s => s.items)
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const active = items.filter(isActive)
  const failed = items.filter(i => i.state === 'failed')
  const total = active.reduce((s, i) => s + (i.total ?? 0), 0)
  const got = active.reduce((s, i) => s + i.received, 0)
  const pct = total ? got / total : 0
  if (!items.length && !open && !downloadHistory().length) return null
  return (
    <>
      <button ref={btn} className={`icon-btn dl-button ${active.length ? 'busy' : ''} ${failed.length ? 'failed' : ''}`} aria-haspopup="dialog" aria-expanded={open}
        aria-label={active.length ? `Downloads: ${active.length} in progress` : failed.length ? `Downloads: ${failed.length} failed` : 'Downloads'}
        title="Downloads" onClick={() => setOpen(o => !o)}>
        <IconDownload />
        {active.length > 0 && <svg className="dl-ring" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" pathLength="100" strokeDasharray={`${Math.max(4, pct * 100)} 100`} /></svg>}
      </button>
      {open && <DownloadsPopover anchor={btn.current!} onClose={() => setOpen(false)} />}
    </>
  )
}

function DownloadsPopover({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const items = useDownloads(s => s.items)
  const ref = useRef<HTMLDivElement>(null)
  const r = anchor.getBoundingClientRect()
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor.focus() } }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key, true)
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true) }
  }, [anchor, onClose])
  const history = downloadHistory().slice(0, 5)
  return createPortal(
    <div ref={ref} className="popover downloads-pop" role="dialog" aria-label="Downloads" style={{ top: r.bottom + 6, right: Math.max(8, innerWidth - r.right) }}>
      <div className="pop-head label">Downloads</div>
      {items.length === 0 && <p className="muted small pop-empty">Nothing is downloading.</p>}
      {items.map(i => <Row key={i.id} item={i} onClose={onClose} />)}
      {history.length > 0 && (
        <>
          <div className="pop-head label">Recent</div>
          {history.map((h, k) => (
            <button key={k} className="pop-history" disabled={!h.bookId} onClick={() => { if (h.bookId) { navigate({ name: 'details', bookId: h.bookId }); onClose() } }}>
              <span className="t">{h.title}</span>
              <span className="faint">{h.state === 'failed' ? 'Failed' : 'Added'} · {relativeDate(h.at)}</span>
            </button>
          ))}
        </>
      )}
    </div>,
    document.body,
  )
}

function Row({ item, onClose }: { item: DownloadItem; onClose: () => void }) {
  return (
    <div className="dl-row">
      <RemoteCover url={item.coverUrl} title={item.title} author={item.author} className="mini-cover" />
      <div className="dl-main">
        <div className="t">{item.title}</div>
        {item.state === 'done'
          ? <div className="faint small">Added to your library{item.bookId && <> · <button className="link-btn" onClick={() => { navigate({ name: 'details', bookId: item.bookId! }); onClose() }}>Show</button></>}</div>
          : item.state === 'cancelled' ? <div className="faint small">Cancelled</div>
          : <DownloadProgress item={item} />}
        {item.state === 'downloading' && item.total == null && <div className="faint small">{formatBytes(item.received)}</div>}
      </div>
    </div>
  )
}
