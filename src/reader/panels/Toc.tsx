import { useEffect, useMemo, useRef, useState } from 'react'
import type { Annotation, TocItem } from '../../lib/types'
import { chapterCount, currentRow, flattenToc, formatPosition, initiallyCollapsed, LONG_TOC, parseJump, searchToc, VIRTUAL_TOC, visibleRows, type TocRow } from '../tocModel'
import type { ReaderEngine, Relocation } from '../engine'
import { IconChevron, IconClose } from '../../ui/icons'

export function Sheet({ side = 'right', title, onClose, children, wide, head, label }: { side?: 'left' | 'right'; title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; head?: React.ReactNode; label?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>('[aria-current="true"]') ?? el.querySelector<HTMLElement>('button, input'))?.focus()
  }, [])
  return (
    <aside ref={ref} className={`sheet ${side} ${wide ? 'wide' : ''}`} role="dialog" aria-label={label ?? title}
      onKeyDown={e => {
        // Keep arrow keys inside lists from turning pages.
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'PageUp', 'PageDown'].includes(e.key) && !(e.ctrlKey || e.metaKey)) e.stopPropagation()
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const t = e.target as HTMLElement
          if (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'search' && (t as HTMLInputElement).type !== 'text') return
          if (t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return
          const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('.sheet-body button, .sheet-body [tabindex="0"]') ?? [])
          const i = items.indexOf(document.activeElement as HTMLElement)
          if (i >= 0) { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus() }
          else if (t.tagName === 'INPUT' && e.key === 'ArrowDown' && items[0]) { e.preventDefault(); items[0].focus() }
        }
      }}>
      <div className="sheet-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)"><IconClose /></button>
      </div>
      {head}
      <div className="sheet-body">{children}</div>
    </aside>
  )
}

export function TocPanel({ engine, rel, onClose, closeOnNavigate, annotations = [] }: { engine: ReaderEngine; rel: Relocation | null; onClose: () => void; closeOnNavigate: boolean; annotations?: Annotation[] }) {
  const go = async (href: string) => {
    await engine.goTo(href)
    if (closeOnNavigate) onClose()
  }
  const rows = useMemo(() => flattenToc(engine.toc), [engine.toc])
  if (!engine.toc.length) return (
    <Sheet side="left" title="Contents" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13 }}>This book does not include a table of contents.</p>
      <button className="btn" onClick={() => { engine.goToFraction(0); if (closeOnNavigate) onClose() }}>Go to the beginning</button>
    </Sheet>
  )
  if (rows.length < LONG_TOC) return <ShortToc engine={engine} rel={rel} onClose={onClose} go={go} />
  return <LongToc engine={engine} rows={rows} rel={rel} onClose={onClose} go={go} closeOnNavigate={closeOnNavigate} annotations={annotations} />
}

/** An ordinary book: the plain nested list, nothing more. */
function ShortToc({ engine, rel, onClose, go }: { engine: ReaderEngine; rel: Relocation | null; onClose: () => void; go: (href: string) => void }) {
  const current = rel?.chapterHref
  const render = (items: TocItem[]) => (
    <ul className="toc-list">
      {items.map((it, i) => (
        <li key={i}>
          <button aria-current={it.href === current} onClick={() => go(it.href)}>{it.label}</button>
          {it.subitems?.length ? render(it.subitems) : null}
        </li>
      ))}
    </ul>
  )
  return <Sheet side="left" title="Contents" onClose={onClose}>{render(engine.toc)}</Sheet>
}

const ROW = 34

