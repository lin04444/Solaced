// Pure helpers behind the contents panel. Kept apart from the component so
// long webnovel tables of contents can be tested without a browser.
import type { TocItem } from '../lib/types'

export interface TocRow {
  item: TocItem
  depth: number
  /** Index of the row in the full flattened list. */
  index: number
  /** 1-based chapter number, or null for a volume heading. */
  chapter: number | null
  /** Index of the volume row this row belongs to, or -1. */
  volume: number
  isVolume: boolean
}

/** A table of contents is "long" when it benefits from search, jumping and grouping. */
export const LONG_TOC = 40
/** Past this many rows the list is virtualised. */
export const VIRTUAL_TOC = 300

/**
 * Flatten a table of contents. Items with children are volumes (they keep a
 * chapter number only when they point at content of their own and nothing
 * else is a volume); every leaf is a chapter.
 */
export function flattenToc(items: TocItem[]): TocRow[] {
  const rows: TocRow[] = []
  let chapter = 0
  const walk = (list: TocItem[], depth: number, volume: number) => {
    for (const item of list) {
      const isVolume = !!item.subitems?.length
      const index = rows.length
      rows.push({ item, depth, index, chapter: isVolume ? null : ++chapter, volume, isVolume })
      if (isVolume) walk(item.subitems!, depth + 1, index)
    }
  }
  walk(items, 0, -1)
  return rows
}

export const chapterCount = (rows: TocRow[]) => rows.reduce((n, r) => (r.chapter ? n + 1 : n), 0)

/** The row for the current location: the last row whose href matches. */
export function currentRow(rows: TocRow[], href: string | undefined): TocRow | null {
  if (!href) return null
  const base = href.split('#')[0]
  let exact: TocRow | null = null
  let loose: TocRow | null = null
  for (const r of rows) {
    if (r.item.href === href) exact ??= r
    else if (!loose && r.item.href.split('#')[0] === base) loose = r
  }
  return exact ?? loose
}

/**
 * Read what someone types into the jump field: "1843", "ch 1843",
 * "chapter 1843", "87%", "87.5 %".
 */
export function parseJump(text: string): { chapter: number } | { percent: number } | null {
  const t = text.trim().toLowerCase()
  const pct = t.match(/^(\d+(?:[.,]\d+)?)\s*%$/)
  if (pct) {
    const p = parseFloat(pct[1].replace(',', '.'))
    return p >= 0 && p <= 100 ? { percent: p } : null
  }
  const ch = t.match(/^(?:ch(?:apter)?\.?\s*)?(\d+)$/)
  if (ch) {
    const n = parseInt(ch[1], 10)
    return n >= 1 ? { chapter: n } : null
  }
  return null
}

/** Normalised text for matching labels: case, accents and punctuation ignored. */
const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Rows whose label contains every word of the query, or whose number is the query. */
export function searchToc(rows: TocRow[], query: string): TocRow[] {
  const q = norm(query)
  if (!q) return rows
  const words = q.split(' ')
  const num = /^\d+$/.test(q) ? parseInt(q, 10) : null
  return rows.filter(r => {
    if (num != null && r.chapter === num) return true
    const label = norm(r.item.label)
    return words.every(w => label.includes(w))
  })
}

/**
 * Which rows are visible, given collapsed volumes. A row is hidden when any
 * volume above it is collapsed.
 */
export function visibleRows(rows: TocRow[], collapsed: Set<number>): TocRow[] {
  if (!collapsed.size) return rows
  const out: TocRow[] = []
  const hidden = (r: TocRow) => {
    for (let v = r.volume; v >= 0; v = rows[v].volume) if (collapsed.has(v)) return true
    return false
  }
  for (const r of rows) if (!hidden(r)) out.push(r)
  return out
}

/** Volumes that lie wholly before the current row start collapsed. */
export function initiallyCollapsed(rows: TocRow[], current: TocRow | null): Set<number> {
  const set = new Set<number>()
  if (!current || rows.length < LONG_TOC) return set
  const ancestors = new Set<number>()
  for (let v = current.isVolume ? current.index : current.volume; v >= 0; v = rows[v].volume) ancestors.add(v)
  for (const r of rows) if (r.isVolume && r.index < current.index && !ancestors.has(r.index)) set.add(r.index)
  return set
}

export function formatPosition(chapter: number | null, total: number, fraction: number | undefined) {
  const pct = fraction == null ? '' : `${(Math.round(fraction * 1000) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
  if (chapter && total) return pct ? `Chapter ${chapter.toLocaleString()} of ${total.toLocaleString()} · ${pct}` : `Chapter ${chapter.toLocaleString()} of ${total.toLocaleString()}`
  return pct
}
