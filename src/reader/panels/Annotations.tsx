import { useMemo, useState } from 'react'
import type { Annotation, Book } from '../../lib/types'
import type { ReaderEngine } from '../engine'
import { sortByLocation } from '../locations'
import { formatDate } from '../../lib/util'
import { saveTextAs } from '../../lib/files'
import { reportError, toast } from '../../lib/store'
import { Sheet } from './Toc'

type Filter = 'all' | 'bookmark' | 'highlight' | 'note'

export function annotationsToMarkdown(book: Book, list: Annotation[]): string {
  const lines = [`# ${book.title}`, book.author ? `*${book.author}*` : '', '', `Exported from Solaced on ${new Date().toLocaleDateString()}.`, '']
  let chapter = ''
  for (const a of list) {
    if (a.chapter && a.chapter !== chapter) { chapter = a.chapter; lines.push(`## ${chapter}`, '') }
    const where = `${Math.round(a.progress * 100)}%`
    if (a.kind === 'bookmark') lines.push(`- 🔖 Bookmark (${where})${a.text ? ` — “${a.text.slice(0, 120)}”` : ''}`, '')
    else {
      lines.push(...a.text.split('\n').map(l => `> ${l}`))
      if (a.note) lines.push('', a.note)
      lines.push('', `<sub>${a.kind === 'note' ? 'Note' : 'Highlight'} · ${where}</sub>`, '')
    }
  }
  return lines.join('\n')
}

export function annotationsToText(book: Book, list: Annotation[]): string {
  const out = [book.title + (book.author ? ` — ${book.author}` : ''), '']
  for (const a of list) {
    const head = `[${a.kind}] ${a.chapter ? a.chapter + ' · ' : ''}${Math.round(a.progress * 100)}%`
    out.push(head)
    if (a.text) out.push(`"${a.text}"`)
    if (a.note) out.push(`Note: ${a.note}`)
    out.push('')
  }
  return out.join('\n')
}

export function annotationsToJson(book: Book, list: Annotation[]): string {
  return JSON.stringify({
    format: 'solaced-annotations', version: 1, exportedAt: new Date().toISOString(),
    book: { title: book.title, author: book.author, identifier: book.identifier, format: book.format },
    annotations: list.map(({ bookId: _b, ...a }) => a),
  }, null, 2)
}

export async function exportAnnotations(book: Book, list: Annotation[], kind: 'md' | 'txt' | 'json') {
  const sorted = sortByLocation(list)
  const body = kind === 'md' ? annotationsToMarkdown(book, sorted) : kind === 'txt' ? annotationsToText(book, sorted) : annotationsToJson(book, sorted)
  try {
    if (await saveTextAs(`${book.title} — annotations`, kind, body)) toast('Annotations exported')
  } catch (e) { reportError(e, 'Export failed') }
}

export function AnnotationsPanel({ book, annotations, engine, onClose, onSave, onDelete, closeOnNavigate }: {
  book: Book; annotations: Annotation[]; engine: ReaderEngine; onClose: () => void
  onSave: (a: Annotation) => void; onDelete: (a: Annotation) => void; closeOnNavigate: boolean
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return sortByLocation(annotations).filter(a => (filter === 'all' || a.kind === filter) && (!s || a.text.toLowerCase().includes(s) || a.note.toLowerCase().includes(s)))
  }, [annotations, filter, q])
  const count = (k: Filter) => k === 'all' ? annotations.length : annotations.filter(a => a.kind === k).length

  return (
    <Sheet title="Bookmarks & notes" onClose={onClose} wide head={
      <div className="search-head">
        <div className="segmented" role="group" aria-label="Show">
          {(['all', 'bookmark', 'highlight', 'note'] as Filter[]).map(f => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {{ all: 'All', bookmark: 'Bookmarks', highlight: 'Highlights', note: 'Notes' }[f]} <span className="muted">{count(f)}</span>
            </button>
          ))}
        </div>
        {annotations.length > 4 && <input className="input" type="search" placeholder="Filter" aria-label="Filter annotations" value={q} onChange={e => setQ(e.target.value)} style={{ marginTop: 8 }} />}
      </div>
    }>
      {list.length === 0 && (
        <p className="muted small" style={{ marginTop: 12 }}>
          {annotations.length === 0 ? 'Select text to highlight it or add a note. Press Ctrl+B to bookmark the current page.' : 'Nothing matches.'}
        </p>
      )}
      <ul className="ann-list">
        {list.map(a => (
          <li key={a.id} className={`ann ann-${a.kind}`}>
            <button className="ann-main" onClick={() => { engine.goTo(a.location); if (closeOnNavigate) onClose() }}>
              <span className="ann-meta">
                {a.kind === 'bookmark' ? 'Bookmark' : a.kind === 'note' ? 'Note' : 'Highlight'}
                {a.color && <i className={`hl-dot hl-${a.color}`} aria-hidden="true" />}
                · {a.chapter || 'Untitled section'} · {Math.round(a.progress * 100)}% · {formatDate(a.createdAt)}
              </span>
              {a.text && <span className="ann-text">{a.text.length > 300 ? a.text.slice(0, 300) + '…' : a.text}</span>}
              {a.note && editing !== a.id && <span className="ann-note">{a.note}</span>}
            </button>
            {editing === a.id ? (
              <div className="ann-edit" onKeyDown={e => e.stopPropagation()}>
                <textarea className="input" rows={4} value={draft} autoFocus onChange={e => setDraft(e.target.value)} aria-label="Note" />
                <div className="actions">
                  <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
                  <button className="btn primary" onClick={() => {
                    onSave({ ...a, note: draft, kind: a.kind === 'bookmark' ? 'bookmark' : draft.trim() ? 'note' : 'highlight', updatedAt: Date.now() })
                    setEditing(null)
                  }}>Save</button>
                </div>
              </div>
            ) : (
              <div className="ann-actions">
                <button className="link-btn" onClick={() => { setEditing(a.id); setDraft(a.note) }}>{a.note ? 'Edit note' : 'Add note'}</button>
                <button className="link-btn danger" onClick={() => onDelete(a)}>Remove</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {annotations.length > 0 && (
        <div className="ann-export">
          <span className="muted small">Export</span>
          <button className="link-btn" onClick={() => exportAnnotations(book, annotations, 'md')}>Markdown</button>
          <button className="link-btn" onClick={() => exportAnnotations(book, annotations, 'txt')}>Text</button>
          <button className="link-btn" onClick={() => exportAnnotations(book, annotations, 'json')}>JSON</button>
        </div>
      )}
    </Sheet>
  )
}
