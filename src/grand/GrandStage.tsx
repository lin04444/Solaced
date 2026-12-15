// The Grand Library stage: the room around the page (background, architecture,
// frame, ornaments, light) and the marginalia printed on it. The book itself is
// rendered by the same engine as in Standard Mode, in a host positioned inside
// the page — switching modes never reloads the book.
import { memo, useMemo } from 'react'
import type { Book } from '../lib/types'
import type { Relocation } from '../reader/engine'
import type { GrandTypography } from '../reader/typography'
import type { Chamber } from './chambers'
import type { Atmosphere } from './atmosphere'
import { backend } from '../lib/backend'
import { fontStack } from '../lib/defaults'
import { hexToRgb, isDark, mix } from '../lib/util'
import { bandSvg, baseSvg, capitalSvg, colonnadeSvg, cornerSvg, damaskTile, engravingSvg, fleuronUri, hatchTile, sceneBreakUri, svgUri } from './ornaments'

type Size = { w: number; h: number }

export interface PageRect { left: number; top: number; width: number; height: number; padX: number; marginY: number }

/** Geometry of the reading surface for a chamber in a window of the given size. */
export function pageRect(c: Chamber, size: Size): PageRect {
  const cols = c.layout.columns === 2 ? 2 : 1
  const minSide = size.w < 900 ? 10 : size.w < 1300 ? 32 : 56
  const padX = Math.round(Math.max(18, Math.min(c.surface.padding, size.w * 0.07)))
  const want = cols * c.surface.width + (cols - 1) * padX
  const contentW = Math.max(240, Math.min(want, size.w - 2 * padX - 2 * minSide))
  const width = contentW + 2 * padX
  const top = Math.round(Math.max(8, Math.min(c.surface.inset, size.h * 0.06)))
  return { left: Math.round((size.w - width) / 2), top, width, height: size.h - 2 * top, padX, marginY: grandMarginY(c, size) }
}

/** Space above and below the text inside the page (room for the frame and marginalia). */
export function grandMarginY(c: Chamber, size: Size): number {
  return Math.round(Math.max(40, Math.min(c.surface.padding * 0.85, size.h * 0.09)))
}

/** Inset of the frame from the page edge. */
export function frameInset(r: PageRect): number {
  return Math.round(Math.max(8, Math.min(22, r.padX * 0.28, r.marginY * 0.35)))
}

/** The CSS inset of the engine host (the text block inside the page). */
export function grandInset(c: Chamber, size: Size): string {
  const r = pageRect(c, size)
  const side = r.left + r.padX
  return `${r.top}px ${side}px ${r.top}px ${side}px`
}

const level = (c: Chamber) => c.ornament.intensity

export function grandTypography(c: Chamber, _atmo?: Atmosphere): GrandTypography {
  const t = c.typography
  const e = c.ornament.elements
  return {
    headingFont: t.heading,
    headingScale: t.headingScale,
    accent: c.palette.accent,
    initialStyle: t.initial,
    initialSize: t.initialSize,
    chapterOpenings: t.chapterOpenings,
    fleuron: e.fleurons && level(c) >= 1 ? fleuronUri(c.ornament.collection, c.palette.accent) : null,
    sceneBreak: e.sceneBreaks && level(c) >= 1 ? sceneBreakUri(c.ornament.collection, c.palette.accent) : null,
  }
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
export function roman(n: number) {
  let s = ''
  for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v }
  return s
}

