// Reflowable reading engine (EPUB, TXT, Markdown, HTML) built on the vendored
// foliate-js paginator. Locations are EPUB CFIs, which survive changes of font,
// size, margins, layout and window size.
import type { Annotation, TocItem } from '../../lib/types'
import type { EngineCallbacks, EngineView, ReaderEngine, Relocation, SearchHit } from '../engine'
import { buildReaderCss, loadFontFaces } from '../typography'
import { isDark } from '../../lib/util'
import { Overlayer } from '../../vendor/foliate-js/overlayer.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const SEARCH_PREFIX = 'foliate-search:'

export class ReflowEngine implements ReaderEngine {
  readonly kind = 'reflow' as const
  toc: TocItem[] = []
  pageCount = null
  private view: Any = null
  private book: Any
  private host: HTMLElement
  private cb: EngineCallbacks
  private annotations = new Map<string, Annotation>()
  private current: EngineView | null = null
  private docs = new Set<Document>()
  private lastRelocate: Relocation | null = null
  private cursorHidden = false
  private wheelLock = 0
  private destroyed = false

  /** The parsed book (sections, TOC) for background indexing. */
  get source(): Any { return this.book }

  constructor(host: HTMLElement, book: Any, cb: EngineCallbacks) {
    this.host = host
    this.book = book
    this.cb = cb
    this.toc = (book.toc ?? []) as TocItem[]
  }

  async open(location: string | null) {
    await import('../../vendor/foliate-js/view.js')
    await loadFontFaces()
    const view = document.createElement('foliate-view') as Any
    view.style.cssText = 'display:block;width:100%;height:100%'
    this.view = view
    this.host.append(view)
    await view.open(this.book)
    view.addEventListener('relocate', (e: CustomEvent) => this.onRelocate(e.detail))
    view.addEventListener('load', (e: CustomEvent) => this.onLoad(e.detail.doc, e.detail.index))
    view.addEventListener('draw-annotation', (e: CustomEvent) => this.drawAnnotation(e.detail))
    view.addEventListener('show-annotation', (e: CustomEvent) => {
      const { value, range } = e.detail
      if (String(value).startsWith(SEARCH_PREFIX)) return
      this.cb.onAnnotationClick(value, this.rangeRect(range))
    })
    view.addEventListener('external-link', (e: CustomEvent) => {
      e.preventDefault()
      this.cb.onExternalLink(e.detail.href_ ?? e.detail.a?.href ?? '')
    })
    view.addEventListener('link', () => {})
    if (this.current) this.applyNow(this.current)
    try {
      await view.init({ lastLocation: location || undefined, showTextStart: !location })
    } catch {
      await view.init({ showTextStart: true })
    }
  }

  private onLoad(doc: Document, _index: number) {
    if (this.destroyed) return
    this.docs.clear()
    this.docs.add(doc)
    const win = doc.defaultView
    const frame = win?.frameElement as HTMLElement | null
    const toWindow = (x: number, y: number) => {
      const r = frame?.getBoundingClientRect()
      return r ? [x + r.left, y + r.top] : [x, y]
    }
    doc.addEventListener('keydown', e => this.cb.onKeydown(e))
    doc.addEventListener('mousemove', e => {
      const [x, y] = toWindow(e.clientX, e.clientY)
      this.cb.onPointer(x, y)
    }, { passive: true })
    doc.addEventListener('click', e => {
      if ((e.target as Element)?.closest?.('a[href]')) return
      const [x, y] = toWindow(e.clientX, e.clientY)
      this.cb.onClick(x, y)
    })
    doc.addEventListener('wheel', e => this.onWheel(e), { passive: false })
    doc.addEventListener('pointerup', () => setTimeout(() => this.checkSelection(doc), 10))
    doc.addEventListener('keyup', e => { if (e.shiftKey) this.checkSelection(doc) })
    doc.addEventListener('selectionchange', () => {
      const sel = doc.getSelection()
      if (!sel || sel.isCollapsed) this.cb.onSelection(null)
    })
    if (this.cursorHidden) doc.documentElement.style.cursor = 'none'
    // Images and media from the book: never autoplay.
    doc.querySelectorAll('audio, video').forEach(m => { (m as HTMLMediaElement).autoplay = false })
  }

