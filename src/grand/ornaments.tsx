// Original SVG ornaments for The Grand Library. Every ornament is drawn here as
// vector paths (no external artwork), coloured with the chamber's accent.
import type { OrnamentCollection } from './chambers'

const svg = (viewBox: string, body: string, color: string, sw = 1.2) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

export const svgUri = (s: string) => `data:image/svg+xml,${encodeURIComponent(s)}`

/** Reflect a fragment across the diagonal y = x (corner symmetry). */
const diag = (body: string) => `<g>${body}</g><g transform="matrix(0 1 1 0 0 0)">${body}</g>`
/** Reflect a fragment horizontally around x = w/2. */
const mirrorX = (body: string, w: number) => `<g>${body}</g><g transform="matrix(-1 0 0 1 ${w} 0)">${body}</g>`

// ---------------------------------------------------------------- corners
const CORNERS: Record<OrnamentCollection, (c: string) => string> = {
  versailles: c => `
    <path d="M10 118 V42 Q10 10 42 10 H118" stroke-width="1"/>
    <path d="M16 118 V46 Q16 16 46 16 H118" stroke-width=".6" opacity=".7"/>
    ${diag(`
      <path d="M24 104 C24 66 34 42 56 33 C73 26 86 33 82 45 C79 54 67 55 64 47 C62 41 67 37 71 39"/>
      <path d="M28 78 C34 70 43 68 49 72"/>
      <path d="M33 60 q9 -3 14 4"/>
      <path d="M24 104 q-3 6 0 10 q3 -4 0 -10z" fill="${c}" stroke="none"/>
    `)}
    <path d="M27 17 L30 27 L27 37 L24 27 Z M17 27 L27 24 L37 27 L27 30 Z" fill="${c}" stroke="none" opacity=".9"/>
    <circle cx="27" cy="27" r="2.2" fill="${c}" stroke="none"/>`,
  imperial: c => `
    <path d="M8 118 V8 H118"/>
    <path d="M14 118 V14 H118" stroke-width=".6"/>
    <path d="M22 64 V22 H64 V52 H34 V34 H52 V44 H42"/>
    ${diag(`
      ${[0, 1, 2, 3].map(i => `<ellipse cx="22" cy="${80 + i * 10}" rx="2.4" ry="5" transform="rotate(${i % 2 ? 28 : -28} 22 ${80 + i * 10})" fill="${c}" stroke="none" opacity=".85"/>`).join('')}
    `)}`,
  venetian: c => `
    <path d="M10 118 V10 H118" stroke-width=".8"/>
    <circle cx="28" cy="21" r="7"/><circle cx="35" cy="28" r="7"/><circle cx="28" cy="35" r="7"/><circle cx="21" cy="28" r="7"/>
    <circle cx="28" cy="28" r="2.2" fill="${c}" stroke="none"/>
    ${diag(`
      <path d="M28 46 C28 70 38 82 58 84 C70 85 76 76 70 70 C65 65 58 69 61 74"/>
      <path d="M28 96 C30 104 34 110 40 114" stroke-width=".8"/>
    `)}`,
  nocturne: c => `
    <path d="M14 96 V14 H96" stroke-width=".7"/>
    <path d="M14 5 L15.6 12.4 L23 14 L15.6 15.6 L14 23 L12.4 15.6 L5 14 L12.4 12.4 Z" fill="${c}" stroke="none"/>`,
  enlightenment: c => `
    <path d="M8 104 V8 H104" stroke-width=".8"/>
    <path d="M14 104 V14 H104" stroke-width=".5"/>
    <circle cx="26" cy="26" r="6" stroke-width=".8"/>
    <circle cx="26" cy="26" r="1.4" fill="${c}" stroke="none"/>
    ${diag(`<path d="M26 40 V52 M22 46 H30" stroke-width=".6"/>`)}`,
  sacred: c => `
    <path d="M6 118 V32 H18 V18 H32 V6 H118"/>
    <path d="M14 118 V40 H26 V26 H40 V14 H118" stroke-width=".6"/>
    ${Array.from({ length: 7 }, (_, i) => { const a = (i / 6) * Math.PI / 2; return `<path d="M${34 + Math.cos(a) * 9} ${34 + Math.sin(a) * 9} L${34 + Math.cos(a) * 18} ${34 + Math.sin(a) * 18}" stroke-width=".8"/>` }).join('')}
    <circle cx="34" cy="34" r="5"/><circle cx="34" cy="34" r="1.8" fill="${c}" stroke="none"/>`,
  royal: c => `
    <path d="M8 118 V8 H118" stroke-width=".9"/>
    <path d="M13 118 V13 H118" stroke-width=".5"/>
    <circle cx="30" cy="24" r="9" stroke-width=".8"/><circle cx="24" cy="30" r="9" stroke-width=".8"/><circle cx="30" cy="30" r="9" stroke-width=".8"/>
    <circle cx="28" cy="28" r="1.8" fill="${c}" stroke="none"/>
    ${diag(`<path d="M22 54 L26 60 L22 66 L18 60 Z" fill="${c}" stroke="none" opacity=".8"/>`)}`,
}

