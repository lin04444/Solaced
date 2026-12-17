// Settings → Bookstore: catalogues, the Google Books API key, region and
// language, and the honest status of every commercial partner.
import { useState } from 'react'
import { backend, toError } from '../lib/backend'
import { navigate, updateSettings, useStore } from '../lib/store'
import { Field, Segmented, Switch } from '../ui/controls'
import type { StoreSettings as StoreSettingsT } from '../lib/types'
import { PROVIDER_STATE_LABEL } from '../shop/model'
import { googleBooks, openLibrary } from '../shop/catalogue'
import { clearCatalogueCache } from '../shop/catalogue/http'
import { setHealth, useHealth } from '../shop/catalogue/health'
import { secret, setSecret } from '../shop/secrets'
import { DISTRIBUTORS } from '../shop/commerce/distributors'
import { sandboxAllowed } from '../shop/commerce/sandbox'
import { forgetResolved } from '../shop/resolve'
import { resetShelves } from '../shop/state'

const patch = (p: Partial<StoreSettingsT>) => updateSettings({ store: { ...useStore.getState().settings.store, ...p } })
const refreshCatalogue = () => { clearCatalogueCache(); forgetResolved(); resetShelves() }

const REGIONS: [string, string][] = [['', 'Automatic (from this device)'], ['CH', 'Switzerland'], ['DE', 'Germany'], ['AT', 'Austria'], ['FR', 'France'], ['IT', 'Italy'],
  ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['NL', 'Netherlands'], ['ES', 'Spain'], ['US', 'United States'], ['CA', 'Canada'], ['AU', 'Australia'], ['JP', 'Japan']]
