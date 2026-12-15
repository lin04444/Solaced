import type { Annotation, ReadingConfig, Theme, TocItem } from '../lib/types'
import type { GrandTypography } from './typography'

export interface Relocation {
  /** Stable location (EPUB CFI, or `pdf:<page>:<offset>`) */
  location: string
  /** Location at the end of the visible area */
  locationEnd: string
  /** Abstract location numbers (~1500 characters each) for “jump to location” */
  loc: { current: number; total: number } | null
  /** Book progress 0..1 */
  fraction: number
  chapter: string
  chapterHref: string
  /** Page within the current section (reflowable) or document (PDF) */
  page: { current: number; total: number } | null
  /** Estimated minutes left in the chapter and the book */
  minutesLeft: { chapter: number; book: number } | null
  /** Text near the start of the visible area (used for bookmark labels) */
  snippet: string
}

export interface SelectionInfo {
  text: string
  location: string
  /** Bounding rectangle in window coordinates */
  rect: { left: number; top: number; right: number; bottom: number }
  existingId?: string
}

export interface SearchHit { location: string; chapter: string; pre: string; match: string; post: string }

export interface EngineCallbacks {
  onRelocate: (r: Relocation) => void
  onSelection: (s: SelectionInfo | null) => void
  onAnnotationClick: (id: string, rect: SelectionInfo['rect']) => void
  /** Pointer movement in window coordinates (forwarded from the book frame) */
  onPointer: (x: number, y: number) => void
  onKeydown: (e: KeyboardEvent) => void
  onExternalLink: (href: string) => void
  onClick: (x: number, y: number) => void
}

export interface EngineView {
  config: ReadingConfig
  theme: Theme
  grand?: GrandTypography
  pdf: { fit: 'width' | 'page'; zoom: number; darken: boolean }
}

export interface ReaderEngine {
  readonly kind: 'reflow' | 'pdf'
  readonly toc: TocItem[]
  readonly pageCount: number | null
  open(location: string | null): Promise<void>
  apply(view: EngineView): Promise<void> | void
  next(): Promise<void>
  prev(): Promise<void>
  scroll(direction: 1 | -1): Promise<void>
  nextChapter(): Promise<void>
  prevChapter(): Promise<void>
  goTo(target: string): Promise<void>
  goToFraction(f: number): Promise<void>
  goToPage?(page: number): Promise<void>
  search(query: string, opts: { matchCase: boolean; wholeWords: boolean }, onProgress: (p: number) => void, signal: AbortSignal): AsyncGenerator<SearchHit[]>
  clearSearch(): void
  setAnnotations(list: Annotation[]): void
  clearSelection(): void
  focus(): void
  setCursorHidden(hidden: boolean): void
  destroy(): void
}

export function relocationEqual(a: Relocation | null, b: Relocation) {
  return !!a && a.location === b.location && a.fraction === b.fraction
}
