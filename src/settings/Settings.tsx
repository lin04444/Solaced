import { useEffect, useState } from 'react'
import type { AppSettings, BackupSummary } from '../lib/types'
import { backend } from '../lib/backend'
import { DEFAULT_SETTINGS } from '../lib/defaults'
import { loadAll, navigate, refreshBooks, reportError, saveKv, toast, updateSettings, useStore } from '../lib/store'
import { formatDate } from '../lib/util'
import { openJsonFile, saveTextAs } from '../lib/files'
import { Field, Modal, Segmented, Slider, Switch } from '../ui/controls'
import { IconBack } from '../ui/icons'
import { isIOS, isStandalone, isTouch, isWebApp } from '../lib/platform'
import { ReadingSettings } from './ReadingSettings'
import { ShortcutSettings } from './Shortcuts'
import { SourceSettingsSection } from './Sources'
import { StoreSettingsSection } from './StoreSettings'
import { ReadingHistory } from './History'
import { AccountPrivacy, AccountSection, PersonalizationSection, PurchasesSection } from './AccountSettings'
import { allChambers } from '../grand/chambers'
import { PERIOD_LABELS, type Period } from '../grand/atmosphere'
import { AMBIENTS } from '../grand/audio/ambient'

const SECTIONS = [
  { id: 'account', label: 'Account' },
  { id: 'personalization', label: 'Personalization' },
  { id: 'purchases', label: 'Purchases' },
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'reading', label: 'Reading' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'library', label: 'Library' },
  { id: 'store', label: 'Bookstore' },
  { id: 'sources', label: 'Content sources' },
  { id: 'history', label: 'Reading history' },
  { id: 'grand', label: 'The Grand Library' },
  { id: 'privacy', label: 'Privacy & Data' },
  { id: 'about', label: 'About' },
] as const
// Keyboard shortcuts are of no use on a touch-only device.
const VISIBLE_SECTIONS = SECTIONS.filter(s => !(isTouch && s.id === 'shortcuts'))

const LEDES: Record<string, string> = {
  account: 'Your Solaced account: sign-in, profile and the service it lives on.',
  personalization: 'What you like to read. Recommendations on your Home page follow these choices and your feedback.',
  purchases: 'Books bought with your account, and every order with its details.',
  general: 'How Solaced starts and behaves.',
  appearance: 'The look of the application itself. Reading themes are under Reading.',
  reading: 'Profiles, themes and what the reader shows while you read.',
  shortcuts: 'Every action can be reached from the keyboard. Click “Add” and press a new combination.',
  library: isWebApp ? 'How your books are imported and kept on this device.' : 'Where your books live and how they are imported.',
  store: 'Catalogues, prices and partners of the bookstore.',
  sources: 'Where the Heritage Collection finds books, and how downloads are handled.',
  history: 'A private record of your reading. It never leaves this device.',
  grand: 'An optional, immersive way of reading. Chambers are arranged in the Chamber Cabinet.',
  privacy: isWebApp
    ? 'Your book files, notes and settings stay on this device. With an account, your library records and reading progress are also kept on your Solaced service.'
    : 'Your book files, notes and settings stay on this computer. With an account, your library records and reading progress are also kept on your Solaced service. The bookstore and charts connect only to the sources you allow.',
  about: '',
}

