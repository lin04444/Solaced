// Book workspace → Progress. Plain figures from the reader's own sessions.
import { useEffect, useState } from 'react'
import type { Book } from '../lib/types'
import { formatDate, formatDuration } from '../lib/util'
import { useStore } from '../lib/store'
import { dailyActivity, forecast, formatHours, totals } from '../stats/stats'
import { allSessions, bookIndex, finishedDates, type Session } from '../stats/data'

export function ProgressTab({ book }: { book: Book }) {
  const enabled = useStore(s => s.settings.personal.stats)
  useStore(s => s.kv.bookIndex)
  const [all, setAll] = useState<Session[] | null>(null)
  useEffect(() => { allSessions().then(setAll).catch(() => setAll([])) }, [book.id])

  const pct = (book.progress * 100).toFixed(book.progress > 0 && book.progress < 0.1 ? 1 : 0)
  const finishedAt = finishedDates()[book.id]
  const index = bookIndex(book)

  if (!all) return null
  const mine = all.filter(s => s.bookId === book.id)
  const t = totals(mine)
  const f = forecast(book, mine, all, index)
  const firstRead = mine.length ? Math.min(...mine.map(s => s.data.startedAt)) : null
  const days = dailyActivity(mine, Date.now(), 28)
  const maxDay = Math.max(1, ...days.map(d => d.seconds))

  return (
    <div className="block">
      <dl className="facts">
        <dt>Progress</dt><dd>{pct}%{book.chapter ? ` · ${book.chapter}` : ''}</dd>
        {index && index.words > 0 && <><dt>Length</dt><dd>about {index.words.toLocaleString()} words{index.chapters ? ` · ${index.chapters.toLocaleString()} chapters` : ''}</dd></>}
        <dt>Time spent reading</dt><dd>{book.readingSeconds ? formatDuration(book.readingSeconds) : '—'}</dd>
        {t.sessions > 0 && <><dt>Sessions</dt><dd>{t.sessions} on {t.days} {t.days === 1 ? 'day' : 'days'}</dd></>}
        {t.words > 0 && <><dt>Words read</dt><dd>about {t.words.toLocaleString()}</dd></>}
        {t.chapters > 0 && <><dt>Chapters read</dt><dd>{t.chapters.toLocaleString()}</dd></>}
        {firstRead && <><dt>Started</dt><dd>{formatDate(firstRead)}</dd></>}
        {finishedAt && <><dt>Finished</dt><dd>{formatDate(finishedAt)}</dd></>}
      </dl>

      {enabled && book.progress < 1 && !finishedAt && (f.minutesLeft != null || f.chaptersPerDay != null) && (
        <>
          <h3 className="section-title">Estimate</h3>
          <p className="muted small">Based only on your own reading so far. It changes as you read.</p>
          <dl className="facts">
            {f.minutesLeft != null && <><dt>Time left</dt><dd>about {formatHours(f.minutesLeft)} of reading</dd></>}
            {f.daysLeft != null && <><dt>At your recent pace</dt><dd>about {f.daysLeft} {f.daysLeft === 1 ? 'day' : 'days'}</dd></>}
            {f.chaptersPerDay != null && <><dt>Recently</dt><dd>{f.chaptersPerDay >= 10 ? Math.round(f.chaptersPerDay) : f.chaptersPerDay.toFixed(1)} chapters a day</dd></>}
          </dl>
        </>
      )}

      {t.sessions > 0 && (
        <details className="more">
          <summary>Recent reading</summary>
          <ol className="activity" aria-label="Minutes read on each of the last 28 days">
            {days.map(d => (
              <li key={d.day} title={`${formatDate(d.date)}: ${d.seconds ? formatHours(d.seconds / 60) : 'no reading'}`}>
                <span style={{ height: `${Math.round((d.seconds / maxDay) * 100)}%` }} />
              </li>
            ))}
          </ol>
          <ul className="plain-list">
            {[...mine].sort((a, b) => b.data.startedAt - a.data.startedAt).slice(0, 8).map(s => (
              <li key={s.id}>{formatDate(s.data.startedAt)} <span className="muted">· {formatHours(s.data.seconds / 60)} · {Math.round(s.data.startProgress * 100)}% → {Math.round(s.data.endProgress * 100)}%</span></li>
            ))}
          </ul>
        </details>
      )}
      {!enabled && <p className="muted small">Recording reading time is switched off in Settings → Reading history.</p>}
      {enabled && t.sessions === 0 && <p className="muted small">Read for a while and your own pace and estimates will appear here.</p>}
    </div>
  )
}
