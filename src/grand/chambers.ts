// The Grand Library — Reading Chamber definitions.
// A chamber is a versioned, user-editable configuration: nothing about a
// chamber is hard-coded in the renderer.
import { useStore, saveKv } from '../lib/store'
import type { Flow, Theme } from '../lib/types'
import { mix, isDark } from '../lib/util'

export const CHAMBER_FORMAT = 'solaced-chamber'
export const CHAMBER_VERSION = 1

export type OrnamentCollection = 'versailles' | 'imperial' | 'venetian' | 'nocturne' | 'enlightenment' | 'sacred' | 'royal'
export type BackgroundKind = 'solid' | 'marble' | 'velvet' | 'engraving' | 'architecture' | 'damask' | 'image'
export type LightingMode = 'none' | 'candle' | 'golden' | 'moon' | 'daylight'
export type InitialStyle = 'none' | 'classical' | 'engraved' | 'gold' | 'minimal'
export type FrameStyle = 'none' | 'hairline' | 'double' | 'gilded' | 'architectural'

export interface Chamber {
  id: string
  name: string
  numeral: string
  description: string
  builtin: boolean
  palette: {
    surround: string   // the room around the page
    surroundDeep: string
    surface: string    // the reading surface
    text: string
    accent: string     // gilding / brass
    muted: string      // secondary text
  }
  background: {
    kind: BackgroundKind
    imagePath: string | null
    opacity: number    // 0..1
    brightness: number // 0.4..1.6
    saturation: number // 0..2
    blur: number       // px
    contrast: number   // 0.5..1.5
    vignette: number   // 0..1
    position: 'center' | 'top' | 'bottom'
    scale: number      // 1..3
  }
  surface: { width: number; padding: number; frame: FrameStyle; shadow: number; inset: number }
  typography: {
    body: string
    heading: string
    headingScale: number
    fontSize: number
    lineHeight: number
    letterSpacing: number
    paragraphSpacing: number
    align: 'start' | 'justify'
    initial: InitialStyle
    initialSize: number
    chapterOpenings: boolean
  }
  ornament: {
    collection: OrnamentCollection
    intensity: 0 | 1 | 2 | 3 | 4
    elements: { frame: boolean; corners: boolean; flourishes: boolean; architecture: boolean; fleurons: boolean; sceneBreaks: boolean }
  }
  marginalia: { runningTitle: 'none' | 'book' | 'chapter'; folio: 'none' | 'bottom' | 'top'; folioStyle: 'arabic' | 'roman' | 'ornamented'; chapterIndicator: boolean; progress: boolean }
  lighting: { mode: LightingMode; intensity: number; vignette: number; static: boolean }
  audio: { playlistId: string | null; ambient: Record<string, number>; suggestion: string }
  transitions: { enabled: boolean; style: 'fade' | 'reveal'; duration: number }
  layout: { flow: Flow | 'inherit'; columns: 1 | 2 | 0 }
}

const base = (c: Partial<Chamber> & Pick<Chamber, 'id' | 'name' | 'numeral' | 'description' | 'palette'>, extra: {
  background?: Partial<Chamber['background']>; surface?: Partial<Chamber['surface']>; typography?: Partial<Chamber['typography']>
  ornament?: Partial<Chamber['ornament']>; lighting?: Partial<Chamber['lighting']>; audio?: Partial<Chamber['audio']>; marginalia?: Partial<Chamber['marginalia']>
}): Chamber => ({
  builtin: true,
  background: { kind: 'solid', imagePath: null, opacity: 1, brightness: 1, saturation: 1, blur: 0, contrast: 1, vignette: 0.35, position: 'center', scale: 1, ...extra.background },
  surface: { width: 620, padding: 72, frame: 'double', shadow: 0.35, inset: 40, ...extra.surface },
  typography: { body: 'EB Garamond', heading: 'Cormorant Garamond', headingScale: 1, fontSize: 21, lineHeight: 1.62, letterSpacing: 0, paragraphSpacing: 0, align: 'justify', initial: 'classical', initialSize: 3.4, chapterOpenings: true, ...extra.typography },
  ornament: { collection: 'versailles', intensity: 2, elements: { frame: true, corners: true, flourishes: true, architecture: true, fleurons: true, sceneBreaks: true }, ...extra.ornament },
  marginalia: { runningTitle: 'chapter', folio: 'bottom', folioStyle: 'ornamented', chapterIndicator: false, progress: false, ...extra.marginalia },
  lighting: { mode: 'none', intensity: 0.5, vignette: 0.4, static: true, ...extra.lighting },
  audio: { playlistId: null, ambient: {}, suggestion: '', ...extra.audio },
  transitions: { enabled: true, style: 'fade', duration: 700 },
  layout: { flow: 'inherit', columns: 0 },
  ...c,
})

