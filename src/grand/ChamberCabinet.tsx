// The Chamber Cabinet: arrange, adjust, create, import and export Reading Chambers,
// with a live preview of the page in its room.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Book } from '../lib/types'
import { backend } from '../lib/backend'
import { fontStack } from '../lib/defaults'
import { navigate, reportError, toast, updateSettings, useStore } from '../lib/store'
import { debounce, uid } from '../lib/util'
import { openJsonFile, saveTextAs } from '../lib/files'
import { ColorInput, Field, Segmented, Slider, Switch } from '../ui/controls'
import { FontPicker } from '../ui/FontPicker'
import { IconBack } from '../ui/icons'
import {
  BUILTIN_CHAMBERS, CHAMBER_FORMAT, CHAMBER_VERSION, allChambers, normaliseChamber, removeChamberOverride, saveChamber,
  type BackgroundKind, type Chamber, type FrameStyle, type InitialStyle, type LightingMode, type OrnamentCollection,
} from './chambers'
import { GrandStage, grandInset, grandTypography } from './GrandStage'
import { OrchestraControls } from './audio/OrchestraPanel'
import { AMBIENTS } from './audio/ambient'

const SAMPLE_BOOK = { id: 'preview', title: 'A Sentimental Journey', author: '', format: 'epub' } as unknown as Book
const SAMPLE_REL = { location: '', locationEnd: '', loc: { current: 42, total: 900 }, fraction: 0.31, chapter: 'Chapter the Third', chapterHref: '', page: { current: 3, total: 12 }, minutesLeft: null, snippet: '' }

const COLLECTIONS: { value: OrnamentCollection; label: string }[] = [
  { value: 'versailles', label: 'Versailles — acanthus scrolls' }, { value: 'imperial', label: 'Imperial — meander & laurel' },
  { value: 'venetian', label: 'Venetian — quatrefoil & arabesque' }, { value: 'nocturne', label: 'Nocturne — hairlines & stars' },
  { value: 'enlightenment', label: 'Enlightenment — fine geometry' }, { value: 'sacred', label: 'Sacred — stepped frames & rays' },
  { value: 'royal', label: 'Royal — interlaced guilloché' },
]
const INTENSITY = ['Minimal', 'Refined', 'Classical', 'Grand', 'Palace']
const TABS = ['Room', 'Page', 'Type', 'Ornament', 'Light', 'Sound'] as const

function Preview({ c }: { c: Chamber }) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 900, h: 560 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const g = grandTypography(c)
  const inset = grandInset(c, size)
  const t = c.typography
  const scale = Math.min(1, size.w / 1280)
  return (
    <div ref={ref} className="cab-preview" style={{ background: c.palette.surround }} aria-label={`Preview of ${c.name}`}>
      <GrandStage chamber={c} size={size} book={SAMPLE_BOOK} rel={SAMPLE_REL} lowResource={useStore.getState().settings.grand.lowResource} />
      <div className="cab-text" data-initial={t.initial} style={{
        position: 'absolute', inset, zIndex: 1, padding: `${Math.max(36, c.surface.padding * 0.62) * scale}px 0`, overflow: 'hidden',
        color: c.palette.text, fontFamily: fontStack(t.body), fontSize: Math.max(12, t.fontSize * scale * 0.92), lineHeight: t.lineHeight,
        letterSpacing: `${t.letterSpacing}em`, textAlign: t.align === 'justify' ? 'justify' : 'left', hyphens: 'auto',
        ['--accent' as string]: c.palette.accent, ['--initial-size' as string]: t.initialSize, ['--heading' as string]: fontStack(t.heading),
      }} lang="en">
        {t.chapterOpenings ? (
          <div className="cab-opening">
            <div className="cab-num">Chapter III</div>
            <h2 style={{ fontSize: `${1.5 * t.headingScale}em` }}>The Remise Door</h2>
          </div>
        ) : <h2 style={{ fontFamily: fontStack(t.heading), fontSize: `${1.3 * t.headingScale}em`, fontWeight: 400, margin: '0 0 .8em' }}>The Remise Door</h2>}
        <p className="first">When a man can contest the point by argument, he will not lightly yield it; yet there are evenings when the light falls so softly across a room that one forgets there was ever anything to dispute.</p>
        <p>He sat by the window a long while. The street below had gone quiet, the lamps were lit one by one, and the pages of the book he held seemed to turn of their own accord.</p>
        {c.ornament.elements.sceneBreaks && g.sceneBreak ? <div className="cab-break" style={{ backgroundImage: `url("${g.sceneBreak}")` }} /> : <p style={{ textAlign: 'center', color: c.palette.accent }}>* * *</p>}
        <p>There is a kind of attention that asks nothing of the world but that it be still for an hour.</p>
      </div>
    </div>
  )
}

