import type { AppSettings, Profile, ReadingConfig, Theme } from './types'

export interface FontOption { family: string; kind: 'serif' | 'sans' | 'display'; note?: string }

/** Fonts bundled with Solaced (all SIL Open Font License 1.1). */
export const BUNDLED_FONTS: FontOption[] = [
  { family: 'Literata', kind: 'serif', note: 'Designed for long-form screen reading' },
  { family: 'EB Garamond', kind: 'serif', note: 'Classical Garamond revival' },
  { family: 'Source Serif 4', kind: 'serif', note: 'Contemporary text serif' },
  { family: 'Lora', kind: 'serif', note: 'Balanced, calligraphic serif' },
  { family: 'Libre Baskerville', kind: 'serif', note: 'Generous Baskerville for screens' },
  { family: 'Noto Serif', kind: 'serif', note: 'Wide script coverage incl. Cyrillic & Greek' },
  { family: 'Inter', kind: 'sans', note: 'Neutral grotesque' },
  { family: 'Noto Sans', kind: 'sans', note: 'Wide script coverage' },
]

/** Historical faces, used by The Grand Library but available everywhere. */
export const HISTORICAL_FONTS: FontOption[] = [
  { family: 'Cormorant Garamond', kind: 'serif', note: 'Display Garamond — best at larger sizes' },
  { family: 'Libre Caslon Text', kind: 'serif', note: 'Caslon for body text' },
  { family: 'Baskervville', kind: 'serif', note: 'Faithful Baskerville revival' },
  { family: 'IM Fell English', kind: 'display', note: '17th-century types — headings only' },
  { family: 'Bodoni Moda', kind: 'display', note: 'Didone — headings' },
  { family: 'Playfair Display', kind: 'display', note: 'Transitional display — headings' },
  { family: 'Cinzel', kind: 'display', note: 'Roman capitals — headings only' },
]

const SERIF_FALLBACK = `"Noto Serif", "Yu Mincho", "MS Mincho", "SimSun", "Batang", "Microsoft YaHei", "Malgun Gothic", serif`
const SANS_FALLBACK = `"Noto Sans", "Segoe UI", "Yu Gothic UI", "Microsoft YaHei UI", "Malgun Gothic", sans-serif`

export function fontStack(family: string): string {
  if (!family) return ''
  const all = [...BUNDLED_FONTS, ...HISTORICAL_FONTS]
  const known = all.find(f => f.family === family)
  const fallback = known?.kind === 'sans' ? SANS_FALLBACK : SERIF_FALLBACK
  return `"${family.replace(/"/g, '')}", ${fallback}`
}

export const HIGHLIGHTS_LIGHT = { amber: '#F2D98A', sage: '#C9DDB9', sky: '#BFD7EE', rose: '#F1C6CC' }
export const HIGHLIGHTS_DARK = { amber: '#6B5A1F', sage: '#3E5236', sky: '#2F4A63', rose: '#633A42' }

export const BUILTIN_THEMES: Theme[] = [
  { id: 'pure-white', name: 'Pure White', builtin: true, bg: '#FFFFFF', fg: '#000000', link: '#000000', selection: '#CFE0F5', highlights: HIGHLIGHTS_LIGHT },
  { id: 'pure-black', name: 'Pure Black', builtin: true, bg: '#000000', fg: '#FFFFFF', link: '#FFFFFF', selection: '#2E4663', highlights: HIGHLIGHTS_DARK },
  { id: 'soft-light', name: 'Soft Light', builtin: true, bg: '#F5F5F5', fg: '#202020', link: '#202020', selection: '#D3DFEC', highlights: HIGHLIGHTS_LIGHT },
  { id: 'ivory', name: 'Ivory', builtin: true, bg: '#F3EEE3', fg: '#29251F', link: '#29251F', selection: '#E0D3B5', highlights: { amber: '#EACF86', sage: '#CBD7B0', sky: '#C3D2DD', rose: '#E8C3BC' } },
  { id: 'graphite', name: 'Graphite', builtin: true, bg: '#181818', fg: '#D6D6D6', link: '#D6D6D6', selection: '#33465C', highlights: HIGHLIGHTS_DARK },
  { id: 'midnight', name: 'Midnight', builtin: true, bg: '#080808', fg: '#BEBEBE', link: '#BEBEBE', selection: '#2A3A4E', highlights: HIGHLIGHTS_DARK },
]

