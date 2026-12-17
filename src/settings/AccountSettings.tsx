// Account settings: profile and sign-in, personalization, purchases and the
// account's privacy controls. Everything here is stored on the Solaced service.
import { useEffect, useState } from 'react'
import { navigate, reportError, saveKv, toast, updateSettings, useStore } from '../lib/store'
import { Field, Switch } from '../ui/controls'
import { api, DEFAULT_SERVER } from '../account/api'
import { changePassword, deleteAccount, preferencesOf, retryConnection, savePreferences, setPrivacy, signOut, updateProfile, useAccount } from '../account/session'
import type { Preferences } from '../account/types'
import { FormatPicker, GenrePicker, PreferenceDetails } from '../account/ui/PreferenceEditors'
import { Purchases } from '../commerce/Purchases'
import { loadFeedback, useFeedback } from '../recs/engine'
import { saveTextAs } from '../lib/files'
import { relativeDate } from '../lib/util'

function SignedOutNote() {
  const status = useAccount(s => s.status)
  return (
    <div className="account-note">
      {status === 'unreachable'
        ? <p>The Solaced service cannot be reached, so account settings are unavailable. Your books on this device keep working.</p>
        : <p>You are using Solaced on this device without an account.</p>}
      <div className="buy-actions">
        {status === 'unreachable' ? <button className="btn" onClick={() => retryConnection()}>Try again</button>
          : <><button className="btn primary" onClick={() => navigate({ name: 'auth', mode: 'signin' })}>Sign in</button><button className="btn" onClick={() => navigate({ name: 'auth', mode: 'register' })}>Create an account</button></>}
      </div>
    </div>
  )
}

export function AccountSection() {
  const user = useAccount(s => s.user)
  const server = useStore(s => s.settings.account.serverUrl)
  const [name, setName] = useState(user?.displayName ?? '')
  const [pw, setPw] = useState({ current: '', next: '' })
  const [sessions, setSessions] = useState<{ id: string; createdAt: number; lastSeenAt: number; current: boolean; client: string | null }[]>([])
  useEffect(() => { setName(user?.displayName ?? '') }, [user?.displayName])
  useEffect(() => { if (user) api<typeof sessions>('/api/auth/sessions').then(setSessions, () => {}) }, [user])
  return (
    <>
      {!user ? <SignedOutNote /> : <>
        <Field label="E-mail">{user.email}{user.role === 'admin' && <span className="faint"> · administrator</span>}</Field>
        <Field label="Name">
          <div className="admin-form">
            <input className="input" value={name} onChange={e => setName(e.target.value)} aria-label="Name" maxLength={80} />
            <button className="btn" disabled={!name.trim() || name.trim() === user.displayName} onClick={() => updateProfile(name.trim()).then(() => toast('Saved.'), e => reportError(e, 'Could not save'))}>Save</button>
          </div>
        </Field>
        <Field label="Change password" hint="At least 10 characters. Other devices are signed out.">
          <div className="admin-form">
            <input className="input" type="password" autoComplete="current-password" placeholder="Current password" value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} aria-label="Current password" />
            <input className="input" type="password" autoComplete="new-password" placeholder="New password" value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} aria-label="New password" />
            <button className="btn" disabled={!pw.current || pw.next.length < 10} onClick={() => changePassword(pw.current, pw.next).then(() => { setPw({ current: '', next: '' }); toast('Password changed.') }, e => reportError(e, 'Could not change the password'))}>Change</button>
          </div>
        </Field>
        <Field label="Signed-in devices">
          <ul className="plain-list">{sessions.map(s => <li key={s.id}>{s.current ? 'This device' : s.client?.slice(0, 60) || 'Another device'} <span className="faint">· last active {relativeDate(s.lastSeenAt)}</span></li>)}</ul>
          {sessions.length > 1 && <button className="link-btn" onClick={() => api('/api/auth/sessions/revoke-others', { method: 'POST' }).then(() => api<typeof sessions>('/api/auth/sessions').then(setSessions))}>Sign out all other devices</button>}
        </Field>
        <div className="buy-actions">
          <button className="btn" onClick={() => signOut().then(() => navigate({ name: 'auth', mode: 'signin' }))}>Sign out</button>
          {user.role === 'admin' && <button className="btn" onClick={() => navigate({ name: 'admin' })}>Administration</button>}
        </div>
      </>}
      <h3>Solaced service</h3>
      <Field label="Service address" hint={`Where accounts, purchases and charts live. Default: ${DEFAULT_SERVER}`}>
        <input className="input" type="url" spellCheck={false} placeholder={DEFAULT_SERVER} value={server ?? ''} aria-label="Service address"
          onChange={e => updateSettings({ account: { serverUrl: e.target.value.trim() || null } })} onBlur={() => retryConnection()} />
      </Field>
    </>
  )
}

