// First-run onboarding: five short stages. Every stage can be skipped or
// revisited; what is chosen is saved with the account and editable later in
// Settings → Personalization. Completed readers never see it again unless they
// ask for it.
import { useEffect, useState } from 'react'
import { navigate } from '../../lib/store'
import { Mark } from '../../ui/icons'
import { RemoteCover } from '../../discover/RemoteCover'
import { authorLine } from '../../shop/model'
import { completeOnboarding, preferencesOf, savePreferences, useAccount } from '../session'
import type { Preferences } from '../types'
import { FormatPicker, GenrePicker, PreferenceDetails } from './PreferenceEditors'
import { buildProfile, rank, type Scored } from '../../recs/engine'
import { genreInfo } from '../../recs/genres'
import { resolveRecipe } from '../../shop/resolve'
import { openRec } from '../../home/Home'

const STAGES = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'genres', label: 'Genres' },
  { id: 'formats', label: 'Formats' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'recommendations', label: 'Your first picks' },
] as const

export function Onboarding({ revisit = false }: { revisit?: boolean }) {
  const user = useAccount(s => s.user)
  const [stage, setStage] = useState(0)
  const [prefs, setPrefs] = useState<Preferences>(() => preferencesOf(user))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = STAGES[stage].id

  const go = async (to: number, skipped?: string) => {
    setError(null)
    let next = prefs
    if (skipped) next = { ...prefs, skipped: [...new Set([...prefs.skipped, skipped])] }
    setPrefs(next)
    // Saved as the reader goes, so leaving half way loses nothing.
    if (stage > 0) savePreferences(next).catch(() => {})
    setStage(Math.max(0, Math.min(STAGES.length - 1, to)))
  }

  const finish = async (skippedAll = false) => {
    setBusy(true); setError(null)
    try {
      await completeOnboarding(skippedAll ? { ...prefs, skipped: STAGES.map(s => s.id) } : prefs)
      navigate(revisit ? { name: 'settings', section: 'personalization' } : { name: 'home' })
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="onboarding">
      <header className="onb-head">
        <div className="wordmark"><Mark />Solaced</div>
        <ol className="onb-progress" aria-label={`Step ${stage + 1} of ${STAGES.length}`}>
          {STAGES.map((s, i) => <li key={s.id} aria-current={i === stage ? 'step' : undefined} className={i < stage ? 'done' : ''}><span>{s.label}</span></li>)}
        </ol>
        <button className="link-btn" onClick={() => finish(true)} disabled={busy}>{revisit ? 'Close' : 'Skip setup'}</button>
      </header>

      <main className="onb-main">
        {id === 'welcome' && (
          <section className="onb-stage onb-welcome">
            <div className="eyebrow">Welcome{user?.displayName ? `, ${user.displayName.split(' ')[0]}` : ''}</div>
            <h1>A quiet place for reading.</h1>
            <p>Tell Solaced a little about what you like to read. It takes a minute, every step is optional, and you can change your answers at any time in Settings.</p>
            <p className="muted">Your answers stay with your account. Recommendations are worked out on your device from them, your library and your feedback.</p>
          </section>
        )}
        {id === 'genres' && (
          <section className="onb-stage">
            <h1>What do you like to read?</h1>
            <p>Choose as many as you like.</p>
            <GenrePicker value={prefs.genres} onChange={genres => setPrefs({ ...prefs, genres })} />
          </section>
        )}
        {id === 'formats' && (
          <section className="onb-stage">
            <h1>In which forms?</h1>
            <p>Novels, serials, short pieces — choose what suits you.</p>
            <FormatPicker value={prefs.formats} onChange={formats => setPrefs({ ...prefs, formats })} />
          </section>
        )}
        {id === 'preferences' && (
          <section className="onb-stage">
            <h1>A few finer points</h1>
            <p>These shape how adventurous your recommendations are.</p>
            <PreferenceDetails value={prefs} onChange={setPrefs} />
          </section>
        )}
        {id === 'recommendations' && <FirstPicks prefs={prefs} />}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </main>

      <footer className="onb-foot">
        {stage > 0 ? <button className="btn" onClick={() => go(stage - 1)}>Back</button> : <span />}
        <div className="spacer" />
        {stage > 0 && stage < STAGES.length - 1 && <button className="link-btn" onClick={() => go(stage + 1, id)}>Skip this step</button>}
        {stage < STAGES.length - 1
          ? <button className="btn primary" onClick={() => go(stage + 1)}>{stage === 0 ? 'Begin' : 'Continue'}</button>
          : <button className="btn primary" onClick={() => finish()} disabled={busy}>{busy ? 'Saving…' : revisit ? 'Save' : 'Start reading'}</button>}
      </footer>
    </div>
  )
}

function FirstPicks({ prefs }: { prefs: Preferences }) {
  const [items, setItems] = useState<Scored[] | null>(null)
  useEffect(() => {
    let live = true
    const genres = (prefs.genres.length ? prefs.genres : ['fantasy', 'literary-fiction', 'mystery'] as const).slice(0, 4)
    Promise.all(genres.map(g => resolveRecipe({ subject: genreInfo(g).subject }, 12).catch(() => [])))
      .then(lists => {
        if (!live) return
        const p = buildProfile()
        p.prefs = prefs
        p.genres = new Set(prefs.genres)
        p.languages = new Set(prefs.languages)
        setItems(rank(lists.flat(), p, { section: 'onboarding', limit: 8, perAuthor: 1 }))
      })
    return () => { live = false }
  }, [prefs])
  return (
    <section className="onb-stage">
      <h1>A first selection for you</h1>
      <p>Your Home page will grow from here: it changes each day and learns from what you read and the feedback you give.</p>
      {!items && <div className="home-skel-row" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <div key={i} className="store-tile skeleton"><div className="cover" /></div>)}</div>}
      {items && !items.length && <p className="muted">The bookstore’s catalogues could not be reached just now. Your Home page will fill in once they can.</p>}
      {items && items.length > 0 && (
        <div className="onb-picks">
          {items.map(s => (
            <button key={s.e.key} className="store-tile" onClick={() => openRec(s.e)}>
              <RemoteCover url={s.e.cover.thumb ?? s.e.cover.large} title={s.e.title} author={authorLine(s.e)} />
              <div className="t">{s.e.title}</div>
              <div className="a">{authorLine(s.e)}</div>
              <div className="m">{s.reason}</div>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
