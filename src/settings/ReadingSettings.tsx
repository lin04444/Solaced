import { useState } from 'react'
import type { Profile, ReadingConfig, Theme } from '../lib/types'
import { BUILTIN_PROFILES, BUILTIN_THEMES, DEFAULT_CONFIG, HIGHLIGHTS_DARK, HIGHLIGHTS_LIGHT, fontStack } from '../lib/defaults'
import { allProfiles, allThemes, deleteProfile, deleteTheme, profileById, reportError, saveProfile, saveTheme, toast, updateSettings, useStore } from '../lib/store'
import { contrastLabel, contrastRatio, isDark, isHex, mix, uid } from '../lib/util'
import { openJsonFile, saveTextAs } from '../lib/files'
import { ColorInput, Field, Modal, Segmented, Slider, Switch } from '../ui/controls'
import { FontPicker } from '../ui/FontPicker'

const SAMPLE = 'It was a quiet evening, and the lamp threw a small circle of light across the page. She turned it slowly, the way one opens a door to a familiar room.'

export function ReadingPreview({ config, theme }: { config: ReadingConfig; theme: Theme }) {
  return (
    <div className="preview-box" style={{ background: theme.bg, color: theme.fg }} aria-label="Preview">
      <div style={{
        fontFamily: fontStack(config.fontFamily) || undefined, fontSize: config.fontSize, fontWeight: config.fontWeight,
        lineHeight: config.lineHeight, letterSpacing: `${config.letterSpacing}em`, wordSpacing: `${config.wordSpacing}em`,
        textAlign: config.align === 'justify' ? 'justify' : 'left', hyphens: config.hyphenate ? 'auto' : 'manual',
        maxWidth: Math.min(config.maxWidth, 620), margin: '0 auto',
      }} lang="en">
        <p style={{ margin: 0, textIndent: `${config.indent}em` }}>{SAMPLE}</p>
        <p style={{ margin: `${config.paragraphSpacing}em 0 0`, textIndent: `${config.indent}em` }}>
          A <span style={{ background: theme.highlights.amber }}>highlighted passage</span> and a <a style={{ color: theme.link }}>link</a>.
        </p>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- themes
function ThemeEditor({ theme, onClose }: { theme: Theme; onClose: () => void }) {
  const [t, setT] = useState(theme)
  const ratio = contrastRatio(t.bg, t.fg)
  const ok = isHex(t.bg) && isHex(t.fg) && isHex(t.link) && isHex(t.selection) && t.name.trim()
  const autoHighlights = () => {
    const base = isDark(t.bg) ? HIGHLIGHTS_DARK : HIGHLIGHTS_LIGHT
    setT({ ...t, highlights: { amber: mix(t.bg, base.amber, 0.85), sage: mix(t.bg, base.sage, 0.85), sky: mix(t.bg, base.sky, 0.85), rose: mix(t.bg, base.rose, 0.85) } })
  }
  return (
    <Modal title={theme.builtin ? `Adjust ${theme.name}` : theme.name ? 'Edit theme' : 'New theme'} onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!ok} onClick={() => { saveTheme({ ...t, name: t.name.trim() }); onClose() }}>Save</button>
    </>}>
      <Field label="Name" htmlFor="th-name"><input id="th-name" className="input" value={t.name} onChange={e => setT({ ...t, name: e.target.value })} disabled={theme.builtin} /></Field>
      <Field label="Background"><ColorInput value={t.bg} onChange={v => setT({ ...t, bg: v })} label="Background" /></Field>
      <Field label="Text"><ColorInput value={t.fg} onChange={v => setT({ ...t, fg: v })} label="Text" /></Field>
      <Field label="Links"><ColorInput value={t.link} onChange={v => setT({ ...t, link: v })} label="Links" /></Field>
      <Field label="Selection"><ColorInput value={t.selection} onChange={v => setT({ ...t, selection: v })} label="Selection" /></Field>
      {(['amber', 'sage', 'sky', 'rose'] as const).map(k => (
        <Field key={k} label={`Highlight — ${k}`}><ColorInput value={t.highlights[k]} onChange={v => setT({ ...t, highlights: { ...t.highlights, [k]: v } })} label={`Highlight ${k}`} /></Field>
      ))}
      <p className="contrast" aria-live="polite">Contrast {ratio.toFixed(2)}:1 — {contrastLabel(ratio)}</p>
      <button className="link-btn" onClick={autoHighlights}>Derive highlight colours from the background</button>
      <div className="preview-box" style={{ background: t.bg, color: t.fg, padding: 16 }}>
        <span style={{ fontFamily: 'var(--font-serif)' }}>The quick brown fox — <span style={{ background: t.highlights.amber }}>highlight</span> <span style={{ background: t.selection }}>selection</span> <a style={{ color: t.link }}>link</a></span>
      </div>
    </Modal>
  )
}

