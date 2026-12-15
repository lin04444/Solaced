import { useEffect, useState } from 'react'
import { COMMANDS, comboFromEvent, effectiveKeys, findConflict, isReservedCombo, normaliseCombo, prettyCombo, setKeyCapture } from '../lib/commands'
import { updateSettings, useStore } from '../lib/store'

/** Keyboard shortcut editor with conflict detection. */
export function ShortcutSettings() {
  const overrides = useStore(s => s.settings.shortcuts)
  const [recording, setRecording] = useState<string | null>(null)
  const [message, setMessage] = useState<{ id: string; text: string } | null>(null)
  const keys = effectiveKeys(overrides)

  useEffect(() => {
    if (!recording) return
    setKeyCapture(e => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return true
      e.preventDefault(); e.stopPropagation()
      if (e.key === 'Escape') { setRecording(null); return true }
      const combo = comboFromEvent(e)
      if (!combo) return true
      const norm = normaliseCombo(combo)
      if (isReservedCombo(norm)) { setMessage({ id: recording, text: `${prettyCombo(norm)} is reserved.` }); return true }
      const conflict = findConflict(overrides, norm, recording)
      if (conflict) {
        const other = COMMANDS.find(c => c.id === conflict)
        setMessage({ id: recording, text: `${prettyCombo(norm)} is already used by “${other?.label ?? conflict}”. Remove it there first.` })
        return true
      }
      const cur = keys.get(recording) ?? []
      if (!cur.includes(norm)) updateSettings({ shortcuts: { ...overrides, [recording]: [...cur, norm] } })
      setMessage(null)
      setRecording(null)
      return true
    })
    return () => setKeyCapture(null)
  }, [recording, overrides, keys])

  const remove = (id: string, combo: string) => updateSettings({ shortcuts: { ...overrides, [id]: (keys.get(id) ?? []).filter(k => k !== combo) } })
  const reset = (id: string) => { const o = { ...overrides }; delete o[id]; updateSettings({ shortcuts: o }) }

  const groups = [...new Set(COMMANDS.map(c => c.group))]
  return (
    <div>
      <div className="row-actions" style={{ marginBottom: 8 }}>
        <button className="btn" onClick={() => updateSettings({ shortcuts: {} })} disabled={!Object.keys(overrides).length}>Restore all defaults</button>
        {recording && <span className="muted small" role="status">Press the new shortcut… (Esc to cancel)</span>}
      </div>
      {groups.map(g => (
        <div key={g}>
          <h3>{g}</h3>
          <table className="shortcut-table">
            <tbody>
              {COMMANDS.filter(c => c.group === g).map(c => (
                <tr key={c.id}>
                  <td>
                    {c.label}
                    {message?.id === c.id && <div className="error-text">{message.text}</div>}
                  </td>
                  <td>
                    <span className="keys">
                      {(keys.get(c.id) ?? []).map(k => (
                        <kbd key={k}>{prettyCombo(k)}{!c.fixed && <button className="kbd-x" aria-label={`Remove ${prettyCombo(k)}`} onClick={() => remove(c.id, k)}>×</button>}</kbd>
                      ))}
                      {!c.fixed && (
                        <button className={`btn small ${recording === c.id ? 'recording' : ''}`} onClick={() => { setMessage(null); setRecording(recording === c.id ? null : c.id) }}>
                          {recording === c.id ? 'Press keys…' : 'Add'}
                        </button>
                      )}
                      {overrides[c.id] && <button className="link-btn" onClick={() => reset(c.id)}>Default</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}