export const BUILTIN_CHAMBERS: Chamber[] = [
  base({
    id: 'versailles', name: 'Versailles', numeral: 'I',
    description: 'French royal Baroque: an ivory page, restrained gold and pale marble — bright, symmetrical and luxurious.',
    palette: { surround: '#E9E4DA', surroundDeep: '#D8D0C1', surface: '#FBF7EE', text: '#2A2520', accent: '#A8843F', muted: '#8B7F6C' },
  }, {
    background: { kind: 'marble', opacity: 0.85, vignette: 0.25 },
    typography: { body: 'EB Garamond', heading: 'Cormorant Garamond', initial: 'gold' },
    ornament: { collection: 'versailles', intensity: 3 },
    lighting: { mode: 'daylight', intensity: 0.35 },
    audio: { suggestion: 'French harpsichord — Couperin, Rameau — with restrained room ambience.', ambient: { library: 0.25 } },
  }),
  base({
    id: 'imperial', name: 'The Imperial Library', numeral: 'II',
    description: 'A monumental palace library: deep emerald, antique gold and warm ivory between fluted columns.',
    palette: { surround: '#123326', surroundDeep: '#0B231A', surface: '#F4EEDF', text: '#272218', accent: '#B8954B', muted: '#7E7158' },
  }, {
    background: { kind: 'architecture', opacity: 0.55, vignette: 0.5 },
    typography: { body: 'Libre Caslon Text', heading: 'Cinzel', headingScale: 0.82, fontSize: 19, lineHeight: 1.66, initial: 'classical' },
    ornament: { collection: 'imperial', intensity: 3 },
    lighting: { mode: 'golden', intensity: 0.45 },
    audio: { suggestion: 'Bach and Corelli with quiet library ambience.', ambient: { library: 0.3 } },
  }),
  base({
    id: 'venetian', name: 'Venetian Salon', numeral: 'III',
    description: 'A music salon on the Grand Canal: burgundy velvet, muted gold, amber light and a soft cream page.',
    palette: { surround: '#4A1820', surroundDeep: '#2F0E13', surface: '#F6EEDC', text: '#2B211C', accent: '#B48A4A', muted: '#836E5A' },
  }, {
    background: { kind: 'velvet', opacity: 0.9, vignette: 0.55 },
    typography: { body: 'Lora', heading: 'Playfair Display', headingScale: 0.9, fontSize: 19, lineHeight: 1.66, initial: 'engraved' },
    ornament: { collection: 'venetian', intensity: 2 },
    lighting: { mode: 'candle', intensity: 0.5 },
    audio: { suggestion: 'Vivaldi and Venetian chamber music by a gentle fire.', ambient: { fire: 0.3 } },
  }),
  base({
    id: 'nocturne', name: 'Nocturne', numeral: 'IV',
    description: 'Night reading in near-black and antique gold. The most restrained chamber: delicate lines, little else.',
    palette: { surround: '#060606', surroundDeep: '#000000', surface: '#0C0C0B', text: '#CFC6B4', accent: '#8C7444', muted: '#7A715F' },
  }, {
    background: { kind: 'solid', vignette: 0.6 },
    surface: { frame: 'hairline', shadow: 0, padding: 64 },
    typography: { body: 'EB Garamond', heading: 'Cormorant Garamond', initial: 'minimal', fontSize: 21, lineHeight: 1.65 },
    ornament: { collection: 'nocturne', intensity: 1 },
    marginalia: { runningTitle: 'none', folio: 'bottom', folioStyle: 'arabic' },
    lighting: { mode: 'moon', intensity: 0.25 },
    audio: { suggestion: 'Quiet piano with rain or night ambience.', ambient: { rain: 0.25 } },
  }),
  base({
    id: 'enlightenment', name: 'The Enlightenment', numeral: 'V',
    description: 'A neoclassical study of reason: warm white, pale stone, muted brass, fine lines and generous space.',
    palette: { surround: '#F3F0EA', surroundDeep: '#E4DFD5', surface: '#FFFDF9', text: '#23211E', accent: '#9A8158', muted: '#8A8274' },
  }, {
    background: { kind: 'engraving', opacity: 0.5, vignette: 0.15 },
    surface: { frame: 'hairline', shadow: 0.15, padding: 80 },
    typography: { body: 'Baskervville', heading: 'Baskervville', headingScale: 0.9, fontSize: 20, lineHeight: 1.62, initial: 'minimal' },
    ornament: { collection: 'enlightenment', intensity: 1 },
    marginalia: { runningTitle: 'book', folio: 'bottom', folioStyle: 'roman' },
    lighting: { mode: 'none' },
    audio: { suggestion: 'Classical chamber music; a neutral room.', ambient: {} },
  }),
  base({
    id: 'sacred', name: 'Sacred Baroque', numeral: 'VI',
    description: 'Monumental architecture in dark marble and charcoal, with gold engraved framing and dramatic, restrained light.',
    palette: { surround: '#1B1A1A', surroundDeep: '#0D0C0C', surface: '#F1EADB', text: '#241F18', accent: '#B08C45', muted: '#7C6F59' },
  }, {
    background: { kind: 'marble', opacity: 0.6, brightness: 0.55, vignette: 0.6 },
    typography: { body: 'EB Garamond', heading: 'Cinzel', headingScale: 0.8, initial: 'gold', fontSize: 21 },
    ornament: { collection: 'sacred', intensity: 3 },
    lighting: { mode: 'golden', intensity: 0.4 },
    audio: { suggestion: 'Organ music and spacious instrumental works.', ambient: {} },
  }),
  base({
    id: 'royal', name: 'The Royal Study', numeral: 'VII',
    description: 'An eighteenth-century private study: deep navy, antique brass and fine engraved geometry.',
    palette: { surround: '#141D33', surroundDeep: '#0B1222', surface: '#F3EEE2', text: '#22211F', accent: '#A88A55', muted: '#7A7462' },
  }, {
    background: { kind: 'damask', opacity: 0.5, vignette: 0.45 },
    typography: { body: 'Libre Caslon Text', heading: 'IM Fell English', headingScale: 0.95, fontSize: 19, lineHeight: 1.65, initial: 'engraved' },
    ornament: { collection: 'royal', intensity: 2 },
    lighting: { mode: 'candle', intensity: 0.35 },
    audio: { suggestion: 'Harpsichord and string ensembles with a quiet fire.', ambient: { fire: 0.2 } },
  }),
]

