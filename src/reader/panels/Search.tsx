import { useEffect, useRef, useState } from 'react'
import type { ReaderEngine, SearchHit } from '../engine'
import { Sheet } from './Toc'

let lastQuery = ''

export function SearchPanel({ engine, onClose }: { engine: ReaderEngine; onClose: () => void }) {
  const [q, setQ] = useState(lastQuery)
  const [matchCase, setMatchCase] = useState(false)
  const [whole, setWhole] = useState(false)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [progress, setProgress] = useState<number | null>(null)
  const [cur, setCur] = useState(-1)
  const abort = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const run = async (query: string) => {
    abort.current?.abort()
    engine.clearSearch()
    setHits([]); setCur(-1)
    lastQuery = query
    if (query.trim().length < 2) { setProgress(null); return }
    const ctl = new AbortController()
    abort.current = ctl
    setProgress(0)
    try {
      const all: SearchHit[] = []
      for await (const batch of engine.search(query, { matchCase, wholeWords: whole }, p => setProgress(p), ctl.signal)) {
        if (ctl.signal.aborted) return
        all.push(...batch)
        setHits([...all])
        if (all.length >= 1000) break
      }
    } catch { /* aborted or unsupported */ }
    if (!ctl.signal.aborted) setProgress(null)
  }

  useEffect(() => {
    const t = setTimeout(() => run(q), 280)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, matchCase, whole])
  useEffect(() => () => { abort.current?.abort(); engine.clearSearch() }, [engine])

  const go = (i: number) => {
    if (!hits.length) return
    const n = (i + hits.length) % hits.length
    setCur(n)
    engine.goTo(hits[n].location)
  }

  let lastChapter = ''
  return (
    <Sheet title="Search" onClose={() => { engine.clearSearch(); onClose() }} wide head={
      <div className="search-head">
        <input ref={input} data-autofocus className="input" type="search" value={q} placeholder="Words or a phrase" aria-label="Search in book"
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? cur - 1 : cur + 1) }
          }} />
        <div className="search-opts">
          <label><input type="checkbox" checked={matchCase} onChange={e => setMatchCase(e.target.checked)} />Match case</label>
          <label><input type="checkbox" checked={whole} onChange={e => setWhole(e.target.checked)} />Whole words</label>
          <span className="spacer" />
          <span aria-live="polite">{progress != null ? `Searching… ${Math.round(progress * 100)}%` : q.trim().length >= 2 ? `${hits.length >= 1000 ? '1000+' : hits.length} ${hits.length === 1 ? 'result' : 'results'}` : ''}</span>
          {hits.length > 0 && <>
            <button className="link-btn" onClick={() => go(cur - 1)} aria-label="Previous result">↑</button>
            <button className="link-btn" onClick={() => go(cur + 1)} aria-label="Next result">↓</button>
          </>}
        </div>
      </div>
    }>
      {hits.map((h, i) => {
        const header = h.chapter !== lastChapter ? (lastChapter = h.chapter) : null
        return (
          <div key={i}>
            {header && <div className="result-group">{header}</div>}
            <button className="result" aria-current={i === cur} onClick={() => go(i)}>
              …{h.pre.slice(-60)}<mark>{h.match}</mark>{h.post.slice(0, 80)}…
            </button>
          </div>
        )
      })}
      {q.trim().length >= 2 && progress == null && hits.length === 0 && <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>No matches in this book.</p>}
    </Sheet>
  )
}
