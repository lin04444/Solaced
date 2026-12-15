// Builds a book object compatible with the reading engine (foliate-js view)
// from generated HTML sections. Used for TXT, Markdown and HTML so that every
// reflowable format shares one typesetting engine, CFI locations, search and
// annotations. Generation is deterministic, so stored locations stay valid.
import type { TocItem } from '../../lib/types'
import { escapeHtml } from '../../lib/util'

export interface SynthSection { id: string; html: string }
export interface SynthBook {
  sections: {
    id: string
    load: () => string
    unload: () => void
    createDocument: () => Document
    size: number
    linear: string
    resolveHref: (href: string) => string
  }[]
  toc: TocItem[]
  metadata: { title: string; author: string; language: string }
  dir: 'ltr' | 'rtl'
  resolveHref: (href: string) => { index: number; anchor: (doc: Document) => Element | number } | null
  splitTOCHref: (href: string) => string[]
  getTOCFragment: (doc: Document, id: string) => Element | null
  isExternal: (href: string) => boolean
  destroy: () => void
}

export function makeSyntheticBook(opts: { title: string; author?: string; language?: string; sections: SynthSection[]; toc: TocItem[]; css?: string }): SynthBook {
  const urls = new Map<number, string>()
  const lang = opts.language || ''
  const docString = (s: SynthSection) => `<!DOCTYPE html>
<html${lang ? ` lang="${escapeHtml(lang)}"` : ''}><head><meta charset="utf-8"><title>${escapeHtml(opts.title)}</title>${opts.css ? `<style>${opts.css}</style>` : ''}</head>
<body>${s.html}</body></html>`
  const sections = opts.sections.map((s, i) => ({
    id: s.id,
    load: () => {
      let u = urls.get(i)
      if (!u) {
        u = URL.createObjectURL(new Blob([docString(s)], { type: 'text/html' }))
        urls.set(i, u)
      }
      return u
    },
    unload: () => {
      const u = urls.get(i)
      if (u) { URL.revokeObjectURL(u); urls.delete(i) }
    },
    createDocument: () => new DOMParser().parseFromString(docString(s), 'text/html'),
    size: s.html.length,
    linear: 'yes',
    resolveHref: (href: string) => href,
  }))
  const indexOf = (id: string) => opts.sections.findIndex(s => s.id === id)
  return {
    sections,
    toc: opts.toc,
    metadata: { title: opts.title, author: opts.author ?? '', language: lang },
    dir: 'ltr',
    resolveHref: href => {
      const [id, hash] = href.split('#')
      const index = id ? indexOf(id) : 0
      if (index < 0) return null
      return { index, anchor: (doc: Document) => (hash ? doc.getElementById(hash) : null) ?? 0 }
    },
    splitTOCHref: href => href?.split('#') ?? [],
    getTOCFragment: (doc, id) => doc.getElementById(id),
    isExternal: href => /^\w+:/i.test(href) && !href.startsWith('blob:'),
    destroy: () => { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear() },
  }
}

const SECTION_TARGET = 120_000

/** Split long HTML into sections at block boundaries, keeping headings with what follows. */
export function htmlToSections(bodyHtml: string, prefix = 's'): { sections: SynthSection[]; toc: TocItem[] } {
  const doc = new DOMParser().parseFromString(`<body>${bodyHtml}</body>`, 'text/html')
  const body = doc.body
  // Stable ids for headings without one
  let n = 0
  for (const h of Array.from(body.querySelectorAll('h1, h2, h3'))) {
    n++
    if (!h.id) h.id = `${prefix}-h${n}`
  }
  const count = (sel: string) => body.querySelectorAll(`:scope > ${sel}`).length
  const splitTag = count('h1') >= 2 ? 'H1' : count('h2') >= 2 ? 'H2' : null
  const blocks = Array.from(body.childNodes)
  const groups: Node[][] = [[]]
  let size = 0
  for (const node of blocks) {
    const el = node as Element
    const len = (el.outerHTML ?? node.textContent ?? '').length
    const isSplit = splitTag && el.tagName === splitTag
    const tooBig = size > SECTION_TARGET && el.nodeType === 1 && !/^H[1-6]$/.test(el.tagName)
    if ((isSplit || tooBig) && groups[groups.length - 1].some(x => (x.textContent ?? '').trim() || (x as Element).querySelector?.('img'))) {
      groups.push([])
      size = 0
    }
    groups[groups.length - 1].push(node)
    size += len
  }
  const sections: SynthSection[] = []
  const toc: TocItem[] = []
  let lastTop: TocItem | null = null
  const levels = ['h1', 'h2', 'h3'].filter(t => body.querySelector(t))
  const top = levels[0]
  groups.forEach((g, i) => {
    const id = `${prefix}${i}`
    const wrap = doc.createElement('div')
    g.forEach(nd => wrap.append(nd))
    for (const h of Array.from(wrap.querySelectorAll(levels.slice(0, 2).join(',') || 'h1'))) {
      const item: TocItem = { label: (h.textContent ?? '').trim().replace(/\s+/g, ' '), href: `${id}#${h.id}` }
      if (!item.label) continue
      if (h.tagName.toLowerCase() === top || !lastTop) { toc.push(item); lastTop = item }
      else (lastTop.subitems ??= []).push(item)
    }
    sections.push({ id, html: wrap.innerHTML })
  })
  return { sections, toc }
}
