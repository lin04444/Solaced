import { useEffect, useMemo, useRef, useState } from 'react'
import type { Book, Experience, InfoToggles } from '../../lib/types'
import type { ReaderEngine, Relocation } from '../engine'
import type { Overlay } from '../Reader'
import { navigate } from '../../lib/store'
import { backend } from '../../lib/backend'
import { formatDuration } from '../../lib/util'
import { canFullscreen } from '../../lib/platform'
import { chapterCount, currentRow, flattenToc, LONG_TOC } from '../tocModel'
import { IconBack, IconBookmark, IconContents, IconFullscreen, IconJournal, IconMusic, IconNotes, IconSearch, IconType } from '../../ui/icons'
import type { Chamber } from '../../grand/chambers'
import { NavFlourish } from '../../grand/ornaments'

interface TopProps {
  show: boolean; book: Book; rel: Relocation | null; experience: Experience; setExperience: (e: Experience) => void
  overlay: Overlay; setOverlay: (o: Overlay) => void; bookmarked: boolean; onBookmark: () => void
  onHover: (h: boolean) => void; chamber: Chamber | null
}

export function TopBar({ show, book, rel, experience, setExperience, overlay, setOverlay, bookmarked, onBookmark, onHover, chamber }: TopProps) {
  const ref = useRef<HTMLDivElement>(null)
  const btn = (o: Exclude<Overlay, null>, label: string, icon: React.ReactNode, keys: string) => (
    <button className="icon-btn" aria-pressed={overlay === o} aria-label={label} title={`${label} (${keys})`} onClick={() => setOverlay(overlay === o ? null : o)}>{icon}</button>
  )
  return (
    <div ref={ref} className={`rbar top ${show ? 'show' : ''} ${chamber ? 'ornate' : ''}`} role="toolbar" aria-label="Reading controls" aria-hidden={!show}
      onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <button className="back" onClick={() => navigate({ name: 'library' })} tabIndex={show ? 0 : -1}><IconBack />Library</button>
      <div className="title">
        {chamber && <NavFlourish color={chamber.palette.accent} />}
        <b>{book.title}</b>{rel?.chapter ? <> · {rel.chapter}</> : null}
        {chamber && <NavFlourish color={chamber.palette.accent} flip />}
      </div>
      {btn('toc', 'Contents', <IconContents />, 'Ctrl+T')}
      {btn('search', 'Search', <IconSearch />, 'Ctrl+F')}
      {btn('annotations', 'Bookmarks and notes', <IconNotes />, 'Ctrl+Shift+B')}
      <button className="icon-btn" aria-pressed={bookmarked} aria-label={bookmarked ? 'Remove bookmark' : 'Add bookmark'} title="Bookmark (Ctrl+B)" onClick={onBookmark}><IconBookmark filled={bookmarked} /></button>
      {btn('journal', 'Journal', <IconJournal />, 'Ctrl+J')}
      {btn('appearance', 'Appearance', <IconType />, 'Ctrl+Shift+A')}
      {experience === 'grand' && btn('orchestra', 'Chamber Orchestra', <IconMusic />, 'Ctrl+Shift+M')}
      <span className="sep" />
      <div className="segmented" role="group" aria-label="Reading experience">
        <button aria-pressed={experience === 'standard'} onClick={() => setExperience('standard')} title="Standard Mode">Standard</button>
        <button aria-pressed={experience === 'pure'} onClick={() => setExperience('pure')} title="Pure Mode (F10)">Pure</button>
        <button aria-pressed={experience === 'grand'} onClick={() => setExperience('grand')} title="The Grand Library (F9)">Grand</button>
      </div>
      {canFullscreen && <button className="icon-btn" aria-label="Toggle fullscreen" title="Fullscreen (F11)" onClick={() => backend.isFullscreen().then(f => backend.setFullscreen(!f))}><IconFullscreen /></button>}
    </div>
  )
}

export function BottomBar({ show, rel, engine, book, onHover }: { show: boolean; rel: Relocation | null; engine: ReaderEngine | null; book: Book; onHover: (h: boolean) => void }) {
  const [drag, setDrag] = useState<number | null>(null)
  const raw = drag ?? rel?.fraction ?? book.progress
  const frac = Number.isFinite(raw) ? raw : 0
  const pct = Math.round(frac * 1000) / 10
  // Long books (webnovels) also show "Chapter 1843 of 2107".
  const rows = useMemo(() => engine && engine.toc.length ? flattenToc(engine.toc) : [], [engine, engine?.toc])
  let chapterNo: { n: number; total: number } | null = null
  if (rows.length >= LONG_TOC) {
    const cur = currentRow(rows, rel?.chapterHref)
    if (cur) {
      let n: number | null = null
      for (let i = cur.index; i >= 0 && n == null; i--) n = rows[i].chapter
      if (n) chapterNo = { n, total: chapterCount(rows) }
    }
  }
  return (
    <div className={`rbar bottom ${show ? 'show' : ''}`} aria-hidden={!show} onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <div className="row">
        <span>{rel?.chapter || book.title}</span>
        <span>
          {rel?.page && book.format === 'pdf' && <>Page {rel.page.current} of {rel.page.total} · </>}
          {chapterNo && <>Chapter {chapterNo.n.toLocaleString()} of {chapterNo.total.toLocaleString()} · </>}
          {rel?.minutesLeft && rel.minutesLeft.book > 0 && <>{formatDuration(rel.minutesLeft.book * 60)} left · </>}
          {pct.toFixed(pct < 10 ? 1 : 0)}%
        </span>
      </div>
      <input className="range" type="range" min={0} max={1000} value={Math.round(frac * 1000)} aria-label="Reading position"
        aria-valuetext={`${pct}%`} tabIndex={show ? 0 : -1} style={{ ['--fill' as string]: `${frac * 100}%` }}
        onChange={e => setDrag(Number(e.target.value) / 1000)}
        onPointerUp={() => { if (drag != null) engine?.goToFraction(drag); setDrag(null) }}
        onKeyUp={() => { if (drag != null) engine?.goToFraction(drag); setDrag(null) }} />
    </div>
  )
}

/** Optional, restrained reading information (never shown in Pure Mode). */
export function InfoLine({ book, rel, info, sessionMinutes, hidden }: { book: Book; rel: Relocation | null; info: InfoToggles; sessionMinutes: number; hidden?: boolean }) {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    if (!info.clock && !info.session) return
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [info.clock, info.session])
  if (hidden) return null
  const parts: string[] = []
  if (info.title) parts.push(book.title)
  if (info.chapter && rel?.chapter) parts.push(rel.chapter)
  if (info.pageNumber && rel?.page) parts.push(book.format === 'pdf' ? `${rel.page.current} / ${rel.page.total}` : `${rel.page.current} / ${rel.page.total} in chapter`)
  if (info.percent && rel) parts.push(`${Math.round(rel.fraction * 100)}%`)
  if (info.timeLeft && rel?.minutesLeft) parts.push(`${formatDuration(rel.minutesLeft.chapter * 60)} left in chapter`)
  if (info.session) parts.push(`${sessionMinutes} min this session`)
  if (info.clock) parts.push(now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))
  return (
    <>
      {info.progressBar && rel && <div style={{ position: 'absolute', left: 0, bottom: 0, height: 1, width: `${rel.fraction * 100}%`, background: 'var(--r-fg-3)', zIndex: 5 }} />}
      {parts.length > 0 && <div className="info-line" aria-hidden="true">{parts.map((p, i) => <span key={i}>{p}</span>)}</div>}
    </>
  )
}
