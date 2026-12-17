// Google Books branding: the official "powered by Google" graphic next to
// search and results (Google Books API Family branding guidelines).
import { useEffect, useState } from 'react'
import { backend } from '../../lib/backend'

const LOGO = 'https://books.google.com/googlebooks/images/poweredby.png'
let cached: string | null = null

export function PoweredByGoogle({ className = '' }: { className?: string }) {
  const [src, setSrc] = useState<string | null>(cached)
  useEffect(() => {
    if (cached) return
    let live = true
    backend.remoteImage(LOGO).then(u => { cached = u; if (live) setSrc(u) }, () => {})
    return () => { live = false }
  }, [])
  return (
    <span className={`powered-by-google ${className}`}>
      {src ? <img src={src} alt="Powered by Google" height={15} /> : 'Powered by Google'}
    </span>
  )
}
