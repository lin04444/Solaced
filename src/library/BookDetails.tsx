import { useEffect, useState } from 'react'
import type { Annotation, Book, BookPatch, ReadingStatus } from '../lib/types'
import { backend } from '../lib/backend'
import { FORMAT_LABELS, STATUS_LABELS } from '../lib/defaults'
import { allProfiles, importNewEdition, navigate, replaceBook, reportError, toast, updateBook, useStore } from '../lib/store'
import { formatBytes, formatDate, formatDuration } from '../lib/util'
import { IconBack, IconHeart } from '../ui/icons'
import { Cover } from './Cover'
import { RemoveDialog, createCollection, openBook, saveCollection, NameDialog } from './actions'
import { exportAnnotations } from '../reader/panels/Annotations'
import { ProgressTab } from './ProgressTab'
import { Journal } from '../journal/Journal'

type Tab = 'overview' | 'progress' | 'journal'

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif']

export function BookDetails({ bookId }: { bookId: string }) {
  const book = useStore(s => s.books.find(b => b.id === bookId))
  const collections = useStore(s => s.collections)
  useStore(s => s.customProfiles)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [newCollection, setNewCollection] = useState(false)
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [tab, setTab] = useState<Tab>('overview')

  useEffect(() => { backend.listAnnotations(bookId).then(setAnnotations).catch(() => setAnnotations([])) }, [bookId])

  if (!book) {
    return (
      <div className="page">
        <div className="page-bar"><button className="back" onClick={() => navigate({ name: 'library' })}><IconBack />Library</button></div>
        <div className="empty"><p>This book is no longer in your library.</p></div>
      </div>
    )
  }

  const back = () => {
    const prev = useStore.getState().previousView
    navigate(prev && prev.name === 'reader' && prev.bookId === bookId ? prev : { name: 'library' })
  }

  const reconnect = async () => {
    try {
      const paths = await backend.pickFiles({ multiple: false, title: `Locate “${book.title}”`, filters: [{ name: FORMAT_LABELS[book.format], extensions: book.format === 'md' ? ['md', 'markdown'] : book.format === 'html' ? ['html', 'htm', 'xhtml'] : [book.format] }] })
      if (!paths?.length) return
      let r = await backend.reconnectBook(book.id, paths[0], false)
      if (!r.matches) {
        const ok = await backend.confirm('The selected file does not look like the same book (its contents differ). Use it anyway? Your reading position and annotations may no longer line up.', { title: 'Different file', okLabel: 'Use this file', kind: 'warning' })
        if (!ok) return
        r = await backend.reconnectBook(book.id, paths[0], true)
      }
      replaceBook(r.book)
      toast('The book is connected again.')
    } catch (e) { reportError(e, 'The file could not be reconnected') }
  }

  const changeCover = async () => {
    try {
      const paths = await backend.pickFiles({ multiple: false, title: 'Choose a cover image', filters: [{ name: 'Images', extensions: IMAGE_EXT }] })
      if (!paths?.length) return
      replaceBook(await backend.setCoverFromFile(book.id, paths[0]))
    } catch (e) { reportError(e, 'The cover could not be changed') }
  }
  const removeCover = async () => {
    try { replaceBook(await backend.removeCover(book.id)) } catch (e) { reportError(e, 'The cover could not be removed') }
  }

  const inCollections = collections.filter(c => c.bookIds.includes(book.id))
  const pct = Math.round(book.progress * 100)

  return (
    <div className="page">
      <div className="page-bar">
        <button className="back" onClick={back}><IconBack />Back</button>
      </div>
      <div className="details">
        <aside>
          <Cover book={book} />
          <div className="side-actions">
            {book.missing
              ? <button className="btn primary" onClick={reconnect}>Locate the file…</button>
              : <button className="btn primary" onClick={() => openBook(book)}>{book.progress > 0 ? 'Continue reading' : 'Start reading'}</button>}
            {!book.missing && <button className="btn" onClick={() => openBook(book, 'pure')}>Open in Pure Mode</button>}
            {!book.missing && <button className="btn" onClick={() => openBook(book, 'grand')}>Open in The Grand Library</button>}
            <button className="btn" onClick={changeCover}>Change cover…</button>
            {book.hasCover && <button className="btn" onClick={removeCover}>Remove cover</button>}
          </div>
        </aside>
        <main>
          {book.missing && (
            <div className="notice warn" role="alert">
              The file for this book could not be found at its last known location. Your progress and annotations are safe. Locate the file to continue reading.
            </div>
          )}
          {editing ? <EditForm book={book} onDone={() => setEditing(false)} /> : (
            <>
              <h1>{book.title}</h1>
              {book.author && <div className="author">{book.author}</div>}
              {book.series && <div className="series">{book.series}{book.seriesIndex != null ? ` · Book ${book.seriesIndex}` : ''}</div>}
              {book.description && <div className="desc">{book.description}</div>}
              <div className="row-actions">
                <select className="select" value={book.status} aria-label="Reading status" onChange={e => updateBook(book.id, { status: e.target.value as ReadingStatus })}>
                  {(Object.keys(STATUS_LABELS) as ReadingStatus[]).map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                </select>
                <button className="btn" aria-pressed={book.favorite} onClick={() => updateBook(book.id, { favorite: !book.favorite })}>
                  <IconHeart filled={book.favorite} width={16} height={16} />{book.favorite ? 'Favourite' : 'Add to favourites'}
                </button>
                <button className="btn" onClick={() => setEditing(true)}>Edit details</button>
                <button className="btn danger-text" onClick={() => setRemoving(true)}>Remove…</button>
              </div>
            </>
          )}

          <nav className="workspace-tabs" role="tablist" aria-label="Book">
            {([['overview', 'Overview'], ['progress', 'Progress'], ['journal', 'Journal']] as [Tab, string][]).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
            ))}
          </nav>

          {tab === 'progress' && <ProgressTab book={book} />}
          {tab === 'journal' && <div className="block"><Journal book={book} /></div>}
          {tab === 'overview' && <>
          <div className="block">
            <h3 className="section-title">Reading</h3>
            <dl className="facts">
              <dt>Progress</dt><dd>{pct}%{book.chapter ? ` · ${book.chapter}` : ''}{book.readingSeconds ? ` · ${formatDuration(book.readingSeconds)} read` : ''}</dd>
              <dt>Last opened</dt><dd>{formatDate(book.openedAt)}</dd>
              <dt>Added</dt><dd>{formatDate(book.addedAt)}</dd>
              <dt>Reading profile</dt>
              <dd>
                <select className="select" value={book.profileId ?? ''} aria-label="Reading profile" onChange={e => updateBook(book.id, { profileId: e.target.value || null })}>
                  <option value="">Default</option>
                  {allProfiles().map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                {book.settings && <> <button className="link-btn" onClick={() => updateBook(book.id, { settings: null })}>Reset book-specific settings</button></>}
              </dd>
              <dt>Annotations</dt>
              <dd>
                {annotations.length === 0 ? 'None' : <>
                  {annotations.filter(a => a.kind === 'bookmark').length} bookmarks · {annotations.filter(a => a.kind === 'highlight').length} highlights · {annotations.filter(a => a.kind === 'note').length} notes
                  {' '}· Export <button className="link-btn" onClick={() => exportAnnotations(book, annotations, 'md')}>Markdown</button>{' '}
                  <button className="link-btn" onClick={() => exportAnnotations(book, annotations, 'txt')}>Text</button>{' '}
                  <button className="link-btn" onClick={() => exportAnnotations(book, annotations, 'json')}>JSON</button>
                </>}
              </dd>
            </dl>
          </div>

          <div className="block">
            <h3 className="section-title">Collections</h3>
            <div className="tags">
              {collections.map(c => {
                const on = c.bookIds.includes(book.id)
                return <button key={c.id} className="tag" aria-pressed={on} onClick={() => saveCollection({ ...c, bookIds: on ? c.bookIds.filter(id => id !== book.id) : [...c.bookIds, book.id] })}>{c.name}</button>
              })}
              <button className="tag" onClick={() => setNewCollection(true)}>New collection…</button>
            </div>
            {inCollections.length === 0 && collections.length > 0 && <p className="muted small">Not in any collection.</p>}
          </div>

          <div className="block">
            <h3 className="section-title">File</h3>
            <dl className="facts">
              <dt>Format</dt><dd>{FORMAT_LABELS[book.format]}</dd>
              <dt>Size</dt><dd>{formatBytes(book.fileSize)}</dd>
              <dt>Location</dt><dd><span className="code-path">{book.filePath}</span></dd>
              <dt>Storage</dt><dd>{book.managed ? 'Copied into your Solaced library' : 'Referenced in place (Solaced does not move this file)'}</dd>
              {book.language && <><dt>Language</dt><dd>{book.language}</dd></>}
              {book.publisher && <><dt>Publisher</dt><dd>{book.publisher}</dd></>}
              {book.published && <><dt>Published</dt><dd>{book.published}</dd></>}
              {book.identifier && <><dt>Identifier</dt><dd>{book.identifier}</dd></>}
            </dl>
            <div className="row-actions">
              <button className="btn" onClick={reconnect}>{book.missing ? 'Locate the file…' : 'Replace or relink file…'}</button>
              {book.format === 'epub' && !book.missing && <button className="btn" onClick={() => importNewEdition(book.id)}>Import a newer edition…</button>}
            </div>
          </div>
          </>}
        </main>
      </div>
      {removing && <RemoveDialog books={[book]} onClose={() => { setRemoving(false); if (!useStore.getState().books.some(b => b.id === bookId)) navigate({ name: 'library' }) }} />}
      {newCollection && <NameDialog title="New collection" confirm="Create" onClose={() => setNewCollection(false)} onSubmit={name => { createCollection(name, [book.id]); setNewCollection(false) }} />}
    </div>
  )
}

