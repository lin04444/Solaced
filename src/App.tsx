import { lazy, Suspense, useEffect, useState } from 'react'
import { backend } from './lib/backend'
import { handleKeydown, onCommand } from './lib/commands'
import { importPaths, isUiDark, loadAll, navigate, pickAndImport, updateSettings, useStore } from './lib/store'
import { Library } from './library/Library'
import { Toasts } from './ui/Toasts'
import { CommandPalette } from './ui/CommandPalette'
import { Mark } from './ui/icons'
import type { SessionState } from './lib/types'

const Reader = lazy(() => import('./reader/Reader').then(m => ({ default: m.Reader })))
const BookDetails = lazy(() => import('./library/BookDetails').then(m => ({ default: m.BookDetails })))
const Settings = lazy(() => import('./settings/Settings').then(m => ({ default: m.Settings })))
const RemoteDetails = lazy(() => import('./discover/RemoteDetails').then(m => ({ default: m.RemoteDetails })))
const UrlImportDialog = lazy(() => import('./discover/UrlImport').then(m => ({ default: m.UrlImportDialog })))
const EditionDialog = lazy(() => import('./library/EditionDialog').then(m => ({ default: m.EditionDialog })))
const ChamberCabinet = lazy(() => import('./grand/ChamberCabinet').then(m => ({ default: m.ChamberCabinet })))

export function App() {
  const ready = useStore(s => s.ready)
  const fatal = useStore(s => s.fatal)
  const view = useStore(s => s.view)
  const settings = useStore(s => s.settings)
  const systemDark = useStore(s => s.systemDark)
  const importing = useStore(s => s.importing)
  const [dragging, setDragging] = useState(false)
  const [urlImport, setUrlImport] = useState(false)

  useEffect(() => {
    loadAll().then(async () => {
      const { settings, kv, books } = useStore.getState()
      const session = kv.session as SessionState | undefined
      if (settings.startup === 'lastBook' && session?.bookId && books.some(b => b.id === session.bookId && !b.missing))
        navigate({ name: 'reader', bookId: session.bookId, experience: session.experience ?? settings.defaultExperience })
      // Show the window once the first render is committed (no white flash). Not
      // requestAnimationFrame: a hidden webview does not paint, so it would never fire.
      setTimeout(() => backend.showWindow(), 30)
      import('./library/incoming').then(m => m.startIncoming())
    })
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onMq = () => useStore.setState({ systemDark: mq.matches })
    mq.addEventListener('change', onMq)
    window.addEventListener('keydown', handleKeydown)
    return () => { mq.removeEventListener('change', onMq); window.removeEventListener('keydown', handleKeydown) }
  }, [])

  // Interface appearance
  const dark = settings.uiTheme === 'dark' || (settings.uiTheme === 'system' && systemDark)
  useEffect(() => {
    const root = document.documentElement
    root.dataset.ui = dark ? 'dark' : 'light'
    root.style.setProperty('--ui-scale', String(settings.uiScale))
    const reduced = settings.motion === 'reduced' || (settings.motion === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches)
    root.dataset.motion = reduced ? 'reduced' : 'full'
    root.style.setProperty('--font-ui', settings.uiFont === 'system' ? '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif' : '"Inter", "Segoe UI", system-ui, sans-serif')
    if (view.name !== 'reader') backend.setWindowTheme(dark, dark ? '#101010' : '#FFFFFF')
  }, [dark, settings.uiScale, settings.motion, settings.uiFont, view.name])

  // Application-wide commands
  useEffect(() => {
    const offs = [
      onCommand('toggleFullscreen', () => { backend.isFullscreen().then(f => backend.setFullscreen(!f)) }),
      onCommand('toggleDark', () => { updateSettings({ uiTheme: isUiDark() ? 'light' : 'dark' }) }),
      onCommand('palette', () => { useStore.setState({ paletteOpen: !useStore.getState().paletteOpen }) }),
      onCommand('settings', () => navigate({ name: 'settings' })),
      onCommand('import', () => { pickAndImport(false) }),
      onCommand('importFolder', () => { pickAndImport(true) }),
      onCommand('cabinet', () => navigate({ name: 'cabinet' })),
      onCommand('discover', () => navigate({ name: 'store' })),
      onCommand('importUrl', () => setUrlImport(true)),
      onCommand('searchLibrary', () => {
        if (useStore.getState().view.name !== 'library') navigate({ name: 'library' })
        setTimeout(() => document.getElementById('library-search')?.focus(), 30)
      }),
      onCommand('escape', () => {
        const v = useStore.getState().view
        if (v.name === 'remote') { navigate({ name: 'discover' }); return true }
        if (v.name === 'storeBook' || (v.name === 'store' && (v.genre || v.series))) { const p = useStore.getState().previousView; navigate(p && p.name !== 'storeBook' && p.name !== 'reader' ? p : { name: 'store' }); return true }
        if (v.name === 'settings' || v.name === 'details' || v.name === 'cabinet' || v.name === 'discover' || v.name === 'store') { navigate(useStore.getState().previousView?.name === 'reader' ? useStore.getState().previousView! : { name: 'library' }); return true }
        return false
      }),
    ]
    const offDrop = backend.onDragDrop(e => {
      if (e.type === 'enter') setDragging(true)
      else if (e.type === 'leave') setDragging(false)
      else { setDragging(false); if (e.paths.length) importPaths(e.paths) }
    })
    return () => { offs.forEach(f => f()); offDrop() }
  }, [])

  if (!ready) return <div className="loading-screen" aria-busy="true"><Mark width={28} height={28} style={{ opacity: .25 }} /></div>
  if (fatal) return (
    <div className="fatal" role="alert">
      <h1>Solaced could not open your library</h1>
      <p className="muted">{fatal}</p>
      <p className="muted">Your data has not been changed. Technical details were written to the local log file.</p>
      <button className="btn" onClick={() => location.reload()}>Try again</button>
    </div>
  )

  return (
    <div className="app">
      <div className="screen">
        <Suspense fallback={<div className="loading-screen" />}>
          {view.name === 'library' && <Library />}
          {view.name === 'discover' && <Library store={{ tab: 'heritage' }} />}
          {view.name === 'store' && <Library store={{ tab: view.tab ?? 'discover', genre: view.genre, series: view.series }} />}
          {view.name === 'storeBook' && <Library store={{ tab: 'discover', book: view.key }} />}
          {view.name === 'remote' && <RemoteDetails key={view.providerId + view.remoteId} providerId={view.providerId} remoteId={view.remoteId} />}
          {view.name === 'details' && <BookDetails bookId={view.bookId} />}
          {view.name === 'settings' && <Settings section={view.section} />}
          {view.name === 'cabinet' && <ChamberCabinet />}
          {view.name === 'reader' && <Reader key={view.bookId} bookId={view.bookId} initialExperience={view.experience} />}
        </Suspense>
      </div>
      {dragging && view.name !== 'reader' && <div className="drop-veil"><div>Drop books to add them to your library</div></div>}
      {importing && (
        <div className="import-status" role="status" aria-live="polite">
          <span>Importing {Math.min(importing.done + 1, importing.total)} of {importing.total}</span>
          <div className="bar"><i style={{ width: `${importing.total ? (importing.done / importing.total) * 100 : 0}%` }} /></div>
        </div>
      )}
      <Suspense fallback={null}>
        {urlImport && <UrlImportDialog onClose={() => setUrlImport(false)} />}
        <EditionDialog />
      </Suspense>
      <CommandPalette />
      <Toasts />
    </div>
  )
}
