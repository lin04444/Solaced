import { useEffect, useMemo, useRef, useState } from 'react'
import { COMMANDS, effectiveKeys, hasHandler, prettyCombo, runCommand } from '../lib/commands'
import { allProfiles, allThemes, navigate, useStore } from '../lib/store'
import { fuzzyScore } from '../lib/util'

interface Entry { id: string; label: string; group: string; keys?: string; run: () => void }

/** Ctrl+Shift+P — fast, keyboard-driven access to everything. */
export function CommandPalette() {
  const open = useStore(s => s.paletteOpen)
  const settings = useStore(s => s.settings)
  const books = useStore(s => s.books)
  const view = useStore(s => s.view)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const close = () => useStore.setState({ paletteOpen: false })

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 0) } }, [open])

  const entries = useMemo<Entry[]>(() => {
    if (!open) return []
    const keys = effectiveKeys(settings.shortcuts)
    const list: Entry[] = []
    for (const c of COMMANDS) {
      if (!c.palette) continue
      if (c.scope === 'reader' && view.name !== 'reader') continue
      if (!hasHandler(c.id)) continue
      const k = keys.get(c.id)?.[0]
      list.push({ id: c.id, label: c.label, group: c.group, keys: k ? prettyCombo(k) : undefined, run: () => runCommand(c.id) })
    }
    if (view.name === 'reader') {
      for (const t of allThemes()) list.push({ id: 'theme:' + t.id, label: `Theme: ${t.name}`, group: 'Theme', run: () => runCommand('theme:' + t.id) })
      for (const p of allProfiles()) list.push({ id: 'profile:' + p.id, label: `Reading profile: ${p.name}`, group: 'Profile', run: () => runCommand('profile:' + p.id) })
    } else {
      list.push({ id: 'go:library', label: 'Go to library', group: 'Application', run: () => navigate({ name: 'library' }) })
    }
    for (const b of books) list.push({ id: 'open:' + b.id, label: `Open “${b.title}”${b.author ? ' — ' + b.author : ''}`, group: 'Book', run: () => navigate({ name: 'reader', bookId: b.id, experience: settings.defaultExperience }) })
    return list
  }, [open, settings, books, view])

  const results = useMemo(() => {
    if (!q.trim()) return entries.filter(e => e.group !== 'Book').slice(0, 60)
    return entries
      .map(e => ({ e, s: fuzzyScore(q, e.label) }))
      .filter(x => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 60)
      .map(x => x.e)
  }, [q, entries])

  if (!open) return null
  const run = (e: Entry | undefined) => { if (!e) return; close(); setTimeout(e.run, 0) }
  return (
    <div className="palette-scrim" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="palette" role="dialog" aria-label="Command palette">
        <input ref={input} value={q} placeholder="Type a command or a book title…" aria-label="Command"
          role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={results[sel] ? `pal-${sel}` : undefined}
          onChange={e => { setQ(e.target.value); setSel(0) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(results.length - 1, s + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(0, s - 1)) }
            else if (e.key === 'Enter') { e.preventDefault(); run(results[sel]) }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
          }} />
        <ul id="palette-list" role="listbox">
          {results.map((e, i) => (
            <li key={e.id} id={`pal-${i}`} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => run(e)}>
              <span>{e.label}</span>
              <span className="g">{e.group}</span>
              {e.keys && <span className="k">{e.keys}</span>}
            </li>
          ))}
        </ul>
        {!results.length && <div className="none">No matching commands.</div>}
      </div>
    </div>
  )
}
