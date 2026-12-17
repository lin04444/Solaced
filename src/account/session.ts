// The signed-in reader. The session token is kept with the app's other local
// data; everything that belongs to the account (preferences, library, progress,
// wishlist, purchases, feedback) lives on the Solaced service.
import { create } from 'zustand'
import { saveKv, useStore } from '../lib/store'
import { api, ApiError, setToken } from './api'
import { EMPTY_PREFERENCES, type AccountUser, type Preferences } from './types'

export type AccountStatus = 'loading' | 'signedOut' | 'signedIn' | 'unreachable'

interface AccountState {
  status: AccountStatus
  user: AccountUser | null
  /** The reader chose to use Solaced on this device without an account. */
  localOnly: boolean
  message: string | null
}

export const useAccount = create<AccountState>(() => ({ status: 'loading', user: null, localOnly: false, message: null }))
const set = useAccount.setState

interface StoredSession { token: string; userId: string; email: string }
const stored = () => useStore.getState().kv.accountSession as StoredSession | undefined

export const preferencesOf = (u: AccountUser | null): Preferences => ({ ...EMPTY_PREFERENCES, ...(u?.preferences ?? {}) })
export const currentUser = () => useAccount.getState().user
export const isSignedIn = () => useAccount.getState().status === 'signedIn'

const listeners = new Set<(u: AccountUser | null, prev: AccountUser | null) => void>()
/** Called whenever the signed-in account changes (sign-in, sign-out, switch). */
export function onAccountChange(fn: (u: AccountUser | null, prev: AccountUser | null) => void) { listeners.add(fn); return () => listeners.delete(fn) }
function changed(u: AccountUser | null, prev: AccountUser | null) { for (const l of listeners) try { l(u, prev) } catch { /* listener errors stay local */ } }

/**
 * Reads a session handed over by a separate Solaced website (`#session=…` in the
 * address, removed immediately). Lets the marketing site and the reader share
 * one sign-in later without the reader hosting the site.
 */
function consumeHandoff(): string | null {
  if (typeof location === 'undefined') return null
  const m = /(?:^#|&)session=([\w-]{20,200})/.exec(location.hash)
  if (!m) return null
  history.replaceState(null, '', location.pathname + location.search)
  return m[1]
}

export async function initAccount() {
  const handoff = consumeHandoff()
  const s = stored()
  const token = handoff ?? s?.token ?? null
  const localOnly = useStore.getState().kv.accountLocalOnly === true
  if (!token) {
    // Without a running service there is nothing to sign in to: Solaced keeps
    // working as a device library, as it always has.
    try { await api('/api/health', { timeoutMs: 2500 }); set({ status: 'signedOut', localOnly }) }
    catch (e) { set({ status: 'unreachable', localOnly, message: (e as Error).message }) }
    return
  }
  setToken(token)
  try {
    const { user } = await api<{ user: AccountUser }>('/api/auth/me')
    if (handoff) await saveKv('accountSession', { token, userId: user.id, email: user.email } satisfies StoredSession)
    set({ status: 'signedIn', user, localOnly: false, message: null })
    changed(user, null)
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      setToken(null)
      await saveKv('accountSession', null)
      set({ status: 'signedOut', user: null, localOnly, message: 'Your session has ended. Please sign in again.' })
    } else {
      // The service is not reachable: keep the session and work with what is on this device.
      set({ status: 'unreachable', user: null, localOnly, message: (e as Error).message })
    }
  }
}

async function begin(token: string, user: AccountUser) {
  setToken(token)
  await saveKv('accountSession', { token, userId: user.id, email: user.email } satisfies StoredSession)
  await saveKv('accountLocalOnly', false)
  const prev = useAccount.getState().user
  set({ status: 'signedIn', user, localOnly: false, message: null })
  changed(user, prev)
}

export async function signIn(email: string, password: string) {
  const r = await api<{ token: string; user: AccountUser }>('/api/auth/login', { body: { email, password } })
  await begin(r.token, r.user)
  return r.user
}

export async function register(email: string, password: string, displayName: string) {
  const r = await api<{ token: string; user: AccountUser }>('/api/auth/register', { body: { email, password, displayName } })
  await begin(r.token, r.user)
  return r.user
}

export async function signOut() {
  const prev = useAccount.getState().user
  try { await api('/api/auth/logout', { method: 'POST' }) } catch { /* the token is dropped locally either way */ }
  setToken(null)
  await saveKv('accountSession', null)
  set({ status: 'signedOut', user: null, message: null })
  changed(null, prev)
}

export async function continueWithoutAccount() {
  await saveKv('accountLocalOnly', true)
  set({ localOnly: true })
}

export async function retryConnection() {
  set({ status: 'loading' })
  await initAccount()
}

export async function refreshUser() {
  const { user } = await api<{ user: AccountUser }>('/api/auth/me')
  set({ user })
  return user
}

export async function savePreferences(p: Preferences) {
  const r = await api<{ preferences: Preferences }>('/api/me/preferences', { method: 'PUT', body: p })
  const u = useAccount.getState().user
  if (u) set({ user: { ...u, preferences: r.preferences } })
  return r.preferences
}

export async function completeOnboarding(p: Preferences) {
  const r = await api<{ user: AccountUser }>('/api/me/onboarding/complete', { body: { preferences: p } })
  set({ user: r.user })
  return r.user
}

export async function updateProfile(displayName: string) {
  const r = await api<{ user: AccountUser }>('/api/me/profile', { method: 'PATCH', body: { displayName } })
  set({ user: r.user })
}

export async function setPrivacy(analytics: boolean) {
  const r = await api<{ privacy: { analytics: boolean } }>('/api/me/privacy', { method: 'PUT', body: { analytics } })
  const u = useAccount.getState().user
  if (u) set({ user: { ...u, privacy: r.privacy } })
}

export const requestPasswordReset = (email: string) => api<{ ok: true; delivery: string }>('/api/auth/password-reset/request', { body: { email } })
export const confirmPasswordReset = (token: string, password: string) => api('/api/auth/password-reset/confirm', { body: { token, password } })
export const changePassword = (currentPassword: string, newPassword: string) => api('/api/auth/password', { body: { currentPassword, newPassword } })

export async function deleteAccount(password: string) {
  await api('/api/me/delete', { body: { password } })
  const prev = useAccount.getState().user
  setToken(null)
  await saveKv('accountSession', null)
  set({ status: 'signedOut', user: null, message: 'Your account was deleted.' })
  changed(null, prev)
}

/** Privacy-conscious activity signal (aggregate counts only; respects the reader's choice). */
export function signal(bookKey: string, kind: 'view' | 'wishlist' | 'reading_start' | 'finished' | 'recommendation_click') {
  const u = useAccount.getState().user
  if (useAccount.getState().status !== 'signedIn' || u?.privacy.analytics === false) return
  api('/api/events', { body: { bookKey: bookKey.slice(0, 300), signal: kind } }).catch(() => {})
}
