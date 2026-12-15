import { deviceNoun } from '../lib/platform'
import { useEffect, useState } from 'react'
import { backend } from '../lib/backend'
import { BUNDLED_FONTS, HISTORICAL_FONTS } from '../lib/defaults'

let systemFonts: Promise<string[]> | null = null
export function useSystemFonts() {
  const [fonts, setFonts] = useState<string[]>([])
  useEffect(() => {
    systemFonts ??= backend.listSystemFonts().catch(() => [])
    let live = true
    systemFonts.then(f => { if (live) setFonts(f) })
    return () => { live = false }
  }, [])
  return fonts
}

/** Font family chooser: bundled faces, historical faces, then installed system fonts. */
export function FontPicker({ value, onChange, label, allowPublisher, id, displayOnly }: { value: string; onChange: (f: string) => void; label: string; allowPublisher?: boolean; id?: string; displayOnly?: boolean }) {
  const sys = useSystemFonts()
  const known = new Set([...BUNDLED_FONTS, ...HISTORICAL_FONTS].map(f => f.family))
  const others = sys.filter(f => !known.has(f))
  const body = displayOnly ? [...HISTORICAL_FONTS, ...BUNDLED_FONTS] : BUNDLED_FONTS
  return (
    <select id={id} className="select" value={value} aria-label={label} onChange={e => onChange(e.target.value)}
      style={{ fontFamily: value ? `"${value}"` : undefined }}>
      {allowPublisher && <option value="">Publisher’s font</option>}
      <optgroup label={displayOnly ? 'Historical & bundled' : 'Bundled'}>
        {body.map(f => <option key={f.family} value={f.family}>{f.family}</option>)}
      </optgroup>
      {!displayOnly && <optgroup label="Historical">
        {HISTORICAL_FONTS.map(f => <option key={f.family} value={f.family}>{f.family}{f.kind === 'display' ? ' (display)' : ''}</option>)}
      </optgroup>}
      {others.length > 0 && <optgroup label={`Installed on this ${deviceNoun}`}>
        {others.map(f => <option key={f} value={f}>{f}</option>)}
      </optgroup>}
      {value && !known.has(value) && !sys.includes(value) && <option value={value}>{value} (not installed)</option>}
    </select>
  )
}