export function cornerSvg(col: OrnamentCollection, color: string) {
  return svg('0 0 120 120', CORNERS[col](color), color)
}

// ---------------------------------------------------------------- horizontal flourishes
const BANDS: Record<OrnamentCollection, (c: string, len: number) => string> = {
  versailles: (c, l) => mirrorX(`
    <path d="M${120 - l} 12 H84" stroke-width=".8"/>
    <path d="M84 12 C92 12 96 5 102 5 C108 5 110 11 106 14 C102 17 98 13 101 10"/>
    <circle cx="${120 - l}" cy="12" r="1.2" fill="${c}" stroke="none"/>
  `, 240) + `<path d="M120 1 C125 7 125 17 120 23 C115 17 115 7 120 1Z" fill="${c}" stroke="none"/>`,
  imperial: (c, l) => mirrorX(`
    <path d="M${120 - l} 12 H96" stroke-width=".8"/>
    ${[0, 1, 2].map(i => `<ellipse cx="${100 + i * 5}" cy="${i % 2 ? 15 : 9}" rx="1.8" ry="3.6" transform="rotate(${i % 2 ? 60 : -60} ${100 + i * 5} ${i % 2 ? 15 : 9})" fill="${c}" stroke="none"/>`).join('')}
  `, 240) + `<circle cx="120" cy="12" r="5"/><circle cx="120" cy="12" r="1.8" fill="${c}" stroke="none"/>`,
  venetian: (c, l) => mirrorX(`
    <path d="M${120 - l} 12 C${120 - l * 0.6} 12 92 4 104 8 C110 10 110 16 105 16" stroke-width=".9"/>
  `, 240) + `<circle cx="120" cy="7" r="4"/><circle cx="125" cy="12" r="4"/><circle cx="120" cy="17" r="4"/><circle cx="115" cy="12" r="4"/><circle cx="120" cy="12" r="1.4" fill="${c}" stroke="none"/>`,
  nocturne: (c, l) => mirrorX(`<path d="M${120 - l} 12 H110" stroke-width=".6"/>`, 240) +
    `<path d="M120 6 L121.2 10.8 L126 12 L121.2 13.2 L120 18 L118.8 13.2 L114 12 L118.8 10.8 Z" fill="${c}" stroke="none"/>`,
  enlightenment: (_c, l) => mirrorX(`<path d="M${120 - l} 12 H112" stroke-width=".6"/>`, 240) + `<circle cx="120" cy="12" r="3.4" stroke-width=".7"/>`,
  sacred: (c, l) => mirrorX(`
    <path d="M${120 - l} 12 H104" stroke-width=".8"/>
    <path d="M${120 - l} 16 H100" stroke-width=".5"/>
  `, 240) + Array.from({ length: 9 }, (_, i) => { const a = Math.PI + (i / 8) * Math.PI; return `<path d="M${120 + Math.cos(a) * 6} ${16 + Math.sin(a) * 6} L${120 + Math.cos(a) * 13} ${16 + Math.sin(a) * 13}" stroke-width=".7"/>` }).join('') + `<circle cx="120" cy="16" r="3" fill="${c}" stroke="none"/>`,
  royal: (c, l) => mirrorX(`
    <path d="M${120 - l} 10 H100" stroke-width=".6"/><path d="M${120 - l} 14 H100" stroke-width=".6"/>
    <path d="M104 12 L107 9 L110 12 L107 15 Z" fill="${c}" stroke="none"/>
  `, 240) + `<circle cx="116" cy="12" r="5.5" stroke-width=".8"/><circle cx="124" cy="12" r="5.5" stroke-width=".8"/>`,
}

