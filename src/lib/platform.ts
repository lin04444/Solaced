// Where the interface is running. The desktop application (Tauri) and the web
// app for phones share one code base; touch adaptations are keyed on the input
// device, the web app's packaging on the build mode.

/** Built as the installable web app (`vite build --mode web`). */
export const isWebApp = import.meta.env.MODE === 'web'

const mq = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches

/** A touch-only device such as a phone or tablet (no mouse hover). */
export const isTouch = mq('(hover: none) and (pointer: coarse)')

export const isIOS = typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

/** Launched from the home screen rather than a browser tab. */
export const isStandalone = mq('(display-mode: standalone)') || (typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true)

/** Whether the document can enter fullscreen (not available on iPhone). */
export const canFullscreen = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen && !(isIOS && isTouch)

/** "computer" or "device", for interface text. */
export const deviceNoun = isTouch ? 'device' : 'computer'

/**
 * Touch: a long press outside text fields opens the same context menus as a
 * right click does with a mouse (iOS Safari never fires `contextmenu`).
 */
export function installLongPress() {
  let timer = 0
  let start: { x: number; y: number; target: Element } | null = null
  let fired = false
  const cancel = () => { clearTimeout(timer); start = null }
  window.addEventListener('touchstart', e => {
    fired = false
    if (e.touches.length !== 1) return cancel()
    const t = e.target as Element
    if (t.closest('input, textarea, select, [contenteditable], .no-longpress')) return cancel()
    const touch = e.touches[0]
    start = { x: touch.clientX, y: touch.clientY, target: t }
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (!start) return
      fired = true
      navigator.vibrate?.(8)
      start.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y }))
      start = null
    }, 520)
  }, { passive: true })
  window.addEventListener('touchmove', e => {
    if (!start) return
    const t = e.touches[0]
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel()
  }, { passive: true })
  window.addEventListener('touchend', e => {
    cancel()
    // The press opened a menu: do not let it also count as a tap.
    if (fired) { e.preventDefault(); fired = false }
  }, { passive: false })
  window.addEventListener('touchcancel', cancel, { passive: true })
}
