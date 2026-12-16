import { memo, useEffect, useState } from 'react'
import { backend } from '../lib/backend'

// Remote covers are fetched natively and cached on disk; a few at a time.
const resolved = new Map<string, string | null>()
const waiting: (() => void)[] = []
let running = 0
const LIMIT = 4

function load(url: string): Promise<string | null> {
  if (resolved.has(url)) return Promise.resolve(resolved.get(url)!)
  return new Promise(resolve => {
    const start = () => {
      running++
      backend.remoteImage(url).then(u => u, () => null).then(u => {
        resolved.set(url, u)
        running--
        waiting.shift()?.()
        resolve(u)
      })
    }
    if (running < LIMIT) start(); else waiting.push(start)
  })
}

/** A remote cover, or the same quiet typographic stand-in the library uses. */
export const RemoteCover = memo(function RemoteCover({ url, title, author, className = '' }: { url: string | null; title: string; author: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(url ? resolved.get(url) ?? null : null)
  const [failed, setFailed] = useState(!url || resolved.get(url) === null)
  useEffect(() => {
    if (!url) { setFailed(true); return }
    let live = true
    if (url.startsWith('data:')) { setSrc(url); return }
    load(url).then(u => { if (!live) return; if (u) setSrc(u); else setFailed(true) })
    return () => { live = false }
  }, [url])
  if (src && !failed) return <div className={`cover ${className}`}><img src={src} alt="" decoding="async" draggable={false} onError={() => setFailed(true)} /></div>
  return (
    <div className={`cover generated ${className}`} aria-hidden="true">
      <div className="ct">{title}</div>
      <div className="rule" />
      <div className="ca">{author}</div>
    </div>
  )
})
