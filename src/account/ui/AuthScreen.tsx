import { useEffect, useRef, useState, type FormEvent } from 'react'
import { navigate, type AuthMode } from '../../lib/store'
import { Mark } from '../../ui/icons'
import { ApiError, serverUrl } from '../api'
import { confirmPasswordReset, continueWithoutAccount, register, requestPasswordReset, signIn, useAccount } from '../session'
import { ROUTE_CONFIG } from '../../lib/routes'

const TITLES: Record<AuthMode, [string, string]> = {
  signin: ['Welcome back', 'Sign in to your library, your reading and your purchases.'],
  register: ['Create your account', 'Your library, reading progress, wishlist and purchases, kept with your account.'],
  forgot: ['Reset your password', 'Enter the e-mail address of your account. We will send a link to choose a new password.'],
  reset: ['Choose a new password', 'Enter the reset code from the message and a new password.'],
}

export function AuthScreen({ mode: initialMode = 'signin', token: initialToken }: { mode?: AuthMode; token?: string }) {
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [token, setTokenValue] = useState(initialToken ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const message = useAccount(s => s.message)
  const status = useAccount(s => s.status)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { setError(null); setTimeout(() => first.current?.focus(), 30) }, [mode])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null); setInfo(null)
    try {
      if (mode === 'signin') await signIn(email.trim(), password)
      else if (mode === 'register') await register(email.trim(), password, name.trim())
      else if (mode === 'forgot') {
        await requestPasswordReset(email.trim())
        setInfo('If an account exists for this address, a reset link is on its way. No mail service is connected in this test environment: the link is printed in the Solaced service console.')
        setMode('reset')
        return
      } else {
        await confirmPasswordReset(token.trim(), password)
        setInfo('Your password was changed. Sign in with the new password.')
        setPassword('')
        setMode('signin')
        return
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally { setBusy(false) }
  }

  const [title, lede] = TITLES[mode]
  return (
    <div className="auth">
      <aside className="auth-aside" aria-hidden="true">
        <div className="auth-mark"><Mark width={22} height={22} /> Solaced</div>
        <p className="auth-quote">A quiet place<br />for reading.</p>
        <p className="auth-small">Your books stay yours. Your reading follows you.</p>
      </aside>
      <main className="auth-main">
        <form className="auth-form" onSubmit={submit} noValidate>
          <h1>{title}</h1>
          <p className="muted">{lede}</p>
          {(message && mode === 'signin' && !error && !info) && <p className="auth-note" role="status">{message}</p>}
          {info && <p className="auth-note" role="status">{info}</p>}
          {mode === 'register' && (
            <label className="auth-field"><span>Name <em>(optional)</em></span>
              <input ref={first} className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={80} />
            </label>
          )}
          {mode !== 'reset' && (
            <label className="auth-field"><span>E-mail address</span>
              <input ref={mode === 'register' ? undefined : first} className="input" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
            </label>
          )}
          {mode === 'reset' && (
            <label className="auth-field"><span>Reset code</span>
              <input ref={first} className="input" autoComplete="one-time-code" required value={token} onChange={e => setTokenValue(e.target.value)} />
            </label>
          )}
          {mode !== 'forgot' && (
            <label className="auth-field"><span>{mode === 'reset' ? 'New password' : 'Password'}</span>
              <input className="input" type="password" required minLength={mode === 'signin' ? undefined : 10}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={e => setPassword(e.target.value)} />
              {mode !== 'signin' && <small className="faint">At least 10 characters. A short sentence works well.</small>}
            </label>
          )}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="btn primary auth-submit" disabled={busy}>
            {busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : mode === 'register' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Set new password'}
          </button>
          <div className="auth-switch">
            {mode === 'signin' && <><button type="button" className="link-btn" onClick={() => setMode('register')}>Create an account</button><button type="button" className="link-btn" onClick={() => setMode('forgot')}>Forgot password?</button></>}
            {mode === 'register' && <span className="muted">Already have an account? <button type="button" className="link-btn" onClick={() => setMode('signin')}>Sign in</button></span>}
            {(mode === 'forgot' || mode === 'reset') && <button type="button" className="link-btn" onClick={() => setMode('signin')}>Back to sign in</button>}
          </div>
          {!ROUTE_CONFIG.requireAccount && mode !== 'reset' && (
            <div className="auth-local">
              <button type="button" className="link-btn" onClick={async () => { await continueWithoutAccount(); navigate({ name: 'home' }) }}>Continue without an account</button>
              <span className="faint">Read the books on this device. Purchases, sync and recommendations need an account.</span>
            </div>
          )}
          {status === 'unreachable' && <p className="faint auth-server">The Solaced service at {serverUrl()} cannot be reached.</p>}
        </form>
      </main>
    </div>
  )
}
