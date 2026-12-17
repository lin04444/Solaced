import { createRoot } from 'react-dom/client'
import './styles/app.css'
import './styles/reader.css'
import './styles/grand.css'
import './styles/pdf-textlayer.css'
import './styles/discover.css'
import './styles/store.css'
import './styles/account.css'
import './styles/touch.css'
import { App } from './App'
import { getBackend, setBackend } from './lib/backend'
import { installLongPress, isIOS, isStandalone, isTouch, isWebApp } from './lib/platform'

// Global error capture goes to the local log only.
async function boot() {
  const backend = await getBackend()
  setBackend(backend)
  window.addEventListener('error', e => {
    // Benign browser notice emitted by the paginator's resize observer.
    if (/ResizeObserver loop/.test(e.message)) return
    backend.log('error', `${e.message} @ ${e.filename}:${e.lineno}`)
  })
  window.addEventListener('unhandledrejection', e => backend.log('error', `unhandled: ${String(e.reason?.message ?? e.reason)}`))
  const root = document.documentElement
  if (isTouch) { root.classList.add('touch'); installLongPress() }
  if (isIOS) root.classList.add('ios')
  if (isStandalone) root.classList.add('standalone')
  if (isWebApp) {
    root.classList.add('web')
    // Ask the browser not to evict the library under storage pressure.
    navigator.storage?.persist?.().catch(() => {})
    // Offline support: the service worker caches the application itself.
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(e => backend.log('warn', `service worker: ${e?.message ?? e}`))
  }
  // Disable the browser context menu outside of text inputs: this is a desktop application.
  window.addEventListener('contextmenu', e => {
    const t = e.target as HTMLElement
    if (!t.closest('input, textarea, .selectable')) e.preventDefault()
  })
  createRoot(document.getElementById('root')!).render(<App />)
}

boot().catch(e => {
  document.getElementById('root')!.textContent = `Solaced could not start: ${e?.message ?? e}`
})