// ---------------------------------------------------------------- background
function Background({ c, size, lowResource }: { c: Chamber; size: Size; lowResource: boolean }) {
  const b = c.background
  const p = c.palette
  const filter = `brightness(${b.brightness}) saturate(${b.saturation}) contrast(${b.contrast})${b.blur ? ` blur(${b.blur}px)` : ''}`
  const lineColor = mix(p.surround, p.accent, 0.55)
  const base: React.CSSProperties = { position: 'absolute', inset: 0, opacity: b.opacity, filter }

  const layer = useMemo(() => {
    switch (b.kind) {
      case 'marble': {
        if (lowResource) return <div style={{ ...base, background: `radial-gradient(120% 90% at 30% 20%, ${mix(p.surround, '#ffffff', 0.25)}, ${p.surround} 60%, ${p.surroundDeep})` }} />
        const dark = isDark(p.surround)
        const [vr, vg, vb] = hexToRgb(dark ? mix(p.surround, p.accent, 0.7) : mix(p.surroundDeep, p.text, 0.35)).map(v => (v / 255).toFixed(3))
        const rgb = `0 0 0 0 ${vr}  0 0 0 0 ${vg}  0 0 0 0 ${vb}`
        const big = Math.hypot(size.w, size.h) * 1.2
        return (
          <svg style={base} width="100%" height="100%" aria-hidden="true">
            <filter id="g-clouds" x="0" y="0" width="100%" height="100%">
              <feTurbulence type="fractalNoise" baseFrequency="0.003 0.006" numOctaves="4" seed="7" />
              <feColorMatrix type="matrix" values={`${rgb}  0 0 0 -1.6 1.1`} />
            </filter>
            <filter id="g-veins" x="0" y="0" width="100%" height="100%">
              <feTurbulence type="fractalNoise" baseFrequency="0.0022 0.0065" numOctaves="7" seed="11" />
              <feColorMatrix type="matrix" values={`${rgb}  0 0 0 -14 7.6`} />
              <feComponentTransfer><feFuncA type="table" tableValues="0 0 0 .12 .7 .12 0 0 0" /></feComponentTransfer>
            </filter>
            <filter id="g-fine" x="0" y="0" width="100%" height="100%">
              <feTurbulence type="fractalNoise" baseFrequency="0.006 0.014" numOctaves="6" seed="16" />
              <feColorMatrix type="matrix" values={`${rgb}  0 0 0 -18 9.3`} />
              <feComponentTransfer><feFuncA type="table" tableValues="0 0 0 0 .5 0 0 0 0" /></feComponentTransfer>
            </filter>
            <rect width="100%" height="100%" fill={p.surround} />
            <g transform={`rotate(-28 ${size.w / 2} ${size.h / 2}) translate(${(size.w - big) / 2} ${(size.h - big) / 2})`}>
              <rect width={big} height={big} opacity={dark ? 0.25 : 0.18} filter="url(#g-clouds)" />
              <rect width={big} height={big} opacity={dark ? 0.45 : 0.55} filter="url(#g-veins)" />
              <rect width={big} height={big} opacity={dark ? 0.3 : 0.35} filter="url(#g-fine)" />
            </g>
          </svg>
        )
      }
      case 'velvet':
        return <div style={{
          ...base,
          background: [
            `repeating-linear-gradient(90deg, rgba(0,0,0,.10) 0, rgba(255,255,255,.035) ${size.w / 18}px, rgba(0,0,0,.10) ${size.w / 9}px)`,
            `radial-gradient(90% 70% at 50% 35%, ${mix(p.surround, '#ffffff', 0.08)}, ${p.surround} 55%, ${p.surroundDeep})`,
          ].join(','),
        }} />
      case 'damask':
        return <div style={{
          ...base,
          backgroundColor: p.surround,
          backgroundImage: `url("${svgUri(damaskTile(mix(p.surround, p.accent, 0.28)))}"), radial-gradient(90% 80% at 50% 40%, transparent, ${p.surroundDeep})`,
          backgroundSize: `${80 * b.scale}px ${120 * b.scale}px, cover`,
        }} />
      case 'engraving':
        return <div style={{ ...base, backgroundColor: p.surround }}>
          <div style={{ position: 'absolute', inset: 0, backgroundImage: `url("${svgUri(hatchTile(mix(p.surround, p.text, 0.18)))}")`, backgroundSize: '8px 8px', opacity: 0.5 }} />
          {!lowResource && <div style={{ position: 'absolute', inset: 0, backgroundImage: `url("${svgUri(engravingSvg(mix(p.surround, p.text, 0.32), size.w, size.h))}")`, backgroundSize: '100% 100%' }} />}
        </div>
      case 'architecture':
        return <div style={{ ...base, background: `linear-gradient(${p.surround}, ${p.surroundDeep})` }}>
          {!lowResource && <div style={{ position: 'absolute', inset: 0, backgroundImage: `url("${svgUri(colonnadeSvg(lineColor, Math.round(size.w), Math.round(size.h)))}")`, backgroundSize: '100% 100%', opacity: 0.55 }} />}
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '9%', background: `linear-gradient(transparent, ${p.surroundDeep})` }} />
        </div>
      case 'image':
        if (!b.imagePath) return <div style={{ ...base, background: p.surround }} />
        return <div style={{
          ...base, backgroundColor: p.surround,
          backgroundImage: `url("${backend.fileUrl(b.imagePath)}")`,
          backgroundSize: b.scale > 1 ? `${b.scale * 100}%` : 'cover', backgroundPosition: `center ${b.position}`,
        }} />
      default:
        return <div style={{ ...base, background: p.surround, opacity: 1 }} />
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.kind, b.imagePath, b.scale, b.position, filter, b.opacity, p.surround, p.surroundDeep, p.accent, p.text, lowResource, b.kind === 'architecture' || b.kind === 'engraving' || b.kind === 'marble' ? `${size.w}x${size.h}` : ''])

  return (
    <>
      <div style={{ position: 'absolute', inset: 0, background: p.surround }} />
      {layer}
      {b.vignette > 0 && <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(ellipse 75% 70% at 50% 48%, transparent 45%, ${p.surroundDeep})`, opacity: b.vignette }} />}
    </>
  )
}

// ---------------------------------------------------------------- page, frame and architecture
function Column({ c, x, top, height, width }: { c: Chamber; x: number; top: number; height: number; width: number }) {
  const line = mix(c.palette.surround, c.palette.accent, 0.7)
  const capH = width * 0.6, baseH = width / 3
  const shaftW = width * 0.72
  return (
    <div style={{ position: 'absolute', left: x, top, width, height }} aria-hidden="true">
      <img src={svgUri(capitalSvg(c.ornament.collection, line))} alt="" style={{ position: 'absolute', top: 0, left: 0, width, height: capH }} />
      <div style={{
        position: 'absolute', top: capH, bottom: baseH, left: (width - shaftW) / 2, width: shaftW,
        background: `repeating-linear-gradient(90deg, transparent 0, transparent ${shaftW / 7 - 1}px, ${line} ${shaftW / 7 - 1}px, ${line} ${shaftW / 7}px)`,
        boxShadow: `inset 0 0 0 1px ${line}`, opacity: 0.8,
      }} />
      <img src={svgUri(baseSvg(line))} alt="" style={{ position: 'absolute', bottom: 0, left: 0, width, height: baseH }} />
    </div>
  )
}

function PageSurface({ c, r }: { c: Chamber; r: PageRect }) {
  const p = c.palette
  const shadow = c.surface.shadow
  return (
    <div className="g-page" style={{
      position: 'absolute', left: r.left, top: r.top, width: r.width, height: r.height, background: p.surface,
      boxShadow: shadow ? `0 ${2 + shadow * 10}px ${10 + shadow * 60}px -${shadow * 10}px rgba(0,0,0,${0.25 + shadow * 0.45}), 0 0 0 1px ${mix(p.surface, p.surroundDeep, 0.25)}` : undefined,
    }} />
  )
}

/** Frame and corner ornaments, drawn above the text host inside the page margins. */
function PageFrame({ c, r }: { c: Chamber; r: PageRect }) {
  const p = c.palette
  const lvl = level(c)
  const e = c.ornament.elements
  const frame = !e.frame || lvl === 0 ? 'none' : lvl === 1 && c.surface.frame !== 'none' ? 'hairline' : c.surface.frame
  const fc = p.accent
  const inner = frameInset(r)
  const corner = e.corners && lvl >= 2 && frame !== 'none'
  const cornerSize = Math.round(Math.min(lvl >= 3 ? 92 : 68, r.padX * 1.1, r.marginY + inner, r.width * 0.16))
  const cornerUrl = useMemo(() => svgUri(cornerSvg(c.ornament.collection, fc)), [c.ornament.collection, fc])
  if (frame === 'none') return null
  return (
    <div style={{ position: 'absolute', left: r.left, top: r.top, width: r.width, height: r.height, pointerEvents: 'none' }}>
      <div style={{
        position: 'absolute', inset: inner,
        border: frame === 'hairline' ? `1px solid ${mix(p.surface, fc, 0.55)}`
          : frame === 'double' ? `3px double ${mix(p.surface, fc, 0.75)}`
          : frame === 'gilded' ? `2px solid ${fc}` : `1px solid ${mix(p.surface, fc, 0.7)}`,
        boxShadow: frame === 'gilded' ? `inset 0 0 0 4px ${p.surface}, inset 0 0 0 5px ${mix(p.surface, fc, 0.6)}`
          : frame === 'architectural' ? `inset 0 0 0 6px ${p.surface}, inset 0 0 0 7px ${mix(p.surface, fc, 0.45)}` : undefined,
      }} />
      {corner && ['0', '90', '270', '180'].map((rot, i) => (
        <img key={rot} src={cornerUrl} alt="" aria-hidden="true" style={{
          position: 'absolute', width: cornerSize, height: cornerSize,
          left: i === 0 || i === 2 ? inner - 4 : undefined, right: i === 1 || i === 3 ? inner - 4 : undefined,
          top: i < 2 ? inner - 4 : undefined, bottom: i >= 2 ? inner - 4 : undefined,
          transform: `rotate(${rot}deg)`,
        }} />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- lighting
function Lighting({ c, atmo }: { c: Chamber; atmo?: Atmosphere }) {
  const l = c.lighting
  const k = l.intensity
  const layers: React.ReactNode[] = []
  const animated = !l.static
  switch (l.mode) {
    case 'candle':
      layers.push(<div key="candle" className={animated ? 'g-flicker' : undefined} style={{ position: 'absolute', inset: 0, mixBlendMode: 'soft-light', background: `radial-gradient(60% 70% at 12% 92%, rgba(255,168,72,${0.55 * k}), transparent 70%), radial-gradient(50% 60% at 92% 88%, rgba(255,150,60,${0.25 * k}), transparent 70%)` }} />)
      break
    case 'golden':
      layers.push(<div key="golden" style={{ position: 'absolute', inset: 0, mixBlendMode: 'soft-light', background: `linear-gradient(170deg, rgba(255,214,140,${0.5 * k}), transparent 55%)` }} />)
      break
    case 'moon':
      layers.push(<div key="moon" style={{ position: 'absolute', inset: 0, mixBlendMode: 'screen', background: `radial-gradient(55% 55% at 88% 6%, rgba(150,170,215,${0.22 * k}), transparent 70%)` }} />)
      break
    case 'daylight':
      layers.push(<div key="day" style={{ position: 'absolute', inset: 0, mixBlendMode: 'soft-light', background: `linear-gradient(180deg, rgba(255,255,250,${0.5 * k}), transparent 50%)` }} />)
      break
  }
  if (l.vignette > 0) layers.push(<div key="vig" style={{ position: 'absolute', inset: 0, mixBlendMode: 'multiply', background: `radial-gradient(ellipse 85% 85% at 50% 50%, transparent 62%, rgba(0,0,0,${0.32 * l.vignette}))` }} />)
  if (atmo && atmo.warmth > 0) layers.push(<div key="warm" style={{ position: 'absolute', inset: 0, mixBlendMode: 'soft-light', background: `rgba(255,150,60,${atmo.warmth * 0.35})` }} />)
  if (atmo && atmo.warmth < 0) layers.push(<div key="cool" style={{ position: 'absolute', inset: 0, mixBlendMode: 'soft-light', background: `rgba(120,150,220,${-atmo.warmth * 0.3})` }} />)
  return <>{layers}</>
}

// ---------------------------------------------------------------- marginalia
function Marginalia({ c, r, book, rel }: { c: Chamber; r: PageRect; book: Book; rel: Relocation | null }) {
  const m = c.marginalia
  const p = c.palette
  const font = fontStack(c.typography.heading)
  const small: React.CSSProperties = { position: 'absolute', left: r.left + r.padX, width: r.width - 2 * r.padX, textAlign: 'center', color: p.muted, fontFamily: font, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
  const runningText = m.runningTitle === 'book' ? book.title : m.runningTitle === 'chapter' ? (rel?.chapter || book.title) : ''
  const n = book.format === 'pdf' ? rel?.page?.current : rel?.loc ? rel.loc.current : rel?.page?.current
  const folioText = n == null ? '' : m.folioStyle === 'roman' ? roman(n) : String(n)
  // Centre the marginalia between the frame and the text block.
  const inner = frameInset(r)
  const y = inner + (r.marginY - inner) / 2
  const capsy = c.typography.heading === 'Cinzel' ? {} : { fontVariant: 'small-caps' as const, letterSpacing: '.12em' }
  return (
    <>
      {runningText && <div style={{ ...small, top: r.top + y - 8, lineHeight: '16px', fontSize: 12, ...capsy, textTransform: c.typography.heading === 'Cinzel' ? 'uppercase' : undefined, letterSpacing: '.14em' }}>{runningText}</div>}
      {m.folio !== 'none' && folioText && (
        <div style={{ ...small, [m.folio === 'top' ? 'top' : 'bottom']: m.folio === 'top' ? r.top + y + (runningText ? 10 : -8) : r.top + y - 8, lineHeight: '16px', fontSize: 13, fontVariantNumeric: 'oldstyle-nums', letterSpacing: '.06em' }}>
          {m.folioStyle === 'ornamented' ? <><span style={{ color: p.accent }}>❦ </span>{folioText}<span style={{ color: p.accent, display: 'inline-block', transform: 'scaleX(-1)' }}> ❦</span></> : folioText}
        </div>
      )}
      {m.chapterIndicator && rel?.chapter && m.runningTitle !== 'chapter' && (
        <div style={{ ...small, textAlign: 'left', bottom: r.top + y - 8, lineHeight: '16px', fontSize: 11, letterSpacing: '.08em', width: (r.width - 2 * r.padX) / 3 }}>{rel.chapter}</div>
      )}
      {m.progress && rel && (
        <div style={{ position: 'absolute', left: r.left + r.padX, bottom: r.top + Math.max(6, y * 0.35), width: (r.width - 2 * r.padX), height: 1, background: mix(p.surface, p.muted, 0.25) }}>
          <div style={{ width: `${rel.fraction * 100}%`, height: 1, background: p.accent }} />
        </div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- stage
interface StageProps { chamber: Chamber; size: Size; book: Book; rel: Relocation | null; lowResource: boolean; atmosphere?: Atmosphere }

export const GrandStage = memo(function GrandStage({ chamber: c, size, book, rel, lowResource, atmosphere }: StageProps) {
  const r = pageRect(c, size)
  const lvl = level(c)
  const e = c.ornament.elements
  const accent = mix(c.palette.surround, c.palette.accent, 0.85)
  const band = useMemo(() => svgUri(bandSvg(c.ornament.collection, accent, 110)), [c.ornament.collection, accent])
  const sideSpace = r.left
  const columns = e.architecture && lvl >= 4 && sideSpace > 110 && !lowResource
  const colW = Math.min(64, sideSpace * 0.35)
  const flourish = e.flourishes && lvl >= 3 && r.top >= 22
  const dim = atmosphere?.dim ?? 0
  return (
    <>
      <div className="grand-stage" aria-hidden="true">
        <Background c={c} size={size} lowResource={lowResource} />
        {dim > 0 && <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${dim * 0.6})` }} />}
        {columns && <>
          <Column c={c} x={r.left - colW - Math.min(48, sideSpace * 0.2)} top={r.top} height={r.height} width={colW} />
          <Column c={c} x={r.left + r.width + Math.min(48, sideSpace * 0.2)} top={r.top} height={r.height} width={colW} />
        </>}
        {flourish && <>
          <img src={band} alt="" style={{ position: 'absolute', top: Math.max(2, r.top / 2 - 10), left: size.w / 2 - 120, width: 240, height: 20 }} />
          <img src={band} alt="" style={{ position: 'absolute', bottom: Math.max(2, r.top / 2 - 10), left: size.w / 2 - 120, width: 240, height: 20, transform: 'scaleY(-1)' }} />
        </>}
        <PageSurface c={c} r={r} />
      </div>
      <div className="grand-front" aria-hidden="true">
        <PageFrame c={c} r={r} />
        {!lowResource && <Lighting c={c} atmo={atmosphere} />}
        <Marginalia c={c} r={r} book={book} rel={rel} />
      </div>
    </>
  )
})
