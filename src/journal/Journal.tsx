// A book's journal: Notes · Characters · Timeline. Characters and Timeline
// appear only when switched on in Settings or when they already hold entries.
import { useMemo, useRef, useState } from 'react'
import type { Book } from '../lib/types'
import { backend } from '../lib/backend'
import { reportError, useStore } from '../lib/store'
import { formatDate } from '../lib/util'
import { Segmented } from '../ui/controls'
import {
  emptyCharacter, emptyEvent, emptyNote, imageToDataUrl, joinList, newRecord, orderEvents, searchCharacters, searchNotes, splitList, tagsIn, useRecords,
  type Character, type CharacterData, type EventData, type Note, type NoteData, type StoryEvent,
} from './records'

export interface ReadingPlace { chapter: string; progress: number; location: string }

type Page = 'notes' | 'characters' | 'timeline'

export function Journal({ book, place, onGo, compact }: { book: Book; place?: ReadingPlace; onGo?: (location: string) => void; compact?: boolean }) {
  const personal = useStore(s => s.settings.personal)
  const notes = useRecords<NoteData>('journal', book.id)
  const characters = useRecords<CharacterData>('character', book.id)
  const events = useRecords<EventData>('event', book.id)
  const showCharacters = personal.characters || (characters.items?.length ?? 0) > 0
  const showTimeline = personal.timeline || (events.items?.length ?? 0) > 0
  const [page, setPage] = useState<Page>('notes')
  const current: Page = (page === 'characters' && !showCharacters) || (page === 'timeline' && !showTimeline) ? 'notes' : page
  const here = place ?? { chapter: book.chapter ?? '', progress: book.progress, location: '' }

  const pages: { value: Page; label: string }[] = [{ value: 'notes', label: 'Notes' }]
  if (showCharacters) pages.push({ value: 'characters', label: 'Characters' })
  if (showTimeline) pages.push({ value: 'timeline', label: 'Timeline' })

  return (
    <div className={`journal ${compact ? 'compact' : ''}`}>
      {pages.length > 1 && <Segmented value={current} onChange={setPage} label="Journal" options={pages} />}
      {current === 'notes' && <Notes book={book} store={notes} here={here} onGo={onGo} />}
      {current === 'characters' && <Characters book={book} store={characters} here={here} />}
      {current === 'timeline' && <Timeline book={book} store={events} characters={characters.items ?? []} here={here} />}
      {!showCharacters && !showTimeline && !compact && (
        <p className="muted small">A character journal and a story timeline can be switched on in Settings → Reading history.</p>
      )}
    </div>
  )
}

type Store<T> = ReturnType<typeof useRecords<T>>

// ---------------- notes ----------------

