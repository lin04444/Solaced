// Plain text → reflowable book. Paragraphs are preserved, hard-wrapped lines
// are re-joined, and chapter headings are recognised only when they look like
// real headings — nothing is invented.
import type { TocItem } from '../../lib/types'
import { escapeHtml } from '../../lib/util'
import { makeSyntheticBook, type SynthSection } from './synthetic'

const HEADING_RE = [
  /^(chapter|chap\.|book|part|prologue|epilogue|preface|prelude|introduction|foreword|afterword|interlude|volume|kapitel|chapitre|cap[ií]tulo|capitolo|hoofdstuk|rozdzia[łl]|глава|часть|пролог|эпилог|том)\b[\s\S]{0,70}$/i,
  /^第[0-9０-９一二三四五六七八九十百千零〇两]+[章回节節卷部集篇话話][\s\S]{0,40}$/,
  /^제\s*\d+\s*[장화][\s\S]{0,40}$/,
]
const ROMAN_RE = /^(?=[MDCLXVI])M{0,3}(C[MD]|D?C{0,3})(X[CL]|L?X{0,3})(I[XV]|V?I{0,3})\.?$/

export function splitParagraphs(text: string): string[] {
  const t = text.replace(/\r\n?/g, '\n').replace(/ /g, ' ')
  const lines = t.split('\n')
  const nonEmpty = lines.filter(l => l.trim())
  const blank = lines.length - nonEmpty.length
  if (!nonEmpty.length) return []
  // One paragraph per line (common for web novels) when there are few blank lines.
  if (blank < nonEmpty.length * 0.08) return nonEmpty.map(l => l.trim())
  const lens = nonEmpty.map(l => l.length).sort((a, b) => a - b)
  const median = lens[Math.floor(lens.length / 2)]
  const p90 = lens[Math.floor(lens.length * 0.9)]
  const hardWrapped = median >= 45 && p90 <= 100
  const paras: string[] = []
  let cur: string[] = []
  const flush = () => {
    if (cur.length) paras.push(hardWrapped ? cur.map(s => s.trim()).join(' ') : cur.map(s => s.trimEnd()).join('\n'))
    cur = []
  }
  for (const l of lines) {
    if (!l.trim()) flush()
    else cur.push(l)
  }
  flush()
  return paras
}

function isHeading(p: string, romanCount: number): boolean {
  const s = p.trim()
  if (s.length > 80 || s.includes('\n')) return false
  if (HEADING_RE.some(r => r.test(s))) return true
  if (romanCount >= 3 && ROMAN_RE.test(s)) return true
  return false
}

export function textToBook(text: string, title: string, author = '', language = '') {
  const paras = splitParagraphs(text)
  const romanCount = paras.filter(p => ROMAN_RE.test(p.trim())).length
  const sections: SynthSection[] = []
  const toc: TocItem[] = []
  let html: string[] = []
  let size = 0
  let h = 0
  const push = () => {
    if (!html.length) return
    sections.push({ id: `t${sections.length}`, html: html.join('\n') })
    html = []
    size = 0
  }
  // A short preamble before the first heading ("TITLE / by Author") becomes a title page.
  const firstHeading = paras.findIndex(p => isHeading(p, romanCount))
  let start = 0
  if (firstHeading > 0 && firstHeading <= 5 && paras.slice(0, firstHeading).every(p => p.trim().length <= 100 && !p.includes('\n'))) {
    const lines = paras.slice(0, firstHeading).map(p => p.trim())
    html.push('<section class="title-page" style="text-align:center;margin-top:28vh">')
    lines.forEach((l, i) => {
      if (i === 0) html.push(`<h1 style="text-align:center;font-weight:400;letter-spacing:.04em;margin:0 0 .8em">${escapeHtml(l)}</h1>`)
      else html.push(`<p style="text-align:center;text-indent:0;font-style:${/^(by|von|par|di|por)\s/i.test(l) ? 'italic' : 'normal'}">${escapeHtml(l)}</p>`)
    })
    html.push('</section>')
    push()
    start = firstHeading
  }
  for (const p of paras.slice(start)) {
    if (isHeading(p, romanCount)) {
      push()
      const id = `h${++h}`
      toc.push({ label: p.trim().replace(/\s+/g, ' '), href: `t${sections.length}#${id}` })
      html.push(`<h2 id="${id}">${escapeHtml(p.trim())}</h2>`)
      size += p.length
      continue
    }
    if (size > 120_000) push()
    html.push(`<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    size += p.length
  }
  push()
  if (!sections.length) sections.push({ id: 't0', html: '<p></p>' })
  return makeSyntheticBook({ title, author, language, sections, toc })
}
