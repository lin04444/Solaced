import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Annotation, HighlightColor } from '../../lib/types'
import type { SelectionInfo } from '../engine'

const COLORS: HighlightColor[] = ['amber', 'sage', 'sky', 'rose']
const COLOR_NAMES: Record<HighlightColor, string> = { amber: 'Amber', sage: 'Sage', sky: 'Sky', rose: 'Rose' }

/** Position a floating element above (or below) a rectangle, kept inside the window. */
function usePlacement(rect: SelectionInfo['rect'], gap = 10) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth, h = el.offsetHeight
    const cx = (rect.left + rect.right) / 2
    let top = rect.top - h - gap
    if (top < 8) top = rect.bottom + gap
    if (top + h > innerHeight - 8) top = Math.max(8, innerHeight - h - 8)
    setPos({ left: Math.max(8, Math.min(innerWidth - w - 8, cx - w / 2)), top })
  }, [rect.left, rect.right, rect.top, rect.bottom, gap])
  return { ref, style: pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 } }
}

interface MenuProps {
  selection: SelectionInfo
  existing?: Annotation
  onClose: () => void
  onCopy: () => void
  onHighlight: (c: HighlightColor) => void
  onNote: () => void
  onBookmark?: () => void
  onRemove?: () => void
}

export function SelectionMenu({ selection, existing, onClose, onCopy, onHighlight, onNote, onBookmark, onRemove }: MenuProps) {
  const { ref, style } = usePlacement(selection.rect)
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [onClose, ref])
  return (
    <div ref={ref} className="selection-menu" style={style} role="toolbar" aria-label={existing ? 'Annotation' : 'Selected text'}
      onMouseDown={e => e.preventDefault()}>
      <div className="swatches">
        {COLORS.map(c => (
          <button key={c} className={`hl-dot hl-${c}`} aria-label={`Highlight ${COLOR_NAMES[c]}`} title={`Highlight — ${COLOR_NAMES[c]}`}
            aria-pressed={existing?.color === c} onClick={() => onHighlight(c)} />
        ))}
      </div>
      <span className="div" />
      <button onClick={onNote}>{existing?.note ? 'Edit note' : 'Note'}</button>
      <button onClick={onCopy}>Copy</button>
      {onBookmark && <button onClick={onBookmark}>Bookmark</button>}
      {onRemove && <button onClick={onRemove} className="danger">Remove</button>}
    </div>
  )
}

export function NoteEditor({ anchor, text, initial, onCancel, onSave }: { anchor: SelectionInfo['rect']; text: string; initial: string; onCancel: () => void; onSave: (note: string) => void }) {
  const [value, setValue] = useState(initial)
  const { ref, style } = usePlacement(anchor, 14)
  return (
    <div ref={ref} className="note-pop" style={style} role="dialog" aria-label="Note"
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Escape') onCancel()
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSave(value)
      }}>
      {text && <blockquote>{text.length > 240 ? text.slice(0, 240) + '…' : text}</blockquote>}
      <textarea className="input" value={value} autoFocus rows={5} placeholder="Write a note…" aria-label="Note text" onChange={e => setValue(e.target.value)} />
      <div className="actions">
        <span className="muted small">Ctrl+Enter to save</span>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" onClick={() => onSave(value)}>Save</button>
      </div>
    </div>
  )
}