export function Settings({ section = 'general' }: { section?: string }) {
  const current = SECTIONS.some(s => s.id === section) ? section : 'general'
  const back = () => {
    const prev = useStore.getState().previousView
    navigate(prev && prev.name !== 'settings' && prev.name !== 'onboarding' ? prev : { name: 'home' })
  }
  const title = SECTIONS.find(s => s.id === current)!.label
  return (
    <div className="settings">
      <nav aria-label="Settings sections">
        <button className="back" onClick={back}><IconBack />Back</button>
        {VISIBLE_SECTIONS.map(s => (
          <button key={s.id} className="nav-item" aria-current={s.id === current ? 'true' : undefined} onClick={() => navigate({ name: 'settings', section: s.id })}>{s.label}</button>
        ))}
      </nav>
      <div className="content" key={current}>
        <div>
          <h2>{title}</h2>
          {LEDES[current] && <p className="lede">{LEDES[current]}</p>}
          {current === 'account' && <AccountSection />}
          {current === 'personalization' && <PersonalizationSection />}
          {current === 'purchases' && <PurchasesSection />}
          {current === 'general' && <General />}
          {current === 'appearance' && <Appearance />}
          {current === 'reading' && <ReadingSettings />}
          {current === 'shortcuts' && <ShortcutSettings />}
          {current === 'library' && <LibrarySettings />}
          {current === 'store' && <StoreSettingsSection />}
          {current === 'sources' && <SourceSettingsSection />}
          {current === 'history' && <ReadingHistory />}
          {current === 'grand' && <GrandSettingsSection />}
          {current === 'privacy' && <Privacy />}
          {current === 'about' && <About />}
        </div>
      </div>
    </div>
  )
}

function General() {
  const s = useStore(st => st.settings)
  return (
    <>
      <Field label="On start, open"><Segmented value={s.startup} onChange={v => updateSettings({ startup: v })} label="On start" options={[{ value: 'library', label: 'The library' }, { value: 'lastBook', label: 'The last book' }]} /></Field>
      <Field label="Default reading mode"><Segmented value={s.defaultExperience} onChange={v => updateSettings({ defaultExperience: v })} label="Default reading mode" options={[{ value: 'standard', label: 'Standard' }, { value: 'pure', label: 'Pure' }, { value: 'grand', label: 'Grand Library' }]} /></Field>
      <p className="help">Pure Mode fills the screen with the book alone: no controls, no cursor, no notifications. Press Esc or F10 to leave it.</p>
    </>
  )
}

function Appearance() {
  const s = useStore(st => st.settings)
  return (
    <>
      <Field label="Interface theme"><Segmented value={s.uiTheme} onChange={v => updateSettings({ uiTheme: v })} label="Interface theme" options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Field>
      <Field label="Interface size"><Slider label="Interface size" value={s.uiScale} min={0.85} max={1.4} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => updateSettings({ uiScale: v })} /></Field>
      <Field label="Interface font"><Segmented value={s.uiFont} onChange={v => updateSettings({ uiFont: v })} label="Interface font" options={[{ value: 'Inter', label: 'Inter' }, { value: 'system', label: 'System (Segoe UI)' }]} /></Field>
      <Field label="Motion"><Segmented value={s.motion} onChange={v => updateSettings({ motion: v })} label="Motion" options={[{ value: 'system', label: 'Follow Windows' }, { value: 'reduced', label: 'Reduced' }, { value: 'full', label: 'Full' }]} /></Field>
      <Field label="Library view"><Segmented value={s.libraryView} onChange={v => updateSettings({ libraryView: v })} label="Library view" options={[{ value: 'covers', label: 'Covers' }, { value: 'list', label: 'List' }, { value: 'text', label: 'Catalogue' }]} /></Field>
    </>
  )
}

