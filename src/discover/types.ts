// The shared, provider-independent representation of remote books. Every
// provider adapter normalises its data into these shapes; the Discover UI
// never depends on a particular website.
import type { BookFormat } from '../lib/types'

export interface DownloadOption {
  url: string
  /** A format the reader can open, or null when it cannot (shown but not offered). */
  format: BookFormat | null
  mime: string
  label: string
  size: number | null
}

export interface RemoteLink { title: string; url: string }

export interface RemoteBook {
  providerId: string
  /** Stable id within the provider */
  id: string
  title: string
  altTitles: string[]
  authors: string[]
  coverUrl: string | null
  thumbUrl: string | null
  description: string
  genres: string[]
  language: string
  status: 'ongoing' | 'completed' | null
  chapterCount: number | null
  /** ISO dates as the provider reports them */
  updated: string | null
  published: string | null
  formats: DownloadOption[]
  /** Address of the provider's own page for this book (for attribution only) */
  pageUrl: string | null
  rights: string
  related: RemoteLink[]
  /** True when only summary data is known and details must still be fetched */
  partial: boolean
  /** Provider-internal hint for fetching details */
  detailsUrl: string | null
}

export interface SearchOptions { cursor?: string | null }

export interface SearchResult {
  items: RemoteBook[]
  /** Opaque cursor for the next page, if there is one */
  next: string | null
  total: number | null
  /** Sub-catalogues offered by the source (genres, shelves) */
  navigation: RemoteLink[]
}

export interface BrowseShelf {
  id: string
  title: string
  /** Wording used under the shelf title, if any */
  note?: string
}

export interface ProviderStatus {
  state: 'available' | 'unavailable' | 'disabled' | 'unknown'
  message: string
  checkedAt: number
}

export interface BookUpdate {
  updated: string | null
  chapterCount: number | null
  summary: string
}

export interface ContentProvider {
  id: string
  displayName: string
  /** Short attribution line, e.g. the provider's domain */
  attribution: string
  /** A one-sentence description shown in Settings */
  description: string
  capabilities: { search: boolean; browse: boolean; download: boolean; updates: boolean }
  /** Fixed reason for providers that can never be enabled */
  blocked?: string
  search?(query: string, options?: SearchOptions): Promise<SearchResult>
  /** Shelves this provider can browse (only ones backed by real data) */
  shelves?(): BrowseShelf[]
  browse?(shelfId: string, options?: SearchOptions): Promise<SearchResult>
  /** Open a sub-catalogue link returned in `navigation` or `related` */
  openFeed?(url: string, options?: SearchOptions): Promise<SearchResult>
  getBookDetails?(book: RemoteBook): Promise<RemoteBook>
  getDownloadOptions?(book: RemoteBook): Promise<DownloadOption[]>
  checkForUpdates?(book: RemoteBook, known: { updated: string | null; chapterCount: number | null }): Promise<BookUpdate | null>
  checkAvailability(): Promise<ProviderStatus>
  /** Read whatever the provider needs before shelves and search are known (e.g. an OPDS root). */
  prepare?(): Promise<void>
}

/** Links a library book to the remote item it was downloaded from. */
export interface SourceLink {
  providerId: string
  remoteId: string
  title: string
  author: string
  url: string
  updated: string | null
  chapterCount: number | null
  downloadedAt: number
}

export const emptyResult = (): SearchResult => ({ items: [], next: null, total: null, navigation: [] })
