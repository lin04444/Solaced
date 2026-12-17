// Purchase confirmation, payment hand-off and fulfilment progress. Only an
// order the commerce service reports as paid leads to a download; nothing here
// ever shows a purchase as successful on its own.
import { useEffect, useRef, useState } from 'react'
import { backend } from '../../lib/backend'
import { navigate, useStore } from '../../lib/store'
import { Modal } from '../../ui/controls'
import { useDownloads } from '../../discover/downloads'
import { authorLine, type CommercialOffer, type Edition, type PurchaseOrder } from '../model'
import { commerce } from '../commerce'
import { CommerceUnavailable } from '../commerce/client'
import { simulateNext } from '../commerce/sandbox'
import { fulfil, grant, useFulfilment } from '../commerce/fulfillment'
import { saveOrder } from '../commerce/orders'
import { offerPlace, priceLabel } from '../status'

type Phase = { p: 'confirm' } | { p: 'paying'; order: PurchaseOrder | null } | { p: 'fulfilling'; order: PurchaseOrder } | { p: 'failed'; message: string }

const DRM_LABEL = { none: 'DRM-free', watermark: 'Watermarked, DRM-free', adobe: 'Adobe DRM (not supported by Solaced)', unknown: 'Not stated' }

export function PurchaseDialog({ offer, edition, onClose }: { offer: CommercialOffer; edition: Edition; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>({ p: 'confirm' })
  const [outcome, setOutcome] = useState<'pay' | 'fail'>('pay')
  const live = useRef(true)
  useEffect(() => () => { live.current = false }, [])
  const client = commerce()

  const start = async () => {
    setPhase({ p: 'paying', order: null })
    try {
      if (client.sandbox) simulateNext(outcome)
      let order = await client.createOrder(offer, edition)
      await saveOrder(order)
      if (order.checkoutUrl) {
        // Hosted checkout: payment happens on the provider's page; the
        // service tells us when it is verified.
        await backend.openExternal(order.checkoutUrl)
        setPhase({ p: 'paying', order })
        for (let i = 0; i < 180 && live.current && order.state !== 'paid' && order.state !== 'failed' && order.state !== 'cancelled'; i++) {
          await new Promise(r => setTimeout(r, 3000))
          order = await client.getOrder(order.id)
        }
        await saveOrder(order)
      }
      if (!live.current) return
      if (order.state !== 'paid') { setPhase({ p: 'failed', message: order.message ?? (order.state === 'cancelled' ? 'The order was cancelled.' : 'The payment did not go through. You have not been charged.') }); return }
      const ent = await grant(order, edition)
      if (!ent) throw new Error('The purchase could not be recorded.')
      setPhase({ p: 'fulfilling', order })
      await fulfil(ent, edition)
    } catch (e) {
      if (live.current) setPhase({ p: 'failed', message: e instanceof CommerceUnavailable || e instanceof Error ? e.message : String(e) })
    }
  }

  const price = priceLabel(offer) ?? '—'
  return (
    <Modal title={phase.p === 'confirm' ? 'Confirm purchase' : phase.p === 'failed' ? 'Purchase not completed' : 'Purchase'} onClose={onClose}
      actions={phase.p === 'confirm' ? <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={start}>{import.meta.env.DEV && client.sandbox ? 'Run sandbox purchase' : `Buy for ${price}`}</button>
      </> : phase.p === 'failed' ? <>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn primary" onClick={() => setPhase({ p: 'confirm' })}>Try again</button>
      </> : <button className="btn" onClick={onClose}>{phase.p === 'fulfilling' ? 'Continue in the background' : 'Close'}</button>}>
      {import.meta.env.DEV && client.sandbox && <div className="sandbox-banner" role="note">SANDBOX — development build. No payment is taken and no real book is sold.</div>}
      <div className="purchase-summary">
        <div><strong>{edition.title}</strong><div className="faint">{authorLine(edition)}</div></div>
        <dl>
          <div><dt>Price</dt><dd>{price}</dd></div>
          <div><dt>Seller</dt><dd>{offerPlace(offer)}</dd></div>
          <div><dt>Format</dt><dd>{offer.formats.map(f => f.toUpperCase()).join(', ') || '—'}</dd></div>
          <div><dt>Protection</dt><dd>{DRM_LABEL[offer.drm]}</dd></div>
          {offer.territory && <div><dt>Region</dt><dd>{offer.territory}</dd></div>}
        </dl>
      </div>
      {import.meta.env.DEV && phase.p === 'confirm' && client.sandbox && (
        <fieldset className="sandbox-outcome">
          <legend>Simulate</legend>
          <label><input type="radio" name="outcome" checked={outcome === 'pay'} onChange={() => setOutcome('pay')} /> Successful payment</label>
          <label><input type="radio" name="outcome" checked={outcome === 'fail'} onChange={() => setOutcome('fail')} /> Failed payment</label>
        </fieldset>
      )}
      {phase.p === 'paying' && <p role="status">{phase.order?.checkoutUrl ? 'Complete the payment in your browser. This window updates when the payment is confirmed.' : 'Placing the order…'}</p>}
      {phase.p === 'failed' && <p role="alert">{phase.message}</p>}
      {phase.p === 'fulfilling' && <Progress orderId={phase.order.id} onDone={onClose} />}
    </Modal>
  )
}

const STEP_LABEL = { authorising: 'Checking the download authorisation…', downloading: 'Downloading…', importing: 'Checking the EPUB and adding it to your library…', done: 'In your library.', failed: 'The download failed.' }

export function Progress({ orderId, onDone }: { orderId: string; onDone?: () => void }) {
  const job = useFulfilment(s => s.jobs[orderId])
  const item = useDownloads(s => s.items.find(i => i.id === job?.downloadId))
  if (!job) return null
  const pct = item?.total ? Math.round((item.received / item.total) * 100) : null
  return (
    <div className="purchase-progress" role="status" aria-live="polite">
      <div>{STEP_LABEL[job.step]}{job.step === 'downloading' && pct != null ? ` ${pct}%` : ''}</div>
      {job.step === 'downloading' && <div className="progress-line"><i style={{ width: `${pct ?? 5}%` }} /></div>}
      {job.error && <p className="store-note">{job.error}</p>}
      {job.step === 'done' && job.bookId && <button className="btn primary" onClick={() => { onDone?.(); navigate({ name: 'reader', bookId: job.bookId!, experience: useStore.getState().settings.defaultExperience }) }}>Read now</button>}
    </div>
  )
}
