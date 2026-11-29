'use client'

/**
 * The link in the backup SMS (plan §5): if the push does not reach the phone in 30 seconds, the
 * shop gets an SMS, and the link opens this page with the same Yes or No card. No login.
 */

import { useParams } from 'next/navigation'
import { api, useAction, useNow, usePoll } from '@/lib/client/api'
import { Brand, ErrorNote, Loading } from '@/components/pk/ui'
import { PingCard, type Ping } from './partner-app'

export default function SmsPingApp() {
  const { token } = useParams<{ token: string }>()
  const { data, error, reload, skew } = usePoll<{ now: string; shop: string; ping: Ping }>(`/ping/${token}`, 1500)
  const now = useNow(skew)
  const { busy, error: actionError, run } = useAction()

  const p = data?.ping
  const timedOut = p && (p.status === 'EXPIRED' || (p.status === 'PENDING' && now > 0 && Date.parse(p.expiresAt) <= now))

  return (
    <div className='k-app'>
      <header className='k-top'><Brand sub='Partner' /></header>
      <main className='k-page k-page--phone k-stack'>
        {error && !data ? (
          <>
            <h1 className='k-h1'>This link is not valid</h1>
            <p className='k-lede'>{error.message}</p>
          </>
        ) : !data || !p ? (
          <Loading />
        ) : (
          <>
            <p className='k-mono k-soft'>{data.shop}</p>
            <ErrorNote>{actionError}</ErrorNote>
            {timedOut ? (
              <div className='k-stack'>
                <h1 className='k-h1'>This ping has timed out</h1>
                <p className='k-lede'>The customer has been passed to other shops. No answer counts as No, so answer the next one quickly.</p>
              </div>
            ) : p.status === 'PENDING' ? (
              <PingCard ping={p} now={now} busy={busy} onAnswer={a => run(`${a}-${p.id}`, async () => { await api(`/ping/${token}/answer`, { answer: a }); reload() })} />
            ) : (
              <div className='k-stack'>
                <h1 className='k-h1'>{p.status === 'YES' ? 'You said Yes' : 'You said No'}</h1>
                <p className='k-lede'>
                  {p.status === 'YES'
                    ? p.kind === 'CONFIRM' ? 'Pack it now. A rider is on the way.' : 'Hold the part for 10 minutes. If the customer pays, you get “Order confirmed, pack it”.'
                    : 'Thanks. We will ask another shop.'}
                </p>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}