export function bandSvg(col: OrnamentCollection, color: string, len = 110) {
  return svg('0 0 240 24', BANDS[col](color, len), color)
}

// ---------------------------------------------------------------- fleurons (chapter endings)
const hedera = (c: string) => `
  <path d="M60 30 C47 24 41 15 46 9.5 C50.5 5 57.5 7 60 12.5 C62.5 7 69.5 5 74 9.5 C79 15 73 24 60 30 Z" fill="${c}" stroke="none"/>
  <path d="M60 30 C60 35 55.5 37 53 34.5" stroke-width="1.1"/>`

const FLEURONS: Record<OrnamentCollection, (c: string) => string> = {
  versailles: c => hedera(c) + mirrorX(`<path d="M30 20 H42" stroke-width=".7"/>`, 120),
  venetian: c => hedera(c),
  royal: c => hedera(c) + mirrorX(`<path d="M36 20 L39 17 L42 20 L39 23 Z" fill="${c}" stroke="none"/>`, 120),
  imperial: c => `<path d="M60 8 L66 20 L60 32 L54 20 Z" fill="${c}" stroke="none"/>` + mirrorX(`<path d="M44 20 L48 16 L52 20 L48 24 Z" fill="${c}" stroke="none" opacity=".75"/><path d="M28 20 H40" stroke-width=".7"/>`, 120),
  sacred: c => `<path d="M60 6 L64 20 L60 34 L56 20 Z M46 20 L60 16 L74 20 L60 24 Z" fill="${c}" stroke="none"/><circle cx="60" cy="20" r="7" stroke-width=".8"/>`,
  enlightenment: c => `<circle cx="60" cy="20" r="4" stroke-width=".8"/><circle cx="60" cy="20" r="1.2" fill="${c}" stroke="none"/>` + mirrorX(`<path d="M34 20 H52" stroke-width=".6"/>`, 120),
  nocturne: c => `<path d="M60 12 L61.6 18.4 L68 20 L61.6 21.6 L60 28 L58.4 21.6 L52 20 L58.4 18.4 Z" fill="${c}" stroke="none"/>`,
}

export function fleuronUri(col: OrnamentCollection, color: string) {
  return svgUri(svg('0 0 120 40', FLEURONS[col](color), color))
}

export function sceneBreakUri(col: OrnamentCollection, color: string) {
  return svgUri(bandSvg(col, color, 44))
}

// ---------------------------------------------------------------- column capitals
export function capitalSvg(col: OrnamentCollection, color: string) {
  const ionic = `
    <path d="M4 34 H56" /><path d="M8 30 H52" stroke-width=".7"/>
    <path d="M6 22 C6 14 14 12 18 16 C21 19 18 24 14 22" /><path d="M54 22 C54 14 46 12 42 16 C39 19 42 24 46 22" />
    <path d="M14 12 H46" /><path d="M10 8 H50 V4 H10 Z" />`
  const doric = `<path d="M6 34 H54"/><path d="M10 28 H50"/><path d="M4 8 H56 V2 H4 Z"/><path d="M8 14 H52 L48 24 H12 Z"/>`
  const body = col === 'enlightenment' || col === 'sacred' ? doric : ionic
  return svg('0 0 60 36', body, color, 1)
}
export function baseSvg(color: string) {
  return svg('0 0 60 20', `<path d="M8 2 H52"/><path d="M6 7 C6 5 54 5 54 7"/><path d="M4 12 H56"/><path d="M2 18 H58"/>`, color, 1)
}

// ---------------------------------------------------------------- background patterns
export function damaskTile(fg: string) {
  const motif = `
    <path d="M40 8 C52 22 56 40 40 58 C24 40 28 22 40 8Z"/>
    <path d="M40 20 C46 28 47 38 40 46 C33 38 34 28 40 20Z" fill="${fg}" stroke="none" opacity=".55"/>
    <path d="M40 58 C40 66 34 72 26 72 M40 58 C40 66 46 72 54 72"/>
    <path d="M26 72 C20 72 18 66 22 63 M54 72 C60 72 62 66 58 63"/>
    <path d="M40 58 V84"/>
    <path d="M40 84 L44 90 L40 96 L36 90 Z" fill="${fg}" stroke="none"/>`
  return svg('0 0 80 120', motif + `<g transform="translate(-40 60)">${motif}</g><g transform="translate(40 60)">${motif}</g><g transform="translate(-40 -60)">${motif}</g><g transform="translate(40 -60)">${motif}</g>`, fg, 1.1)
}

