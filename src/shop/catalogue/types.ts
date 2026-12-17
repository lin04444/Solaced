import type { CatalogueSourceId, Edition, ProviderState } from '../model'

export type SearchField = 'all' | 'title' | 'author' | 'series' | 'isbn' | 'publisher' | 'genre'

export interface SearchQuery {
  text: string
  field?: SearchField
  /** Extra constraints used by curated collections */
  author?: string
  subject?: string
  publisher?: string
  /** ISO 639-1 code, e.g. "en" */
  language?: string
  order?: 'relevance' | 'newest'
  ebooksOnly?: boolean
  /** Open Library: earliest first-publication year */
  fromYear?: number
}

export interface Page { items: Edition[]; next: string | null; total: number | null }

export interface CatalogueProvider {
  id: CatalogueSourceId
  name: string
  capabilities: { prices: boolean; previews: boolean; ebookFilter: boolean; newest: boolean }
  search(q: SearchQuery, cursor: string | null, size?: number): Promise<Page>
  details(sourceId: string, base?: Edition): Promise<Edition>
  health(): { state: ProviderState; message: string; at: number }
}