function LibrarySettings() {
  const s = useStore(st => st.settings)
  const info = useStore(st => st.info)
  const books = useStore(st => st.books)
  const [busy, setBusy] = useState(false)
  const dir = s.libraryDir ?? info?.defaultLibraryDir ?? ''
  const managed = books.filter(b => b.managed).length

  const chooseDir = async () => {
    const paths = await backend.pickFiles({ directory: true, title: 'Choose the library folder' })
    if (!paths?.length || paths[0] === dir) return
    const move = managed > 0 && await backend.confirm(`Move the ${managed} ${managed === 1 ? 'book' : 'books'} Solaced manages into the new folder? Referenced books are never moved.`, { title: 'Move library', okLabel: 'Move books', cancelLabel: 'Only use for new books' })
    setBusy(true)
    try {
      if (move) {
        const n = await backend.relocateLibrary(paths[0])
        await refreshBooks()
        toast(`${n} ${n === 1 ? 'book' : 'books'} moved.`)
      }
      await updateSettings({ libraryDir: paths[0] })
    } catch (e) { reportError(e, 'The library could not be moved') } finally { setBusy(false) }
  }

  return (
    <>
      <h3>Storage</h3>
      {isWebApp ? <WebStorage /> : <>
      <Field label="Import mode" hint={s.importMode === 'managed' ? 'Books are copied into the library folder. The original files are left untouched.' : 'Books stay where they are; Solaced remembers their location.'}>
        <Segmented value={s.importMode} onChange={v => updateSettings({ importMode: v })} label="Import mode" options={[{ value: 'managed', label: 'Copy into library' }, { value: 'referenced', label: 'Leave in place' }]} />
      </Field>
      <Field label="Library folder">
        <span className="code-path">{dir}</span>
        <button className="btn" onClick={chooseDir} disabled={busy}>{busy ? 'Moving…' : 'Change…'}</button>
      </Field>
      </>}
      <Field label="Duplicates" hint="Recognised by file contents, not by name">
        <Segmented value={s.duplicates} onChange={v => updateSettings({ duplicates: v })} label="Duplicates" options={[{ value: 'skip', label: 'Skip' }, { value: 'keep', label: 'Import anyway' }]} />
      </Field>
      {!isWebApp && <WatchedFolders />}
      <h3>Maintenance</h3>
      <div className="row-actions">
        <button className="btn" onClick={async () => {
          try { const missing = await backend.checkMissing(); await refreshBooks(); toast(missing.length ? `${missing.length} ${missing.length === 1 ? 'book is' : 'books are'} missing its file.` : 'All book files are in place.') } catch (e) { reportError(e) }
        }}>Check for missing files</button>
        {!isWebApp && <span className="muted small">{books.length} books · {managed} copied into the library · {books.length - managed} referenced</span>}
      </div>
      {!isWebApp && <p className="help">Removing a book from the library never deletes its file unless you explicitly choose to move it to the Recycle Bin.</p>}
    </>
  )
}

function WatchedFolders() {
  const w = useStore(st => st.settings.watch)
  const set = async (patch: Partial<AppSettings['watch']>) => {
    await updateSettings({ watch: { ...useStore.getState().settings.watch, ...patch } })
    const { startWatching } = await import('../library/incoming')
    startWatching()
  }
  const add = async () => {
    const paths = await backend.pickFiles({ directory: true, title: 'Choose a folder to watch for new books' })
    const dir = paths?.[0]
    if (!dir || w.folders.includes(dir)) return
    const { markFolder } = await import('../library/incoming')
    await markFolder(dir)
    await set({ folders: [...w.folders, dir] })
  }
  return (
    <>
      <h3>Watched folders</h3>
      <p className="help">Optional. Solaced looks for new EPUB files in the folders you choose here — for example where your browser saves books you bought — and adds them to your library. Files that were already in a folder when you added it are left alone, as is every folder you have not chosen. Subfolders are not searched.</p>
      {w.folders.map(f => (
        <div key={f} className="row-actions">
          <span className="code-path">{f}</span>
          <button className="link-btn" onClick={() => set({ folders: w.folders.filter(x => x !== f) })}>Stop watching</button>
        </div>
      ))}
      <div className="row-actions">
        <button className="btn" onClick={add}>Watch a folder…</button>
        {w.folders.length > 0 && <button className="link-btn" onClick={async () => { const { scanWatched } = await import('../library/incoming'); scanWatched() }}>Look now</button>}
      </div>
      {w.folders.length > 0 && <>
        <Field label="Also add PDF files"><Switch checked={w.includePdf} label="Also add PDF files" onChange={v => set({ includePdf: v })} /></Field>
        <Field label="Open a new book after adding it"><Switch checked={w.openAfterImport} label="Open a new book after adding it" onChange={v => set({ openAfterImport: v })} /></Field>
      </>}
    </>
  )
}

