import { useState } from 'react'
import { backend } from '../lib/backend'
import { configForBook, navigate, refreshBooks, reportError, toast, updateBook, useStore } from '../lib/store'
import type { Book, Collection, Experience, ReadingStatus } from '../lib/types'
import { STATUS_LABELS } from '../lib/defaults'
import type { MenuItem } from '../ui/controls'
import { Modal } from '../ui/controls'
import { uid } from '../lib/util'

export function openBook(book: Book, experience?: Experience) {
  const s = useStore.getState().settings
  const c = configForBook(book)
  const exp = experience ?? c.openIn ?? (c.pureByDefault ? 'pure' : s.defaultExperience)
  navigate({ name: 'reader', bookId: book.id, experience: exp })
}

export async function saveCollection(c: Collection) {
  try {
    await backend.saveCollection(c)
    await refreshBooks()
  } catch (e) { reportError(e, 'The collection could not be saved') }
}

export function bookMenuItems(book: Book, onRemove: (b: Book) => void, onNewCollection: (b: Book) => void): MenuItem[] {
  const collections = useStore.getState().collections
  return [
    { label: 'Read', onSelect: () => openBook(book) },
    { label: 'Read in Pure Mode', onSelect: () => openBook(book, 'pure') },
    { label: 'Read in The Grand Library', onSelect: () => openBook(book, 'grand') },
    { label: 'Details', onSelect: () => navigate({ name: 'details', bookId: book.id }) },
    { separator: true, label: '' },
    { label: book.favorite ? 'Remove from favorites' : 'Add to favorites', onSelect: () => updateBook(book.id, { favorite: !book.favorite }) },
    { heading: 'Status', label: '' },
    ...(Object.keys(STATUS_LABELS) as ReadingStatus[]).map(s => ({
      label: STATUS_LABELS[s], hint: book.status === s ? '✓' : undefined, onSelect: () => updateBook(book.id, { status: s }),
    })),
    { heading: 'Collections', label: '' },
    ...collections.map(c => {
      const inC = c.bookIds.includes(book.id)
      return {
        label: c.name, hint: inC ? '✓' : undefined,
        onSelect: () => saveCollection({ ...c, bookIds: inC ? c.bookIds.filter(id => id !== book.id) : [...c.bookIds, book.id] }),
      }
    }),
    { label: 'New collection…', onSelect: () => onNewCollection(book) },
    { separator: true, label: '' },
    { label: 'Remove from library…', danger: true, onSelect: () => onRemove(book) },
  ]
}

/** Explains the difference between removing an entry and deleting a file. */
export function RemoveDialog({ books, onClose }: { books: Book[]; onClose: () => void }) {
  const [deleteFiles, setDeleteFiles] = useState(false)
  const [busy, setBusy] = useState(false)
  const many = books.length > 1
  const managed = books.every(b => b.managed)
  const go = async () => {
    setBusy(true)
    try {
      const problems = await backend.removeBooks(books.map(b => b.id), deleteFiles)
      await refreshBooks()
      problems.forEach(p => toast(p, 'error'))
      toast(many ? `${books.length} books removed from the library` : `“${books[0].title}” removed from the library`)
      const v = useStore.getState().view
      if (v.name === 'details') navigate({ name: 'library' })
      onClose()
    } catch (e) {
      reportError(e, 'The book could not be removed')
      setBusy(false)
    }
  }
  return (
    <Modal title={many ? `Remove ${books.length} books?` : `Remove “${books[0].title}”?`} onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Cancel</button><button className={`btn ${deleteFiles ? 'danger' : 'primary'}`} disabled={busy} onClick={go}>{deleteFiles ? 'Remove and delete file' : 'Remove from library'}</button></>}>
      <p>Removing deletes the library entry together with its reading progress, bookmarks, highlights and notes.
        {' '}The book file itself is kept unless you choose otherwise below.</p>
      <label className="check-row">
        <input type="checkbox" checked={deleteFiles} onChange={e => setDeleteFiles(e.target.checked)} />
        <span>
          Also move the {many ? 'files' : 'file'} to the Recycle Bin
          <br /><small className="muted">{managed
            ? 'This is the copy stored in your Solaced library folder.'
            : 'Warning: this is the original file in its own location, not a copy.'}</small>
        </span>
      </label>
    </Modal>
  )
}

export function NameDialog({ title, initial = '', confirm, onSubmit, onClose }: { title: string; initial?: string; confirm: string; onSubmit: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(initial)
  return (
    <Modal title={title} onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name.trim()} onClick={() => { onSubmit(name.trim()); onClose() }}>{confirm}</button></>}>
      <input className="input" style={{ width: '100%' }} value={name} autoFocus aria-label="Name"
        onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && name.trim()) { onSubmit(name.trim()); onClose() } }} />
    </Modal>
  )
}

export async function createCollection(name: string, bookIds: string[] = []) {
  await saveCollection({ id: uid(), name, createdAt: Date.now(), bookIds })
}