const LANGUAGES: [string, string][] = [['', 'Any language'], ['en', 'English'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese']]

const openOut = (url: string) => backend.openExternal(url).catch(() => {})

export function StoreSettingsSection() {
  const s = useStore(st => st.settings.store)
  useStore(st => st.kv.secrets)
  const health = useHealth()
  const [key, setKey] = useState('')
  const [test, setTest] = useState<{ s: 'idle' | 'busy' | 'ok' | 'error'; msg?: string }>({ s: 'idle' })
  const hasKey = !!secret('googleBooksKey')
  const toggle = (id: string, on: boolean) => { patch({ disabled: on ? s.disabled.filter(d => d !== id) : [...s.disabled, id] }); refreshCatalogue() }

  const check = async () => {
    setTest({ s: 'busy' })
    clearCatalogueCache()
    try {
      const r = await googleBooks.search({ text: 'Dune', field: 'title', author: 'Frank Herbert' }, null, 5)
      setTest({ s: 'ok', msg: `Connected. Google Books answered with ${r.total ?? r.items.length} results${r.items.some(e => e.offers.length) ? ', including prices for your region' : ''}.` })
      refreshCatalogue()
    } catch (e) { setTest({ s: 'error', msg: toError(e).message }) }
  }

  const saveKey = async () => {
    const v = key.trim()
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(v)) { setTest({ s: 'error', msg: 'This does not look like a Google API key (they start with “AIza” and are about 39 characters long).' }); return }
    await setSecret('googleBooksKey', v)
    setKey('')
    setHealth('google-books', 'metadata', '')
    await check()
  }

  const g = health['google-books']
  const gState = s.disabled.includes('google-books') ? 'unavailable' : g?.state ?? (hasKey ? 'connected' : 'metadata')
  const o = health['open-library']
  return (
    <>
      <p className="help">The bookstore shows real books from public catalogues. It connects only while you browse it; nothing about you or your library is sent. Your reading, library and notes never need an account.</p>

      <h3>Catalogues</h3>
      <div className="source-list">
        <div className="source-row">
          <div className="source-main">
            <div className="source-name">Google Books<span className="faint"> · {PROVIDER_STATE_LABEL[gState]}</span></div>
            <div className="help">Covers, descriptions, editions, previews, and ebook prices with official Google Play links for your region. Google’s shared quota for apps without a key is usually used up, so an API key of your own is needed.</div>
            {g?.message && gState !== 'connected' && <div className="small error-text">{g.message}</div>}
            <form className="inline-form" onSubmit={e => { e.preventDefault(); saveKey() }}>
              <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder={hasKey ? 'A key is saved on this device' : 'Google Books API key'} value={key} onChange={e => setKey(e.target.value)} aria-label="Google Books API key" />
              <button className="btn" type="submit" disabled={!key.trim()}>Save key</button>
              {hasKey && <button className="link-btn" type="button" onClick={async () => { await setSecret('googleBooksKey', undefined); setHealth('google-books', 'metadata', ''); refreshCatalogue(); setTest({ s: 'idle' }) }}>Remove key</button>}
            </form>
            <div className="source-actions">
              <button className="link-btn" onClick={check} disabled={test.s === 'busy'}>{test.s === 'busy' ? 'Checking…' : 'Check connection'}</button>
              <button className="link-btn" onClick={() => openOut('https://console.cloud.google.com/apis/library/books.googleapis.com')}>Get a key in Google Cloud ↗</button>
            </div>
            {test.msg && <div className={`small ${test.s === 'ok' ? 'muted' : 'error-text'}`} role="status">{test.msg}</div>}
            <div className="help">The key is stored only on this {backend.kind === 'tauri' ? 'computer' : 'device'}, is never included in backups or exports, and is sent only to Google’s API.</div>
          </div>
          <Switch checked={!s.disabled.includes('google-books')} label="Use Google Books" onChange={v => toggle('google-books', v)} />
        </div>
        <div className="source-row">
          <div className="source-main">
            <div className="source-name">Open Library<span className="faint"> · {PROVIDER_STATE_LABEL[s.disabled.includes('open-library') ? 'unavailable' : o?.state ?? 'metadata']}</span></div>
            <div className="help">The Internet Archive’s open catalogue: covers, descriptions and editions without a key. It lists no prices.</div>
            {o?.message && <div className="small error-text">{o.message}</div>}
          </div>
          <Switch checked={!s.disabled.includes('open-library')} label="Use Open Library" onChange={v => toggle('open-library', v)} />
        </div>
      </div>

      <h3>Storefront</h3>
      <Field label="Region" hint="Prices, currencies and availability follow the store of this country.">
        <select className="select" value={s.region ?? ''} onChange={e => { patch({ region: e.target.value || null }); refreshCatalogue() }} aria-label="Region">
          {REGIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <Field label="Language of books" hint="Curated shelves prefer editions in this language.">
        <select className="select" value={s.language} onChange={e => { patch({ language: e.target.value }); refreshCatalogue() }} aria-label="Language of books">
          {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <Field label="Storefront appearance">
        <Segmented label="Storefront appearance" value={s.theme} onChange={v => patch({ theme: v })}
          options={[{ value: 'app', label: 'Like the app' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
      </Field>
      <Field label="Show the Heritage Collection on the storefront" hint="Public-domain classics otherwise stay in their own tab.">
        <Switch checked={s.heritageOnFront} label="Show the Heritage Collection on the storefront" onChange={v => patch({ heritageOnFront: v })} />
      </Field>

      <h3>Buying books</h3>
      <p className="help">Solaced does not sell books yet. Prices link to the official retailer; books bought there as DRM-free EPUB files can be imported. Selling inside Solaced needs an agreement with an authorised distributor and a commerce service that holds the merchant credentials — never this app.</p>
      <div className="source-list">
        {DISTRIBUTORS.map(d => (
          <div key={d.id} className="source-row">
            <div className="source-main">
              <div className="source-name">{d.name}<span className="faint"> · {PROVIDER_STATE_LABEL[d.state]}</span></div>
              <div className="help">{d.detail}</div>
              {d.docs && <div className="source-actions"><button className="link-btn" onClick={() => openOut(d.docs!)}>Documentation ↗</button></div>}
            </div>
          </div>
        ))}
      </div>
      <Field label="Commerce service" hint="The address of a deployed Solaced commerce service (see docs/COMMERCE.md). Leave empty until one exists.">
        <input className="input" type="url" placeholder="https://…" value={s.commerceUrl ?? ''} spellCheck={false} aria-label="Commerce service address"
          onChange={e => patch({ commerceUrl: e.target.value.trim() || null })} />
      </Field>
      <div className="source-actions"><button className="link-btn" onClick={() => navigate({ name: 'store', tab: 'purchases' })}>Purchase history</button></div>
      {import.meta.env.DEV && sandboxAllowed() && (
        <Field label="Development sandbox" hint="Development builds only: a synthetic product (a public-domain EPUB) to test purchasing and delivery. No payment is taken; never present in release builds.">
          <Switch checked={s.sandbox} label="Development sandbox" onChange={v => patch({ sandbox: v })} />
        </Field>
      )}
      <p className="help">Open Library: {openLibrary.name} data is available under open licences. Google Books data is provided by Google; prices and availability can change at the retailer.</p>
    </>
  )
}
