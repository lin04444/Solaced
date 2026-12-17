// Purchase history and restoration.
import { useState } from 'react'
import { navigate, useStore } from '../../lib/store'
import { formatMoney, type Edition, type PurchaseEntitlement } from '../model'
import { commerce } from '../commerce'
import { clearSandboxRecords, saveEntitlement, useEntitlements, useOrders } from '../commerce/orders'
import { fulfil, useFulfilment } from '../commerce/fulfillment'
import { sandboxAllowed, sandboxEdition } from '../commerce/sandbox'
import { editionByKey } from '../state'
import { Progress } from './PurchaseDialog'

const STATE_LABEL = { created: 'Created', 'awaiting-payment': 'Awaiting payment', paid: 'Paid', failed: 'Payment failed', cancelled: 'Cancelled', refunded: 'Refunded' }

export function Purchases() {
  const orders = useOrders()
  const ents = useEntitlements()
  const books = useStore(s => s.books)
  const [restore, setRestore] = useState<{ s: 'idle' | 'busy' | 'done' | 'error'; msg?: string }>({ s: 'idle' })
  useFulfilment(s => s.jobs)

  const doRestore = async () => {
    setRestore({ s: 'busy' })
    try {
      const list = await commerce().entitlements()
      for (const e of list) if (!ents.some(x => x.id === e.id)) await saveEntitlement(e)
      setRestore({ s: 'done', msg: list.length ? `${list.length} ${list.length === 1 ? 'purchase' : 'purchases'} found.` : 'No purchases were found for this account.' })
    } catch (e) { setRestore({ s: 'error', msg: e instanceof Error ? e.message : String(e) }) }
  }

  const editionFor = (ent: PurchaseEntitlement): Edition | null => ent.sandbox ? sandboxEdition() : editionByKey(ent.editionKey) ?? null

  return (
    <div className="store-page">
      <h1 className="store-page-title">Purchases</h1>
      <p className="muted">Books bought through Solaced appear here and can be downloaded again. Books bought from other retailers are added with Import.</p>
      <div className="store-buy-row">
        <button className="btn" onClick={doRestore} disabled={restore.s === 'busy'}>{restore.s === 'busy' ? 'Restoring…' : 'Restore purchases'}</button>
        {import.meta.env.DEV && sandboxAllowed() && orders.some(o => o.sandbox) && <button className="link-btn" onClick={clearSandboxRecords}>Clear sandbox records</button>}
      </div>
      {restore.msg && <p className={restore.s === 'error' ? 'store-note' : 'faint'} role="status">{restore.msg}</p>}
      {!orders.length ? (
        <div className="store-empty"><h3>No purchases yet.</h3><p>Purchasing inside Solaced becomes available once an authorised distributor is connected.</p></div>
      ) : (
        <table className="list purchases">
          <thead><tr><th>Book</th><th>Date</th><th>Price</th><th>Status</th><th /></tr></thead>
          <tbody>
            {orders.map(o => {
              const ent = ents.find(e => e.orderId === o.id && !e.revokedAt)
              const book = ent?.bookId ? books.find(b => b.id === ent.bookId) : undefined
              const ed = ent ? editionFor(ent) : null
              const job = useFulfilment.getState().jobs[o.id]
              return (
                <tr key={o.id}>
                  <td>{o.title}{o.sandbox && <span className="chip chip-sandbox">Sandbox</span>}</td>
                  <td className="dim">{new Date(o.createdAt).toLocaleDateString()}</td>
                  <td className="dim num">{o.sandbox ? '—' : formatMoney(o.price)}</td>
                  <td className="dim">{STATE_LABEL[o.state]}</td>
                  <td>
                    {book ? <button className="btn" onClick={() => navigate({ name: 'reader', bookId: book.id, experience: useStore.getState().settings.defaultExperience })}>Read now</button>
                      : job && job.step !== 'failed' && job.step !== 'done' ? <Progress orderId={o.id} />
                      : ent && ed ? <button className="btn" onClick={() => fulfil(ent, ed)}>{job?.step === 'failed' ? 'Retry download' : 'Download'}</button>
                      : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