export const DEFAULT_CONFIG: ReadingConfig = {
  themeId: 'pure-white',
  fontFamily: 'Literata',
  fontSize: 20,
  fontWeight: 400,
  letterSpacing: 0,
  wordSpacing: 0,
  lineHeight: 1.6,
  paragraphSpacing: 0,
  indent: 1.4,
  align: 'justify',
  hyphenate: true,
  ligatures: true,
  publisherStyles: false,
  layout: 'focus',
  flow: 'paginated',
  maxWidth: 640,
  marginX: 6,
  marginY: 64,
  columns: 1,
  columnGap: 6,
  position: 'center',
  chapterSpacing: 3,
  imageScale: 100,
  topEdge: true,
  bottomEdge: true,
  mouseTriggers: true,
  autoHideMs: 2200,
  cursorHideMs: 1800,
  pureByDefault: false,
  pureHideCursor: true,
}

export const LAYOUT_PRESETS: Record<Exclude<ReadingConfig['layout'], 'custom'>, Partial<ReadingConfig>> = {
  focus: { maxWidth: 640, columns: 1, marginX: 6, marginY: 64 },
  standard: { maxWidth: 720, columns: 1, marginX: 5, marginY: 56 },
  wide: { maxWidth: 940, columns: 1, marginX: 4, marginY: 48 },
  spread: { maxWidth: 560, columns: 2, marginX: 5, marginY: 64, columnGap: 7 },
}

const profile = (id: string, name: string, c: Partial<ReadingConfig>): Profile =>
  ({ id, name, builtin: true, config: { ...DEFAULT_CONFIG, ...c } })

export const BUILTIN_PROFILES: Profile[] = [
  profile('default', 'Solaced', {}),
  profile('classic', 'Classic Literature', { themeId: 'ivory', fontFamily: 'EB Garamond', fontSize: 22, lineHeight: 1.62, layout: 'focus', maxWidth: 600, marginY: 80, indent: 1.5 }),
  profile('modern', 'Modern Fiction', { fontFamily: 'Source Serif 4', fontSize: 19, lineHeight: 1.58, layout: 'standard', maxWidth: 700, marginY: 56 }),
  profile('webnovel', 'Webnovel', { themeId: 'soft-light', fontFamily: 'Noto Sans', fontSize: 18, lineHeight: 1.75, flow: 'scrolled', layout: 'standard', maxWidth: 700, align: 'start', indent: 0, paragraphSpacing: 0.9, hyphenate: false }),
  profile('night', 'Night Reading', { themeId: 'midnight', fontFamily: 'Literata', fontSize: 20, lineHeight: 1.65, fontWeight: 380 }),
  profile('large', 'Large Display', { fontFamily: 'Literata', fontSize: 23, lineHeight: 1.6, layout: 'spread', maxWidth: 600, columns: 2, columnGap: 7, marginY: 88 }),
  profile('focus', 'Maximum Focus', { pureByDefault: true, topEdge: false, bottomEdge: false, mouseTriggers: false, pureHideCursor: true, cursorHideMs: 800 }),
]

export const DEFAULT_SETTINGS: AppSettings = {
  version: 1,
  uiTheme: 'system',
  uiScale: 1,
  uiFont: 'Inter',
  motion: 'system',
  startup: 'library',
  libraryView: 'covers',
  librarySort: { key: 'opened', dir: 'desc' },
  defaultExperience: 'standard',
  defaultProfileId: 'default',
  importMode: 'managed',
  libraryDir: null,
  duplicates: 'skip',
  shortcuts: {},
  info: { pageNumber: false, chapter: false, title: false, progressBar: false, percent: false, timeLeft: false, session: false, clock: false },
  closeTocOnNavigate: true,
  selectionMenu: true,
  pdfFit: 'width',
  pdfDarken: false,
  grand: {
    activeChamberId: 'versailles',
    libraryStyling: false,
    lowResource: false,
    transitions: true,
    schedule: {
      enabled: false,
      morning: 6, afternoon: 12, evening: 18, night: 22,
      periods: {
        morning: { warmth: 0, dim: 0, ambientId: '' },
        afternoon: { warmth: 0, dim: 0, ambientId: '' },
        evening: { warmth: 0.35, dim: 0.12, ambientId: '' },
        night: { warmth: 0.5, dim: 0.3, ambientId: '' },
      },
    },
  },
  store: { disabled: [], region: null, language: 'en', theme: 'app', heritageOnFront: false, sandbox: false, commerceUrl: null },
  watch: { folders: [], includePdf: false, openAfterImport: false },
  sources: {
    disabled: [],
    catalogs: [],
    autoImport: true,
    downloadDir: null,
    updateChecks: true,
    diagnostics: false,
    maxDownloadMb: 1024,
    provider: 'gutenberg',
  },
  personal: {
    stats: true,
    milestones: true,
    characters: false,
    timeline: false,
  },
}

export const STATUS_LABELS = {
  unread: 'Unread', reading: 'Reading', finished: 'Finished', onhold: 'On hold', archived: 'Archived',
} as const

export const FORMAT_LABELS = { epub: 'EPUB', pdf: 'PDF', txt: 'Text', md: 'Markdown', html: 'HTML' } as const