export function PersonalizationSection() {
  const user = useAccount(s => s.user)
  const [prefs, setPrefs] = useState<Preferences>(() => preferencesOf(user))
  const [dirty, setDirty] = useState(false)
  const fb = useFeedback(s => s.items)
  const [history, setHistory] = useState<{ title: string; section: string; reason: string; shownAt: number }[]>([])
  useEffect(() => { setPrefs(preferencesOf(user)); setDirty(false) }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (user) { loadFeedback().catch(() => {}); api<typeof history>('/api/me/recommendations/history?limit=60').then(setHistory, () => {}) } }, [user])
  if (!user) return <SignedOutNote />
  const change = (p: Preferences) => { setPrefs(p); setDirty(true) }
  return (
    <>
      <div className="buy-actions sticky-save">
        <button className="btn primary" disabled={!dirty} onClick={() => savePreferences(prefs).then(() => { setDirty(false); toast('Preferences saved. Your Home page will follow them.') }, e => reportError(e, 'Could not save'))}>Save preferences</button>
        <button className="btn" onClick={() => navigate({ name: 'onboarding', revisit: true })}>Go through the introduction again</button>
      </div>
      <h3>Genres</h3>
      <GenrePicker value={prefs.genres} onChange={genres => change({ ...prefs, genres })} />
      <h3>Formats</h3>
      <FormatPicker value={prefs.formats} onChange={formats => change({ ...prefs, formats })} />
      <h3>Languages, length and taste</h3>
      <PreferenceDetails value={prefs} onChange={change} />
      <h3>Your feedback</h3>
      {!fb.length ? <p className="help">None yet. Use the ••• button on a recommendation: More like this, Save for later, Not interested or Hide.</p> : (
        <ul className="plain-list">{fb.slice(0, 30).map(f => <li key={f.bookKey + f.action}>{(f.meta as { title?: string }).title ?? f.bookKey} <span className="faint">· {f.action.replace('_', ' ')} · {relativeDate(f.createdAt)}</span></li>)}</ul>
      )}
      <h3>Recommendation history</h3>
      {!history.length ? <p className="help">Nothing recommended yet.</p> : (
        <ul className="plain-list">{history.slice(0, 40).map((h, i) => <li key={i}>{h.title} <span className="faint">· {h.section.replace(/-/g, ' ')}{h.reason ? ` · ${h.reason}` : ''} · {relativeDate(h.shownAt)}</span></li>)}</ul>
      )}
      <Field label="Reset recommendations" hint="Forgets your feedback and what was recommended. Your preferences and library stay.">
        <button className="btn" onClick={() => api('/api/me/recommendations/reset', { method: 'POST' }).then(() => { setHistory([]); useFeedback.setState({ items: [], loaded: false, shown: new Map() }); toast('Recommendations reset.') }, e => reportError(e, 'Could not reset'))}>Reset</button>
      </Field>
    </>
  )
}

export function PurchasesSection() {
  return <Purchases compact />
}

export function AccountPrivacy() {
  const user = useAccount(s => s.user)
  const [confirm, setConfirm] = useState('')
  if (!user) return null
  return (
    <>
      <h3>Your account</h3>
      <Field label="Count my reading in anonymous Solaced statistics" hint="Only daily totals per book (views, wishlist, starts, finishes) without your account. Used for Solaced’s own charts once there is enough real activity.">
        <Switch checked={user.privacy.analytics} label="Anonymous statistics" onChange={v => setPrivacy(v).catch(e => reportError(e, 'Could not save'))} />
      </Field>
      <Field label="Download your account data" hint="Profile, preferences, library records, wishlist, feedback, recommendations and orders, as JSON.">
        <button className="btn" onClick={() => api('/api/me/export').then(d => saveTextAs(`solaced-account-${new Date().toISOString().slice(0, 10)}`, 'json', JSON.stringify(d, null, 2)), e => reportError(e, 'Export failed'))}>Download</button>
      </Field>
      <Field label="Delete your account" hint="Removes your account and everything stored with it on the service. Books on this device stay. In this test environment its test orders are removed too.">
        <div className="admin-form">
          <input className="input" type="password" placeholder="Your password" value={confirm} onChange={e => setConfirm(e.target.value)} aria-label="Password to confirm deletion" autoComplete="current-password" />
          <button className="btn danger" disabled={!confirm} onClick={() => deleteAccount(confirm).then(() => { saveKv('accountLocalOnly', false); navigate({ name: 'auth', mode: 'signin' }) }, e => reportError(e, 'The account was not deleted'))}>Delete account</button>
        </div>
      </Field>
    </>
  )
}
