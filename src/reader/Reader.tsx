import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isTouch } from '../lib/platform'
import { backend, toError } from '../lib/backend'
import { onCommand, handleKeydown } from '../lib/commands'
import {
  allProfiles, allThemes, configForBook, navigate, profileById, replaceBook, reportError, saveKv, saveProfile, themeById, toast, updateBook, useStore,
} from '../lib/store'
import type { Annotation, Book, Experience, HighlightColor, ReadingConfig } from '../lib/types'
import { DEFAULT_CONFIG, fontStack } from '../lib/defaults'
import { clamp, debounce, isDark, mix, uid } from '../lib/util'
import type { EngineView, ReaderEngine, Relocation, SelectionInfo } from './engine'
import { createEngine } from './open'
import { isBookmarkHere } from './locations'
import { TopBar, BottomBar, InfoLine } from './panels/Bars'
import { TocPanel, Sheet } from './panels/Toc'
import { Journal } from '../journal/Journal'
import { SearchPanel } from './panels/Search'
import { AppearancePanel } from './panels/Appearance'
import { AnnotationsPanel } from './panels/Annotations'
import { JumpDialog } from './panels/Jump'
import { SelectionMenu, NoteEditor } from './panels/Selection'
import { chamberById, chamberTheme } from '../grand/chambers'
import { GrandStage, grandInset, grandMarginY, grandTypography } from '../grand/GrandStage'
import { OrchestraPanel } from '../grand/audio/OrchestraPanel'
import { orchestra } from '../grand/audio/orchestra'
import { atmosphereNow } from '../grand/atmosphere'
import { bookIndex, checkMilestones, deleteSession, indexInBackground, saveSession, type Session } from '../stats/data'

export type Overlay = null | 'toc' | 'search' | 'appearance' | 'annotations' | 'jump' | 'orchestra' | 'journal'

const EDGE = 56

