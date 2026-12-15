import { memo, useState } from 'react'
import { backend } from '../lib/backend'
import type { Book } from '../lib/types'
import { FORMAT_LABELS } from '../lib/defaults'

/** A book cover, or a quiet typographic stand-in when the book has none. */
export const Cover = memo(function Cover({ book, showFormat = false, className = '' }: { book: Book; showFormat?: boolean; className?: string }) {
  const url = backend.coverUrl(book)
  const [failed, setFailed] = useState(false)
  if (url && !failed) {
    return (
      <div className={`cover ${className}`}>
        <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
        {showFormat && book.format !== 'epub' && <span className="badge">{FORMAT_LABELS[book.format]}</span>}
        {book.missing && <div className="missing-flag">File missing</div>}
      </div>
    )
  }
  return (
    <div className={`cover generated ${className}`} aria-hidden="true">
      <div className="ct">{book.title}</div>
      <div className="rule" />
      <div className="ca">{book.author || FORMAT_LABELS[book.format]}</div>
      {book.missing && <div className="missing-flag">File missing</div>}
    </div>
  )
})