/** A long book or webnovel: search, jump, volumes, read marking and a virtualised list. */
function LongToc({ engine, rows, rel, onClose, go, closeOnNavigate, annotations }: { engine: ReaderEngine; rows: TocRow[]; rel: Relocation | null; onClose: () => void; go: (href: string) => void; closeOnNavigate: boolean; annotations: Annotation[] }) {
  const current = useMemo(() => currentRow(rows, rel?.chapterHref), [rows, rel?.chapterHref])
  const total = useMemo(() => chapterCount(rows), [rows])
  const currentChapter = useMemo(() => {
    if (!current) return null
    for (let i = current.index; i >= 0; i--) if (rows[i].chapter) return rows[i].chapter
    return null
  }, [rows, current])
  const [query, setQuery] = useState('')
  const [jump, setJump] = useState('')
  const [jumpError, setJumpError] = useState('')
  const [onlyMarked, setOnlyMarked] = useState(false)
  const [collapsed, setCollapsed] = useState(() => initiallyCollapsed(rows, current))
  const hasVolumes = rows.some(r => r.isVolume)

  const marked = useMemo(() => {
    const labels = new Set(annotations.filter(a => a.kind === 'bookmark').map(a => a.chapter))
    return labels
  }, [annotations])

  const list = useMemo(() => {
    let out = query ? searchToc(rows, query) : visibleRows(rows, collapsed)
    if (onlyMarked) out = out.filter(r => marked.has(r.item.label))
    return out
  }, [rows, query, collapsed, onlyMarked, marked])

  const doJump = async () => {
    const j = parseJump(jump)
    if (!j) { setJumpError('Type a chapter number, or a percentage such as 50%.'); return }
    setJumpError('')
    if ('percent' in j) {
      await engine.goToFraction(j.percent / 100)
      if (closeOnNavigate) onClose()
      return
    }
    const row = rows.find(r => r.chapter === j.chapter)
    if (!row) { setJumpError(`This book has ${total.toLocaleString()} chapters.`); return }
    go(row.item.href)
  }

  const toggle = (index: number) => setCollapsed(c => {
    const n = new Set(c)
    if (n.has(index)) n.delete(index); else n.add(index)
    return n
  })

  // Virtual scrolling: only the rows near the viewport are rendered.
  const scroller = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(600)
  const virtual = list.length > VIRTUAL_TOC
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    setHeight(el.clientHeight || 600)
    const ro = new ResizeObserver(() => setHeight(el.clientHeight || 600))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Open at the current chapter.
  useEffect(() => {
    const el = scroller.current
    if (!el || !current) return
    const i = list.findIndex(r => r.index === current.index)
    if (i < 0) return
    if (virtual) el.scrollTop = Math.max(0, i * ROW - el.clientHeight / 2)
    else requestAnimationFrame(() => el.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: 'center' }))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const first = virtual ? Math.max(0, Math.floor(top / ROW) - 10) : 0
  const last = virtual ? Math.min(list.length, Math.ceil((top + height) / ROW) + 10) : list.length
  const shown = list.slice(first, last)

  const head = (
    <div className="toc-head">
      <div className="toc-position" aria-live="polite">{formatPosition(currentChapter, total, rel?.fraction)}</div>
      <input className="input" type="search" placeholder={`Search ${total.toLocaleString()} chapters`} value={query} onChange={e => setQuery(e.target.value)} aria-label="Search chapter titles" data-autofocus />
      <form className="toc-jump" onSubmit={e => { e.preventDefault(); doJump() }}>
        <input className="input" value={jump} onChange={e => { setJump(e.target.value); setJumpError('') }} placeholder="Chapter number or %" aria-label="Go to chapter number or percentage" inputMode="decimal" />
        <button className="btn" type="submit" disabled={!jump.trim()}>Go</button>
      </form>
      {jumpError && <div className="toc-error" role="alert">{jumpError}</div>}
      {(marked.size > 0 || hasVolumes) && (
        <div className="toc-tools">
          {marked.size > 0 && <label><input type="checkbox" checked={onlyMarked} onChange={e => setOnlyMarked(e.target.checked)} /> Bookmarked chapters</label>}
          {hasVolumes && !query && (
            <>
              <button className="link-btn" onClick={() => setCollapsed(new Set(rows.filter(r => r.isVolume).map(r => r.index)))}>Collapse all</button>
              <button className="link-btn" onClick={() => setCollapsed(new Set())}>Expand all</button>
            </>
          )}
        </div>
      )}
    </div>
  )

  const before = current?.index ?? -1
  return (
    <Sheet side="left" title="Contents" onClose={onClose} head={head}>
      <div ref={scroller} className="toc-scroll" onScroll={virtual ? e => setTop((e.target as HTMLElement).scrollTop) : undefined}>
        {list.length === 0 && <p className="muted" style={{ fontSize: 13 }}>{query ? 'No chapter titles match.' : 'No bookmarked chapters.'}</p>}
        <ul className="toc-list toc-flat" style={virtual ? { height: list.length * ROW, position: 'relative' } : undefined}>
          {shown.map((r, i) => {
            const read = r.index < before
            const isCurrent = r.index === current?.index
            return (
              <li key={r.index} className={read ? 'read' : undefined}
                style={{ paddingLeft: query ? 0 : r.depth * 16, ...(virtual ? { position: 'absolute', top: (first + i) * ROW, left: 0, right: 0, height: ROW } : null) }}>
                {r.isVolume && !query ? (
                  <div className="toc-volume">
                    <button className="toc-fold" aria-expanded={!collapsed.has(r.index)} aria-label={collapsed.has(r.index) ? `Expand ${r.item.label}` : `Collapse ${r.item.label}`} onClick={() => toggle(r.index)}>
                      <IconChevron />
                    </button>
                    <button aria-current={isCurrent} onClick={() => go(r.item.href)}>{r.item.label}</button>
                  </div>
                ) : (
                  <button aria-current={isCurrent} onClick={() => go(r.item.href)} title={read ? 'Read' : undefined}>
                    {r.item.label}
                    {marked.has(r.item.label) && <span className="toc-mark" aria-label="Bookmarked"> ·</span>}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </Sheet>
  )
}
