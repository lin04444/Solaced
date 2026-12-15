import { useEffect, useRef } from 'react'
import type { TocItem } from '../../lib/types'
import type { ReaderEngine, Relocation } from '../engine'
import { IconClose } from '../../ui/icons'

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

export function TocPanel({ engine, rel, onClose, closeOnNavigate }: { engine: ReaderEngine; rel: Relocation | null; onClose: () => void; closeOnNavigate: boolean }) {
  const go = async (href: string) => {
    await engine.goTo(href)
    if (closeOnNavigate) onClose()
  }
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
  return (
    <Sheet side="left" title="Contents" onClose={onClose}>
      {engine.toc.length ? render(engine.toc) : (
        <>
          <p className="muted" style={{ fontSize: 13 }}>This book does not include a table of contents.</p>
          <button className="btn" onClick={() => { engine.goToFraction(0); if (closeOnNavigate) onClose() }}>Go to the beginning</button>
        </>
      )}
    </Sheet>
  )
}
