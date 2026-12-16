// Import a book from a direct ebook address.
import { useState } from 'react'
import { backend, toError } from '../lib/backend'
import { navigate, updateSettings, useStore } from '../lib/store'
import type { UrlProbe } from '../lib/types'
import { formatBytes, uid } from '../lib/util'
import { Modal } from '../ui/controls'
import { enqueue } from './downloads'
import { inspectCatalog } from './providers'

export function UrlImportDialog({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [probe, setProbe] = useState<UrlProbe | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const check = async () => {
    setError(''); setProbe(null)
    let u: URL
    try { u = new URL(url.trim()) } catch { setError('Enter a complete address, starting with https://'); return }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') { setError('Only http and https addresses can be imported.'); return }
    setBusy(true)
    try { setProbe(await backend.netProbe(u.toString())) }
    catch (e) { setError(toError(e).message) }
    finally { setBusy(false) }
  }

  const download = () => {
    if (!probe?.format) return
    const name = probe.fileName.replace(/\.[a-z0-9]+$/i, '')
    enqueue({ url: probe.url, title: name || 'Book', source: null })
    onClose()
  }

  const addCatalog = async () => {
    if (!probe) return
    setBusy(true)
    try {
      const c = await inspectCatalog(probe.url)
      const s = useStore.getState().settings.sources
      if (!s.catalogs.some(x => x.url === c.url)) {
        const id = 'opds-' + uid().slice(0, 8)
        await updateSettings({ sources: { ...s, catalogs: [...s.catalogs, { id, name: c.title, url: c.url }], provider: id } })
      }
      onClose()
      navigate({ name: 'discover' })
    } catch (e) { setError(toError(e).message) }
    finally { setBusy(false) }
  }

  return (
    <Modal title="Import from a web address" onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      {probe?.kind === 'ebook' ? <button className="btn primary" onClick={download}>Download and add</button>
        : probe?.kind === 'opds' ? <button className="btn primary" onClick={addCatalog} disabled={busy}>Add as a source</button>
        : <button className="btn primary" onClick={check} disabled={busy || !url.trim()}>{busy ? 'Checking…' : 'Check address'}</button>}
    </>}>
      <form onSubmit={e => { e.preventDefault(); if (probe?.kind === 'ebook') download(); else check() }}>
        <label className="field-label" htmlFor="url-input">Address of an EPUB, PDF or text file you are allowed to download</label>
        <input id="url-input" className="input" style={{ width: '100%' }} type="url" inputMode="url" placeholder="https://…" value={url} autoFocus spellCheck={false}
          onChange={e => { setUrl(e.target.value); setProbe(null); setError('') }} aria-invalid={!!error} />
      </form>
      {error && <p className="error-text">{error}</p>}
      {probe && (
        <div className="probe">
          {probe.kind === 'ebook' && (
            <dl className="facts-list">
              <dt>File</dt><dd>{probe.fileName}</dd>
              <dt>Format</dt><dd>{probe.format!.toUpperCase()}</dd>
              <dt>Size</dt><dd>{probe.size ? formatBytes(probe.size) : 'Not reported'}</dd>
              {probe.url !== url.trim() && <><dt>From</dt><dd className="small">{new URL(probe.url).host}</dd></>}
            </dl>
          )}
          {probe.kind === 'opds' && <p>This address is an OPDS catalogue, not a single book. Add it as a content source to browse it in Discover.</p>}
          {probe.kind === 'html' && <p className="error-text">This address leads to a web page, not to an ebook file. Solaced does not read websites. Look on the page for a direct “EPUB” download link and paste that instead.</p>}
          {probe.kind === 'other' && <p className="error-text">The file at this address is not a format Solaced can read{probe.contentType ? ` (${probe.contentType.split(';')[0]})` : ''}. Supported: EPUB, PDF, plain text and Markdown.</p>}
        </div>
      )}
      <p className="muted small">Only download books you have the right to. Protected (DRM) books cannot be imported.</p>
    </Modal>
  )
}