function ThemesSection() {
  const custom = useStore(s => s.customThemes)
  const [editing, setEditing] = useState<Theme | null>(null)
  const exportThemes = async () => {
    try { if (await saveTextAs('Solaced themes', 'json', JSON.stringify({ format: 'solaced-themes', version: 1, themes: custom }, null, 2))) toast('Themes exported') } catch (e) { reportError(e, 'Export failed') }
  }
  const importThemes = async () => {
    try {
      const data = await openJsonFile('Import themes') as { format?: string; themes?: Theme[] } | null
      if (!data) return
      if (data.format !== 'solaced-themes' || !Array.isArray(data.themes)) throw new Error('This file does not contain Solaced themes.')
      let n = 0
      for (const raw of data.themes) {
        if (!raw || typeof raw.name !== 'string' || !isHex(raw.bg ?? '') || !isHex(raw.fg ?? '')) continue
        const base = isDark(raw.bg) ? HIGHLIGHTS_DARK : HIGHLIGHTS_LIGHT
        const t: Theme = {
          id: BUILTIN_THEMES.some(b => b.id === raw.id) || allThemes().some(x => x.id === raw.id && !x.builtin) ? uid() : String(raw.id || uid()),
          name: raw.name.slice(0, 60), builtin: false, bg: raw.bg, fg: raw.fg,
          link: isHex(raw.link ?? '') ? raw.link : raw.fg, selection: isHex(raw.selection ?? '') ? raw.selection : mix(raw.bg, raw.fg, 0.2),
          highlights: { ...base, ...(raw.highlights ?? {}) },
        }
        await saveTheme(t); n++
      }
      toast(n ? `${n} ${n === 1 ? 'theme' : 'themes'} imported` : 'No valid themes were found in the file.')
    } catch (e) { reportError(e, 'Import failed') }
  }
  return (
    <>
      <h3>Themes</h3>
      <div className="theme-list">
        {allThemes().map(t => {
          const r = contrastRatio(t.bg, t.fg)
          const overridden = t.builtin && custom.some(c => c.id === t.id)
          return (
            <div key={t.id} className="theme-card" role="group" aria-label={t.name}>
              <div className="sample" style={{ background: t.bg, color: t.fg }}>Aa — {SAMPLE.slice(0, 60)}…</div>
              <div className="name">
                <span>{t.name}</span>
                <span className="contrast" title={contrastLabel(r)}>{r.toFixed(1)}:1</span>
              </div>
              <div className="name" style={{ gap: 8, justifyContent: 'flex-start' }}>
                <button className="link-btn" onClick={() => setEditing(t)}>Edit</button>
                <button className="link-btn" onClick={() => setEditing({ ...t, id: uid(), name: `${t.name} copy`, builtin: false })}>Duplicate</button>
                {overridden && <button className="link-btn" onClick={() => deleteTheme(t.id)}>Reset</button>}
                {!t.builtin && <button className="link-btn danger" onClick={() => deleteTheme(t.id)}>Delete</button>}
              </div>
            </div>
          )
        })}
      </div>
      <div className="row-actions">
        <button className="btn" onClick={() => setEditing({ id: uid(), name: '', builtin: false, bg: '#FAF8F2', fg: '#1E1E1E', link: '#1E1E1E', selection: '#E3DCC9', highlights: { ...HIGHLIGHTS_LIGHT } })}>New theme</button>
        <button className="btn" onClick={importThemes}>Import…</button>
        <button className="btn" onClick={exportThemes} disabled={!custom.length}>Export…</button>
      </div>
      <p className="help">Built-in themes can be adjusted; “Reset” restores the original colours. Contrast is shown as a WCAG ratio — 7:1 or more is ideal for long reading.</p>
      {editing && <ThemeEditor theme={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

// ---------------------------------------------------------------- profiles
function ProfileEditor({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const [p, setP] = useState(profile)
  const c = p.config
  const set = (patch: Partial<ReadingConfig>) => setP({ ...p, config: { ...p.config, ...patch } })
  return (
    <Modal title={profile.name ? `Profile — ${profile.name}` : 'New profile'} onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!p.name.trim()} onClick={() => { saveProfile({ ...p, name: p.name.trim() }); onClose() }}>Save</button>
    </>}>
      <div className="profile-editor">
        <Field label="Name" htmlFor="pr-name"><input id="pr-name" className="input" value={p.name} onChange={e => setP({ ...p, name: e.target.value })} /></Field>
        <Field label="Theme">
          <select className="select" value={c.themeId} onChange={e => set({ themeId: e.target.value })} aria-label="Theme">
            {allThemes().map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Font"><FontPicker value={c.fontFamily} onChange={f => set({ fontFamily: f })} label="Font" allowPublisher /></Field>
        <Field label="Size"><Slider label="Size" value={c.fontSize} min={10} max={48} step={1} format={v => `${v}px`} onChange={v => set({ fontSize: v })} /></Field>
        <Field label="Line height"><Slider label="Line height" value={c.lineHeight} min={1} max={2.4} step={0.05} format={v => v.toFixed(2)} onChange={v => set({ lineHeight: v })} /></Field>
        <Field label="Text width"><Slider label="Text width" value={c.maxWidth} min={360} max={1400} step={10} format={v => `${v}px`} onChange={v => set({ maxWidth: v, layout: 'custom' })} /></Field>
        <Field label="Alignment"><Segmented value={c.align} onChange={v => set({ align: v })} label="Alignment" options={[{ value: 'start', label: 'Left' }, { value: 'justify', label: 'Justified' }]} /></Field>
        <Field label="Flow"><Segmented value={c.flow} onChange={v => set({ flow: v })} label="Flow" options={[{ value: 'paginated', label: 'Paginated' }, { value: 'scrolled', label: 'Continuous' }]} /></Field>
        <Field label="Columns"><Segmented value={c.columns} onChange={v => set({ columns: v, layout: 'custom' })} label="Columns" options={[{ value: 1, label: 'One' }, { value: 2, label: 'Two' }]} /></Field>
        <Field label="Open in Pure Mode"><Switch checked={c.pureByDefault} onChange={v => set({ pureByDefault: v })} label="Open in Pure Mode" /></Field>
        <p className="help">Every other detail — spacing, margins, controls — can be adjusted from the reader’s Appearance panel with “Changes apply to: Profile”.</p>
        <ReadingPreview config={c} theme={allThemes().find(t => t.id === c.themeId) ?? BUILTIN_THEMES[0]} />
      </div>
    </Modal>
  )
}

function ProfilesSection() {
  const custom = useStore(s => s.customProfiles)
  const defaultId = useStore(s => s.settings.defaultProfileId)
  const books = useStore(s => s.books)
  const [editing, setEditing] = useState<Profile | null>(null)
  const exportProfiles = async () => {
    try { if (await saveTextAs('Solaced reading profiles', 'json', JSON.stringify({ format: 'solaced-profiles', version: 1, profiles: allProfiles().filter(p => !p.builtin || custom.some(c => c.id === p.id)) }, null, 2))) toast('Profiles exported') } catch (e) { reportError(e, 'Export failed') }
  }
  const importProfiles = async () => {
    try {
      const data = await openJsonFile('Import reading profiles') as { format?: string; profiles?: Profile[] } | null
      if (!data) return
      if (data.format !== 'solaced-profiles' || !Array.isArray(data.profiles)) throw new Error('This file does not contain Solaced reading profiles.')
      let n = 0
      for (const raw of data.profiles) {
        if (!raw || typeof raw.name !== 'string' || typeof raw.config !== 'object') continue
        const config = { ...DEFAULT_CONFIG }
        for (const k of Object.keys(DEFAULT_CONFIG) as (keyof ReadingConfig)[]) {
          const v = (raw.config as unknown as Record<string, unknown>)[k]
          if (typeof v === typeof DEFAULT_CONFIG[k]) (config as Record<string, unknown>)[k] = v
        }
        const builtin = BUILTIN_PROFILES.some(b => b.id === raw.id)
        await saveProfile({ id: builtin ? raw.id : allProfiles().some(p => p.id === raw.id) ? uid() : String(raw.id || uid()), name: raw.name.slice(0, 60), builtin, config })
        n++
      }
      toast(n ? `${n} ${n === 1 ? 'profile' : 'profiles'} imported` : 'No valid profiles were found in the file.')
    } catch (e) { reportError(e, 'Import failed') }
  }
  return (
    <>
      <h3>Reading profiles</h3>
      <p className="help">A profile is a complete set of reading preferences. Every book follows the default profile unless you assign another; adjustments made “for this book” are kept with the book.</p>
      {allProfiles().map(p => {
        const used = books.filter(b => (b.profileId ?? defaultId) === p.id).length
        const overridden = p.builtin && custom.some(c => c.id === p.id)
        return (
          <div key={p.id} className="profile-row">
            <div className="pn">{p.name}{p.id === defaultId && <span className="muted"> · default</span>}<small>{used} {used === 1 ? 'book' : 'books'} · {p.config.fontFamily || 'Publisher font'} {p.config.fontSize}px · {allThemes().find(t => t.id === p.config.themeId)?.name ?? ''}</small></div>
            {p.id !== defaultId && <button className="link-btn" onClick={() => updateSettings({ defaultProfileId: p.id })}>Make default</button>}
            <button className="link-btn" onClick={() => setEditing(p)}>Edit</button>
            <button className="link-btn" onClick={() => setEditing({ ...p, id: uid(), name: `${p.name} copy`, builtin: false })}>Duplicate</button>
            {overridden && <button className="link-btn" onClick={() => deleteProfile(p.id)}>Reset</button>}
            {!p.builtin && <button className="link-btn danger" onClick={() => deleteProfile(p.id)}>Delete</button>}
          </div>
        )
      })}
      <div className="row-actions">
        <button className="btn" onClick={() => setEditing({ id: uid(), name: '', builtin: false, config: { ...profileById(defaultId).config } })}>New profile</button>
        <button className="btn" onClick={importProfiles}>Import…</button>
        <button className="btn" onClick={exportProfiles}>Export…</button>
      </div>
      {editing && <ProfileEditor profile={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

export function ReadingSettings() {
  const s = useStore(st => st.settings)
  useStore(st => st.customProfiles)
  useStore(st => st.customThemes)
  const def = profileById(s.defaultProfileId)
  return (
    <div>
      <ReadingPreview config={def.config} theme={allThemes().find(t => t.id === def.config.themeId) ?? BUILTIN_THEMES[0]} />
      <ProfilesSection />
      <ThemesSection />
      <h3>Reader</h3>
      <Field label="Open books in"><Segmented value={s.defaultExperience} onChange={v => updateSettings({ defaultExperience: v })} label="Default experience" options={[{ value: 'standard', label: 'Standard' }, { value: 'pure', label: 'Pure Mode' }, { value: 'grand', label: 'Grand Library' }]} /></Field>
      <Field label="Close contents after jumping"><Switch checked={s.closeTocOnNavigate} onChange={v => updateSettings({ closeTocOnNavigate: v })} label="Close contents after jumping" /></Field>
      <Field label="Menu on text selection" hint="Highlight, note and copy"><Switch checked={s.selectionMenu} onChange={v => updateSettings({ selectionMenu: v })} label="Selection menu" /></Field>
      <h3>Reading information</h3>
      <p className="help">Shown quietly beneath the text in Standard Mode. Pure Mode never shows any of it.</p>
      {([['pageNumber', 'Page'], ['chapter', 'Chapter'], ['title', 'Book title'], ['percent', 'Percentage'], ['progressBar', 'Progress line'], ['timeLeft', 'Time left in chapter'], ['session', 'Session time'], ['clock', 'Clock']] as const).map(([k, label]) => (
        <Field key={k} label={label}><Switch checked={s.info[k]} onChange={v => updateSettings({ info: { ...s.info, [k]: v } })} label={label} /></Field>
      ))}
      <h3>PDF</h3>
      <Field label="Fit"><Segmented value={s.pdfFit} onChange={v => updateSettings({ pdfFit: v })} label="PDF fit" options={[{ value: 'width', label: 'Width' }, { value: 'page', label: 'Page' }]} /></Field>
      <Field label="Dark transformation" hint="Inverts page colours; images change too"><Switch checked={s.pdfDarken} onChange={v => updateSettings({ pdfDarken: v })} label="Dark transformation" /></Field>
    </div>
  )
}