  private onWheel(e: WheelEvent) {
    if (this.current?.config.flow === 'scrolled') {
      // Continuous flow: move into the next/previous section at the edges.
      const r = this.view?.renderer
      if (!r) return
      const atEnd = r.viewSize - r.end < 2
      const atStart = r.start <= 0
      if ((e.deltaY > 0 && atEnd) || (e.deltaY < 0 && atStart)) {
        const now = Date.now()
        if (now - this.wheelLock > 600) {
          this.wheelLock = now
          if (e.deltaY > 0) this.view.next(); else this.view.prev()
        }
      }
      return
    }
    e.preventDefault()
    const now = Date.now()
    if (now - this.wheelLock < 260 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 4) return
    this.wheelLock = now
    if (e.deltaY > 0 || e.deltaX > 0) this.view.next(); else this.view.prev()
  }

  /** Wheel on the area around the book frame (margins) */
  hostWheel(e: WheelEvent) {
    this.onWheel(e)
  }

  private rangeRect(range: Range) {
    const r = range.getBoundingClientRect()
    const frame = range.startContainer.ownerDocument?.defaultView?.frameElement as HTMLElement | null
    const f = frame?.getBoundingClientRect() ?? { left: 0, top: 0 }
    return { left: r.left + f.left, top: r.top + f.top, right: r.right + f.left, bottom: r.bottom + f.top }
  }

  private checkSelection(doc: Document) {
    const sel = doc.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    const text = sel.toString().trim()
    if (!text) return
    const index = this.view.renderer.getContents().find((c: Any) => c.doc === doc)?.index
    if (index == null) return
    const cfi = this.view.getCFI(index, range)
    this.cb.onSelection({ text, location: cfi, rect: this.rangeRect(range) })
  }

  private onRelocate(d: Any) {
    if (this.destroyed) return
    const r = this.view.renderer
    let page: Relocation['page'] = null
    if (r && !r.scrolled && r.pages) page = { current: Math.max(1, r.page), total: Math.max(1, r.pages - 2) }
    const minutesLeft = d.time ? { chapter: d.time.section, book: d.time.total } : null
    const snippet = d.range ? String(d.range.toString()).replace(/\s+/g, ' ').trim().slice(0, 140) : ''
    let locationEnd = d.cfi ?? ''
    try {
      if (d.range && d.section) {
        const end = (d.range as Range).cloneRange()
        end.collapse(false)
        locationEnd = this.view.getCFI(d.section.current, end)
      }
    } catch { /* keep start */ }
    const rel: Relocation = {
      location: d.cfi ?? '',
      locationEnd,
      loc: d.location ? { current: d.location.current, total: d.location.total } : null,
      fraction: Number.isFinite(d.fraction) ? Math.min(1, Math.max(0, d.fraction)) : 0,
      chapter: d.tocItem?.label?.trim?.() ?? '',
      chapterHref: d.tocItem?.href ?? '',
      page,
      minutesLeft,
      snippet,
    }
    this.lastRelocate = rel
    this.cb.onRelocate(rel)
  }

  private lastCss: [string, string] | null = null

  apply(view: EngineView) {
    this.current = view
    if (this.view?.renderer) this.applyNow(view)
  }

  private applyNow(v: EngineView) {
    const r = this.view.renderer
    const c = v.config
    // Only restyle when something changed: restyling re-lays out the book, which in
    // scrolled mode jumps back to the last anchor while the reader is scrolling.
    const css = buildReaderCss(c, v.theme, v.grand)
    if (typeof r.setStyles === 'function' && (css[0] !== this.lastCss?.[0] || css[1] !== this.lastCss?.[1])) {
      this.lastCss = css
      r.setStyles(css)
    }
    const set = (k: string, val: string) => { if (r.getAttribute(k) !== val) r.setAttribute(k, val) }
    set('flow', c.flow)
    set('max-inline-size', `${c.maxWidth}px`)
    set('max-column-count', String(c.columns))
    set('gap', `${c.columns > 1 ? c.columnGap : c.marginX}%`)
    set('margin', `${c.marginY}px`)
    set('max-block-size', '4000px')
    r.removeAttribute('animated')
    this.host.style.setProperty('--reader-bg', v.theme.bg)
    this.view.style.colorScheme = isDark(v.theme.bg) ? 'dark' : 'light'
    this.redrawAnnotations()
  }

  async next() { await this.view?.next() }
  async prev() { await this.view?.prev() }
  async scroll(dir: 1 | -1) {
    const r = this.view?.renderer
    if (!r) return
    if (r.scrolled) await (dir > 0 ? this.view.next(Math.round(r.size * 0.12)) : this.view.prev(Math.round(r.size * 0.12)))
    else await (dir > 0 ? this.view.next() : this.view.prev())
  }
  async nextChapter() { await this.view?.renderer?.nextSection() }
  async prevChapter() {
    const r = this.view?.renderer
    if (!r) return
    // Go to the start of the current chapter first, like a book.
    if (this.lastRelocate?.page && this.lastRelocate.page.current > 1) await r.goTo({ index: this.view.renderer.getContents()[0]?.index ?? 0, anchor: 0 })
    else await r.prevSection()
  }
  async goTo(target: string) {
    if (!this.view) return
    await this.view.goTo(target)
  }
  async goToFraction(f: number) { await this.view?.goToFraction(Math.min(1, Math.max(0, f))) }

