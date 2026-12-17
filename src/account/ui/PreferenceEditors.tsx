// Preference editors shared by onboarding and Settings → Personalization.
import type { FormatId, GenreId, LengthId, Preferences } from '../types'
import { FORMAT_INFO, GENRE_INFO, LANGUAGE_CHOICES, LENGTH_INFO } from '../../recs/genres'

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])

export function GenrePicker({ value, onChange }: { value: GenreId[]; onChange: (v: GenreId[]) => void }) {
  return (
    <div className="pref-tiles" role="group" aria-label="Genres">
      {GENRE_INFO.map(g => (
        <button key={g.id} type="button" className={`pref-tile kind-${g.kind}`} aria-pressed={value.includes(g.id)} onClick={() => onChange(toggle(value, g.id))}>
          <span>{g.label}</span>
        </button>
      ))}
    </div>
  )
}

export function FormatPicker({ value, onChange }: { value: FormatId[]; onChange: (v: FormatId[]) => void }) {
  return (
    <div className="pref-options" role="group" aria-label="Formats">
      {FORMAT_INFO.map(f => (
        <button key={f.id} type="button" className="pref-option" aria-pressed={value.includes(f.id)} onClick={() => onChange(toggle(value, f.id))}>
          <strong>{f.label}</strong><span>{f.note}</span>
        </button>
      ))}
    </div>
  )
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="pref-row">
      <div className="pref-label">{label}</div>
      <div className="segmented-text" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={value === v} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
      </div>
    </div>
  )
}

function Scale({ label, left, right, value, onChange }: { label: string; left: string; right: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="pref-row">
      <div className="pref-label">{label}</div>
      <div className="pref-scale">
        <span>{left}</span>
        <input type="range" min={0} max={1} step={0.05} value={value} aria-label={`${label}: ${left} to ${right}`} onChange={e => onChange(Number(e.target.value))} />
        <span>{right}</span>
      </div>
    </div>
  )
}

export function PreferenceDetails({ value, onChange }: { value: Preferences; onChange: (p: Preferences) => void }) {
  const set = (patch: Partial<Preferences>) => onChange({ ...value, ...patch })
  return (
    <div className="pref-details">
      <div className="pref-row">
        <div className="pref-label">Languages you read</div>
        <div className="pref-chips" role="group" aria-label="Languages">
          {LANGUAGE_CHOICES.map(l => (
            <button key={l.id} type="button" className="chip" aria-pressed={value.languages.includes(l.id)}
              onClick={() => { const next = toggle(value.languages, l.id); set({ languages: next.length ? next : value.languages }) }}>{l.label}</button>
          ))}
        </div>
      </div>
      <div className="pref-row">
        <div className="pref-label">Lengths</div>
        <div className="pref-chips" role="group" aria-label="Lengths">
          {LENGTH_INFO.map(l => (
            <button key={l.id} type="button" className="chip" aria-pressed={value.lengths.includes(l.id)} onClick={() => set({ lengths: toggle(value.lengths, l.id as LengthId) })}>
              {l.label} <small>{l.pages[1] > 10_000 ? `${l.pages[0]}+ pages` : `${l.pages[0]}–${l.pages[1]} pages`}</small>
            </button>
          ))}
        </div>
      </div>
      <Choice label="Series" value={value.seriesStatus} options={[['any', 'Either'], ['ongoing', 'Ongoing'], ['completed', 'Completed']]} onChange={v => set({ seriesStatus: v })} />
      <Choice label="Era" value={value.era} options={[['both', 'Both'], ['modern', 'Modern'], ['classic', 'Classic']]} onChange={v => set({ era: v })} />
      <Scale label="Familiar or experimental" left="Familiar" right="Experimental" value={value.adventurousness} onChange={v => set({ adventurousness: v })} />
      <Scale label="Popular or lesser known" left="Popular" right="Lesser known" value={value.obscurity} onChange={v => set({ obscurity: v })} />
    </div>
  )
}
