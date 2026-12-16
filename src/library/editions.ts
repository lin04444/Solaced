// Edition management: recognise a newer edition of a book already in the
// library, compare the two, and move the reader's data across.
//
// Positions are EPUB CFIs. A CFI starts with the spine step of its chapter,
// which changes when chapters are inserted. Each location is therefore
// re-anchored by chapter identity (the chapter file, then its title) and
// verified against the stored text; if the text moved, it is searched for in
// the matched chapter. Nothing is ever dropped: entries that cannot be placed
// exactly keep their text and note and are reported to the reader.
import { create } from 'zustand'
import { backend } from '../lib/backend'
import { replaceBook, toast, useStore } from '../lib/store'
import type { Annotation, Book } from '../lib/types'

// ---------------- recognising editions ----------------

export const normTitle = (s: string) => s.toLocaleLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, ' ')
  .replace(/\b(vol(ume)?|book|edition|chapters?|ch)\.?\s*\d+(\s*[-–]\s*\d+)?\b/g, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const genericId = (id: string) => !id || /^urn:uuid:0{8}/.test(id) || id.length < 6

/** An existing library book that `added` is plausibly a newer edition of. */
export function findEditionCandidate(added: Book): Book | undefined {
  if (added.format !== 'epub') return undefined
  const { books, kv } = useStore.getState()
  const links = (kv.bookSources ?? {}) as Record<string, { providerId: string; remoteId: string }>
  const others = books.filter(b => b.id !== added.id && b.format === 'epub' && b.fingerprint !== added.fingerprint)
  const link = links[added.id]
  if (link) {
    const same = others.find(b => links[b.id]?.providerId === link.providerId && links[b.id]?.remoteId === link.remoteId)
    if (same) return same
  }
  if (!genericId(added.identifier)) {
    const same = others.find(b => b.identifier === added.identifier)
    if (same) return same
  }
  const t = normTitle(added.title)
  const a = normTitle(added.author)
  if (t.length < 3) return undefined
  return others.find(b => normTitle(b.title) === t && (!a || !b.author || normTitle(b.author) === a))
}

interface EditionProposal { old: Book; added: Book }
export const useEditions = create<{ proposal: EditionProposal | null }>(() => ({ proposal: null }))
export function proposeEdition(old: Book, added: Book) { useEditions.setState({ proposal: { old, added } }) }

// ---------------- loading and comparing ----------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

export interface Chapter { label: string; href: string; section: number }
export interface EditionInfo { book: Any; sections: string[]; chapters: Chapter[] }

export function flattenToc(items: { label: string; href: string; subitems?: unknown[] }[] | undefined, out: { label: string; href: string }[] = []) {
  for (const it of items ?? []) {
    out.push({ label: String(it.label ?? '').trim(), href: it.href })
    if (it.subitems?.length) flattenToc(it.subitems as never, out)
  }
  return out
}

export async function loadEdition(bookId: string): Promise<EditionInfo> {
  const { makeEpubBook } = await import('../reader/books/epub')
  const book = await makeEpubBook(await backend.readBookFile(bookId)) as Any
  const sections: string[] = book.sections.map((s: Any) => s.id)
  const chapters = flattenToc(book.toc).map(t => {
    const idx = book.resolveHref?.(t.href)?.index ?? -1
    return { label: t.label, href: t.href, section: idx }
  })
  return { book, sections, chapters }
}

export interface EditionComparison {
  oldChapters: number
  newChapters: number
  added: number
  missing: string[]
  oldSections: number
  newSections: number
}

export function compare(oldE: EditionInfo, newE: EditionInfo): EditionComparison {
  const key = (c: Chapter) => c.label.toLocaleLowerCase().replace(/\s+/g, ' ')
  const newKeys = new Set(newE.chapters.map(key))
  const oldKeys = new Set(oldE.chapters.map(key))
  return {
    oldChapters: oldE.chapters.length,
    newChapters: newE.chapters.length,
    added: newE.chapters.filter(c => !oldKeys.has(key(c))).length,
    missing: oldE.chapters.filter(c => !newKeys.has(key(c))).map(c => c.label).slice(0, 20),
    oldSections: oldE.sections.length,
    newSections: newE.sections.length,
  }
}

// ---------------- moving locations ----------------

const sectionStep = /^epubcfi\(\/6\/(\d+)(\[[^\]]*\])?!/

/** Spine index of a CFI, or -1. */
export function cfiSection(cfi: string) {
  const m = sectionStep.exec(cfi)
  return m ? Number(m[1]) / 2 - 1 : -1
}

/** Replace the spine step of a CFI with the one of another section. */
export function rebaseCfi(cfi: string, sectionCfi: string) {
  return cfi.replace(sectionStep, `epubcfi(${sectionCfi.replace(/^epubcfi\(|\)$/g, '')}!`)
}

/** The chapter title that contains spine section `index`. */
export function chapterFor(chapters: Chapter[], index: number) {
  let best: Chapter | undefined
  for (const c of chapters) if (c.section >= 0 && c.section <= index && (!best || c.section >= best.section)) best = c
  return best
}

/** Map an old spine index to the new edition: same file, else same chapter title. */
export function mapSection(oldE: Pick<EditionInfo, 'sections' | 'chapters'>, newE: Pick<EditionInfo, 'sections' | 'chapters'>, index: number): number {
  const href = oldE.sections[index]
  if (href) {
    const j = newE.sections.indexOf(href)
    if (j >= 0) return j
  }
  const ch = chapterFor(oldE.chapters, index)
  if (ch) {
    const label = ch.label.toLocaleLowerCase()
    const target = newE.chapters.find(c => c.label.toLocaleLowerCase() === label)
    if (target && target.section >= 0) return target.section + (index - ch.section)
  }
  return -1
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLocaleLowerCase()

async function sectionDoc(info: EditionInfo, index: number): Promise<Document | null> {
  try { return await info.book.sections[index]?.createDocument?.() ?? null } catch { return null }
}

/** Find `needle` in a document's text and return a range covering it. */
export function findText(doc: Document, needle: string): Range | null {
  const target = norm(needle).slice(0, 160)
  if (target.length < 3) return null
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let all = ''
  const offsets: number[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text)
    offsets.push(all.length)
    all += (n.textContent ?? '')
  }
  // Compare on a whitespace-normalised copy while keeping a map back to the originals.
  const map: number[] = []
  let flat = ''
  let prevSpace = true
  for (let i = 0; i < all.length; i++) {
    const ch = all[i]
    if (/\s/.test(ch)) { if (!prevSpace) { flat += ' '; map.push(i) } prevSpace = true }
    else { flat += ch.toLocaleLowerCase(); map.push(i); prevSpace = false }
  }
  const at = flat.indexOf(target)
  if (at < 0) return null
  const start = map[at]
  const end = map[Math.min(map.length - 1, at + norm(needle).length - 1)] + 1
  const locate = (pos: number) => {
    let k = offsets.length - 1
    while (k > 0 && offsets[k] > pos) k--
    return { node: nodes[k], offset: Math.min(pos - offsets[k], nodes[k].length) }
  }
  const s = locate(start)
  const e = locate(end)
  const range = doc.createRange()
  range.setStart(s.node, s.offset)
  range.setEnd(e.node, e.offset)
  return range
}

export interface MigrationResult {
  annotations: Annotation[]
  exact: number
  approximate: number
  unplaced: Annotation[]
  location: string
}

export async function migrate(oldE: EditionInfo, newE: EditionInfo, annotations: Annotation[], location: string): Promise<MigrationResult> {
  const CFI = await import('../vendor/foliate-js/epubcfi.js')
  const docs = new Map<number, Promise<Document | null>>()
  const doc = (i: number) => { if (!docs.has(i)) docs.set(i, sectionDoc(newE, i)); return docs.get(i)! }
  const textAt = (d: Document, cfi: string) => {
    try {
      const p = CFI.parse(cfi)
      ;(p.parent ?? p).shift()
      return (CFI.toRange(d, p) as Range).toString()
    } catch { return null }
  }
  const chapterStart = (d: Document | null, base: string) => {
    const w = d ? d.createTreeWalker(d.body ?? d.documentElement, NodeFilter.SHOW_TEXT) : null
    for (let n = w?.nextNode(); n; n = w!.nextNode()) {
      if (!n.textContent?.trim()) continue
      const r = d!.createRange()
      r.setStart(n, 0)
      return CFI.joinIndir(base, CFI.fromRange(r))
    }
    return base
  }
  const out: Annotation[] = []
  const unplaced: Annotation[] = []
  let exact = 0
  let approximate = 0
  const place = async (cfi: string, text: string): Promise<{ cfi: string; how: 'exact' | 'approx' | 'none' }> => {
    const i = cfiSection(cfi)
    if (i < 0) return { cfi, how: 'none' }
    const j = mapSection(oldE, newE, i)
    const sec = newE.book.sections[j]
    if (j < 0 || !sec) return { cfi, how: 'none' }
    const moved = rebaseCfi(cfi, sec.cfi ?? CFI.fake.fromIndex(j))
    const d = await doc(j)
    if (!d) return { cfi: moved, how: 'approx' }
    const base = sec.cfi ?? CFI.fake.fromIndex(j)
    const here = textAt(d, moved)
    if (here != null && (!text || norm(here).startsWith(norm(text).slice(0, 40)) || norm(text).startsWith(norm(here).slice(0, 40)))) return { cfi: moved, how: 'exact' }
    if (text) {
      const r = findText(d, text)
      if (r) return { cfi: CFI.joinIndir(base, CFI.fromRange(r)), how: 'exact' }
    }
    if (here != null && !text) return { cfi: moved, how: 'exact' }
    // Chapter found but the passage changed: keep the chapter start.
    return { cfi: chapterStart(d, base), how: 'approx' }
  }
  for (const a of annotations) {
    if (!a.location.startsWith('epubcfi(')) { out.push(a); continue }
    const r = await place(a.location, a.kind === 'bookmark' ? '' : a.text)
    if (r.how === 'none') { unplaced.push(a); out.push(a); continue }
    if (r.how === 'exact') exact++; else approximate++
    out.push({ ...a, location: r.cfi, updatedAt: Date.now() })
  }
  let loc = location
  if (location.startsWith('epubcfi(')) {
    const r = await place(location, '')
    loc = r.how === 'none' ? '' : r.cfi
  }
  return { annotations: out, exact, approximate, unplaced, location: loc }
}

/** Replace `old` with the newly imported `added`, keeping everything personal. */
export async function applyEdition(old: Book, added: Book, takeNewCover: boolean): Promise<{ book: Book; result: MigrationResult; archiveDir: string }> {
  const [oldE, newE, annotations] = await Promise.all([loadEdition(old.id), loadEdition(added.id), backend.listAnnotations(old.id)])
  const fresh = useStore.getState().books.find(b => b.id === old.id) ?? old
  const result = await migrate(oldE, newE, annotations, fresh.location)
  oldE.book.destroy?.(); newE.book.destroy?.()
  // The backend archives the old file and all reader data before replacing.
  const { book, archiveDir } = await backend.replaceEdition(old.id, added.id, takeNewCover)
  for (const a of result.annotations) await backend.saveAnnotation(a)
  const chapters = newE.chapters.length
  // Re-express the reading position in the new edition (progress follows on next open).
  const progress = fresh.progress * (oldE.sections.length / Math.max(1, newE.sections.length))
  await backend.saveProgress(book.id, { location: result.location, progress: Math.min(1, progress), chapter: fresh.chapter, secondsDelta: 0 })
  const updated = { ...book, location: result.location, progress: Math.min(1, progress) }
  useStore.setState({ books: useStore.getState().books.filter(b => b.id !== added.id) })
  replaceBook(updated)
  const links = { ...((useStore.getState().kv.bookSources ?? {}) as Record<string, unknown>) }
  if (links[added.id]) { links[book.id] = { ...(links[added.id] as object), chapterCount: chapters }; delete links[added.id] }
  const { saveKv } = await import('../lib/store')
  await saveKv('bookSources', links)
  if (result.unplaced.length) backend.log('warn', `edition update: ${result.unplaced.length} annotations could not be placed`)
  return { book: updated, result, archiveDir }
}

export function editionSummary(r: MigrationResult) {
  const n = r.annotations.filter(a => a.location.startsWith('epubcfi(')).length
  if (!n) return 'Your reading position was carried over.'
  const parts = [`${r.exact} of ${n} bookmarks, highlights and notes were placed exactly`]
  if (r.approximate) parts.push(`${r.approximate} at the start of their chapter, because the passage changed`)
  if (r.unplaced.length) parts.push(`${r.unplaced.length} could not be matched to a chapter and keep their old position — their text and notes are unchanged`)
  return parts.join('; ') + '.'
}

export const notify = toast
