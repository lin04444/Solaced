// Typography engine: turns a ReadingConfig + Theme into the stylesheet that is
// injected into book documents. Selectors are deliberately low-specificity so
// a book's own classes (centred verse, small caps, etc.) still win where the
// author intended them, while the reader's choices govern running text.
import type { ReadingConfig, Theme } from '../lib/types'
import { fontStack } from '../lib/defaults'
import { isDark } from '../lib/util'

let fontFaceCss = ''
export async function loadFontFaces(): Promise<string> {
  if (fontFaceCss) return fontFaceCss
  try {
    const sheet = new URL(`${import.meta.env.BASE_URL}fonts/fonts.css`, location.href)
    const css = await (await fetch(sheet)).text()
    // Book documents are blob: URLs, so font URLs must be absolute.
    fontFaceCss = css.replace(/url\(([^)'"]+)\)/g, (_, u: string) => `url(${new URL(u, sheet).href})`)
  } catch {
    fontFaceCss = ''
  }
  return fontFaceCss
}

export interface GrandTypography {
  headingFont: string
  headingScale: number
  accent: string
  initialStyle: 'none' | 'classical' | 'engraved' | 'gold' | 'minimal'
  initialSize: number
  chapterOpenings: boolean
  fleuron: string | null // data URI of the chapter-ending ornament
  sceneBreak: string | null // data URI for <hr>
}

export function buildReaderCss(c: ReadingConfig, t: Theme, grand?: GrandTypography): [string, string] {
  const dark = isDark(t.bg)
  const family = fontStack(c.fontFamily)
  const before = `
${fontFaceCss}
html { color-scheme: ${dark ? 'dark' : 'light'}; }
`
  const override = !c.publisherStyles
  const after = `
html {
  background: ${t.bg} !important;
  color: ${t.fg} !important;
  font-size: ${c.fontSize}px !important;
  ${override && family ? `font-family: ${family} !important;` : ''}
  font-weight: ${c.fontWeight};
  letter-spacing: ${c.letterSpacing}em;
  word-spacing: ${c.wordSpacing}em;
  font-kerning: normal;
  font-variant-ligatures: ${c.ligatures ? 'common-ligatures contextual' : 'none'};
  ${c.ligatures ? '' : 'font-feature-settings: "liga" 0, "clig" 0, "dlig" 0;'}
  hyphens: ${c.hyphenate ? 'auto' : 'manual'};
  -webkit-hyphens: ${c.hyphenate ? 'auto' : 'manual'};
  hanging-punctuation: allow-end last;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
  -webkit-text-size-adjust: none;
}
body { background: transparent !important; color: inherit !important; }
body :not(svg, svg *, img) { color: inherit !important; background-color: transparent !important; }
${override ? `body, body :not(pre, code, kbd, samp, tt, var, pre *, code *, svg, svg *, math, math *) { font-family: inherit !important; }` : ''}
a:any-link { color: ${t.link} !important; text-decoration-thickness: 1px; text-underline-offset: .18em; text-decoration-color: color-mix(in srgb, currentColor 35%, transparent); }
::selection { background: ${t.selection}; }
p, li, blockquote, dd, dt, figcaption { line-height: ${c.lineHeight}; }
${override ? `
p { text-align: ${c.align === 'justify' ? 'justify' : 'start'}; text-indent: ${c.indent}em; margin-top: 0; margin-bottom: ${c.paragraphSpacing}em; widows: 2; orphans: 2; }
li, blockquote, dd { text-align: ${c.align === 'justify' ? 'justify' : 'start'}; }
:is(h1, h2, h3, h4, h5, h6, hr, header, hgroup, figure, table, blockquote, ul, ol) + p,
:is(body, section, article, div, blockquote) > p:first-child { text-indent: 0; }
p:is([style*="center"], [align="center"]) { text-indent: 0; }
` : ''}
h1, h2, h3, h4, h5, h6 { line-height: 1.25; text-indent: 0; break-after: avoid; hyphens: manual; text-align: inherit; }
${override ? `:is(h1, h2, h3):not(:first-child) { margin-top: ${c.chapterSpacing}em; }
body > :is(h1, h2, h3):first-child, body > :first-child > :is(h1, h2, h3):first-child { margin-top: ${Math.max(0, c.chapterSpacing - 1)}em; }` : ''}
img, svg, video { height: auto; max-width: ${c.imageScale}%; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
pre, code, kbd, samp { font-size: .88em; }
table { border-collapse: collapse; max-width: 100%; }
td, th { border-color: color-mix(in srgb, currentColor 22%, transparent) !important; }
hr { border: 0; border-top: 1px solid color-mix(in srgb, currentColor 22%, transparent); margin: 1.6em auto; width: 30%; }
blockquote { margin-inline: 1.5em; }
${grand ? grandCss(c, t, grand) : ''}
`
  return [before, after]
}

function grandCss(c: ReadingConfig, t: Theme, g: GrandTypography): string {
  const heading = fontStack(g.headingFont)
  const initial = (() => {
    const base = `float: left; font-family: ${heading}; font-size: ${g.initialSize}em; line-height: .86; padding: .06em .09em 0 0; margin-top: .02em; font-weight: 400; font-style: normal; text-indent: 0;`
    switch (g.initialStyle) {
      case 'classical': return base + ` color: ${g.accent};`
      case 'engraved': return base + ` color: ${t.fg}; text-shadow: .025em .025em 0 ${g.accent}, -.01em -.01em 0 color-mix(in srgb, ${t.bg} 60%, transparent);`
      case 'gold': return base + ` color: ${g.accent}; border: 3px double ${g.accent}; padding: .1em .12em 0; margin: .08em .14em 0 0; line-height: .9; background: color-mix(in srgb, ${g.accent} 7%, transparent);`
      case 'minimal': return `float: left; font-size: ${Math.max(2.2, g.initialSize * 0.8)}em; line-height: .84; padding: .04em .07em 0 0; font-weight: 500;`
      default: return ''
    }
  })()
  // The opening paragraph of a chapter: directly after a heading (or the heading's wrapper).
  const openers = [':is(h1, h2, h3, header, hgroup) + p', ':is(h1, h2, h3, header, hgroup) + div > p:first-child']
  const list = (suffix: string) => openers.map(s => s + suffix).join(', ')
  return `
${g.initialStyle !== 'none' ? `${list('')} { text-indent: 0 !important; }
${list('::first-letter')} { ${initial} }
${list('::first-line')} { font-variant-caps: small-caps; letter-spacing: .04em; }` : ''}
${g.chapterOpenings ? `
:root body :is(h1, h2) { font-family: ${heading} !important; font-weight: 400; text-align: center !important; letter-spacing: .06em; font-size: ${1.7 * g.headingScale}em; margin-bottom: 1.4em; }
:root body h3 { font-family: ${heading} !important; font-weight: 400; text-align: center !important; letter-spacing: .05em; }
:is(h1, h2)::after { content: ''; display: block; margin: .7em auto 0; width: 4.5em; height: .9em; background: ${g.sceneBreak ? `url("${g.sceneBreak}") center / contain no-repeat` : g.accent}; ${g.sceneBreak ? '' : 'height: 1px;'} }
body > :is(h1, h2):first-child, body > :first-child > :is(h1, h2):first-child { margin-top: ${Math.max(2, c.chapterSpacing)}em; }
` : ''}
${g.sceneBreak ? `hr { border: 0 !important; width: 5em !important; height: 1em; background: url("${g.sceneBreak}") center / contain no-repeat; margin: 1.8em auto; }` : `hr { border-top-color: ${g.accent} !important; }`}
${g.fleuron ? `body::after { content: ''; display: block; height: 1.4em; margin: 2.4em auto 1em; background: url("${g.fleuron}") center / contain no-repeat; break-before: avoid; }` : ''}
a:any-link { text-decoration-color: color-mix(in srgb, ${g.accent} 60%, transparent); }
`
}