function GrandSettingsSection() {
  const g = useStore(st => st.settings.grand)
  useStore(st => st.kv.chambers)
  const set = (patch: Partial<AppSettings['grand']>) => updateSettings({ grand: { ...g, ...patch } })
  const sch = g.schedule
  const setSch = (patch: Partial<typeof sch>) => set({ schedule: { ...sch, ...patch } })
  return (
    <>
      <Field label="Active chamber">
        <select className="select" value={g.activeChamberId} onChange={e => set({ activeChamberId: e.target.value })} aria-label="Active chamber">
          {allChambers().map(c => <option key={c.id} value={c.id}>{c.numeral} · {c.name}</option>)}
        </select>
        <button className="btn" onClick={() => navigate({ name: 'cabinet' })}>Open the Chamber Cabinet</button>
      </Field>
      <Field label="Ceremonial transitions" hint="A brief veil when entering a chamber"><Switch checked={g.transitions} onChange={v => set({ transitions: v })} label="Transitions" /></Field>
      <Field label="Low-resource mode" hint="Simpler backgrounds, no lighting effects or columns"><Switch checked={g.lowResource} onChange={v => set({ lowResource: v })} label="Low-resource mode" /></Field>
      <Field label="Style the library" hint="Dress the library in the active chamber’s colours"><Switch checked={g.libraryStyling} onChange={v => set({ libraryStyling: v })} label="Style the library" /></Field>

      <h3>Time-based atmosphere</h3>
      <p className="help">When on, the room around the page grows warmer and dimmer as evening falls. The text itself never changes, and nothing interrupts your reading.</p>
      <Field label="Follow the time of day"><Switch checked={sch.enabled} onChange={v => setSch({ enabled: v })} label="Time-based atmosphere" /></Field>
      {sch.enabled && (['morning', 'afternoon', 'evening', 'night'] as Period[]).map(p => (
        <div key={p} className="period-row">
          <Field label={PERIOD_LABELS[p]} hint="Starts at">
            <select className="select" value={sch[p]} aria-label={`${PERIOD_LABELS[p]} starts at`} onChange={e => setSch({ [p]: Number(e.target.value) } as Partial<typeof sch>)}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
          </Field>
          <Field label="Warmth"><Slider label={`${PERIOD_LABELS[p]} warmth`} value={sch.periods[p].warmth} min={-1} max={1} step={0.05} format={v => v > 0 ? `+${Math.round(v * 100)}` : `${Math.round(v * 100)}`} onChange={v => setSch({ periods: { ...sch.periods, [p]: { ...sch.periods[p], warmth: v } } })} /></Field>
          <Field label="Dimming"><Slider label={`${PERIOD_LABELS[p]} dimming`} value={sch.periods[p].dim} min={0} max={0.8} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => setSch({ periods: { ...sch.periods, [p]: { ...sch.periods[p], dim: v } } })} /></Field>
        </div>
      ))}
      <p className="help">Ambient sounds ({AMBIENTS.map(a => a.name.toLowerCase()).join(', ')}) are synthesised on this {isTouch ? 'device' : 'computer'} and only play after you switch them on in the Chamber Orchestra.</p>
    </>
  )
}