export function ChamberCabinet() {
  const activeId = useStore(s => s.settings.grand.activeChamberId)
  useStore(s => s.kv.chambers)
  const chambers = allChambers()
  const [selId, setSelId] = useState(activeId)
  const stored = chambers.find(c => c.id === selId) ?? chambers[0]
  const [draft, setDraft] = useState<Chamber>(stored)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Room')
  useEffect(() => { setDraft(stored) }, [selId]) // eslint-disable-line react-hooks/exhaustive-deps

  const persist = useMemo(() => debounce((c: Chamber) => saveChamber(c), 350), [])
  useEffect(() => () => persist.cancel(), [persist])
  const change = (c: Chamber) => { setDraft(c); persist(c) }
  const set = <K extends keyof Chamber>(k: K, patch: Partial<Chamber[K]>) => change({ ...draft, [k]: { ...(draft[k] as object), ...patch } } as Chamber)

  const builtin = BUILTIN_CHAMBERS.find(b => b.id === draft.id)
  const overridden = !!builtin && ((useStore.getState().kv.chambers as Chamber[] | undefined) ?? []).some(c => c.id === draft.id)
  const c = draft

  const duplicate = () => {
    const copy: Chamber = { ...structuredClone(c), id: uid(), name: `${c.name} (copy)`, numeral: '✦', builtin: false }
    saveChamber(copy); setSelId(copy.id); toast('Chamber duplicated')
  }
  const reset = async () => {
    if (!await backend.confirm(`Restore ${c.name} to its original arrangement?`, { title: 'Reset chamber', okLabel: 'Reset' })) return
    persist.cancel(); await removeChamberOverride(c.id); setDraft(builtin!)
  }
  const remove = async () => {
    if (!await backend.confirm(`Delete the chamber “${c.name}”? This cannot be undone.`, { title: 'Delete chamber', okLabel: 'Delete', kind: 'warning' })) return
    persist.cancel(); await removeChamberOverride(c.id)
    if (activeId === c.id) updateSettings({ grand: { ...useStore.getState().settings.grand, activeChamberId: 'versailles' } })
    setSelId('versailles')
  }
  const exportChamber = async () => {
    const { builtin: _b, ...rest } = c
    try { if (await saveTextAs(`${c.name} — Solaced chamber`, 'json', JSON.stringify({ format: CHAMBER_FORMAT, version: CHAMBER_VERSION, chamber: { ...rest, background: { ...rest.background, imagePath: null }, audio: { ...rest.audio, playlistId: null } } }, null, 2))) toast('Chamber exported') } catch (e) { reportError(e, 'Export failed') }
  }
  const importChamber = async () => {
    try {
      const raw = await openJsonFile('Import a chamber') as { format?: string; version?: number; chamber?: unknown } | null
      if (!raw) return
      if (raw.format !== CHAMBER_FORMAT) throw new Error('This file does not describe a Solaced chamber.')
      if ((raw.version ?? 0) > CHAMBER_VERSION) throw new Error('This chamber was made by a newer version of Solaced.')
      const ch = normaliseChamber(raw.chamber)
      ch.id = uid()
      await saveChamber(ch); setSelId(ch.id); toast(`Imported “${ch.name}”`)
    } catch (e) { reportError(e, 'Import failed') }
  }
  const chooseImage = async () => {
    try {
      const paths = await backend.pickFiles({ multiple: false, title: 'Choose a background image', filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (!paths?.length) return
      const stored = await backend.importBackground(paths[0])
      set('background', { kind: 'image', imagePath: stored })
    } catch (e) { reportError(e, 'The image could not be used') }
  }

  return (
    <div className="cabinet">
      <div className="page-bar">
        <button className="back" onClick={() => { persist.flush(); const p = useStore.getState().previousView; navigate(p && p.name !== 'cabinet' ? p : { name: 'library' }) }}><IconBack />Back</button>
        <h1 className="cab-title">The Chamber Cabinet</h1>
        <span className="spacer" />
        <button className="btn" onClick={importChamber}>Import…</button>
        <button className="btn" onClick={exportChamber}>Export…</button>
      </div>
      <div className="cab-body">
        <nav className="cab-list" aria-label="Chambers">
          {chambers.map(ch => (
            <button key={ch.id} className="cab-item" aria-current={ch.id === selId ? 'true' : undefined} onClick={() => { persist.flush(); setSelId(ch.id) }}>
              <span className="swatch" style={{ background: `linear-gradient(135deg, ${ch.palette.surround} 50%, ${ch.palette.surface} 50%)`, boxShadow: `inset 0 0 0 1px ${ch.palette.accent}` }} />
              <span className="nm"><span className="numeral">{ch.numeral}</span> {ch.name}</span>
              {ch.id === activeId && <span className="badge">In use</span>}
            </button>
          ))}
          <button className="btn" style={{ marginTop: 12 }} onClick={duplicate}>New chamber from this one</button>
        </nav>

        <section className="cab-main">
          <Preview c={c} />
          <div className="cab-actions">
            {c.id === activeId ? <span className="muted small">This chamber is in use.</span> : <button className="btn primary" onClick={() => updateSettings({ grand: { ...useStore.getState().settings.grand, activeChamberId: c.id } })}>Use this chamber</button>}
            <button className="btn" onClick={duplicate}>Duplicate</button>
            {builtin && overridden && <button className="btn" onClick={reset}>Reset to original</button>}
            {!builtin && <button className="btn danger-text" onClick={remove}>Delete</button>}
          </div>
          <p className="cab-desc">{c.description}</p>
        </section>

        <aside className="cab-panel">
          <div className="tabs" role="tablist">
            {TABS.map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
          </div>
          <div className="cab-fields">
            {tab === 'Room' && <>
              <Field label="Name"><input className="input" value={c.name} onChange={e => change({ ...c, name: e.target.value })} aria-label="Chamber name" /></Field>
              <Field label="Numeral"><input className="input" value={c.numeral} maxLength={6} onChange={e => change({ ...c, numeral: e.target.value })} aria-label="Numeral" style={{ width: 80 }} /></Field>
              <Field label="Description"><textarea className="textarea" rows={3} value={c.description} onChange={e => change({ ...c, description: e.target.value })} aria-label="Description" /></Field>
              <h3>Palette</h3>
              {([['surround', 'Room'], ['surroundDeep', 'Room shadow'], ['surface', 'Page'], ['text', 'Text'], ['accent', 'Gilding'], ['muted', 'Marginalia']] as const).map(([k, label]) => (
                <Field key={k} label={label}><ColorInput value={c.palette[k]} onChange={v => set('palette', { [k]: v })} label={label} /></Field>
              ))}
              <h3>Background</h3>
              <Field label="Kind">
                <select className="select" value={c.background.kind} onChange={e => set('background', { kind: e.target.value as BackgroundKind })} aria-label="Background kind">
                  {([['solid', 'Solid colour'], ['marble', 'Marble'], ['velvet', 'Velvet'], ['damask', 'Damask'], ['engraving', 'Engraved arch'], ['architecture', 'Colonnade'], ['image', 'Your own image']] as const).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              {c.background.kind === 'image' && <Field label="Image"><button className="btn" onClick={chooseImage}>{c.background.imagePath ? 'Change image…' : 'Choose image…'}</button></Field>}
              <Field label="Opacity"><Slider label="Opacity" value={c.background.opacity} min={0} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('background', { opacity: v })} /></Field>
              <Field label="Brightness"><Slider label="Brightness" value={c.background.brightness} min={0.4} max={1.6} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('background', { brightness: v })} /></Field>
              <Field label="Saturation"><Slider label="Saturation" value={c.background.saturation} min={0} max={2} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('background', { saturation: v })} /></Field>
              <Field label="Contrast"><Slider label="Contrast" value={c.background.contrast} min={0.5} max={1.5} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('background', { contrast: v })} /></Field>
              <Field label="Blur"><Slider label="Blur" value={c.background.blur} min={0} max={20} step={1} format={v => `${v}px`} onChange={v => set('background', { blur: v })} /></Field>
              <Field label="Vignette"><Slider label="Vignette" value={c.background.vignette} min={0} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('background', { vignette: v })} /></Field>
              <Field label="Scale"><Slider label="Scale" value={c.background.scale} min={1} max={3} step={0.1} format={v => `${v.toFixed(1)}×`} onChange={v => set('background', { scale: v })} /></Field>
              <Field label="Position"><Segmented value={c.background.position} onChange={v => set('background', { position: v })} label="Position" options={[{ value: 'top', label: 'Top' }, { value: 'center', label: 'Centre' }, { value: 'bottom', label: 'Bottom' }]} /></Field>
            </>}
            {tab === 'Page' && <>
              <Field label="Text width"><Slider label="Text width" value={c.surface.width} min={420} max={900} step={10} format={v => `${v}px`} onChange={v => set('surface', { width: v })} /></Field>
              <Field label="Margins"><Slider label="Page margins" value={c.surface.padding} min={24} max={140} step={2} format={v => `${v}px`} onChange={v => set('surface', { padding: v })} /></Field>
              <Field label="Distance from edge"><Slider label="Distance from window edge" value={c.surface.inset} min={0} max={90} step={2} format={v => `${v}px`} onChange={v => set('surface', { inset: v })} /></Field>
              <Field label="Shadow"><Slider label="Shadow" value={c.surface.shadow} min={0} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('surface', { shadow: v })} /></Field>
              <Field label="Frame">
                <select className="select" value={c.surface.frame} onChange={e => set('surface', { frame: e.target.value as FrameStyle })} aria-label="Frame">
                  {([['none', 'None'], ['hairline', 'Hairline'], ['double', 'Double rule'], ['gilded', 'Gilded'], ['architectural', 'Architectural']] as const).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Flow"><Segmented value={c.layout.flow} onChange={v => set('layout', { flow: v })} label="Flow" options={[{ value: 'inherit', label: 'As profile' }, { value: 'paginated', label: 'Pages' }, { value: 'scrolled', label: 'Continuous' }]} /></Field>
              <Field label="Columns"><Segmented value={c.layout.columns} onChange={v => set('layout', { columns: v })} label="Columns" options={[{ value: 0, label: 'One' }, { value: 2, label: 'Two (spread)' }]} /></Field>
              <h3>Marginalia</h3>
              <Field label="Running title"><Segmented value={c.marginalia.runningTitle} onChange={v => set('marginalia', { runningTitle: v })} label="Running title" options={[{ value: 'none', label: 'None' }, { value: 'book', label: 'Book' }, { value: 'chapter', label: 'Chapter' }]} /></Field>
              <Field label="Folio"><Segmented value={c.marginalia.folio} onChange={v => set('marginalia', { folio: v })} label="Folio" options={[{ value: 'none', label: 'None' }, { value: 'bottom', label: 'Foot' }, { value: 'top', label: 'Head' }]} /></Field>
              <Field label="Folio style"><Segmented value={c.marginalia.folioStyle} onChange={v => set('marginalia', { folioStyle: v })} label="Folio style" options={[{ value: 'arabic', label: '12' }, { value: 'roman', label: 'xii' }, { value: 'ornamented', label: '❦ 12 ❦' }]} /></Field>
              <Field label="Chapter at the foot"><Switch checked={c.marginalia.chapterIndicator} onChange={v => set('marginalia', { chapterIndicator: v })} label="Chapter indicator" /></Field>
              <Field label="Progress rule"><Switch checked={c.marginalia.progress} onChange={v => set('marginalia', { progress: v })} label="Progress rule" /></Field>
              <p className="help">The folio shows the book’s stable location number (or the page, for PDFs).</p>
            </>}
            {tab === 'Type' && <>
              <Field label="Text face"><FontPicker value={c.typography.body} onChange={f => set('typography', { body: f })} label="Text face" /></Field>
              <Field label="Display face" hint="Headings and chapter openings"><FontPicker value={c.typography.heading} onChange={f => set('typography', { heading: f })} label="Display face" displayOnly /></Field>
              <Field label="Size"><Slider label="Size" value={c.typography.fontSize} min={14} max={32} step={1} format={v => `${v}px`} onChange={v => set('typography', { fontSize: v })} /></Field>
              <Field label="Heading scale"><Slider label="Heading scale" value={c.typography.headingScale} min={0.6} max={1.6} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('typography', { headingScale: v })} /></Field>
              <Field label="Line height"><Slider label="Line height" value={c.typography.lineHeight} min={1.2} max={2.2} step={0.02} format={v => v.toFixed(2)} onChange={v => set('typography', { lineHeight: v })} /></Field>
              <Field label="Letter spacing"><Slider label="Letter spacing" value={c.typography.letterSpacing} min={-0.03} max={0.1} step={0.005} format={v => `${v.toFixed(3)} em`} onChange={v => set('typography', { letterSpacing: v })} /></Field>
              <Field label="Paragraph spacing"><Slider label="Paragraph spacing" value={c.typography.paragraphSpacing} min={0} max={1.5} step={0.1} format={v => `${v.toFixed(1)} em`} onChange={v => set('typography', { paragraphSpacing: v })} /></Field>
              <Field label="Alignment"><Segmented value={c.typography.align} onChange={v => set('typography', { align: v })} label="Alignment" options={[{ value: 'start', label: 'Left' }, { value: 'justify', label: 'Justified' }]} /></Field>
              <h3>Initials & openings</h3>
              <Field label="Initial letter">
                <select className="select" value={c.typography.initial} onChange={e => set('typography', { initial: e.target.value as InitialStyle })} aria-label="Initial letter">
                  {([['none', 'None'], ['classical', 'Classical serif'], ['engraved', 'Engraved'], ['gold', 'Gold ornamental'], ['minimal', 'Minimal drop cap']] as const).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Initial size"><Slider label="Initial size" value={c.typography.initialSize} min={2} max={5} step={0.1} format={v => `${v.toFixed(1)} lines`} onChange={v => set('typography', { initialSize: v })} /></Field>
              <Field label="Chapter openings" hint="Spacious, centred chapter headings"><Switch checked={c.typography.chapterOpenings} onChange={v => set('typography', { chapterOpenings: v })} label="Chapter openings" /></Field>
              <p className="help">Initials are drawn with CSS: the letter remains part of the text, selectable and searchable.</p>
            </>}
            {tab === 'Ornament' && <>
              <Field label="Collection">
                <select className="select" value={c.ornament.collection} onChange={e => set('ornament', { collection: e.target.value as OrnamentCollection })} aria-label="Ornament collection">
                  {COLLECTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </Field>
              <Field label="Intensity" hint={INTENSITY[c.ornament.intensity]}>
                <Slider label="Ornament intensity" value={c.ornament.intensity} min={0} max={4} step={1} format={v => INTENSITY[v]} onChange={v => set('ornament', { intensity: v as Chamber['ornament']['intensity'] })} />
              </Field>
              <p className="help">Minimal shows only the page. Refined adds a hairline frame and fleurons; Classical adds corners; Grand adds flourishes; Palace adds columns.</p>
              {([['frame', 'Frame'], ['corners', 'Corner ornaments'], ['flourishes', 'Flourishes'], ['architecture', 'Columns'], ['fleurons', 'Fleurons at chapter ends'], ['sceneBreaks', 'Ornamental scene breaks']] as const).map(([k, label]) => (
                <Field key={k} label={label}><Switch checked={c.ornament.elements[k]} onChange={v => set('ornament', { elements: { ...c.ornament.elements, [k]: v } })} label={label} /></Field>
              ))}
            </>}
            {tab === 'Light' && <>
              <Field label="Lighting">
                <select className="select" value={c.lighting.mode} onChange={e => set('lighting', { mode: e.target.value as LightingMode })} aria-label="Lighting">
                  {([['none', 'None'], ['daylight', 'Daylight'], ['golden', 'Golden hour'], ['candle', 'Candlelight'], ['moon', 'Moonlight']] as const).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Intensity"><Slider label="Light intensity" value={c.lighting.intensity} min={0} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('lighting', { intensity: v })} /></Field>
              <Field label="Vignette"><Slider label="Light vignette" value={c.lighting.vignette} min={0} max={1} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => set('lighting', { vignette: v })} /></Field>
              <Field label="Static light" hint="Off: candlelight flickers very gently"><Switch checked={c.lighting.static} onChange={v => set('lighting', { static: v })} label="Static light" /></Field>
              <h3>Transitions</h3>
              <Field label="Ceremonial entrance"><Switch checked={c.transitions.enabled} onChange={v => set('transitions', { enabled: v })} label="Ceremonial entrance" /></Field>
              <Field label="Duration"><Slider label="Transition duration" value={c.transitions.duration} min={200} max={1500} step={50} format={v => `${(v / 1000).toFixed(2)} s`} onChange={v => set('transitions', { duration: v })} /></Field>
            </>}
            {tab === 'Sound' && <>
              <p className="help"><b>Suggested:</b> {c.audio.suggestion || '—'}</p>
              <Field label="Suggestion"><input className="input" value={c.audio.suggestion} onChange={e => set('audio', { suggestion: e.target.value })} aria-label="Sound suggestion" /></Field>
              <h3>Chamber ambience</h3>
              {AMBIENTS.map(a => (
                <Field key={a.id} label={a.name}>
                  <Slider label={`${a.name} level`} value={c.audio.ambient[a.id] ?? 0} min={0} max={1} step={0.05} format={v => v ? `${Math.round(v * 100)}%` : 'Off'}
                    onChange={v => { const amb = { ...c.audio.ambient, [a.id]: v }; if (!v) delete amb[a.id]; set('audio', { ambient: amb }) }} />
                </Field>
              ))}
              <h3>Orchestra</h3>
              <OrchestraControls chamber={c} />
            </>}
          </div>
        </aside>
      </div>
    </div>
  )
}