export function Reader({ bookId, initialExperience }: { bookId: string; initialExperience: Experience }) {
  const book = useStore(s => s.books.find(b => b.id === bookId))
  const settings = useStore(s => s.settings)
  useStore(s => s.customProfiles)
  useStore(s => s.customThemes)
  const chambersKv = useStore(s => s.kv.chambers)
  const [experience, setExperienceState] = useState<Experience>(initialExperience)
  const expRef = useRef<Experience>(initialExperience)
  const lastNonPure = useRef<Experience>(initialExperience === 'pure' ? settings.defaultExperience === 'pure' ? 'standard' : settings.defaultExperience : initialExperience)
  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<ReaderEngine | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<{ kind: string; message: string } | null>(null)
  const [rel, setRel] = useState<Relocation | null>(null)
  const relRef = useRef<Relocation | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const overlayRef = useRef<Overlay>(null)
  overlayRef.current = overlay
  const [bars, setBars] = useState({ top: false, bottom: false })
  const barsHover = useRef(false)
  const barsTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selection, setSelection] = useState<SelectionInfo | null>(null)
  const [note, setNote] = useState<{ selection?: SelectionInfo; annotation?: Annotation } | null>(null)
  const [annMenu, setAnnMenu] = useState<{ annotation: Annotation; rect: SelectionInfo['rect'] } | null>(null)
  const [cursorHidden, setCursorHidden] = useState(false)
  const cursorTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [externalLink, setExternalLink] = useState<string | null>(null)
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight })
  const enteredFullscreen = useRef(false)
  const openedAt = useRef(Date.now())
  const activity = useRef({ last: Date.now(), pending: 0 })
  const [transition, setTransition] = useState(false)
  const [atmo, setAtmo] = useState(() => atmosphereNow(settings.grand.schedule))

  const config: ReadingConfig = useMemo(() => book ? configForBook(book) : DEFAULT_CONFIG,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book, useStore.getState().customProfiles, settings.defaultProfileId])
  // A book may keep its own chamber; otherwise the active one is used.
  const chamber = useMemo(() => chamberById(config.chamberId ?? settings.grand.activeChamberId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.chamberId, settings.grand.activeChamberId, chambersKv])
  const grand = experience === 'grand'
  const reduceMotion = document.documentElement.dataset.motion === 'reduced'

  /** The configuration actually rendered (Grand Library typography layered over the profile). */
  const effective: ReadingConfig = useMemo(() => {
    if (!grand) return config
    const t = chamber.typography
    return {
      ...config,
      fontFamily: t.body, fontSize: t.fontSize, lineHeight: t.lineHeight, letterSpacing: t.letterSpacing, align: t.align,
      paragraphSpacing: t.paragraphSpacing, publisherStyles: false,
      maxWidth: chamber.surface.width, marginX: 0, marginY: grandMarginY(chamber, size),
      flow: chamber.layout.flow === 'inherit' ? config.flow : chamber.layout.flow,
      columns: chamber.layout.columns ? chamber.layout.columns : 1,
      layout: 'custom',
    }
  }, [config, grand, chamber, size])
  const theme = useMemo(() => grand ? chamberTheme(chamber) : themeById(config.themeId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [grand, chamber, config.themeId, useStore.getState().customThemes])

  const view: EngineView = useMemo(() => ({
    config: effective,
    theme,
    grand: grand ? grandTypography(chamber, atmo) : undefined,
    pdf: { fit: settings.pdfFit, zoom: (config as ReadingConfig & { pdfZoom?: number }).pdfZoom ?? 1, darken: settings.pdfDarken && !grand },
  }), [effective, theme, grand, chamber, settings.pdfFit, settings.pdfDarken, config, atmo])

  // ---------------- progress & reading time ----------------
  const flushProgress = useRef(debounce((_r: Relocation) => {}, 0))
  const session = useRef<Session | null>(null)
  const chapterSeen = useRef<{ href: string; fraction: number } | null>(null)
  useEffect(() => {
    const track = (r: Relocation, delta: number) => {
      if (!useStore.getState().settings.personal.stats) return
      const b = useStore.getState().books.find(x => x.id === bookId)
      if (!b) return
      const now = Date.now()
      const s = session.current ??= {
        id: 'ses-' + uid(), kind: 'session', bookId, createdAt: now, updatedAt: now,
        data: { startedAt: now, endedAt: now, seconds: 0, startProgress: b.progress, endProgress: b.progress, words: 0, chapters: 0 },
      }
      const prev = chapterSeen.current
      // A chapter counts as finished when the reader moves on to a later one.
      if (prev && r.chapterHref && prev.href && r.chapterHref !== prev.href && r.fraction > prev.fraction) s.data.chapters++
      chapterSeen.current = { href: r.chapterHref, fraction: r.fraction }
      s.data.seconds += delta
      s.data.endedAt = now
      s.data.endProgress = r.fraction
      const idx = bookIndex(b)
      s.data.words = idx ? Math.round(Math.max(0, r.fraction - s.data.startProgress) * idx.words) : 0
      s.updatedAt = now
      if (s.data.seconds >= 20) saveSession({ ...s, data: { ...s.data } }).catch(() => {})
    }
    const save = (r: Relocation) => {
      const a = activity.current
      const delta = Math.round(a.pending)
      a.pending -= delta
      track(r, delta)
      backend.saveProgress(bookId, { location: r.location, progress: r.fraction, chapter: r.chapter, secondsDelta: delta })
        .then(() => {
          const b = useStore.getState().books.find(b => b.id === bookId)
          if (b) replaceBook({ ...b, location: r.location, progress: r.fraction, chapter: r.chapter, openedAt: Date.now(), status: b.status === 'unread' ? 'reading' : b.status, readingSeconds: b.readingSeconds + delta })
          import('../account/library').then(m => m.syncProgress(bookId, { progress: r.fraction, chapter: r.chapter, location: r.location })).catch(() => {})
        })
        .catch(e => backend.log('warn', `progress save failed: ${toError(e).message}`))
    }
    const d = debounce(save, 700)
    flushProgress.current = d
    const tick = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - activity.current.last < 120_000) activity.current.pending += 15
    }, 15_000)
    const onUnload = () => { if (relRef.current) save(relRef.current) }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      clearInterval(tick)
      window.removeEventListener('beforeunload', onUnload)
      d.cancel()
      if (relRef.current) save(relRef.current)
      const s = session.current
      session.current = null
      if (s && s.data.seconds < 20) deleteSession(s.id).catch(() => {})
      else if (s) checkMilestones().catch(() => {})
    }
  }, [bookId])

  const touch = () => { activity.current.last = Date.now() }

  // ---------------- experience ----------------
  const setExperience = useCallback((e: Experience) => {
    const prev = expRef.current
    if (prev === e) return
    expRef.current = e
    if (e !== 'pure') lastNonPure.current = e
    if (e === 'pure') {
      backend.isFullscreen().then(fs => { if (!fs) { enteredFullscreen.current = true; backend.setFullscreen(true) } })
    } else if (prev === 'pure' && enteredFullscreen.current) {
      enteredFullscreen.current = false
      backend.setFullscreen(false)
    }
    if (e === 'grand' && settings.grand.transitions && chamber.transitions.enabled && !reduceMotion) {
      setTransition(true)
      setTimeout(() => setTransition(false), chamber.transitions.duration)
    }
    if (e === 'grand' && chamber.audio.playlistId && orchestra.state().autoplayChamber && !orchestra.playback.playing) {
      // The user opted in to "Start with chamber" in the Chamber Orchestra.
      orchestra.playPlaylist(chamber.audio.playlistId).catch(() => {})
    }
    if (prev === 'grand' && e !== 'grand') orchestra.pauseAll()
    setExperienceState(e)
    const v = useStore.getState().view
    if (v.name === 'reader') useStore.setState({ view: { ...v, experience: e } })
    saveKv('session', { bookId, experience: e })
    setBars({ top: false, bottom: false })
  }, [bookId, settings.grand.transitions, chamber, reduceMotion])

  // ---------------- engine lifecycle ----------------
  useEffect(() => {
    if (!book || !hostRef.current) return
    let cancelled = false
    const host = hostRef.current
    setStatus('loading')
    createEngine(book, host, {
      onRelocate: r => {
        relRef.current = r
        setRel(r)
        touch()
        flushProgress.current(r)
        if (r.fraction >= 0.9995 && useStore.getState().books.find(b => b.id === bookId)?.status === 'reading') updateBook(bookId, { status: 'finished' }).catch(() => {})
      },
      onSelection: s => {
        if (!s) { setSelection(null); return }
        if (useStore.getState().settings.selectionMenu) setSelection(s)
      },
      onAnnotationClick: (id, rect) => {
        setAnnotations(list => {
          const a = list.find(x => x.id === id || x.location === id)
          if (a) setAnnMenu({ annotation: a, rect })
          return list
        })
      },
      onPointer: (x, y) => pointer(x, y),
      onKeydown: e => handleKeydown(e),
      onExternalLink: href => setExternalLink(href),
      onClick: (x: number) => {
        const hadPopup = !!selectionRef.current || !!annMenuRef.current
        setSelection(null); setAnnMenu(null)
        if (isTouch && !hadPopup) tapRef.current(x)
      },
    }).then(async engine => {
      if (cancelled) { engine.destroy(); return }
      engineRef.current = engine
      engine.apply(view)
      await engine.open(book.location || null)
      if (cancelled) return
      setStatus('ready')
      engine.focus()
      const list = await backend.listAnnotations(bookId)
      setAnnotations(list)
      // Exact word counts for reading statistics, built once per book in idle time.
      if (useStore.getState().settings.personal.stats && engine.kind === 'reflow')
        indexInBackground(book, (engine as unknown as { source: unknown }).source).catch(() => {})
      updateBook(bookId, { openedAt: Date.now() }).catch(() => {})
      saveKv('session', { bookId, experience })
    }).catch(e => {
      if (cancelled) return
      const err = toError(e)
      backend.log('error', `open ${book.format} ${book.filePath}: ${err.kind} ${err.message}`)
      setError({ kind: err.kind, message: err.kind === 'missing' ? err.message : friendlyOpenError(err.message, book) })
      setStatus('error')
    })
    if (initialExperience === 'pure') backend.isFullscreen().then(fs => { if (!fs) { enteredFullscreen.current = true; backend.setFullscreen(true) } })
    return () => {
      cancelled = true
      engineRef.current?.destroy()
      engineRef.current = null
      host.replaceChildren()
      if (enteredFullscreen.current) backend.setFullscreen(false)
    }
    // Engine is created once per book.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, !!book])

  useEffect(() => { engineRef.current?.apply(view) }, [view, status])
  useEffect(() => { engineRef.current?.setAnnotations(annotations) }, [annotations, status])

  // Window title and window chrome colour follow the book.
  useEffect(() => {
    document.title = book ? `${book.title} — Solaced` : 'Solaced'
    backend.setWindowTheme(isDark(grand ? chamber.palette.surround : theme.bg), grand ? chamber.palette.surround : theme.bg)
    return () => { document.title = 'Solaced' }
  }, [book?.title, theme.bg, grand, chamber.palette.surround])

  useEffect(() => {
    const onResize = () => setSize({ w: innerWidth, h: innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Time-based atmosphere (only when the user enabled it).
  useEffect(() => {
    if (!settings.grand.schedule.enabled || !grand) return
    const t = setInterval(() => setAtmo(atmosphereNow(useStore.getState().settings.grand.schedule)), 60_000)
    setAtmo(atmosphereNow(settings.grand.schedule))
    return () => clearInterval(t)
  }, [settings.grand.schedule, grand])

  // Pause audio when leaving the reader.
  useEffect(() => () => orchestra.pauseAll(), [])

  // ---------------- pointer: edges and cursor ----------------
  const hideBarsSoon = useCallback(() => {
    clearTimeout(barsTimer.current)
    barsTimer.current = setTimeout(() => { if (!barsHover.current) setBars({ top: false, bottom: false }) }, config.autoHideMs)
  }, [config.autoHideMs])

  const pointer = useCallback((_x: number, y: number) => {
    touch()
    const c = configRef.current
    setCursorHidden(false)
    clearTimeout(cursorTimer.current)
    const exp = expRef.current
    const hideCursor = exp !== 'pure' || c.pureHideCursor
    if (hideCursor) cursorTimer.current = setTimeout(() => { if (!overlayRef.current && !barsHover.current) setCursorHidden(true) }, c.cursorHideMs)
    if (!c.mouseTriggers || overlayRef.current) return
    const top = c.topEdge && y < EDGE
    const bottom = c.bottomEdge && y > innerHeight - EDGE - 8
    if (top || bottom) {
      setBars(b => (b.top === (top || b.top) && b.bottom === (bottom || b.bottom)) ? b : { top: top || b.top, bottom: bottom || b.bottom })
      clearTimeout(barsTimer.current)
    } else hideBarsSoon()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hideBarsSoon])
  const configRef = useRef(config)
  configRef.current = config

  useEffect(() => { engineRef.current?.setCursorHidden(cursorHidden) }, [cursorHidden])

  // ---------------- annotations ----------------
  const saveAnnotation = async (a: Annotation) => {
    setAnnotations(list => [...list.filter(x => x.id !== a.id), a])
    try { await backend.saveAnnotation(a) } catch (e) { reportError(e, 'The annotation could not be saved') }
  }
  const deleteAnnotation = async (a: Annotation) => {
    setAnnotations(list => list.filter(x => x.id !== a.id))
    try { await backend.deleteAnnotation(a.id) } catch (e) { reportError(e, 'The annotation could not be removed') }
  }
  const newAnnotation = (kind: Annotation['kind'], s: { location: string; text: string }, extra: Partial<Annotation> = {}): Annotation => ({
    id: uid(), bookId, kind, location: s.location, text: s.text.slice(0, 4000), note: '', color: kind === 'bookmark' ? '' : 'amber',
    chapter: relRef.current?.chapter ?? '', progress: relRef.current?.fraction ?? 0, createdAt: Date.now(), updatedAt: Date.now(), ...extra,
  })
  const highlight = (s: SelectionInfo, color: HighlightColor) => {
    saveAnnotation(newAnnotation('highlight', s, { color }))
    setSelection(null)
    engineRef.current?.clearSelection()
  }

  const currentBookmark = rel ? annotations.find(a => a.kind === 'bookmark' && isBookmarkHere(a.location, rel)) : undefined
  const toggleBookmark = () => {
    const r = relRef.current
    if (!r) return
    const existing = annotations.find(a => a.kind === 'bookmark' && isBookmarkHere(a.location, r))
    if (existing) { deleteAnnotation(existing); toast('Bookmark removed') }
    else { saveAnnotation(newAnnotation('bookmark', { location: r.location, text: r.snippet })); toast('Bookmarked') }
  }

  // ---------------- per-book / profile settings ----------------
  const [scope, setScope] = useState<'book' | 'profile'>('book')
  const persistBook = useRef(debounce((id: string, settingsJson: string | null) => {
    backend.updateBook(id, { settings: settingsJson }).catch(e => reportError(e, 'Settings could not be saved'))
  }, 400))
  const changeConfig = useCallback((patch: Partial<ReadingConfig> & { pdfZoom?: number }) => {
    const b = useStore.getState().books.find(x => x.id === bookId)
    if (!b) return
    if (scope === 'profile') {
      const p = profileById(b.profileId)
      saveProfile({ ...p, config: { ...p.config, ...patch } })
      return
    }
    let o: Record<string, unknown> = {}
    try { o = b.settings ? JSON.parse(b.settings) : {} } catch { /* reset damaged overrides */ }
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete o[k]
      else o[k] = v
    }
    const json = Object.keys(o).length ? JSON.stringify(o) : null
    replaceBook({ ...b, settings: json })
    persistBook.current(bookId, json)
  }, [bookId, scope])

  const isPdf = book?.format === 'pdf'
  const fontStep = (dir: 1 | -1 | 0) => {
    if (isPdf) {
      const z = (config as ReadingConfig & { pdfZoom?: number }).pdfZoom ?? 1
      changeConfig({ pdfZoom: dir === 0 ? undefined : clamp(+(z + dir * 0.1).toFixed(2), 0.5, 3) })
      return
    }
    if (grand) { toast('In The Grand Library, type size is set by the chamber (Chamber Cabinet).'); return }
    if (dir === 0) {
      if (scope === 'profile') changeConfig({ fontSize: DEFAULT_CONFIG.fontSize })
      else changeConfig({ fontSize: undefined })
      return
    }
    changeConfig({ fontSize: clamp(config.fontSize + dir, 10, 48) })
  }

  // ---------------- commands ----------------
  useEffect(() => {
    const e = () => engineRef.current
    const nav = (f: (en: ReaderEngine) => Promise<void>) => () => { const en = e(); if (en && !overlayRef.current) { touch(); setSelection(null); f(en) } else if (!en) return false }
    const toggle = (o: Overlay) => () => { setOverlay(cur => cur === o ? null : o); setBars({ top: false, bottom: false }) }
    const offs = [
      onCommand('nextPage', nav(en => en.next())),
      onCommand('prevPage', nav(en => en.prev())),
      onCommand('scrollDown', nav(en => en.scroll(1))),
      onCommand('scrollUp', nav(en => en.scroll(-1))),
      onCommand('advance', nav(en => en.next())),
      onCommand('retreat', nav(en => en.prev())),
      onCommand('nextChapter', nav(en => en.nextChapter())),
      onCommand('prevChapter', nav(en => en.prevChapter())),
      onCommand('bookStart', nav(en => en.goToFraction(0))),
      onCommand('toc', toggle('toc')),
      onCommand('search', toggle('search')),
      onCommand('annotations', toggle('annotations')),
      onCommand('appearance', toggle('appearance')),
      onCommand('jump', toggle('jump')),
      onCommand('journal', toggle('journal')),
      onCommand('orchestra', toggle('orchestra')),
      onCommand('bookmark', () => toggleBookmarkRef.current()),
      onCommand('fontUp', () => fontStepRef.current(1)),
      onCommand('fontDown', () => fontStepRef.current(-1)),
      onCommand('fontReset', () => fontStepRef.current(0)),
      onCommand('togglePure', () => setExperience(expRef.current === 'pure' ? lastNonPure.current : 'pure')),
      onCommand('toggleGrand', () => setExperience(expRef.current === 'grand' ? 'standard' : 'grand')),
      onCommand('library', () => navigate({ name: 'library' })),
      onCommand('toggleDark', () => {
        // In the reader, switch the reading theme between its light and dark counterparts.
        if (expRef.current === 'grand') return false
        const cur = themeRef.current
        const memo = darkMemo.current
        if (isDark(cur.bg)) { memo.dark = cur.id; changeConfigRef.current({ themeId: memo.light ?? 'pure-white' }) }
        else { memo.light = cur.id; changeConfigRef.current({ themeId: memo.dark ?? 'pure-black' }) }
      }),
      onCommand('controls', () => setBars(b => b.top ? { top: false, bottom: false } : { top: true, bottom: true })),
      onCommand('escape', () => {
        if (selectionRef.current) { setSelection(null); engineRef.current?.clearSelection(); return }
        if (overlayRef.current) { setOverlay(null); engineRef.current?.focus(); return }
        if (barsRef.current.top || barsRef.current.bottom) { setBars({ top: false, bottom: false }); return }
        if (expRef.current === 'pure') { setExperience(lastNonPure.current); return }
        backend.isFullscreen().then(fs => { if (fs) backend.setFullscreen(false) })
      }),
      ...allThemes().map(t => onCommand('theme:' + t.id, () => changeConfigRef.current({ themeId: t.id }))),
      ...allProfiles().map(p => onCommand('profile:' + p.id, () => {
        updateBook(bookId, { profileId: p.id, settings: null })
        toast(`Reading profile: ${p.name}`)
      })),
    ]
    return () => offs.forEach(f => f())
  }, [bookId, setExperience])
  const toggleBookmarkRef = useRef(toggleBookmark)
  toggleBookmarkRef.current = toggleBookmark
  const fontStepRef = useRef(fontStep)
  fontStepRef.current = fontStep
  const changeConfigRef = useRef(changeConfig)
  changeConfigRef.current = changeConfig
  const themeRef = useRef(theme)
  themeRef.current = theme
  const darkMemo = useRef<{ light?: string; dark?: string }>({})
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  // Touch: tap the left or right third of the page to turn it, the middle to show or hide the controls.
  const tapRef = useRef((_x: number) => {})
  tapRef.current = (x: number) => {
    if (overlayRef.current) return
    touch()
    const en = engineRef.current
    if (barsRef.current.top || barsRef.current.bottom) { clearTimeout(barsTimer.current); setBars({ top: false, bottom: false }); return }
    if (x < innerWidth * 0.3) en?.prev()
    else if (x > innerWidth * 0.7) en?.next()
    else { clearTimeout(barsTimer.current); setBars({ top: true, bottom: true }) }
  }
  const annMenuRef = useRef(annMenu)
  annMenuRef.current = annMenu
  const barsRef = useRef(bars)
  barsRef.current = bars

  // Overlays take keyboard focus away from the book; restore it on close.
  useEffect(() => { if (!overlay) engineRef.current?.focus() }, [overlay])

  if (!book) {
    return (
      <div className="reader" style={{ ['--r-bg' as string]: 'var(--bg)', ['--r-fg' as string]: 'var(--fg)' }}>
        <div className="reader-state error"><div className="box"><h2>This book is no longer in your library.</h2><button className="btn" onClick={() => navigate({ name: 'library' })}>Back to library</button></div></div>
      </div>
    )
  }

  const inset = grand ? grandInset(chamber, size) : '0px'
  const sessionMinutes = Math.floor((Date.now() - openedAt.current) / 60000)
  const style = {
    '--r-bg': grand ? chamber.palette.surface : theme.bg,
    '--r-fg': grand ? chamber.palette.text : theme.fg,
    '--host-inset': inset,
    ...(grand ? {
      '--g-surround': chamber.palette.surround,
      '--g-accent': chamber.palette.accent,
      '--g-muted': chamber.palette.muted,
      '--g-on-surround': isDark(chamber.palette.surround) ? mix(chamber.palette.surround, '#ffffff', 0.86) : chamber.palette.text,
      '--g-heading': fontStack(chamber.typography.heading),
      '--g-body': fontStack(chamber.typography.body),
    } : {}),
  } as React.CSSProperties

  return (
    <div className={`reader ${cursorHidden ? 'cursor-hidden' : ''} ${reduceMotion ? 'no-motion' : ''} ${grand ? `grand chamber-${chamber.ornament.collection}` : ''}`}
      data-experience={experience} style={style}
      onMouseMove={e => pointer(e.clientX, e.clientY)}
      onWheel={e => { if (e.target === e.currentTarget || (e.target as HTMLElement).closest?.('.grand-stage')) (engineRef.current as unknown as { hostWheel?: (e: WheelEvent) => void })?.hostWheel?.(e.nativeEvent) }}
      aria-label={`Reading ${book.title}`}>
      {grand && <GrandStage chamber={chamber} size={size} book={book} rel={rel} lowResource={settings.grand.lowResource} atmosphere={atmo} />}
      <div className="engine-host" ref={hostRef} />
      {status === 'loading' && <div className="reader-state" aria-busy="true"><span>Opening…</span></div>}
      {status === 'error' && error && (
        <div className="reader-state error" role="alert">
          <div className="box">
            <h2>{error.kind === 'missing' ? 'The book file is missing' : 'This book could not be opened'}</h2>
            <p>{error.message}</p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              {error.kind === 'missing' && <button className="btn primary" onClick={() => navigate({ name: 'details', bookId })}>Locate the file…</button>}
              <button className="btn" onClick={() => navigate({ name: 'library' })}>Back to library</button>
            </div>
          </div>
        </div>
      )}
      {experience !== 'pure' && status === 'ready' && <InfoLine book={book} rel={rel} info={settings.info} sessionMinutes={sessionMinutes} hidden={grand} />}
      <TopBar show={bars.top && status !== 'loading'} book={book} rel={rel} experience={experience} setExperience={setExperience}
        overlay={overlay} setOverlay={o => { setOverlay(o); setBars({ top: false, bottom: false }) }}
        bookmarked={!!currentBookmark} onBookmark={toggleBookmark} chamber={grand ? chamber : null}
        onHover={h => { barsHover.current = h; if (!h) hideBarsSoon() }} />
      <BottomBar show={bars.bottom && status === 'ready'} rel={rel} engine={engineRef.current} book={book}
        onHover={h => { barsHover.current = h; if (!h) hideBarsSoon() }} />
      {overlay === 'toc' && engineRef.current && <TocPanel engine={engineRef.current} rel={rel} onClose={() => setOverlay(null)} closeOnNavigate={settings.closeTocOnNavigate} annotations={annotations} />}
      {overlay === 'search' && engineRef.current && <SearchPanel engine={engineRef.current} onClose={() => setOverlay(null)} />}
      {overlay === 'appearance' && <AppearancePanel book={book} config={config} scope={scope} setScope={setScope} onChange={changeConfig} onClose={() => setOverlay(null)} grand={grand} chamberName={chamber.name} />}
      {overlay === 'annotations' && engineRef.current && <AnnotationsPanel book={book} annotations={annotations} engine={engineRef.current} onClose={() => setOverlay(null)}
        onSave={saveAnnotation} onDelete={deleteAnnotation} closeOnNavigate={settings.closeTocOnNavigate} />}
      {overlay === 'journal' && book && (
        <Sheet title="Journal" onClose={() => setOverlay(null)} wide>
          <Journal book={book} compact place={rel ? { chapter: rel.chapter, progress: rel.fraction, location: rel.location } : undefined}
            onGo={loc => { engineRef.current?.goTo(loc); setOverlay(null) }} />
        </Sheet>
      )}
      {overlay === 'jump' && engineRef.current && <JumpDialog engine={engineRef.current} rel={rel} isPdf={isPdf} onClose={() => setOverlay(null)} />}
      {overlay === 'orchestra' && <OrchestraPanel chamber={grand ? chamber : null} onClose={() => setOverlay(null)} />}
      {selection && !note && (
        <SelectionMenu selection={selection} onClose={() => { setSelection(null) }}
          onCopy={() => { navigator.clipboard.writeText(selection.text).catch(() => {}); setSelection(null); engineRef.current?.clearSelection() }}
          onHighlight={c => highlight(selection, c)}
          onNote={() => setNote({ selection })}
          onBookmark={() => { saveAnnotation(newAnnotation('bookmark', { location: selection.location, text: selection.text })); setSelection(null); engineRef.current?.clearSelection(); toast('Bookmarked') }} />
      )}
      {annMenu && !note && (
        <SelectionMenu selection={{ text: annMenu.annotation.text, location: annMenu.annotation.location, rect: annMenu.rect }} existing={annMenu.annotation}
          onClose={() => setAnnMenu(null)}
          onCopy={() => { navigator.clipboard.writeText(annMenu.annotation.text).catch(() => {}); setAnnMenu(null) }}
          onHighlight={c => { saveAnnotation({ ...annMenu.annotation, color: c, updatedAt: Date.now() }); setAnnMenu(null) }}
          onNote={() => { setNote({ annotation: annMenu.annotation }); setAnnMenu(null) }}
          onRemove={() => { deleteAnnotation(annMenu.annotation); setAnnMenu(null) }} />
      )}
      {note && (
        <NoteEditor anchor={note.selection?.rect ?? annMenu?.rect ?? { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3 }}
          text={note.selection?.text ?? note.annotation?.text ?? ''} initial={note.annotation?.note ?? ''}
          onCancel={() => setNote(null)}
          onSave={text => {
            if (note.annotation) saveAnnotation({ ...note.annotation, kind: text.trim() ? 'note' : 'highlight', note: text, updatedAt: Date.now() })
            else if (note.selection) saveAnnotation(newAnnotation(text.trim() ? 'note' : 'highlight', note.selection, { note: text }))
            setNote(null); setSelection(null); engineRef.current?.clearSelection()
          }} />
      )}
      {externalLink && experience !== 'pure' && (
        <div className="external-link-pop" role="status">
          <span>External link (not opened — Solaced stays offline): {externalLink}</span>
          <button onClick={() => { navigator.clipboard.writeText(externalLink).catch(() => {}); setExternalLink(null) }}>Copy</button>
          <button onClick={() => setExternalLink(null)}>Dismiss</button>
        </div>
      )}
      {transition && <div className="chamber-transition" style={{ background: chamber.palette.surround, animationDuration: `${chamber.transitions.duration}ms` }} />}
    </div>
  )
}

function friendlyOpenError(message: string, book: Book): string {
  if (/password/i.test(message)) return 'This PDF is password-protected. Solaced cannot open encrypted documents.'
  if (/invalid pdf|pdf header/i.test(message)) return 'The PDF appears to be damaged or incomplete.'
  if (book.format === 'epub') return `The EPUB appears to be damaged or uses an unsupported structure. (${message})`
  return message
}