  async *search(query: string, opts: { matchCase: boolean; wholeWords: boolean }, onProgress: (p: number) => void, signal: AbortSignal): AsyncGenerator<SearchHit[]> {
    const theme = this.current?.theme
    const iter = this.view.search({
      query, matchCase: opts.matchCase, matchWholeWords: opts.wholeWords, matchDiacritics: false,
      draw: (rects: DOMRectList, o: { color: string; dark: boolean }) => {
        const g = Overlayer.highlight(rects, o) as SVGGElement
        g.style.opacity = o.dark ? '0.6' : '0.85'
        g.style.mixBlendMode = o.dark ? 'screen' : 'multiply'
        return g
      },
      drawOptions: { color: theme ? theme.highlights.amber : '#F2D98A', dark: !!theme && isDark(theme.bg) },
    })
    for await (const res of iter) {
      if (signal.aborted) break
      if (res === 'done') break
      if (typeof res.progress === 'number') onProgress(res.progress)
      if (res.subitems) {
        yield res.subitems.map((s: Any) => ({
          location: s.cfi,
          chapter: res.label ?? '',
          pre: s.excerpt?.pre ?? '',
          match: s.excerpt?.match ?? '',
          post: s.excerpt?.post ?? '',
        }))
      }
    }
  }
  clearSearch() { this.view?.clearSearch() }

  setAnnotations(list: Annotation[]) {
    const next = new Map(list.filter(a => a.kind !== 'bookmark').map(a => [a.location, a]))
    for (const [loc] of this.annotations) if (!next.has(loc)) this.view?.deleteAnnotation({ value: loc }).catch(() => {})
    this.annotations = next
    for (const a of next.values()) this.view?.addAnnotation({ value: a.location }).catch(() => {})
  }
  private redrawAnnotations() {
    for (const a of this.annotations.values()) this.view?.addAnnotation({ value: a.location }).catch(() => {})
  }
  private drawAnnotation({ draw, annotation }: Any) {
    const a = this.annotations.get(annotation.value)
    const theme = this.current?.theme
    if (!a || !theme) return
    const dark = isDark(theme.bg)
    const color = theme.highlights[(a.color || 'amber') as keyof typeof theme.highlights] ?? theme.highlights.amber
    draw((rects: DOMRectList) => {
      const ns = 'http://www.w3.org/2000/svg'
      const g = document.createElementNS(ns, 'g')
      g.setAttribute('fill', color)
      g.style.mixBlendMode = dark ? 'screen' : 'multiply'
      g.style.opacity = dark ? '0.75' : '0.9'
      for (const { left, top, height, width } of Array.from(rects)) {
        const el = document.createElementNS(ns, 'rect')
        el.setAttribute('x', String(left))
        el.setAttribute('y', String(top + height * 0.06))
        el.setAttribute('height', String(height * 0.9))
        el.setAttribute('width', String(width))
        el.setAttribute('rx', '1.5')
        g.append(el)
      }
      if (a.kind === 'note' && rects.length) {
        const last = rects[rects.length - 1]
        const dot = document.createElementNS(ns, 'circle')
        dot.setAttribute('cx', String(last.right + 4))
        dot.setAttribute('cy', String(last.top + 4))
        dot.setAttribute('r', '2.6')
        dot.setAttribute('fill', theme.fg)
        dot.style.mixBlendMode = 'normal'
        g.append(dot)
      }
      return g
    }, {})
  }

  clearSelection() {
    for (const d of this.docs) d.getSelection()?.removeAllRanges()
  }
  focus() {
    try { this.view?.renderer?.focusView() } catch { /* not ready */ }
  }
  setCursorHidden(hidden: boolean) {
    this.cursorHidden = hidden
    for (const d of this.docs) {
      try { d.documentElement.style.cursor = hidden ? 'none' : '' } catch { /* unloaded */ }
    }
  }
  destroy() {
    this.destroyed = true
    try { this.view?.close() } catch { /* ignore */ }
    this.view?.remove()
    this.book?.destroy?.()
    this.docs.clear()
  }
}
