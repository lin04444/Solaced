import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function Switch({ checked, onChange, label, id, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; id?: string; disabled?: boolean }) {
  return <input id={id} type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} aria-label={label} onChange={e => onChange(e.target.checked)} />
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(o => (
        <button key={String(o.value)} type="button" title={o.title} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Field({ label, hint, children, htmlFor }: { label: ReactNode; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>{label}{hint && <small>{hint}</small>}</label>
      <div className="field-row">{children}</div>
    </div>
  )
}

export function Slider({ value, min, max, step, onChange, format, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string; label: string }) {
  return (
    <>
      <input className="range" type="range" min={min} max={max} step={step} value={value} aria-label={label}
        aria-valuetext={format ? format(value) : String(value)}
        onChange={e => onChange(Number(e.target.value))} />
      <span className="value">{format ? format(value) : value}</span>
    </>
  )
}

export function Modal({ title, children, onClose, actions, labelledBy }: { title: ReactNode; children: ReactNode; onClose: () => void; actions?: ReactNode; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button.primary, button')
    first?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [onClose])
  const id = labelledBy ?? 'modal-title'
  return createPortal(
    <div className="modal-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <h2 id={id}>{title}</h2>
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>,
    document.body,
  )
}

export interface MenuItem { label: ReactNode; onSelect?: () => void; danger?: boolean; hint?: ReactNode; separator?: boolean; heading?: string; disabled?: boolean }

export function Menu({ anchor, items, onClose }: { anchor: { x: number; y: number }; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(anchor)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ x: Math.min(anchor.x, innerWidth - r.width - 8), y: anchor.y + r.height > innerHeight - 8 ? Math.max(8, anchor.y - r.height) : anchor.y })
    el.querySelector<HTMLElement>('button')?.focus()
  }, [anchor])
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const btns = Array.from(ref.current?.querySelectorAll<HTMLElement>('button') ?? [])
        const i = btns.indexOf(document.activeElement as HTMLElement)
        btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus()
      }
    }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true) }
  }, [onClose])
  return createPortal(
    <div className="menu" role="menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
      {items.map((it, i) => it.separator ? <div key={i} className="sep" /> : it.heading ? <div key={i} className="menu-label label">{it.heading}</div> : (
        <button key={i} role="menuitem" disabled={it.disabled} className={it.danger ? 'danger' : ''} onClick={() => { onClose(); it.onSelect?.() }}>
          <span>{it.label}</span>{it.hint && <span className="faint">{it.hint}</span>}
        </button>
      ))}
    </div>,
    document.body,
  )
}

export function useMenu() {
  const [menu, setMenu] = useState<{ anchor: { x: number; y: number }; items: MenuItem[] } | null>(null)
  const open = (e: { clientX: number; clientY: number } | DOMRect, items: MenuItem[]) => {
    const anchor = 'clientX' in e ? { x: e.clientX, y: e.clientY } : { x: e.left, y: e.bottom + 4 }
    setMenu({ anchor, items })
  }
  const node = menu ? <Menu anchor={menu.anchor} items={menu.items} onClose={() => setMenu(null)} /> : null
  return { open, node }
}

export function ColorInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div className="color-row">
      <input type="color" aria-label={label} value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={e => onChange(e.target.value.toUpperCase())} />
      <input className="input" value={text} aria-label={`${label} hex value`} onChange={e => {
        setText(e.target.value)
        if (/^#[0-9a-f]{6}$/i.test(e.target.value.trim())) onChange(e.target.value.trim().toUpperCase())
      }} />
    </div>
  )
}
