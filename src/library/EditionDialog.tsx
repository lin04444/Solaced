// Confirming an edition update: a compact comparison, then a safe replacement.
import { useEffect, useState } from 'react'
import { backend, toError } from '../lib/backend'
import { navigate, toast } from '../lib/store'
import { Modal } from '../ui/controls'
import { applyEdition, compare, editionSummary, loadEdition, useEditions, type EditionComparison } from './editions'

export function EditionDialog() {
  const proposal = useEditions(s => s.proposal)
  const [cmp, setCmp] = useState<EditionComparison | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [newCover, setNewCover] = useState(false)
  useEffect(() => {
    setCmp(null); setError(''); setNewCover(false)
    if (!proposal) return
    let live = true
    Promise.all([loadEdition(proposal.old.id), loadEdition(proposal.added.id)]).then(([o, n]) => {
      if (live) setCmp(compare(o, n))
      o.book.destroy?.(); n.book.destroy?.()
    }, e => { if (live) setError(toError(e).message) })
    return () => { live = false }
  }, [proposal])
  if (!proposal) return null
  const { old, added } = proposal
  const close = () => useEditions.setState({ proposal: null })
  const keepBoth = () => {
    close()
    toast(`“${added.title}” was added as a separate book.`, 'info', { label: 'Open', run: () => navigate({ name: 'details', bookId: added.id }) })
  }
  const apply = async () => {
    setBusy(true)
    try {
      const r = await applyEdition(old, added, newCover)
      close()
      toast(`Updated “${r.book.title}”. ${editionSummary(r.result)} The previous edition was archived.`, r.result.unplaced.length ? 'error' : 'info',
        { label: 'Show', run: () => navigate({ name: 'details', bookId: r.book.id }) })
      backend.log('info', `edition archived at ${r.archiveDir}`)
    } catch (e) {
      setError(toError(e).message)
      setBusy(false)
    }
  }
  const diff = cmp ? cmp.newChapters - cmp.oldChapters : 0
  return (
    <Modal title="A new edition is available" onClose={busy ? () => {} : keepBoth} actions={<>
      <button className="btn" onClick={keepBoth} disabled={busy}>Keep both</button>
      <button className="btn primary" onClick={apply} disabled={busy || !cmp}>{busy ? 'Updating…' : 'Update book'}</button>
    </>}>
      <p>“{added.title}” looks like a newer edition of a book in your library.</p>
      {!cmp && !error && <p className="muted">Comparing editions…</p>}
      {cmp && (
        <dl className="facts-list edition-compare">
          <dt>Current edition</dt><dd>{cmp.oldChapters ? `${cmp.oldChapters.toLocaleString()} chapters` : `${cmp.oldSections} sections`}</dd>
          <dt>New edition</dt><dd>{cmp.newChapters ? `${cmp.newChapters.toLocaleString()} chapters` : `${cmp.newSections} sections`}</dd>
          {cmp.added > 0 && <><dt /><dd><strong>{cmp.added.toLocaleString()} additional {cmp.added === 1 ? 'chapter' : 'chapters'}</strong></dd></>}
          {diff < 0 && <><dt /><dd className="error-text">The new edition has fewer chapters.</dd></>}
        </dl>
      )}
      {cmp && cmp.missing.length > 0 && (
        <details className="more"><summary>{cmp.missing.length} {cmp.missing.length === 1 ? 'chapter title is' : 'chapter titles are'} not in the new edition</summary>
          <ul className="small">{cmp.missing.map((m, i) => <li key={i}>{m}</li>)}</ul></details>
      )}
      <p className="muted small">Your reading position, bookmarks, highlights, notes, journal, statistics and book settings are kept. The current file and a copy of all reader data are archived first, so the update can be undone.</p>
      {added.hasCover && <label className="check-row small"><input type="checkbox" checked={newCover} onChange={e => setNewCover(e.target.checked)} /> Use the new edition’s cover</label>}
      {error && <p className="error-text">{error}</p>}
    </Modal>
  )
}
