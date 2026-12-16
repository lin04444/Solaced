// Local reading intelligence: sessions, pace, forecasts and milestones.
// All figures come from the reader's own recorded sessions; nothing is
// estimated from generic reading speeds.
import type { Book, PersonalRecord } from '../lib/types'

export interface SessionData {
  startedAt: number
  endedAt: number
  /** Active reading seconds (idle time is not counted) */
  seconds: number
  startProgress: number
  endProgress: number
  /** Words read, when the book's word count is known */
  words: number
  /** Chapters finished during the session */
  chapters: number
}

export type Session = PersonalRecord<SessionData>

export interface BookIndex {
  fingerprint: string
  words: number
  chapters: number
  sections: number
  /** Cumulative word count at the start of each spine section */
  sectionStarts: number[]
  builtAt: number
}

const DAY = 86_400_000
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export interface Totals { seconds: number; words: number; chapters: number; sessions: number; days: number }

export function totals(sessions: Session[]): Totals {
  const days = new Set<string>()
  let seconds = 0, words = 0, chapters = 0
  for (const s of sessions) {
    seconds += s.data.seconds
    words += s.data.words
    chapters += s.data.chapters
    days.add(dayKey(s.data.startedAt))
  }
  return { seconds, words, chapters, sessions: sessions.length, days: days.size }
}

/** Personal words per minute over the last 90 days, or null with too little history. */
export function wordsPerMinute(sessions: Session[], now = Date.now()): number | null {
  const recent = sessions.filter(s => now - s.data.endedAt < 90 * DAY && s.data.words > 0 && s.data.seconds >= 60)
  const secs = recent.reduce((a, s) => a + s.data.seconds, 0)
  const words = recent.reduce((a, s) => a + s.data.words, 0)
  if (secs < 15 * 60 || words < 1000) return null
  const wpm = words / (secs / 60)
  return wpm > 20 && wpm < 2000 ? wpm : null
}

/** Average active minutes per calendar day over a recent window (zero days included). */
export function minutesPerDay(sessions: Session[], now = Date.now(), window = 14): number | null {
  const from = now - window * DAY
  const recent = sessions.filter(s => s.data.endedAt >= from)
  if (!recent.length) return null
  const first = Math.min(...recent.map(s => s.data.startedAt))
  const span = Math.max(1, Math.min(window, Math.ceil((now - first) / DAY)))
  const mins = recent.reduce((a, s) => a + s.data.seconds, 0) / 60
  return mins / span
}

/** Days with reading in the last `window` days. */
export function activeDays(sessions: Session[], now = Date.now(), window = 30) {
  const from = now - window * DAY
  return new Set(sessions.filter(s => s.data.startedAt >= from).map(s => dayKey(s.data.startedAt))).size
}

export function dailyActivity(sessions: Session[], now = Date.now(), days = 14) {
  const map = new Map<string, number>()
  for (const s of sessions) map.set(dayKey(s.data.startedAt), (map.get(dayKey(s.data.startedAt)) ?? 0) + s.data.seconds)
  return Array.from({ length: days }, (_, i) => {
    const t = now - (days - 1 - i) * DAY
    return { day: dayKey(t), date: t, seconds: map.get(dayKey(t)) ?? 0 }
  })
}

export interface Forecast {
  /** Active reading minutes left, from the reader's own pace */
  minutesLeft: number | null
  /** Calendar days left at the recent daily rhythm */
  daysLeft: number | null
  chaptersPerDay: number | null
  wpm: number | null
  basis: 'words' | 'book' | null
}

export function forecast(book: Book, bookSessions: Session[], all: Session[], index: BookIndex | null, now = Date.now()): Forecast {
  const remaining = Math.max(0, 1 - book.progress)
  const wpm = wordsPerMinute(all, now)
  let minutesLeft: number | null = null
  let basis: Forecast['basis'] = null
  if (index && index.words > 0 && wpm) {
    minutesLeft = (remaining * index.words) / wpm
    basis = 'words'
  } else {
    // Without a word count: this book's own progress per active minute.
    const secs = bookSessions.reduce((a, s) => a + s.data.seconds, 0)
    const moved = bookSessions.reduce((a, s) => a + Math.max(0, s.data.endProgress - s.data.startProgress), 0)
    if (secs >= 10 * 60 && moved >= 0.02) { minutesLeft = (remaining / moved) * (secs / 60); basis = 'book' }
  }
  const perDay = minutesPerDay(all, now)
  const daysLeft = minutesLeft != null && perDay && perDay >= 1 ? Math.max(1, Math.ceil(minutesLeft / perDay)) : null
  const window = bookSessions.filter(s => now - s.data.endedAt < 14 * DAY)
  let chaptersPerDay: number | null = null
  if (window.length) {
    const first = Math.min(...window.map(s => s.data.startedAt))
    const span = Math.max(1, Math.min(14, Math.ceil((now - first) / DAY)))
    const ch = window.reduce((a, s) => a + s.data.chapters, 0)
    chaptersPerDay = ch > 0 ? ch / span : null
  }
  return { minutesLeft: remaining <= 0 ? 0 : minutesLeft, daysLeft: remaining <= 0 ? 0 : daysLeft, chaptersPerDay, wpm, basis }
}

export function formatHours(minutes: number) {
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `${Math.round(minutes)} min`
  const h = minutes / 60
  return h < 10 ? `${Math.floor(h)} h ${Math.round(minutes % 60)} min` : `${Math.round(h)} hours`
}

// ---------------- milestones ----------------

export interface Milestone { id: string; label: string; reached: (t: Totals & { finished: number }) => boolean }

export const MILESTONES: Milestone[] = [
  { id: 'first-book', label: 'First book finished', reached: t => t.finished >= 1 },
  { id: 'ten-books', label: 'Ten books finished', reached: t => t.finished >= 10 },
  { id: 'hours-10', label: '10 hours of reading', reached: t => t.seconds >= 10 * 3600 },
  { id: 'hours-100', label: '100 hours of reading', reached: t => t.seconds >= 100 * 3600 },
  { id: 'chapters-100', label: '100 chapters read', reached: t => t.chapters >= 100 },
  { id: 'chapters-1000', label: '1,000 chapters read', reached: t => t.chapters >= 1000 },
  { id: 'words-1m', label: 'One million words read', reached: t => t.words >= 1_000_000 },
]

/** Milestones newly reached, given those already recorded. */
export function newMilestones(t: Totals & { finished: number }, recorded: Record<string, number>) {
  return MILESTONES.filter(m => !recorded[m.id] && m.reached(t))
}

// ---------------- word counting ----------------

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g

export function countWords(text: string) {
  const cjk = text.match(CJK)?.length ?? 0
  const rest = text.replace(CJK, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0
  // A CJK character is closer to a syllable than a word; ~1.5 characters per word.
  return rest + Math.round(cjk / 1.5)
}