export function allChambers(): Chamber[] {
  const custom = (useStore.getState().kv.chambers as Chamber[] | undefined) ?? []
  return [...BUILTIN_CHAMBERS.map(b => custom.find(c => c.id === b.id) ?? b), ...custom.filter(c => !BUILTIN_CHAMBERS.some(b => b.id === c.id))]
}

export function chamberById(id: string): Chamber {
  return allChambers().find(c => c.id === id) ?? BUILTIN_CHAMBERS[0]
}

export function saveChamber(c: Chamber) {
  const custom = ((useStore.getState().kv.chambers as Chamber[] | undefined) ?? []).filter(x => x.id !== c.id)
  return saveKv('chambers', [...custom, c])
}

export function removeChamberOverride(id: string) {
  const custom = ((useStore.getState().kv.chambers as Chamber[] | undefined) ?? []).filter(x => x.id !== id)
  return saveKv('chambers', custom)
}

/** Validate and normalise an imported chamber (unknown fields fall back to defaults). */
export function normaliseChamber(raw: unknown): Chamber {
  const r = raw as Partial<Chamber> & Record<string, unknown>
  if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !r.palette) throw new Error('This file does not describe a Reading Chamber.')
  const d = BUILTIN_CHAMBERS[0]
  const hex = (v: unknown, f: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : f
  const p = r.palette as Partial<Chamber['palette']>
  return {
    ...d, ...r,
    builtin: false,
    numeral: typeof r.numeral === 'string' ? r.numeral.slice(0, 6) : '✦',
    name: r.name.slice(0, 80),
    description: typeof r.description === 'string' ? r.description.slice(0, 400) : '',
    palette: { surround: hex(p.surround, d.palette.surround), surroundDeep: hex(p.surroundDeep, d.palette.surroundDeep), surface: hex(p.surface, d.palette.surface), text: hex(p.text, d.palette.text), accent: hex(p.accent, d.palette.accent), muted: hex(p.muted, d.palette.muted) },
    background: { ...d.background, ...(r.background ?? {}), imagePath: null },
    surface: { ...d.surface, ...(r.surface ?? {}) },
    typography: { ...d.typography, ...(r.typography ?? {}) },
    ornament: { ...d.ornament, ...(r.ornament ?? {}), elements: { ...d.ornament.elements, ...(r.ornament?.elements ?? {}) } },
    marginalia: { ...d.marginalia, ...(r.marginalia ?? {}) },
    lighting: { ...d.lighting, ...(r.lighting ?? {}) },
    audio: { ...d.audio, ...(r.audio ?? {}), playlistId: null },
    transitions: { ...d.transitions, ...(r.transitions ?? {}) },
    layout: { ...d.layout, ...(r.layout ?? {}) },
  } as Chamber
}

/** The reading theme a chamber implies for the book itself. */
export function chamberTheme(c: Chamber): Theme {
  const dark = isDark(c.palette.surface)
  const hl = (h: string) => mix(c.palette.surface, h, dark ? 0.35 : 0.45)
  return {
    id: `chamber:${c.id}`, name: c.name, builtin: true,
    bg: c.palette.surface, fg: c.palette.text, link: c.palette.text,
    selection: mix(c.palette.surface, c.palette.accent, dark ? 0.35 : 0.3),
    highlights: { amber: hl('#E0B030'), sage: hl('#7FA060'), sky: hl('#6A93C0'), rose: hl('#C87080') },
  }
}
