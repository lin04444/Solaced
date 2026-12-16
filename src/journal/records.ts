// The personal journal of a book: notes, characters and timeline events.
// Stored locally as personal records, included in backups, never sent anywhere.
import { useCallback, useEffect, useState } from 'react'
import { backend } from '../lib/backend'
import { reportError } from '../lib/store'
import { uid } from '../lib/util'
import type { PersonalRecord } from '../lib/types'

export interface NoteData {
  text: string
  /** Chapter label when the note was written */
  chapter: string
  /** Reader location (CFI or pdf:…) when written from the reader */
  location: string
  progress: number
  tags: string[]
}

export interface Relationship { to: string; label: string }

export interface CharacterData {
  name: string
  altNames: string[]
  description: string
  affiliations: string[]
  relationships: Relationship[]
  firstAppearance: string
  notes: string
  /** A small local image as a data URL (kept inside the record and backups) */
  image: string | null
}

export interface EventData {
  title: string
  description: string
  chapter: string
  progress: number
  characters: string[]
  category: string
  /** Free-form in-world date, e.g. "Year 302, spring" */
  worldDate: string
  /** Position in the story's own chronology (lower first) */
  order: number
}

export type Note = PersonalRecord<NoteData>
export type Character = PersonalRecord<CharacterData>
export type StoryEvent = PersonalRecord<EventData>

type Kind = 'journal' | 'character' | 'event'

export function newRecord<T>(kind: Kind, bookId: string, data: T): PersonalRecord<T> {
  const now = Date.now()
  return { id: `${kind}-${uid()}`, kind, bookId, createdAt: now, updatedAt: now, data }
}

export const emptyNote = (chapter = '', progress = 0, location = ''): NoteData => ({ text: '', chapter, location, progress, tags: [] })
export const emptyCharacter = (): CharacterData => ({ name: '', altNames: [], description: '', affiliations: [], relationships: [], firstAppearance: '', notes: '', image: null })
export const emptyEvent = (order: number, chapter = '', progress = 0): EventData => ({ title: '', description: '', chapter, progress, characters: [], category: '', worldDate: '', order })

/** Records of one kind for one book, with save and delete. */
export function useRecords<T>(kind: Kind, bookId: string) {
  const [items, setItems] = useState<PersonalRecord<T>[] | null>(null)
  useEffect(() => {
    let live = true
    backend.listRecords(kind, bookId).then(r => { if (live) setItems(r as PersonalRecord<T>[]) }).catch(() => { if (live) setItems([]) })
    return () => { live = false }
  }, [kind, bookId])
  const save = useCallback(async (r: PersonalRecord<T>) => {
    const next = { ...r, updatedAt: Date.now() }
    try {
      await backend.saveRecord(next as PersonalRecord)
      setItems(list => [...(list ?? []).filter(x => x.id !== r.id), next])
    } catch (e) { reportError(e, 'This could not be saved') }
  }, [])
  const remove = useCallback(async (id: string) => {
    try {
      await backend.deleteRecord(id)
      setItems(list => (list ?? []).filter(x => x.id !== id))
    } catch (e) { reportError(e, 'This could not be deleted') }
  }, [])
  return { items, save, remove }
}

/** Comma-separated text ⇄ list. */
export const splitList = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean)
export const joinList = (l: string[]) => l.join(', ')

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Notes matching every word of the query in text, chapter or tags. */
export function searchNotes(notes: Note[], query: string): Note[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const sorted = [...notes].sort((a, b) => b.createdAt - a.createdAt)
  if (!words.length) return sorted
  return sorted.filter(n => {
    const hay = fold(`${n.data.text} ${n.data.chapter} ${n.data.tags.map(t => '#' + t).join(' ')}`)
    return words.every(w => hay.includes(w.replace(/^#/, '')))
  })
}

export function searchCharacters(list: Character[], query: string): Character[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const sorted = [...list].sort((a, b) => a.data.name.localeCompare(b.data.name))
  if (!words.length) return sorted
  return sorted.filter(c => {
    const hay = fold(`${c.data.name} ${c.data.altNames.join(' ')} ${c.data.affiliations.join(' ')} ${c.data.description}`)
    return words.every(w => hay.includes(w))
  })
}

/** Timeline order: the story's chronology, or where events appear in the book. */
export function orderEvents(list: StoryEvent[], by: 'story' | 'book'): StoryEvent[] {
  return [...list].sort((a, b) => by === 'story'
    ? a.data.order - b.data.order || a.data.progress - b.data.progress
    : a.data.progress - b.data.progress || a.data.order - b.data.order)
}

/** Tags written inline as #word are collected from the text. */
export function tagsIn(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{1,40})/gu), m => m[1].toLowerCase())))
}

/** Shrink a picked image to a small JPEG data URL (≤ 320 px). */
export async function imageToDataUrl(file: File, max = 320): Promise<string> {
  if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) throw new Error('Choose an image file smaller than 20 MB.')
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * scale))
    c.height = Math.max(1, Math.round(img.naturalHeight * scale))
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.85)
  } finally { URL.revokeObjectURL(url) }
}
