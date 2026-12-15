import { dismissToast, useStore } from '../lib/store'

/** Notifications. Suppressed entirely while Pure Mode is active. */
export function Toasts() {
  const toasts = useStore(s => s.toasts)
  const pure = useStore(s => s.view.name === 'reader' && s.view.experience === 'pure')
  if (pure) return null
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.message}</span>
          {t.action && <button onClick={() => { t.action!.run(); dismissToast(t.id) }}>{t.action.label}</button>}
          <button aria-label="Dismiss" onClick={() => dismissToast(t.id)}>×</button>
        </div>
      ))}
    </div>
  )
}
