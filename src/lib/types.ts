// Shared, strongly typed data structures for Solaced.

export type BookFormat = 'epub' | 'pdf' | 'txt' | 'md' | 'html'
export type ReadingStatus = 'unread' | 'reading' | 'finished' | 'onhold' | 'archived'

export interface Book {
  id: string
  title: string
  author: string
  description: string
  language: string
  published: string
  publisher: string
  series: string
  seriesIndex: number | null
  identifier: string
  format: BookFormat
  filePath: string
  managed: boolean
  fingerprint: string
  fileSize: number
  hasCover: boolean
  coverVersion: number
  addedAt: number
  openedAt: number | null
  status: ReadingStatus
  favorite: boolean
  progress: number
  location: string
  chapter: string
  readingSeconds: number
  profileId: string | null
  /** JSON-encoded Partial<ReadingConfig> overrides for this book */
  settings: string | null
  missing: boolean
  metadataEdited: boolean
}

export type BookPatch = Partial<Pick<Book,
  'title' | 'author' | 'description' | 'language' | 'published' | 'publisher' | 'series' |
  'seriesIndex' | 'status' | 'favorite' | 'profileId' | 'settings' | 'metadataEdited' | 'openedAt' | 'readingSeconds'>>

export interface Collection {
  id: string
  name: string
  createdAt: number
  bookIds: string[]
}

export type AnnotationKind = 'bookmark' | 'highlight' | 'note'
export type HighlightColor = 'amber' | 'sage' | 'sky' | 'rose'

export interface Annotation {
  id: string
  bookId: string
  kind: AnnotationKind
  /** CFI range (reflowable) or `pdf:<page>:<json>` (PDF) */
  location: string
  text: string
  note: string
  color: HighlightColor | ''
  chapter: string
  progress: number
  createdAt: number
  updatedAt: number
}

export interface ImportOptions {
  mode: 'managed' | 'referenced'
  libraryDir: string | null
  duplicates: 'skip' | 'keep'
}

export interface ImportReport {
  imported: Book[]
  duplicates: { path: string; existingId: string; title: string }[]
  failed: { path: string; reason: string }[]
  unsupported: number
}

export interface AppInfo {
  version: string
  dataDir: string
  dbPath: string
  coversDir: string
  backgroundsDir: string
  backupsDir: string
  logPath: string
  defaultLibraryDir: string
  schemaVersion: number
  platform: string
}

export interface BackupSummary {
  path: string
  createdAt: number
  appVersion: string
  version: number
  books: number
  collections: number
  annotations: number
  settingsKeys: string[]
  covers: number
}

// ---------------- Reading configuration ----------------

export type LayoutPreset = 'focus' | 'standard' | 'wide' | 'spread' | 'custom'
export type Flow = 'paginated' | 'scrolled'
export type Experience = 'standard' | 'pure' | 'grand'

export interface ReadingConfig {
  themeId: string
  fontFamily: string
  fontSize: number
  fontWeight: number
  letterSpacing: number
  wordSpacing: number
  lineHeight: number
  paragraphSpacing: number
  indent: number
  align: 'start' | 'justify'
  hyphenate: boolean
  ligatures: boolean
  publisherStyles: boolean
  layout: LayoutPreset
  flow: Flow
  maxWidth: number
  marginX: number
  marginY: number
  columns: 1 | 2
  columnGap: number
  position: 'center' | 'left' | 'right'
  chapterSpacing: number
  imageScale: number
  /** Controls and cursor */
  topEdge: boolean
  bottomEdge: boolean
  mouseTriggers: boolean
  autoHideMs: number
  cursorHideMs: number
  /** Open books directly in Pure Mode */
  pureByDefault: boolean
  pureHideCursor: boolean
}

export interface Profile {
  id: string
  name: string
  builtin: boolean
  config: ReadingConfig
}

export interface Theme {
  id: string
  name: string
  builtin: boolean
  bg: string
  fg: string
  link: string
  selection: string
  highlights: Record<HighlightColor, string>
}

export interface InfoToggles {
  pageNumber: boolean
  chapter: boolean
  title: boolean
  progressBar: boolean
  percent: boolean
  timeLeft: boolean
  session: boolean
  clock: boolean
}

export interface AppSettings {
  version: 1
  uiTheme: 'light' | 'dark' | 'system'
  uiScale: number
  uiFont: 'Inter' | 'system'
  motion: 'system' | 'reduced' | 'full'
  startup: 'library' | 'lastBook'
  libraryView: 'covers' | 'list' | 'text'
  librarySort: { key: 'title' | 'author' | 'opened' | 'added' | 'progress'; dir: 'asc' | 'desc' }
  defaultExperience: Experience
  defaultProfileId: string
  importMode: 'managed' | 'referenced'
  libraryDir: string | null
  duplicates: 'skip' | 'keep'
  shortcuts: Record<string, string[]>
  info: InfoToggles
  closeTocOnNavigate: boolean
  selectionMenu: boolean
  pdfFit: 'width' | 'page'
  pdfDarken: boolean
  grand: GrandSettings
}

export interface GrandSettings {
  activeChamberId: string
  libraryStyling: boolean
  lowResource: boolean
  transitions: boolean
  schedule: AtmosphereSchedule
}

export interface AtmosphereSchedule {
  enabled: boolean
  /** hour (0-23) at which each period starts */
  morning: number
  afternoon: number
  evening: number
  night: number
  /** -1..1 warmth and 0..1 dimming applied per period */
  periods: Record<'morning' | 'afternoon' | 'evening' | 'night', { warmth: number; dim: number; ambientId: string | '' }>
}

export interface TocItem {
  label: string
  href: string
  subitems?: TocItem[]
}

export interface SessionState {
  bookId: string | null
  experience: Experience
}
