// Loading and saving reading sessions, book indexes and milestones.
import { backend } from '../lib/backend'
import { saveKv, toast, useStore } from '../lib/store'
import type { Book } from '../lib/types'
import { countWords, newMilestones, totals, type BookIndex, type Session, type SessionData } from './stats'
import { flattenToc } from '../library/editions'

let cache: Session[] | null = null
export async function allSessions(fresh = false): Promise<Session[]> {
  if (!cache || fresh) cache = (await backend.listRecords('session')) as unknown as Session[]
  return cache
}
export function invalidateSessions() { cache = null }

export async function saveSession(s: Session) {
  await backend.saveRecord(s)
  if (cache) cache = [...cache.filter(x => x.id !== s.id), s]
}
export async function deleteSession(id: string) {
  await backend.deleteRecord(id)
  if (cache) cache = cache.filter(x => x.id !== id)
}

export function bookIndex(book: Book): BookIndex | null {
  const all = useStore.getState().kv.bookIndex as Record<string, BookIndex> | undefined
  const i = all?.[book.id]
  return i && i.fingerprint === book.fingerprint ? i : null
}

const running = new Set<string>()

/**
 * Counts the words of every chapter in the background (a few chapters per idle
 * slice), so long webnovels get exact word counts without slowing reading.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function indexInBackground(book: Book, doc: any) {
  if (bookIndex(book) || running.has(book.id) || !doc?.sections?.length) return
  running.add(book.id)
  try {
    const sections = doc.sections as { createDocument?: () => Promise<Document>; linear?: string }[]
    const starts: number[] = []
    let words = 0
    for (let i = 0; i < sections.length; i++) {
      starts.push(words)
      if (sections[i].linear === 'no' || !sections[i].createDocument) continue
      await new Promise(r => ('requestIdleCallback' in window ? (window as unknown as { requestIdleCallback: (f: () => void, o: object) => void }).requestIdleCallback(() => r(null), { timeout: 400 }) : setTimeout(r, 16)))
      try {
        const d = await sections[i].createDocument!()
        words += countWords(d.body?.textContent ?? d.documentElement?.textContent ?? '')
      } catch { /* an unreadable chapter counts as empty */ }
      if (!useStore.getState().books.some(b => b.id === book.id)) return
    }
    const index: BookIndex = { fingerprint: book.fingerprint, words, chapters: flattenToc(doc.toc).length, sections: sections.length, sectionStarts: starts, builtAt: Date.now() }
    const all = { ...((useStore.getState().kv.bookIndex ?? {}) as Record<string, BookIndex>) }
    all[book.id] = index
    // Drop indexes of books that are gone.
    const live = new Set(useStore.getState().books.map(b => b.id))
    for (const id of Object.keys(all)) if (!live.has(id)) delete all[id]
    await saveKv('bookIndex', all)
  } finally { running.delete(book.id) }
}

export function finishedDates(): Record<string, number> {
  return (useStore.getState().kv.finishedAt ?? {}) as Record<string, number>
}

export async function checkMilestones() {
  const s = useStore.getState().settings.personal
  if (!s.milestones || !s.stats) return
  const t = totals(await allSessions())
  const recorded = (useStore.getState().kv.milestones ?? {}) as Record<string, number>
  const reached = newMilestones({ ...t, finished: Object.keys(finishedDates()).length }, recorded)
  if (!reached.length) return
  const next = { ...recorded }
  for (const m of reached) next[m.id] = Date.now()
  await saveKv('milestones', next)
  // One quiet note, never more than one at a time.
  toast(`A reading milestone: ${reached[reached.length - 1].label.toLocaleLowerCase()}.`)
}

export type { Session, SessionData }