function Privacy() {
  const info = useStore(st => st.info)
  const kv = useStore(st => st.kv)
  const [summary, setSummary] = useState<BackupSummary | null>(null)
  const [busy, setBusy] = useState(false)

  const backup = async () => {
    setBusy(true)
    try {
      if (isWebApp) {
        // The web app hands the file to the browser (download, or "Save to Files" on iOS).
        await backend.createBackup('', true)
        return
      }
      const dirs = await backend.pickFiles({ directory: true, title: 'Choose where to save the backup' })
      if (!dirs?.length) return
      const path = await backend.createBackup(dirs[0], true)
      toast(`Backup saved: ${path}`)
    } catch (e) { reportError(e, 'The backup could not be created') } finally { setBusy(false) }
  }
  const pickRestore = async () => {
    try {
      const paths = await backend.pickFiles({ multiple: false, title: 'Choose a Solaced backup', filters: [{ name: 'Solaced backup', extensions: ['json'] }] })
      if (!paths?.length) return
      setSummary(await backend.inspectBackup(paths[0]))
    } catch (e) { reportError(e, 'This file is not a valid Solaced backup') }
  }
  const restore = async (mode: 'replace' | 'merge') => {
    if (!summary) return
    setBusy(true)
    try {
      const safety = await backend.restoreBackup(summary.path, mode)
      setSummary(null)
      await loadAll()
      toast(`Restored. Your previous data was saved first: ${safety}`)
    } catch (e) { reportError(e, 'The backup could not be restored') } finally { setBusy(false) }
  }
  const exportSettings = async () => {
    const keys = ['settings', 'themes', 'profiles', 'chambers']
    const data = Object.fromEntries(keys.filter(k => kv[k] !== undefined).map(k => [k, kv[k]]))
    try { if (await saveTextAs('Solaced settings', 'json', JSON.stringify({ format: 'solaced-settings', version: 1, data }, null, 2))) toast('Settings exported') } catch (e) { reportError(e, 'Export failed') }
  }
  const importSettings = async () => {
    try {
      const raw = await openJsonFile('Import settings') as { format?: string; data?: Record<string, unknown> } | null
      if (!raw) return
      if (raw.format !== 'solaced-settings' || !raw.data || typeof raw.data !== 'object') throw new Error('This file does not contain Solaced settings.')
      if (!await backend.confirm('Replace your current settings, themes, profiles and chambers with the imported ones?', { title: 'Import settings', okLabel: 'Import' })) return
      for (const k of ['settings', 'themes', 'profiles', 'chambers']) if (raw.data[k] !== undefined) await saveKv(k, raw.data[k])
      await loadAll()
      toast('Settings imported')
    } catch (e) { reportError(e, 'Import failed') }
  }

  return (
    <>
      <AccountPrivacy />
      <div className="notice">Accounts are optional. Without one, nothing about your reading leaves this device. With one, your library records, reading positions, wishlist, preferences, feedback and purchases are kept on your own Solaced service — never with third parties, and there are no third-party analytics. Books are opened without running any scripts they contain, and external links are never followed.</div>
      <h3>Backup</h3>
      <p className="help">A backup contains your library catalogue, reading positions, annotations, collections, settings, themes, profiles and covers. Book files themselves are not included.</p>
      <div className="row-actions">
        <button className="btn primary" onClick={backup} disabled={busy}>Create backup…</button>
        <button className="btn" onClick={pickRestore} disabled={busy}>Restore from backup…</button>
      </div>
      <h3>Settings</h3>
      <div className="row-actions">
        <button className="btn" onClick={exportSettings}>Export settings…</button>
        <button className="btn" onClick={importSettings}>Import settings…</button>
        <button className="btn" onClick={async () => {
          if (await backend.confirm('Restore all application settings to their defaults? Your books, annotations, themes and profiles are kept.', { title: 'Reset settings', okLabel: 'Reset' })) { await updateSettings({ ...DEFAULT_SETTINGS }); toast('Settings reset') }
        }}>Reset settings</button>
      </div>
      <h3>Reading history</h3>
      <div className="row-actions">
        <button className="btn" onClick={async () => {
          if (!await backend.confirm('Clear the record of when books were opened and how long you read? Reading positions and annotations are kept.', { title: 'Clear history', okLabel: 'Clear', kind: 'warning' })) return
          try { await backend.clearReadingHistory(); await refreshBooks(); toast('Reading history cleared') } catch (e) { reportError(e) }
        }}>Clear reading history…</button>
      </div>
      {isWebApp && <UndoRestore />}
      {!isWebApp && <h3>Data location</h3>}
      {info && !isWebApp && (
        <dl className="facts-list">
          <dt>Application data</dt><dd><span className="code-path">{info.dataDir}</span></dd>
          <dt>Database</dt><dd><span className="code-path">{info.dbPath}</span></dd>
          <dt>Backups</dt><dd><span className="code-path">{info.backupsDir}</span></dd>
          <dt>Log file</dt><dd><span className="code-path">{info.logPath}</span></dd>
        </dl>
      )}
      {summary && (
        <Modal title="Restore backup" onClose={() => setSummary(null)} actions={<>
          <button className="btn" onClick={() => setSummary(null)} disabled={busy}>Cancel</button>
          <button className="btn" onClick={() => restore('merge')} disabled={busy}>Merge</button>
          <button className="btn primary" onClick={() => restore('replace')} disabled={busy}>Replace</button>
        </>}>
          <p>Created {formatDate(summary.createdAt)} by Solaced {summary.appVersion} (format v{summary.version}).</p>
          <p>{summary.books} books · {summary.annotations} annotations · {summary.collections} collections · {summary.covers} covers · {summary.settingsKeys.length} settings groups</p>
          <p className="help"><b>Merge</b> adds what is missing and never overwrites existing data. <b>Replace</b> makes your library match the backup exactly. Either way, a safety backup of your current data is written first.</p>
        </Modal>
      )}
    </>
  )
}

