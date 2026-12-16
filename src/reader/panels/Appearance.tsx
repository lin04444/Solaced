import type { Book, ReadingConfig } from '../../lib/types'
import { LAYOUT_PRESETS } from '../../lib/defaults'
import { allProfiles, allThemes, bookOverrides, navigate, profileById, setBookOverrides, updateBook, updateSettings, useStore, toast } from '../../lib/store'
import { allChambers } from '../../grand/chambers'
import type { Experience } from '../../lib/types'
import { contrastRatio } from '../../lib/util'
import { Field, Segmented, Slider, Switch } from '../../ui/controls'
import { FontPicker } from '../../ui/FontPicker'
import { Sheet } from './Toc'

type Patch = Partial<ReadingConfig> & { pdfZoom?: number }

interface Props {
  book: Book
  config: ReadingConfig
  scope: 'book' | 'profile'
  setScope: (s: 'book' | 'profile') => void
  onChange: (p: Patch) => void
  onClose: () => void
  grand: boolean
  chamberName: string
}

export function AppearancePanel({ book, config, scope, setScope, onChange, onClose, grand, chamberName }: Props) {
  useStore(s => s.customThemes)
  useStore(s => s.customProfiles)
  const settings = useStore(s => s.settings)
  const profile = profileById(book.profileId)
  const isPdf = book.format === 'pdf'
  const fixed = isPdf
  const c = config
  const pct = (v: number) => `${Math.round(v * 100)}%`
  const em = (v: number) => `${v.toFixed(2)} em`

  return (
    <Sheet title="Appearance" onClose={onClose} label="Appearance">
      <div className="appearance">
        <section>
          <Field label="Reading profile" htmlFor="ap-profile" hint={book.settings ? 'This book has its own adjustments' : undefined}>
            <select id="ap-profile" className="select" value={book.profileId ?? ''} onChange={e => {
              updateBook(book.id, { profileId: e.target.value || null })
            }}>
              <option value="">Default ({profileById(null).name})</option>
              {allProfiles().map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Changes apply to">
            <Segmented value={scope} onChange={setScope} label="Changes apply to" options={[
              { value: 'book', label: 'This book', title: 'Keep changes with this book only' },
              { value: 'profile', label: `Profile “${profile.name}”`, title: 'Change the profile for every book that uses it' },
            ]} />
          </Field>
          {book.settings && (
            <button className="link-btn" onClick={() => { updateBook(book.id, { settings: null }); toast('This book now follows its profile again.') }}>
              Reset this book to the profile
            </button>
          )}
        </section>

        {grand ? (
          <section>
            <h3>The Grand Library</h3>
            <p className="muted small">Typography, layout and colour are set by the chamber <b>{chamberName}</b>. Your Standard Mode settings are kept unchanged.</p>
            <button className="btn" onClick={() => navigate({ name: 'cabinet' })}>Open the Chamber Cabinet</button>
          </section>
        ) : (
          <section>
            <h3>Theme</h3>
            <div className="theme-swatches" role="radiogroup" aria-label="Theme">
              {allThemes().map(t => (
                <button key={t.id} role="radio" aria-checked={c.themeId === t.id} className="theme-swatch" onClick={() => onChange({ themeId: t.id })}
                  title={`${t.name} — contrast ${contrastRatio(t.bg, t.fg).toFixed(1)}:1`} style={{ background: t.bg, color: t.fg }}>
                  <span className="aa">Aa</span><span className="nm">{t.name}</span>
                </button>
              ))}
            </div>
            <button className="link-btn" onClick={() => navigate({ name: 'settings', section: 'reading' })}>Create or edit themes…</button>
          </section>
        )}

        {isPdf && (
          <section>
            <h3>PDF</h3>
            <Field label="Fit">
              <Segmented value={settings.pdfFit} onChange={v => updateSettings({ pdfFit: v })} label="Fit" options={[{ value: 'width', label: 'Width' }, { value: 'page', label: 'Page' }]} />
            </Field>
            <Field label="Zoom">
              <Slider label="Zoom" value={(c as Patch).pdfZoom ?? 1} min={0.5} max={3} step={0.1} format={pct} onChange={v => onChange({ pdfZoom: v })} />
            </Field>
            <Field label="Dark transformation" hint="Inverts page colours — images will look different">
              <Switch checked={settings.pdfDarken} onChange={v => updateSettings({ pdfDarken: v })} label="Dark transformation" />
            </Field>
            <Field label="Flow">
              <Segmented value={c.flow} onChange={v => onChange({ flow: v })} label="Flow" options={[{ value: 'scrolled', label: 'Continuous' }, { value: 'paginated', label: 'Page by page' }]} />
            </Field>
          </section>
        )}

        {!fixed && !grand && (
          <>
            <section>
              <h3>Type</h3>
              <Field label="Font" htmlFor="ap-font">
                <FontPicker id="ap-font" value={c.fontFamily} onChange={f => onChange({ fontFamily: f })} label="Font" allowPublisher />
              </Field>
              <Field label="Size"><Slider label="Size" value={c.fontSize} min={10} max={48} step={1} format={v => `${v}px`} onChange={v => onChange({ fontSize: v })} /></Field>
              <Field label="Weight"><Slider label="Weight" value={c.fontWeight} min={300} max={700} step={10} onChange={v => onChange({ fontWeight: v })} /></Field>
              <Field label="Line height"><Slider label="Line height" value={c.lineHeight} min={1} max={2.4} step={0.05} format={v => v.toFixed(2)} onChange={v => onChange({ lineHeight: v })} /></Field>
              <Field label="Letter spacing"><Slider label="Letter spacing" value={c.letterSpacing} min={-0.05} max={0.2} step={0.005} format={em} onChange={v => onChange({ letterSpacing: v })} /></Field>
              <Field label="Word spacing"><Slider label="Word spacing" value={c.wordSpacing} min={-0.1} max={0.5} step={0.01} format={em} onChange={v => onChange({ wordSpacing: v })} /></Field>
              <Field label="Paragraph spacing"><Slider label="Paragraph spacing" value={c.paragraphSpacing} min={0} max={2} step={0.1} format={em} onChange={v => onChange({ paragraphSpacing: v })} /></Field>
              <Field label="First-line indent"><Slider label="First-line indent" value={c.indent} min={0} max={4} step={0.1} format={em} onChange={v => onChange({ indent: v })} /></Field>
              <Field label="Alignment">
                <Segmented value={c.align} onChange={v => onChange({ align: v })} label="Alignment" options={[{ value: 'start', label: 'Left' }, { value: 'justify', label: 'Justified' }]} />
              </Field>
              <Field label="Hyphenation"><Switch checked={c.hyphenate} onChange={v => onChange({ hyphenate: v })} label="Hyphenation" /></Field>
              <Field label="Ligatures"><Switch checked={c.ligatures} onChange={v => onChange({ ligatures: v })} label="Ligatures" /></Field>
              <Field label="Publisher styles" hint="Keep the book’s own fonts and spacing where possible"><Switch checked={c.publisherStyles} onChange={v => onChange({ publisherStyles: v })} label="Publisher styles" /></Field>
            </section>
            <section>
              <h3>Layout</h3>
              <Field label="Preset">
                <Segmented value={c.layout} label="Layout preset" onChange={v => onChange(v === 'custom' ? { layout: v } : { layout: v, ...LAYOUT_PRESETS[v] })} options={[
                  { value: 'focus', label: 'Focus' }, { value: 'standard', label: 'Standard' }, { value: 'wide', label: 'Wide' }, { value: 'spread', label: 'Spread' }, { value: 'custom', label: 'Custom' },
                ]} />
              </Field>
              <Field label="Flow">
                <Segmented value={c.flow} onChange={v => onChange({ flow: v })} label="Flow" options={[{ value: 'paginated', label: 'Paginated' }, { value: 'scrolled', label: 'Continuous' }]} />
              </Field>
              <Field label="Text width"><Slider label="Text width" value={c.maxWidth} min={360} max={1400} step={10} format={v => `${v}px`} onChange={v => onChange({ maxWidth: v, layout: 'custom' })} /></Field>
              <Field label="Side margins"><Slider label="Side margins" value={c.marginX} min={0} max={20} step={1} format={v => `${v}%`} onChange={v => onChange({ marginX: v, layout: 'custom' })} /></Field>
              <Field label="Top and bottom margins"><Slider label="Top and bottom margins" value={c.marginY} min={0} max={200} step={4} format={v => `${v}px`} onChange={v => onChange({ marginY: v, layout: 'custom' })} /></Field>
              <Field label="Columns">
                <Segmented value={c.columns} onChange={v => onChange({ columns: v, layout: 'custom' })} label="Columns" options={[{ value: 1, label: 'One' }, { value: 2, label: 'Two' }]} />
              </Field>
              {c.columns === 2 && <Field label="Column gap"><Slider label="Column gap" value={c.columnGap} min={2} max={20} step={1} format={v => `${v}%`} onChange={v => onChange({ columnGap: v })} /></Field>}
              <Field label="Text position">
                <Segmented value={c.position} onChange={v => onChange({ position: v })} label="Text position" options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
              </Field>
              <Field label="Space before chapters"><Slider label="Space before chapters" value={c.chapterSpacing} min={0} max={10} step={0.5} format={em} onChange={v => onChange({ chapterSpacing: v })} /></Field>
              <Field label="Image size"><Slider label="Image size" value={c.imageScale} min={30} max={100} step={5} format={v => `${v}%`} onChange={v => onChange({ imageScale: v })} /></Field>
            </section>
          </>
        )}

        <section>
          <h3>Controls</h3>
          <Field label="Reveal navigation at the top edge"><Switch checked={c.topEdge} onChange={v => onChange({ topEdge: v })} label="Top edge" /></Field>
          <Field label="Reveal progress at the bottom edge"><Switch checked={c.bottomEdge} onChange={v => onChange({ bottomEdge: v })} label="Bottom edge" /></Field>
          <Field label="Mouse reveals controls" hint="Off: only the keyboard (Ctrl+Shift+H) shows them"><Switch checked={c.mouseTriggers} onChange={v => onChange({ mouseTriggers: v })} label="Mouse triggers" /></Field>
          <Field label="Hide controls after"><Slider label="Hide controls after" value={c.autoHideMs} min={600} max={8000} step={200} format={v => `${(v / 1000).toFixed(1)} s`} onChange={v => onChange({ autoHideMs: v })} /></Field>
          <Field label="Hide cursor in Pure Mode"><Switch checked={c.pureHideCursor} onChange={v => onChange({ pureHideCursor: v })} label="Hide cursor" /></Field>
          <Field label="Hide cursor after"><Slider label="Hide cursor after" value={c.cursorHideMs} min={500} max={10000} step={250} format={v => `${(v / 1000).toFixed(1)} s`} onChange={v => onChange({ cursorHideMs: v })} /></Field>
          <Field label="Open in Pure Mode"><Switch checked={c.pureByDefault} onChange={v => onChange({ pureByDefault: v })} label="Open in Pure Mode" /></Field>
        </section>

        <BookAtmosphere book={book} />
      </div>
    </Sheet>
  )
}

/** Settings that belong to this book alone, whatever the scope above. */
function BookAtmosphere({ book }: { book: Book }) {
  useStore(s => s.kv.chambers)
  const o = bookOverrides(book)
  const active = useStore(s => s.settings.grand.activeChamberId)
  const chambers = allChambers()
  return (
    <section>
      <h3>This book’s atmosphere</h3>
      <Field label="Opens in" htmlFor="ap-openin">
        <select id="ap-openin" className="select" value={o.openIn ?? ''} onChange={e => setBookOverrides(book, { openIn: (e.target.value || null) as Experience | null })}>
          <option value="">As usual</option>
          <option value="standard">Standard Mode</option>
          <option value="pure">Pure Mode</option>
          <option value="grand">The Grand Library</option>
        </select>
      </Field>
      <Field label="Chamber" htmlFor="ap-chamber" hint="Used when this book is read in The Grand Library.">
        <select id="ap-chamber" className="select" value={o.chamberId ?? ''} onChange={e => setBookOverrides(book, { chamberId: e.target.value || null })}>
          <option value="">The active chamber ({chambers.find(x => x.id === active)?.name ?? '—'})</option>
          {chambers.map(ch => <option key={ch.id} value={ch.id}>{ch.name}</option>)}
        </select>
      </Field>
    </section>
  )
}