function EditForm({ book, onDone }: { book: Book; onDone: () => void }) {
  const [f, setF] = useState({
    title: book.title, author: book.author, series: book.series, seriesIndex: book.seriesIndex == null ? '' : String(book.seriesIndex),
    language: book.language, publisher: book.publisher, published: book.published, description: book.description,
  })
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    if (!f.title.trim()) { setErr('A title is required.'); return }
    const idx = f.seriesIndex.trim() ? Number(f.seriesIndex.replace(',', '.')) : null
    if (idx != null && !Number.isFinite(idx)) { setErr('The series number must be a number.'); return }
    const patch: BookPatch = {
      title: f.title.trim(), author: f.author.trim(), series: f.series.trim(), seriesIndex: idx,
      language: f.language.trim(), publisher: f.publisher.trim(), published: f.published.trim(), description: f.description.trim(), metadataEdited: true,
    }
    await updateBook(book.id, patch)
    onDone()
  }
  return (
    <form className="edit-form" onSubmit={e => { e.preventDefault(); save() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onDone() } }}>
      <div className="edit-grid">
        <label className="wide">Title<input className="input" value={f.title} onChange={set('title')} autoFocus /></label>
        <label className="wide">Author<input className="input" value={f.author} onChange={set('author')} /></label>
        <label>Series<input className="input" value={f.series} onChange={set('series')} /></label>
        <label>Number in series<input className="input" inputMode="decimal" value={f.seriesIndex} onChange={set('seriesIndex')} /></label>
        <label>Language<input className="input" value={f.language} onChange={set('language')} placeholder="e.g. en, de, ja" /></label>
        <label>Published<input className="input" value={f.published} onChange={set('published')} /></label>
        <label className="wide">Publisher<input className="input" value={f.publisher} onChange={set('publisher')} /></label>
        <label className="wide">Description<textarea className="textarea" rows={6} value={f.description} onChange={set('description')} /></label>
      </div>
      {err && <p className="error-text">{err}</p>}
      <div className="row-actions">
        <button className="btn primary" type="submit">Save</button>
        <button className="btn" type="button" onClick={onDone}>Cancel</button>
        <span className="muted small">Edited details are kept even if the file is re-imported.</span>
      </div>
    </form>
  )
}