/** Web app: how much the library occupies, and whether the browser keeps it safe from eviction. */
function WebStorage() {
  const [est, setEst] = useState<{ usage: number; quota: number; persisted: boolean } | null>(null)
  useEffect(() => {
    Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()])
      .then(([e, p]) => setEst({ usage: e?.usage ?? 0, quota: e?.quota ?? 0, persisted: !!p }))
      .catch(() => {})
  }, [])
  const mb = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`
  return (
    <>
      <p className="help">Imported books are copied into this app's storage on this device. The originals in the Files app are not changed.</p>
      {est && <p className="help">In use: {mb(est.usage)}{est.quota ? ` of ${mb(est.quota)} available` : ''}. {est.persisted
        ? 'The browser has agreed to keep this data.'
        : 'The browser may clear this data if the app goes unused for a long time or the device runs out of space. Make a backup now and then (Privacy & Data).'}</p>}
      {isIOS && !isStandalone && <p className="help"><b>Tip:</b> add Solaced to your Home Screen (Share → Add to Home Screen). It then opens full screen, works offline and keeps its data more reliably.</p>}
    </>
  )
}

function UndoRestore() {
  const [snap, setSnap] = useState<{ savedAt: number } | null>(null)
  useEffect(() => { import('../lib/backend-browser').then(m => m.lastRestoreSnapshot()).then(setSnap).catch(() => {}) }, [])
  if (!snap) return null
  return (
    <>
      <h3>Last restore</h3>
      <div className="row-actions">
        <button className="btn" onClick={async () => {
          if (!await backend.confirm(`Return your library to how it was on ${formatDate(snap.savedAt)}, before the last restore?`, { title: 'Undo last restore', okLabel: 'Undo restore' })) return
          const m = await import('../lib/backend-browser')
          if (await m.undoLastRestore()) location.reload()
        }}>Undo last restore…</button>
      </div>
    </>
  )
}

function About() {
  const info = useStore(st => st.info)
  return (
    <>
      <div className="about-mark">
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
        <div>
          <div className="wordmark" style={{ fontSize: 28 }}>Solaced</div>
          <div className="muted">A quiet place for reading. · Version {info?.version ?? '—'}</div>
        </div>
      </div>
      <p className="help">Solaced is a local-first e-reader for EPUB, PDF, plain text, Markdown and HTML. It works entirely offline.</p>
      <h3>Open-source components</h3>
      <ul className="licenses">
        <li><b>foliate-js</b> — EPUB rendering and pagination. MIT License.</li>
        <li><b>PDF.js</b> (pdfjs-dist) — PDF rendering. Apache License 2.0.</li>
        <li><b>React</b>, <b>zustand</b>, <b>marked</b> — MIT License. <b>DOMPurify</b> — Apache 2.0 / MPL 2.0.</li>
        <li><b>Tauri</b>, <b>rusqlite</b> / SQLite (public domain), <b>zip</b>, <b>roxmltree</b>, <b>encoding_rs</b>, <b>chardetng</b>, <b>image</b>, <b>fontdb</b>, <b>trash</b> — MIT / Apache 2.0.</li>
        <li><b>Fonts</b>: Literata, EB Garamond, Source Serif 4, Inter, Lora, Libre Baskerville, Noto Serif, Noto Sans, Cormorant Garamond, Libre Caslon Text, Bodoni Moda, Playfair Display, Cinzel, IM Fell English, Baskervville — SIL Open Font License 1.1.</li>
        <li>All ornaments, backgrounds and ambient sounds of The Grand Library are original works created for Solaced.</li>
      </ul>
      <p className="help">Solaced does not remove or circumvent DRM. Protected books cannot be opened.</p>
    </>
  )
}