function Notes({ book, store, here, onGo }: { book: Book; store: Store<NoteData>; here: ReadingPlace; onGo?: (location: string) => void }) {
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const list = useMemo(() => searchNotes(store.items ?? [], query), [store.items, query])

  const add = async () => {
    const text = draft.trim()
    if (!text) return
    await store.save(newRecord('journal', book.id, { ...emptyNote(here.chapter, here.progress, here.location), text, tags: tagsIn(text) }) as Note)
    setDraft('')
  }

  return (
    <div className="journal-page">
      <form className="journal-compose" onSubmit={e => { e.preventDefault(); add() }}>
        <textarea className="textarea" rows={3} value={draft} onChange={e => setDraft(e.target.value)} placeholder="A thought about this book… (#tags are collected)"
          aria-label="New note" onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add() } }} data-autofocus />
        <div className="journal-compose-row">
          <span className="muted small">{here.chapter ? `At ${here.chapter}` : `At ${Math.round(here.progress * 100)}%`}</span>
          <button className="btn primary" type="submit" disabled={!draft.trim()}>Add note</button>
        </div>
      </form>
      {(store.items?.length ?? 0) > 3 && <input className="input" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search notes and #tags" aria-label="Search notes" />}
      {store.items && store.items.length === 0 && <p className="muted small">No notes yet. Notes stay on this computer.</p>}
      <ul className="journal-list">
        {list.map(n => (
          <li key={n.id}>
            {editing === n.id ? <NoteEditor note={n} onSave={async d => { await store.save({ ...n, data: d }); setEditing(null) }} onCancel={() => setEditing(null)} /> : (
              <>
                <div className="journal-meta">
                  {n.data.chapter || `${Math.round(n.data.progress * 100)}%`} · {formatDate(n.createdAt)}
                  {n.data.tags.map(t => <button key={t} className="journal-tag" onClick={() => setQuery('#' + t)}>#{t}</button>)}
                </div>
                <div className="journal-text">{n.data.text}</div>
                <div className="journal-actions">
                  {onGo && n.data.location && <button className="link-btn" onClick={() => onGo(n.data.location)}>Go to</button>}
                  <button className="link-btn" onClick={() => setEditing(n.id)}>Edit</button>
                  <button className="link-btn" onClick={async () => { if (await backend.confirm('Delete this note?', { title: 'Delete note', okLabel: 'Delete' })) store.remove(n.id) }}>Delete</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function NoteEditor({ note, onSave, onCancel }: { note: Note; onSave: (d: NoteData) => void; onCancel: () => void }) {
  const [text, setText] = useState(note.data.text)
  const [chapter, setChapter] = useState(note.data.chapter)
  const [tags, setTags] = useState(joinList(note.data.tags))
  return (
    <form className="journal-form" onSubmit={e => { e.preventDefault(); onSave({ ...note.data, text: text.trim(), chapter: chapter.trim(), tags: Array.from(new Set([...splitList(tags).map(t => t.replace(/^#/, '').toLowerCase()), ...tagsIn(text)])) }) }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <textarea className="textarea" rows={4} value={text} onChange={e => setText(e.target.value)} aria-label="Note" autoFocus />
      <label>Chapter<input className="input" value={chapter} onChange={e => setChapter(e.target.value)} /></label>
      <label>Tags<input className="input" value={tags} onChange={e => setTags(e.target.value)} placeholder="Separated by commas" /></label>
      <div className="journal-actions"><button className="btn primary" type="submit" disabled={!text.trim()}>Save</button><button className="btn" type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

// ---------------- characters ----------------

function Characters({ book, store, here }: { book: Book; store: Store<CharacterData>; here: ReadingPlace }) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Character | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const all = store.items ?? []
  const list = useMemo(() => searchCharacters(all, query), [all, query])
  const byId = useMemo(() => new Map(all.map(c => [c.id, c])), [all])

  if (editing) return <CharacterEditor character={editing} others={all.filter(c => c.id !== editing.id)} onCancel={() => setEditing(null)}
    onSave={async c => { await store.save(c); setEditing(null); setOpen(c.id) }} />

  return (
    <div className="journal-page">
      <div className="journal-compose-row">
        {all.length > 5 ? <input className="input" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search characters" aria-label="Search characters" /> : <span />}
        <button className="btn" onClick={() => setEditing(newRecord('character', book.id, { ...emptyCharacter(), firstAppearance: here.chapter }) as Character)}>Add character</button>
      </div>
      {store.items && all.length === 0 && <p className="muted small">Keep track of who is who: names, other names, allegiances and how they are connected.</p>}
      <ul className="journal-list characters">
        {list.map(c => (
          <li key={c.id}>
            <button className="character-row" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
              {c.data.image ? <img src={c.data.image} alt="" /> : <span className="character-initial" aria-hidden>{c.data.name.slice(0, 1).toUpperCase()}</span>}
              <span><b>{c.data.name}</b>{c.data.altNames.length > 0 && <span className="muted"> · {joinList(c.data.altNames)}</span>}</span>
            </button>
            {open === c.id && (
              <div className="character-body">
                {c.data.description && <p>{c.data.description}</p>}
                <dl className="facts-list">
                  {c.data.affiliations.length > 0 && <><dt>Affiliations</dt><dd>{joinList(c.data.affiliations)}</dd></>}
                  {c.data.firstAppearance && <><dt>First appears</dt><dd>{c.data.firstAppearance}</dd></>}
                  {c.data.relationships.filter(r => byId.has(r.to)).map((r, i) => (
                    <span key={i} style={{ display: 'contents' }}><dt>{r.label || 'Related to'}</dt><dd><button className="link-btn" onClick={() => setOpen(r.to)}>{byId.get(r.to)!.data.name}</button></dd></span>
                  ))}
                </dl>
                {c.data.notes && <p className="journal-text">{c.data.notes}</p>}
                <div className="journal-actions">
                  <button className="link-btn" onClick={() => setEditing(c)}>Edit</button>
                  <button className="link-btn" onClick={async () => { if (await backend.confirm(`Delete “${c.data.name}” from the character journal?`, { title: 'Delete character', okLabel: 'Delete' })) store.remove(c.id) }}>Delete</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function CharacterEditor({ character, others, onSave, onCancel }: { character: Character; others: Character[]; onSave: (c: Character) => void; onCancel: () => void }) {
  const d = character.data
  const [f, setF] = useState({ name: d.name, alt: joinList(d.altNames), description: d.description, affiliations: joinList(d.affiliations), first: d.firstAppearance, notes: d.notes })
  const [image, setImage] = useState(d.image)
  const [rels, setRels] = useState(d.relationships)
  const file = useRef<HTMLInputElement>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const pick = async (fl: File | undefined) => {
    if (!fl) return
    try { setImage(await imageToDataUrl(fl)) } catch (e) { reportError(e, 'The image could not be used') }
  }
  const save = () => onSave({ ...character, data: {
    name: f.name.trim(), altNames: splitList(f.alt), description: f.description.trim(), affiliations: splitList(f.affiliations),
    relationships: rels.filter(r => r.to), firstAppearance: f.first.trim(), notes: f.notes.trim(), image,
  } })
  return (
    <form className="journal-form" onSubmit={e => { e.preventDefault(); if (f.name.trim()) save() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <label>Name<input className="input" value={f.name} onChange={set('name')} autoFocus required /></label>
      <label>Other names<input className="input" value={f.alt} onChange={set('alt')} placeholder="Titles, nicknames, separated by commas" /></label>
      <label>Description<textarea className="textarea" rows={3} value={f.description} onChange={set('description')} /></label>
      <label>Affiliations<input className="input" value={f.affiliations} onChange={set('affiliations')} placeholder="Houses, sects, guilds…" /></label>
      <label>First appearance<input className="input" value={f.first} onChange={set('first')} /></label>
      {others.length > 0 && (
        <fieldset className="journal-rels">
          <legend>Connections</legend>
          {rels.map((r, i) => (
            <div key={i} className="journal-rel">
              <select className="select" value={r.to} onChange={e => setRels(rels.map((x, j) => j === i ? { ...x, to: e.target.value } : x))} aria-label="Character">
                <option value="">—</option>
                {others.map(o => <option key={o.id} value={o.id}>{o.data.name}</option>)}
              </select>
              <input className="input" value={r.label} onChange={e => setRels(rels.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} placeholder="e.g. mentor, sister, rival" aria-label="Connection" />
              <button type="button" className="link-btn" onClick={() => setRels(rels.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <button type="button" className="link-btn" onClick={() => setRels([...rels, { to: '', label: '' }])}>Add a connection</button>
        </fieldset>
      )}
      <label>Notes<textarea className="textarea" rows={3} value={f.notes} onChange={set('notes')} /></label>
      <div className="journal-image">
        {image && <img src={image} alt="" />}
        <input ref={file} type="file" accept="image/*" hidden onChange={e => pick(e.target.files?.[0])} />
        <button type="button" className="btn" onClick={() => file.current?.click()}>{image ? 'Change image…' : 'Add an image…'}</button>
        {image && <button type="button" className="link-btn" onClick={() => setImage(null)}>Remove image</button>}
      </div>
      <div className="journal-actions"><button className="btn primary" type="submit" disabled={!f.name.trim()}>Save</button><button className="btn" type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

// ---------------- timeline ----------------

function Timeline({ book, store, characters, here }: { book: Book; store: Store<EventData>; characters: Character[]; here: ReadingPlace }) {
  const [by, setBy] = useState<'story' | 'book'>('story')
  const [editing, setEditing] = useState<StoryEvent | null>(null)
  const all = store.items ?? []
  const list = useMemo(() => orderEvents(all, by), [all, by])
  const names = useMemo(() => new Map(characters.map(c => [c.id, c.data.name])), [characters])

  const move = async (e: StoryEvent, dir: -1 | 1) => {
    const ordered = orderEvents(all, 'story')
    const i = ordered.findIndex(x => x.id === e.id)
    const j = i + dir
    if (j < 0 || j >= ordered.length) return
    const other = ordered[j]
    await store.save({ ...e, data: { ...e.data, order: other.data.order } })
    await store.save({ ...other, data: { ...other.data, order: e.data.order } })
  }

  if (editing) return <EventEditor event={editing} characters={characters} onCancel={() => setEditing(null)} onSave={async e => { await store.save(e); setEditing(null) }} />

  return (
    <div className="journal-page">
      <div className="journal-compose-row">
        {all.length > 1 ? <Segmented value={by} onChange={setBy} label="Order" options={[{ value: 'story', label: 'Story order' }, { value: 'book', label: 'Book order' }]} /> : <span />}
        <button className="btn" onClick={() => setEditing(newRecord('event', book.id, emptyEvent(Math.max(0, ...all.map(e => e.data.order)) + 1, here.chapter, here.progress)) as StoryEvent)}>Add event</button>
      </div>
      {store.items && all.length === 0 && <p className="muted small">Note what happens and when, in the story’s own order or as the book tells it.</p>}
      <ol className="journal-list timeline">
        {list.map(e => (
          <li key={e.id}>
            <div className="journal-meta">{[e.data.worldDate, e.data.chapter, e.data.category].filter(Boolean).join(' · ')}</div>
            <div><b>{e.data.title}</b></div>
            {e.data.description && <div className="journal-text">{e.data.description}</div>}
            {e.data.characters.some(id => names.has(id)) && <div className="muted small">{e.data.characters.map(id => names.get(id)).filter(Boolean).join(', ')}</div>}
            <div className="journal-actions">
              {by === 'story' && <><button className="link-btn" onClick={() => move(e, -1)} aria-label="Earlier in the story">Earlier</button><button className="link-btn" onClick={() => move(e, 1)} aria-label="Later in the story">Later</button></>}
              <button className="link-btn" onClick={() => setEditing(e)}>Edit</button>
              <button className="link-btn" onClick={async () => { if (await backend.confirm('Delete this event?', { title: 'Delete event', okLabel: 'Delete' })) store.remove(e.id) }}>Delete</button>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function EventEditor({ event, characters, onSave, onCancel }: { event: StoryEvent; characters: Character[]; onSave: (e: StoryEvent) => void; onCancel: () => void }) {
  const d = event.data
  const [f, setF] = useState({ title: d.title, description: d.description, chapter: d.chapter, category: d.category, worldDate: d.worldDate })
  const [who, setWho] = useState(new Set(d.characters))
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <form className="journal-form" onSubmit={e => { e.preventDefault(); if (f.title.trim()) onSave({ ...event, data: { ...d, title: f.title.trim(), description: f.description.trim(), chapter: f.chapter.trim(), category: f.category.trim(), worldDate: f.worldDate.trim(), characters: [...who] } }) }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <label>Title<input className="input" value={f.title} onChange={set('title')} autoFocus required /></label>
      <label>What happens<textarea className="textarea" rows={3} value={f.description} onChange={set('description')} /></label>
      <label>Chapter<input className="input" value={f.chapter} onChange={set('chapter')} /></label>
      <label>When, in the story<input className="input" value={f.worldDate} onChange={set('worldDate')} placeholder="e.g. Third year of the war" /></label>
      <label>Category<input className="input" value={f.category} onChange={set('category')} placeholder="e.g. battle, revelation" /></label>
      {characters.length > 0 && (
        <fieldset className="journal-rels">
          <legend>Characters</legend>
          <div className="journal-who">
            {characters.map(c => (
              <label key={c.id}><input type="checkbox" checked={who.has(c.id)} onChange={e => { const n = new Set(who); if (e.target.checked) n.add(c.id); else n.delete(c.id); setWho(n) }} /> {c.data.name}</label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="journal-actions"><button className="btn primary" type="submit" disabled={!f.title.trim()}>Save</button><button className="btn" type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}
