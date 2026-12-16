// Settings → Content sources.
import { useEffect, useState } from 'react'
import { backend, toError } from '../lib/backend'
import { updateSettings, useStore } from '../lib/store'
import { relativeDate, uid } from '../lib/util'
import { Field, Switch } from '../ui/controls'
import type { SourceSettings } from '../lib/types'
import { allProviders, diagnostics, inspectCatalog } from '../discover/providers'
import type { ProviderStatus } from '../discover/types'
import { downloadHistory } from '../discover/downloads'
import { clearDiscoverHistory } from '../discover/state'

const patch = (p: Partial<SourceSettings>) => updateSettings({ sources: { ...useStore.getState().settings.sources, ...p } })

export function SourceSettingsSection() {
  const s = useStore(st => st.settings.sources)
  const info = useStore(st => st.info)
  const [status, setStatus] = useState<Record<string, ProviderStatus | 'checking'>>({})
  const [url, setUrl] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [, tick] = useState(0)
  const providers = allProviders()

  const check = (id: string) => {
    const p = providers.find(x => x.id === id)
    if (!p) return
    setStatus(st => ({ ...st, [id]: 'checking' }))
    p.checkAvailability().then(r => setStatus(st => ({ ...st, [id]: r })))
  }
  // 9Kafe's status is fixed; everything else is checked only when the reader asks.
  useEffect(() => { check('9kafe') }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const addCatalog = async () => {
    setError('')
    setAdding(true)
    try {
      const c = await inspectCatalog(url)
      if (s.catalogs.some(x => x.url === c.url)) { setError('This catalogue is already a source.'); return }
      await patch({ catalogs: [...s.catalogs, { id: 'opds-' + uid().slice(0, 8), name: c.title, url: c.url }] })
      setUrl('')
    } catch (e) { setError(toError(e).message) }
    finally { setAdding(false) }
  }

  const chooseDir = async () => {
    const paths = await backend.pickFiles({ directory: true, title: 'Choose where downloads are kept' })
    if (paths?.length) patch({ downloadDir: paths[0] })
  }

  return (
    <>
      <p className="help">Discover connects only to the sources below, and only while you use it. Nothing is sent about you or your library; covers and catalogue pages are cached on this computer.</p>
      <h3>Sources</h3>
      <div className="source-list">
        {providers.map(p => {
          const st = status[p.id]
          const on = !p.blocked && !s.disabled.includes(p.id)
          const custom = s.catalogs.find(c => c.id === p.id)
          return (
            <div key={p.id} className="source-row">
              <div className="source-main">
                <div className="source-name">{p.displayName}<span className="faint"> · {p.attribution}</span></div>
                <div className="help">{p.blocked ?? p.description}</div>
                {st && st !== 'checking' && !p.blocked && <div className={`small ${st.state === 'available' ? 'muted' : 'error-text'}`}>{st.message}</div>}
                {st === 'checking' && <div className="small faint">Checking…</div>}
                {!p.blocked && (
                  <div className="source-actions">
                    <button className="link-btn" onClick={() => check(p.id)}>Check connection</button>
                    {custom && <button className="link-btn" onClick={() => patch({ catalogs: s.catalogs.filter(c => c.id !== p.id), disabled: s.disabled.filter(d => d !== p.id) })}>Remove</button>}
                  </div>
                )}
              </div>
              <Switch checked={on} label={`Use ${p.displayName}`} onChange={v => !p.blocked && patch({ disabled: v ? s.disabled.filter(d => d !== p.id) : [...s.disabled, p.id] })} />
            </div>
          )
        })}
      </div>
      <Field label="Add an OPDS catalogue" hint="Many libraries, publishers and personal book servers (such as Calibre) publish one.">
        <form className="inline-form" onSubmit={e => { e.preventDefault(); if (url.trim()) addCatalog() }}>
          <input className="input" type="url" placeholder="https://…/opds" value={url} spellCheck={false} onChange={e => { setUrl(e.target.value); setError('') }} aria-label="Catalogue address" />
          <button className="btn" type="submit" disabled={adding || !url.trim()}>{adding ? 'Checking…' : 'Add'}</button>
        </form>
      </Field>
      {error && <p className="error-text">{error}</p>}

      <h3>Downloads</h3>
      <Field label="Add downloads to the library automatically"><Switch checked={s.autoImport} label="Add downloads automatically" onChange={v => patch({ autoImport: v })} /></Field>
      {backend.kind === 'tauri' && (
        <Field label="Keep downloaded books in" hint={s.autoImport ? 'Downloads are copied into your library like imported books.' : 'Finished downloads are saved here and can be added later.'}>
          <span className="code-path">{s.downloadDir ?? (s.autoImport ? 'The library folder' : info?.defaultLibraryDir ?? '')}</span>
          <button className="btn small" onClick={chooseDir}>Choose…</button>
          {s.downloadDir && <button className="link-btn" onClick={() => patch({ downloadDir: null })}>Reset</button>}
        </Field>
      )}
      <Field label="Largest download" hint="Larger files are refused before they are saved.">
        <select className="select" value={s.maxDownloadMb} onChange={e => patch({ maxDownloadMb: Number(e.target.value) })} aria-label="Largest download">
          {[100, 250, 500, 1024, 2048].map(v => <option key={v} value={v}>{v >= 1024 ? `${v / 1024} GB` : `${v} MB`}</option>)}
        </select>
      </Field>
      <Field label="Look for newer editions" hint="When you open a downloaded book’s page, Solaced asks its source whether a newer edition exists (only for sources that report updates).">
        <Switch checked={s.updateChecks} label="Look for newer editions" onChange={v => patch({ updateChecks: v })} />
      </Field>
      {downloadHistory().length > 0 && (
        <p className="help">{downloadHistory().length} recent downloads remembered. <button className="link-btn" onClick={async () => { const { saveKv } = await import('../lib/store'); await saveKv('downloadHistory', []); tick(x => x + 1) }}>Clear download history</button> · <button className="link-btn" onClick={() => { clearDiscoverHistory(); tick(x => x + 1) }}>Clear searches and recently viewed</button></p>
      )}

      <h3>Advanced</h3>
      <Field label="Show connection diagnostics"><Switch checked={s.diagnostics} label="Show connection diagnostics" onChange={v => patch({ diagnostics: v })} /></Field>
      {s.diagnostics && (
        <div className="diagnostics">
          <button className="btn small" onClick={() => tick(x => x + 1)}>Refresh</button>
          {diagnostics.length === 0 ? <p className="help">No requests yet in this session.</p> : (
            <table className="shortcut-table small"><tbody>
              {diagnostics.map((d, i) => (
                <tr key={i}><td className={d.ok ? '' : 'error-text'}>{d.ok ? 'OK' : 'Failed'}</td><td className="code-path">{d.url}</td><td>{d.ms} ms</td><td className="faint">{d.detail} · {relativeDate(d.at)}</td></tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
    </>
  )
}
