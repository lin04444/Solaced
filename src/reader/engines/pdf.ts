// Fixed-layout PDF engine. Preserves the original page design; only zoom,
// fit and (optionally) a clearly labelled dark rendering are offered.
import type { Annotation, TocItem } from '../../lib/types'
import type { EngineCallbacks, EngineView, ReaderEngine, SearchHit } from '../engine'
import { pdfjs } from '../pdf/pdfjs'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

interface PageSlot {
  index: number
  el: HTMLDivElement
  canvas: HTMLCanvasElement | null
  text: HTMLDivElement | null
  marks: HTMLDivElement
  rendered: number // scale it was rendered at, 0 = not rendered
  task: { cancel: () => void } | null
  textLayer: { cancel: () => void } | null
  w: number // unscaled width
  h: number
}

const GAP = 18

export class PdfEngine implements ReaderEngine {
  readonly kind = 'pdf' as const
  toc: TocItem[] = []
  pageCount: number | null = null
  private pdf: PDFDocumentProxy
  private host: HTMLElement
  private cb: EngineCallbacks
  private scroller!: HTMLDivElement
  private inner!: HTMLDivElement
  private pages: PageSlot[] = []
  private scale = 1
  private view: EngineView | null = null
  private observer: IntersectionObserver | null = null
  private resizeObs: ResizeObserver | null = null
  private textCache = new Map<number, string>()
  private annotations: Annotation[] = []
  private searchQuery: { q: string; matchCase: boolean } | null = null
  private raf = 0
  private destroyed = false
  private relocTimer: ReturnType<typeof setTimeout> | undefined

  constructor(host: HTMLElement, pdf: PDFDocumentProxy, cb: EngineCallbacks) {
    this.host = host
    this.pdf = pdf
    this.cb = cb
    this.pageCount = pdf.numPages
  }

  async open(location: string | null) {
    const s = document.createElement('div')
    s.className = 'pdf-scroller'
    s.tabIndex = -1
    const inner = document.createElement('div')
    inner.className = 'pdf-pages'
    s.append(inner)
    this.host.append(s)
    this.scroller = s
    this.inner = inner
    // Page sizes (only the first page is measured eagerly; others assumed equal until rendered).
    const first = await this.pdf.getPage(1)
    const vp = first.getViewport({ scale: 1 })
    for (let i = 0; i < this.pdf.numPages; i++) {
      const el = document.createElement('div')
      el.className = 'pdf-page'
      el.dataset.index = String(i)
      const marks = document.createElement('div')
      marks.className = 'pdf-marks'
      el.append(marks)
      inner.append(el)
      this.pages.push({ index: i, el, canvas: null, text: null, marks, rendered: 0, task: null, textLayer: null, w: vp.width, h: vp.height })
    }
    this.observer = new IntersectionObserver(entries => {
      for (const e of entries) {
        const slot = this.pages[Number((e.target as HTMLElement).dataset.index)]
        if (e.isIntersecting) this.renderPage(slot)
        else this.releasePage(slot)
      }
    }, { root: s, rootMargin: '150% 0px' })
    this.pages.forEach(p => this.observer!.observe(p.el))
    s.addEventListener('scroll', () => this.onScroll(), { passive: true })
    s.addEventListener('mousemove', e => this.cb.onPointer(e.clientX, e.clientY), { passive: true })
    s.addEventListener('pointerup', () => setTimeout(() => this.checkSelection(), 10))
    s.addEventListener('click', e => {
      const mark = (e.target as HTMLElement).closest?.('[data-annotation]') as HTMLElement | null
      if (mark) {
        const r = mark.getBoundingClientRect()
        this.cb.onAnnotationClick(mark.dataset.annotation!, { left: r.left, top: r.top, right: r.right, bottom: r.bottom })
        return
      }
      this.cb.onClick(e.clientX, e.clientY)
    })
    s.addEventListener('wheel', e => this.onWheel(e), { passive: false })
    this.resizeObs = new ResizeObserver(() => this.layout(true))
    this.resizeObs.observe(this.host)
    this.loadOutline().catch(() => {})
    this.layout(false)
    if (location) await this.goTo(location)
    else this.emitRelocate()
  }