export function hatchTile(fg: string) {
  return svg('0 0 8 8', `<path d="M-2 10 L10 -2 M-2 2 L2 -2 M6 10 L10 6" />`, fg, .5)
}

export function colonnadeSvg(fg: string, w: number, h: number) {
  // A receding arcade drawn in fine engraved lines: a row of round arches on piers.
  const bays = Math.max(3, Math.round(w / 220))
  const bw = w / bays
  const springing = h * 0.42
  let body = ''
  for (let i = 0; i < bays; i++) {
    const x0 = i * bw, x1 = x0 + bw
    const pier = bw * 0.12
    const r = (bw - 2 * pier) / 2
    const cx = x0 + bw / 2
    body += `<path d="M${x0 + pier} ${h} V${springing} A${r} ${r} 0 0 1 ${x1 - pier} ${springing} V${h}"/>`
    body += `<path d="M${x0 + pier * 1.4} ${h} V${springing + 4} A${r - pier * 0.4} ${r - pier * 0.4} 0 0 1 ${x1 - pier * 1.4} ${springing + 4} V${h}" stroke-width=".5"/>`
    body += `<path d="M${cx - 6} ${springing - r - 2} L${cx} ${springing - r - 14} L${cx + 6} ${springing - r - 2}" stroke-width=".7"/>`
    body += `<path d="M${x0} ${springing} H${x0 + pier * 1.2} M${x1 - pier * 1.2} ${springing} H${x1}" stroke-width="1.4"/>`
    for (let k = 1; k < 4; k++) body += `<path d="M${x0 + (pier / 4) * k} ${springing} V${h}" stroke-width=".35"/>`
  }
  body += `<path d="M0 ${springing - bw * 0.5} H${w}" stroke-width=".8"/><path d="M0 ${springing - bw * 0.5 - 10} H${w}" stroke-width=".5"/><path d="M0 ${springing - bw * 0.5 - 14} H${w}" stroke-width="1.2"/>`
  return svg(`0 0 ${w} ${h}`, body, fg, .9)
}

export function engravingSvg(fg: string, w: number, h: number) {
  // A single monumental engraved arch behind the page, with hatching in its soffit.
  const cx = w / 2, r = Math.min(w * 0.42, h * 0.5)
  const base = h * 0.96, spring = base - r * 0.9
  let hatch = ''
  for (let a = 0; a <= 180; a += 4) {
    const t = (a * Math.PI) / 180
    const x1 = cx - Math.cos(t) * r, y1 = spring - Math.sin(t) * r
    const x2 = cx - Math.cos(t) * (r + 26), y2 = spring - Math.sin(t) * (r + 26)
    hatch += `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)}" stroke-width=".4"/>`
  }
  const body = `
    <path d="M${cx - r} ${base} V${spring} A${r} ${r} 0 0 1 ${cx + r} ${spring} V${base}"/>
    <path d="M${cx - r - 26} ${base} V${spring} A${r + 26} ${r + 26} 0 0 1 ${cx + r + 26} ${spring} V${base}"/>
    ${hatch}
    <path d="M${cx - 12} ${spring - r - 30} H${cx + 12} L${cx + 8} ${spring - r - 4} H${cx - 8} Z"/>
    <path d="M${cx - r - 60} ${base} H${cx + r + 60}" stroke-width="1.4"/>`
  return svg(`0 0 ${w} ${h}`, body, fg, .8)
}

/** Small flourish used to dress the navigation bar in The Grand Library. */
export function NavFlourish({ color, flip }: { color: string; flip?: boolean }) {
  return (
    <svg viewBox="0 0 34 10" width="34" height="10" aria-hidden="true" style={{ verticalAlign: 'middle', margin: '0 10px', transform: flip ? 'scaleX(-1)' : undefined }}>
      <path d="M2 5 H22 C26 5 27 2 30 2 C33 2 33 6 30 6" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round" />
    </svg>
  )
}
