// What each onboarding genre, format and length means to the catalogues: the
// subjects searched for it and the words that recognise it in book metadata.
import type { FormatId, GenreId, LengthId } from '../account/types'

export interface GenreInfo {
  id: GenreId
  label: string
  /** Catalogue subject used to look for books */
  subject: string
  /** Words that recognise the genre in a book's categories (lower case) */
  match: string[]
  /** Open Library chart genre, when the service tracks one */
  chart?: string
  kind: 'fiction' | 'non-fiction' | 'serial'
}

export const GENRE_INFO: GenreInfo[] = [
  { id: 'fantasy', label: 'Fantasy', subject: 'fantasy', match: ['fantasy', 'magic', 'dragons', 'wizards'], chart: 'fantasy', kind: 'fiction' },
  { id: 'science-fiction', label: 'Science Fiction', subject: 'science fiction', match: ['science fiction', 'sci-fi', 'space', 'dystopia'], chart: 'science-fiction', kind: 'fiction' },
  { id: 'romance', label: 'Romance', subject: 'romance', match: ['romance', 'love stories'], chart: 'romance', kind: 'fiction' },
  { id: 'historical-fiction', label: 'Historical Fiction', subject: 'historical fiction', match: ['historical fiction', 'historical'], chart: 'historical-fiction', kind: 'fiction' },
  { id: 'mystery', label: 'Mystery', subject: 'mystery', match: ['mystery', 'detective', 'crime'], chart: 'mystery', kind: 'fiction' },
  { id: 'thriller', label: 'Thriller', subject: 'thriller', match: ['thriller', 'suspense'], chart: 'thriller', kind: 'fiction' },
  { id: 'adventure', label: 'Adventure', subject: 'adventure', match: ['adventure', 'action'], chart: 'adventure', kind: 'fiction' },
  { id: 'literary-fiction', label: 'Literary Fiction', subject: 'literary fiction', match: ['literary', 'literature'], chart: 'literary-fiction', kind: 'fiction' },
  { id: 'classics', label: 'Classics', subject: 'classics', match: ['classic', 'classics'], chart: 'classics', kind: 'fiction' },
  { id: 'philosophy', label: 'Philosophy', subject: 'philosophy', match: ['philosophy', 'ethics', 'stoic'], chart: 'philosophy', kind: 'non-fiction' },
  { id: 'psychology', label: 'Psychology', subject: 'psychology', match: ['psychology', 'mind', 'behavior', 'self-help'], chart: 'psychology', kind: 'non-fiction' },
  { id: 'business', label: 'Business & Economics', subject: 'business', match: ['business', 'economics', 'finance', 'management', 'money'], chart: 'business', kind: 'non-fiction' },
  { id: 'history', label: 'History', subject: 'history', match: ['history', 'war', 'civilization'], chart: 'history', kind: 'non-fiction' },
  { id: 'biography', label: 'Biography', subject: 'biography', match: ['biography', 'memoir', 'autobiography'], chart: 'biography', kind: 'non-fiction' },
  { id: 'light-novels', label: 'Light Novels', subject: 'light novels', match: ['light novel', 'isekai'], kind: 'serial' },
  { id: 'webnovels', label: 'Webnovels', subject: 'web novels', match: ['web novel', 'webnovel', 'web serial'], kind: 'serial' },
  { id: 'progression-fantasy', label: 'Progression Fantasy', subject: 'progression fantasy', match: ['progression', 'litrpg', 'gamelit'], chart: 'progression-fantasy', kind: 'serial' },
  { id: 'cultivation', label: 'Cultivation', subject: 'cultivation', match: ['cultivation', 'xianxia', 'wuxia'], kind: 'serial' },
  { id: 'contemporary-fiction', label: 'Contemporary Fiction', subject: 'contemporary fiction', match: ['contemporary', 'domestic fiction'], chart: 'contemporary-fiction', kind: 'fiction' },
]
export const genreInfo = (id: GenreId) => GENRE_INFO.find(g => g.id === id)!

export const FORMAT_INFO: { id: FormatId; label: string; note: string }[] = [
  { id: 'novels', label: 'Traditional novels', note: 'Complete, published books' },
  { id: 'webnovels', label: 'Webnovels', note: 'Serialised stories, often long-running' },
  { id: 'light-novels', label: 'Light novels', note: 'Japanese-style illustrated novels' },
  { id: 'short-stories', label: 'Short stories', note: 'Collections and novellas' },
  { id: 'non-fiction', label: 'Non-fiction', note: 'Ideas, history, lives' },
  { id: 'series', label: 'Book series', note: 'Worlds that continue' },
  { id: 'standalone', label: 'Standalone books', note: 'One story, one book' },
]

export const LENGTH_INFO: { id: LengthId; label: string; pages: [number, number] }[] = [
  { id: 'short', label: 'Short', pages: [0, 200] },
  { id: 'medium', label: 'Medium', pages: [200, 400] },
  { id: 'long', label: 'Long', pages: [400, 700] },
  { id: 'epic', label: 'Epic', pages: [700, 100_000] },
]

export const LANGUAGE_CHOICES: { id: string; label: string }[] = [
  { id: 'en', label: 'English' }, { id: 'de', label: 'German' }, { id: 'fr', label: 'French' }, { id: 'es', label: 'Spanish' },
  { id: 'it', label: 'Italian' }, { id: 'nl', label: 'Dutch' }, { id: 'pt', label: 'Portuguese' }, { id: 'ja', label: 'Japanese' },
  { id: 'ko', label: 'Korean' }, { id: 'zh', label: 'Chinese' },
]

/** Genres a book's categories point to. */
export function genresOf(categories: string[]): GenreId[] {
  const text = categories.join(' | ').toLowerCase()
  return GENRE_INFO.filter(g => g.match.some(m => text.includes(m))).map(g => g.id)
}
