import { useState } from 'react'
import type { ReaderEngine, Relocation } from '../engine'
import { Modal } from '../../ui/controls'
import { clamp } from '../../lib/util'

/** Jump to a percentage, a PDF page, or an abstract location number. */
export function JumpDialog({ engine, rel, isPdf, onClose }: { engine: ReaderEngine; rel: Relocation | null; isPdf: boolean; onClose: () => void }) {
  const total = isPdf ? engine.pageCount ?? rel?.page?.total ?? 0 : rel?.loc?.total ?? 0
  const current = isPdf ? rel?.page?.current ?? 1 : rel?.loc?.current ?? 1
  const [mode, setMode] = useState<'percent' | 'unit'>(total ? 'unit' : 'percent')
  const [value, setValue] = useState(mode === 'unit' ? String(current) : String(Math.round((rel?.fraction ?? 0) * 100)))
  const [err, setErr] = useState('')
  const unit = isPdf ? 'Page' : 'Location'

  const go = async () => {
    const raw = value.trim().replace(',', '.').replace(/%$/, '')
    const n = Number(raw)
    if (!raw || !Number.isFinite(n)) { setErr('Enter a number.'); return }
    if (mode === 'percent' || /%$/.test(value.trim())) {
      await engine.goToFraction(clamp(n / 100, 0, 1))
    } else {
      const v = Math.round(clamp(n, 1, total))
      if (isPdf && engine.goToPage) await engine.goToPage(v)
      else await engine.goToFraction(total > 1 ? (v - 1) / (total - 1) : 0)
    }
    onClose()
  }

  return (
    <Modal title="Go to" onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={go}>Go</button>
    </>}>
      <form onSubmit={e => { e.preventDefault(); go() }} className="jump">
        {total > 0 && (
          <div className="segmented" role="group" aria-label="Jump by" style={{ marginBottom: 12 }}>
            <button type="button" aria-pressed={mode === 'unit'} onClick={() => { setMode('unit'); setValue(String(current)) }}>{unit}</button>
            <button type="button" aria-pressed={mode === 'percent'} onClick={() => { setMode('percent'); setValue(String(Math.round((rel?.fraction ?? 0) * 100))) }}>Percentage</button>
          </div>
        )}
        <label className="field-label" htmlFor="jump-input">{mode === 'unit' ? `${unit} (1–${total})` : 'Percentage (0–100)'}</label>
        <input id="jump-input" className="input" inputMode="decimal" value={value} autoFocus onFocus={e => e.target.select()}
          onChange={e => { setValue(e.target.value); setErr('') }} aria-invalid={!!err} />
        {err && <p className="error-text">{err}</p>}
        {mode === 'unit' && !isPdf && <p className="muted small">Locations are stable positions of about 1,500 characters each.</p>}
      </form>
    </Modal>
  )
}
