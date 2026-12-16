// Settings → Reading history. A plain summary of what Solaced has recorded on
// this computer, with the switches to stop recording and a way to erase it.
import { useEffect, useState } from 'react'
import { backend } from '../lib/backend'
import { reportError, saveKv, toast, updateSettings, useStore } from '../lib/store'
import { formatDate } from '../lib/util'
import { Field, Switch } from '../ui/controls'
import type { PersonalSettings } from '../lib/types'
import { activeDays, formatHours, minutesPerDay, MILESTONES, totals, wordsPerMinute } from '../stats/stats'
import { allSessions, deleteSession, finishedDates, invalidateSessions, type Session } from '../stats/data'

const patch = (p: Partial<PersonalSettings>) => updateSettings({ personal: { ...useStore.getState().settings.personal, ...p } })

export function ReadingHistory() {
  const s = useStore(st => st.settings.personal)
  const milestones = useStore(st => (st.kv.milestones ?? {}) as Record<string, number>)
  const [sessions, setSessions] = useState<Session[] | null>(null)

  useEffect(() => { allSessions(true).then(setSessions).catch(() => setSessions([])) }, [])

  const clear = async () => {
    if (!sessions) return
    if (!await backend.confirm('Erase all recorded reading sessions and milestones? Your books, progress, notes and highlights are not affected.', { title: 'Clear reading statistics', okLabel: 'Erase' })) return
    try {
      for (const x of sessions) await deleteSession(x.id)
      await saveKv('milestones', {})
      invalidateSessions()
      setSessions([])
      toast('Reading statistics cleared')
    } catch (e) { reportError(e) }
  }

  const t = sessions ? totals(sessions) : null
  const wpm = sessions ? wordsPerMinute(sessions) : null
  const mpd = sessions ? minutesPerDay(sessions) : null
  const days = sessions ? activeDays(sessions) : 0
  const finished = Object.keys(finishedDates()).length
  const reached = MILESTONES.filter(m => milestones[m.id]).sort((a, b) => milestones[a.id] - milestones[b.id])

  return (
    <>
      <p className="help">Solaced notes how long you read, and how far, so it can tell you how long a book may take. All of it stays on this computer and is included in backups.</p>
      <Field label="Record reading time" hint="Sessions shorter than twenty seconds are not kept.">
        <Switch checked={s.stats} onChange={v => patch({ stats: v })} label="Record reading time" />
      </Field>
      <Field label="Milestones" hint="A single quiet note when you reach one. Nothing else.">
        <Switch checked={s.milestones && s.stats} onChange={v => patch({ milestones: v })} label="Milestones" disabled={!s.stats} />
      </Field>
      <Field label="Character journal" hint="Show the Characters page in every book's journal.">
        <Switch checked={s.characters} onChange={v => patch({ characters: v })} label="Character journal" />
      </Field>
      <Field label="Story timeline" hint="Show the Timeline page in every book's journal.">
        <Switch checked={s.timeline} onChange={v => patch({ timeline: v })} label="Story timeline" />
      </Field>

      {t && t.sessions > 0 && (
        <>
          <h3>So far</h3>
          <dl className="facts-list">
            <dt>Time read</dt><dd>{formatHours(t.seconds / 60)}</dd>
            {t.words > 0 && <><dt>Words</dt><dd>about {t.words.toLocaleString()}</dd></>}
            {t.chapters > 0 && <><dt>Chapters</dt><dd>{t.chapters.toLocaleString()}</dd></>}
            {finished > 0 && <><dt>Books finished</dt><dd>{finished}</dd></>}
            <dt>Recent days</dt><dd>read on {days} of the last 30 days</dd>
            {mpd != null && <><dt>Usual day</dt><dd>{formatHours(mpd)} on days you read</dd></>}
            {wpm != null && <><dt>Pace</dt><dd>about {Math.round(wpm)} words a minute</dd></>}
          </dl>
        </>
      )}
      {t && t.sessions === 0 && <p className="help">Nothing has been recorded yet.</p>}

      {s.milestones && reached.length > 0 && (
        <>
          <h3>Milestones</h3>
          <ul className="plain-list">
            {reached.map(m => <li key={m.id}>{m.label} <span className="muted">· {formatDate(milestones[m.id])}</span></li>)}
          </ul>
        </>
      )}

      <div className="history-actions">
        <button className="btn" onClick={clear} disabled={!sessions || (sessions.length === 0 && reached.length === 0)}>Clear reading statistics…</button>
      </div>
    </>
  )
}
