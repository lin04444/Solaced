// Application routes and the guards in front of them.
//
// Today the reader app is the whole product: a visitor without an account is
// shown sign-in (or may keep using Solaced on this device without one). The
// same guards are prepared for a separate public Solaced website later:
//   visitor → public site → register/sign in → onboarding if needed → reader
//   returning reader with a session → straight into the reader
// Set VITE_REQUIRE_ACCOUNT=true to make an account mandatory, and
// VITE_PUBLIC_SITE_URL to send signed-out visitors to that site instead of the
// built-in sign-in screen. The site hands a session over with `#session=<token>`.
import type { View } from './store'
import type { AccountStatus } from '../account/session'
import type { AccountUser } from '../account/types'

export const ROUTE_CONFIG = {
  requireAccount: import.meta.env.VITE_REQUIRE_ACCOUNT === 'true',
  publicSiteUrl: (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) || null,
  /** Where a signed-in reader lands. */
  home: { name: 'home' } as View,
}

/** Views that work without an account (the reader's own device library and reading). */
const OPEN_VIEWS = new Set<View['name']>(['library', 'reader', 'details', 'settings', 'cabinet', 'discover', 'store', 'storeBook', 'remote', 'home', 'charts', 'auth'])
/** Views that need a signed-in account. */
const ACCOUNT_VIEWS = new Set<View['name']>(['onboarding', 'cart', 'checkout', 'order', 'admin', 'testCentre'])

export interface GuardState { status: AccountStatus; user: AccountUser | null; localOnly: boolean }

/** Returns the view to show instead of `view`, or null when `view` may be shown. */
export function guard(view: View, a: GuardState): View | null {
  if (a.status === 'loading') return null
  const signedIn = a.status === 'signedIn' && !!a.user
  if (signedIn) {
    if (view.name === 'auth' && view.mode !== 'reset') return ROUTE_CONFIG.home
    if (!a.user!.onboardingCompletedAt && view.name !== 'onboarding' && view.name !== 'reader' && view.name !== 'settings') return { name: 'onboarding' }
    if (view.name === 'onboarding' && a.user!.onboardingCompletedAt && !view.revisit) return ROUTE_CONFIG.home
    if ((view.name === 'admin' || view.name === 'testCentre') && a.user!.role !== 'admin') return ROUTE_CONFIG.home
    return null
  }
  if (view.name === 'auth') return null
  // The service is unreachable: keep reading on this device.
  if (a.status === 'unreachable') return ACCOUNT_VIEWS.has(view.name) ? { name: 'library' } : null
  if (ROUTE_CONFIG.requireAccount || !a.localOnly) return { name: 'auth', mode: 'signin' }
  return OPEN_VIEWS.has(view.name) ? null : { name: 'auth', mode: 'signin' }
}

/** Where signed-out visitors go when a public website exists. */
export function signedOutDestination(): string | null {
  return ROUTE_CONFIG.publicSiteUrl
}