  private async loadOutline() {
    const outline = await this.pdf.getOutline()
    if (!outline) return
    const resolve = async (dest: unknown): Promise<number | null> => {
      try {
        const d = typeof dest === 'string' ? await this.pdf.getDestination(dest) : dest
        if (!Array.isArray(d)) return null
        const ref = d[0]
        return typeof ref === 'number' ? ref : await this.pdf.getPageIndex(ref)
      } catch { return null }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = async (items: any[]): Promise<TocItem[]> => {
      const out: TocItem[] = []
      for (const it of items) {
        const page = await resolve(it.dest)
        const sub = it.items?.length ? await walk(it.items) : undefined
        if (page == null && !sub?.length) continue
        out.push({ label: String(it.title ?? '').trim() || '—', href: page == null ? (sub![0].href) : `pdf:${page + 1}:0`, subitems: sub })
      }
      return out
    }
    this.toc = await walk(outline)
    this.emitRelocate()
  }

  private get fitScale(): number {
    const v = this.view
    const p = this.pages[0]
    if (!v || !p) return 1
    const pad = v.config.marginY
    const availW = Math.max(200, this.host.clientWidth - 48)
    const availH = Math.max(200, this.host.clientHeight - pad * 0.5)
    const fit = v.pdf.fit === 'page' || v.config.flow === 'paginated'
      ? Math.min(availW / p.w, availH / p.h)
      : Math.min(availW, Math.max(v.config.maxWidth * 1.35, 860)) / p.w
    return fit * v.pdf.zoom
  }

  private layout(keepPosition: boolean) {
    if (!this.view) return
    const loc = keepPosition ? this.currentLocation() : null
    const scale = this.fitScale
    this.scale = scale
    const paged = this.view.config.flow === 'paginated'
    this.scroller.classList.toggle('paged', paged)
    this.inner.style.setProperty('--gap', `${paged ? 0 : GAP}px`)
    for (const p of this.pages) {
      p.el.style.width = `${Math.floor(p.w * scale)}px`
      p.el.style.height = `${Math.floor(p.h * scale)}px`
      p.el.style.setProperty('--total-scale-factor', String(scale))
      p.el.style.setProperty('--scale-factor', String(scale))
      if (paged) p.el.style.marginBlock = `${Math.max(0, (this.host.clientHeight - p.h * scale) / 2)}px`
      else p.el.style.marginBlock = ''
      if (p.rendered && Math.abs(p.rendered - scale) > 0.001) {
        this.releasePage(p)
        this.renderPage(p)
      }
    }
    if (loc) this.goTo(loc)
    this.drawMarks()
  }

  apply(view: EngineView) {
    const prev = this.view
    this.view = view
    this.host.style.setProperty('--reader-bg', view.theme.bg)
    this.scroller?.classList.toggle('darken', view.pdf.darken)
    if (!prev || prev.pdf.fit !== view.pdf.fit || prev.pdf.zoom !== view.pdf.zoom || prev.config.flow !== view.config.flow || prev.config.maxWidth !== view.config.maxWidth || prev.config.marginY !== view.config.marginY)
      if (this.scroller) this.layout(!!prev)
  }

  private async renderPage(slot: PageSlot) {
    if (this.destroyed || slot.rendered === this.scale || slot.task) return
    const scale = this.scale
    let page: PDFPageProxy
    try { page = await this.pdf.getPage(slot.index + 1) } catch { return }
    const base = page.getViewport({ scale: 1 })
    if (Math.abs(base.width - slot.w) > 0.5 || Math.abs(base.height - slot.h) > 0.5) {
      slot.w = base.width
      slot.h = base.height
      slot.el.style.width = `${Math.floor(slot.w * scale)}px`
      slot.el.style.height = `${Math.floor(slot.h * scale)}px`
    }
    const vp = page.getViewport({ scale })
    const ratio = Math.min(window.devicePixelRatio || 1, 3)
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(vp.width * ratio)
    canvas.height = Math.floor(vp.height * ratio)
    canvas.style.width = `${Math.floor(vp.width)}px`
    canvas.style.height = `${Math.floor(vp.height)}px`
    const ctx = canvas.getContext('2d', { alpha: false })!
    const task = page.render({ canvasContext: ctx, viewport: vp, canvas, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined })
    slot.task = task
    try {
      await task.promise
    } catch {
      slot.task = null
      return
    }
    slot.task = null
    if (this.destroyed || scale !== this.scale) return
    slot.canvas?.remove()
    slot.text?.remove()
    slot.el.prepend(canvas)
    slot.canvas = canvas
    slot.rendered = scale
    // Selectable text layer
    const text = document.createElement('div')
    text.className = 'textLayer'
    slot.el.insertBefore(text, slot.marks)
    slot.text = text
    try {
      const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: vp })
      slot.textLayer = tl
      await tl.render()
      this.highlightSearchIn(slot)
    } catch { /* text layer is optional */ }
  }

  private releasePage(slot: PageSlot) {
    slot.task?.cancel()
    slot.task = null
    slot.textLayer?.cancel()
    slot.textLayer = null
    if (slot.canvas) { slot.canvas.width = 0; slot.canvas.height = 0; slot.canvas.remove() }
    slot.text?.remove()
    slot.canvas = null
    slot.text = null
    slot.rendered = 0
  }

  private onScroll() {
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(() => {
      clearTimeout(this.relocTimer)
      this.relocTimer = setTimeout(() => this.emitRelocate(), 120)
    })
  }

  private onWheel(e: WheelEvent) {
    if (e.ctrlKey) {
      e.preventDefault()
      return
    }
    if (this.view?.config.flow === 'paginated') {
      e.preventDefault()
      if (Math.abs(e.deltaY) < 4) return
      const now = Date.now()
      if (now - (this as unknown as { _w: number })._w < 280) return
      ;(this as unknown as { _w: number })._w = now
      if (e.deltaY > 0) this.next(); else this.prev()
    }
  }

  private topPage(): { index: number; offset: number } {
    const top = this.scroller.scrollTop + 1
    for (const p of this.pages) {
      const t = p.el.offsetTop
      const h = p.el.offsetHeight + GAP
      if (top < t + h) return { index: p.index, offset: Math.max(0, Math.min(1, (top - t) / p.el.offsetHeight)) }
    }
    return { index: this.pages.length - 1, offset: 0 }
  }

  currentLocation() {
    const { index, offset } = this.topPage()
    return `pdf:${index + 1}:${offset.toFixed(4)}`
  }

  private chapterFor(page: number): { label: string; href: string } {
    let best = { label: '', href: '' }
    const walk = (items: TocItem[]) => {
      for (const it of items) {
        const p = Number(it.href.split(':')[1])
        if (p <= page) best = { label: it.label, href: it.href }
        if (it.subitems) walk(it.subitems)
      }
    }
    walk(this.toc)
    return best
  }

  private emitRelocate() {
    if (this.destroyed || !this.pages.length) return
    const { index, offset } = this.topPage()
    const n = this.pages.length
    const ch = this.chapterFor(index + 1)
    this.cb.onRelocate({
      location: `pdf:${index + 1}:${offset.toFixed(4)}`,
      locationEnd: `pdf:${index + 1}:1`,
      loc: null,
      fraction: this.view?.config.flow === 'paginated'
        ? (n <= 1 ? 1 : index / (n - 1))
        : Math.min(1, this.scroller.scrollTop / Math.max(1, this.scroller.scrollHeight - this.scroller.clientHeight)),
      chapter: ch.label,
      chapterHref: ch.href,
      page: { current: index + 1, total: n },
      minutesLeft: null,
      snippet: `Page ${index + 1}`,
    })
  }

  async goTo(target: string) {
    const m = /^pdf(?:sel)?:(\d+):?([\d.]*)/.exec(target)
    if (!m) return
    const page = Math.min(this.pages.length, Math.max(1, Number(m[1])))
    const off = Number(m[2] || 0)
    const p = this.pages[page - 1]
    const paged = this.view?.config.flow === 'paginated'
    this.scroller.scrollTop = paged ? p.el.offsetTop - parseFloat(p.el.style.marginBlock || '0') : p.el.offsetTop + off * p.el.offsetHeight - (off ? 0 : 8)
    this.emitRelocate()
  }
  async goToPage(page: number) { await this.goTo(`pdf:${page}:0`) }
  async goToFraction(f: number) {
    const n = this.pages.length
    const x = Math.min(1, Math.max(0, f)) * (n - 1)
    await this.goTo(`pdf:${Math.floor(x) + 1}:${(x % 1).toFixed(4)}`)
  }
  async next() {
    const { index } = this.topPage()
    if (this.view?.config.flow === 'paginated') return this.goToPage(Math.min(this.pages.length, index + 2))
    this.scroller.scrollBy({ top: this.scroller.clientHeight * 0.9 })
  }
  async prev() {
    const { index, offset } = this.topPage()
    if (this.view?.config.flow === 'paginated') return this.goToPage(Math.max(1, offset > 0.02 ? index + 1 : index))
    this.scroller.scrollBy({ top: -this.scroller.clientHeight * 0.9 })
  }
  async scroll(dir: 1 | -1) {
    if (this.view?.config.flow === 'paginated') return dir > 0 ? this.next() : this.prev()
    this.scroller.scrollBy({ top: dir * 80 })
  }
  async nextChapter() {
    const page = this.topPage().index + 1
    const flat: number[] = []
    const walk = (items: TocItem[]) => items.forEach(i => { flat.push(Number(i.href.split(':')[1])); if (i.subitems) walk(i.subitems) })
    walk(this.toc)
    const next = flat.filter(p => p > page).sort((a, b) => a - b)[0]
    await this.goToPage(next ?? Math.min(this.pages.length, page + 1))
  }
  async prevChapter() {
    const page = this.topPage().index + 1
    const flat: number[] = []
    const walk = (items: TocItem[]) => items.forEach(i => { flat.push(Number(i.href.split(':')[1])); if (i.subitems) walk(i.subitems) })
    walk(this.toc)
    const prev = flat.filter(p => p < page).sort((a, b) => b - a)[0]
    await this.goToPage(prev ?? Math.max(1, page - 1))
  }

  private async pageText(i: number): Promise<string> {
    const cached = this.textCache.get(i)
    if (cached != null) return cached
    const page = await this.pdf.getPage(i + 1)
    const tc = await page.getTextContent()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text = tc.items.map((it: any) => (it.str ?? '') + (it.hasEOL ? '\n' : '')).join('').replace(/\s+/g, ' ')
    this.textCache.set(i, text)
    return text
  }

  async *search(query: string, opts: { matchCase: boolean; wholeWords: boolean }, onProgress: (p: number) => void, signal: AbortSignal): AsyncGenerator<SearchHit[]> {
    this.searchQuery = { q: query, matchCase: opts.matchCase }
    const esc = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    const re = new RegExp(opts.wholeWords ? `(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])` : esc, opts.matchCase ? 'gu' : 'giu')
    for (let i = 0; i < this.pages.length; i++) {
      if (signal.aborted) return
      const text = await this.pageText(i)
      const hits: SearchHit[] = []
      for (const m of text.matchAll(re)) {
        const at = m.index ?? 0
        hits.push({ location: `pdf:${i + 1}:0`, chapter: this.chapterFor(i + 1).label || `Page ${i + 1}`, pre: text.slice(Math.max(0, at - 50), at), match: m[0], post: text.slice(at + m[0].length, at + m[0].length + 60) })
        if (hits.length > 50) break
      }
      if (i % 5 === 0) onProgress((i + 1) / this.pages.length)
      if (hits.length) yield hits
    }
    onProgress(1)
    this.pages.forEach(p => this.highlightSearchIn(p))
  }

  private highlightSearchIn(slot: PageSlot) {
    if (!slot.text) return
    slot.text.querySelectorAll('.search-hit').forEach(e => e.classList.remove('search-hit'))
    const q = this.searchQuery
    if (!q?.q) return
    const needle = q.matchCase ? q.q : q.q.toLowerCase()
    slot.text.querySelectorAll('span').forEach(sp => {
      const t = q.matchCase ? sp.textContent ?? '' : (sp.textContent ?? '').toLowerCase()
      if (t.includes(needle)) sp.classList.add('search-hit')
    })
  }

  clearSearch() {
    this.searchQuery = null
    this.pages.forEach(p => this.highlightSearchIn(p))
  }

  private checkSelection() {
    const sel = document.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    const pageEl = (range.startContainer.parentElement as HTMLElement | null)?.closest('.pdf-page') as HTMLElement | null
    if (!pageEl || !this.scroller.contains(pageEl)) return
    const text = sel.toString().replace(/\s+/g, ' ').trim()
    if (!text) return
    const pr = pageEl.getBoundingClientRect()
    const rects = Array.from(range.getClientRects())
      .filter(r => r.width > 1 && r.height > 1 && r.top >= pr.top - 2 && r.bottom <= pr.bottom + 2)
      .map(r => [(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height].map(v => +v.toFixed(4)))
    if (!rects.length) return
    const index = Number(pageEl.dataset.index)
    const b = range.getBoundingClientRect()
    this.cb.onSelection({ text, location: `pdfsel:${index + 1}:${JSON.stringify(rects)}`, rect: { left: b.left, top: b.top, right: b.right, bottom: b.bottom } })
  }

  setAnnotations(list: Annotation[]) {
    this.annotations = list.filter(a => a.location.startsWith('pdfsel:'))
    this.drawMarks()
  }

  private drawMarks() {
    const theme = this.view?.theme
    for (const p of this.pages) p.marks.replaceChildren()
    if (!theme) return
    for (const a of this.annotations) {
      const m = /^pdfsel:(\d+):(.*)$/.exec(a.location)
      if (!m) continue
      const slot = this.pages[Number(m[1]) - 1]
      if (!slot) continue
      let rects: number[][] = []
      try { rects = JSON.parse(m[2]) } catch { continue }
      for (const [x, y, w, h] of rects) {
        const d = document.createElement('div')
        d.className = 'pdf-mark'
        d.dataset.annotation = a.id
        d.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%;background:${theme.highlights[(a.color || 'amber') as 'amber'] ?? theme.highlights.amber}`
        if (a.kind === 'note') d.classList.add('note')
        slot.marks.append(d)
      }
    }
  }

  clearSelection() { document.getSelection()?.removeAllRanges() }
  focus() { this.scroller?.focus({ preventScroll: true }) }
  setCursorHidden(hidden: boolean) { if (this.scroller) this.scroller.style.cursor = hidden ? 'none' : '' }
  destroy() {
    this.destroyed = true
    this.observer?.disconnect()
    this.resizeObs?.disconnect()
    this.pages.forEach(p => this.releasePage(p))
    this.scroller?.remove()
    this.pdf.loadingTask.destroy()
  }
}
