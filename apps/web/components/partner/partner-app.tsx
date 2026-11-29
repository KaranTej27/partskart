'use client'

/**
 * The Partner app (plan §5), as a phone-sized web page: Pings, Orders, Payouts, plus an Open or
 * Closed switch. The Shop tab is the Store Portal, where a Type A shop uploads its stock list.
 * The plan's Android app has these same screens; this is the same thing in a browser.
 */

import { Fragment, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { api, dateTime, dayOf, readFile, rupees, STATUS_LABEL, timeOf, useAction, useNow, usePoll } from '@/lib/client/api'
import { Brand, Btn, Chip, ErrorNote, Field, Loading, LocalNote, PartLine, Switch, type PartDto } from '@/components/pk/ui'
import { Login } from '@/components/pk/login'
import { useDemoAccounts } from '@/components/customer/account-apps'
import { PkMap } from '@/components/pk/map'

export type Ping = {
  id: number; token: string; kind: 'AVAILABILITY' | 'CONFIRM'; status: string; sentAt: string; expiresAt: string
  answeredAt: string | null; payout: number; orderCode: string | null; part: PartDto; vehicle: string
}
type ShopOrder = {
  id: number; code: string; status: string; toPack: boolean; part: PartDto; vehicle: string; payout: number
  pickupCode: string | null; rider: string | null; hasInvoice: boolean; at: string
}
type PState = {
  now: string
  autopilot: boolean
  store: {
    id: number; name: string; owner: string; area: string; pincode: string | null; addressLine: string | null; lat: number; lng: number; locationExact: boolean
    type: string; typeLabel: string; mode: string; software: string | null; status: string; open: boolean; manual: boolean; demo: boolean; answerScore: number
    categories: { name: string; brands: string }[]
  }
  health: { pingsThisHour: number; pingLimit: number; pushDevice: boolean; answeringInPerson: boolean; problems: string[] }
  pings: Ping[]; recent: Ping[]; orders: ShopOrder[]; toPack: number
  notices: { id: number; title: string; body: string; at: string; channel: string }[]
}

/** One ping: the part, the vehicle, what the shop is paid, a countdown, and two large buttons. */
export function PingCard({ ping, now, onAnswer, busy }: { ping: Ping; now: number; onAnswer: (a: 'YES' | 'NO') => void; busy: string | null }) {
  const total = Date.parse(ping.expiresAt) - Date.parse(ping.sentAt)
  const left = now ? Math.max(0, Date.parse(ping.expiresAt) - now) : total
  const confirm = ping.kind === 'CONFIRM'
  return (
    <article className='k-ping'>
      <div className='k-row k-row--between'>
        <h2 className='k-h2'>{confirm ? `Order ${ping.orderCode}: still in stock?` : 'Do you have this exact part?'}</h2>
        <span className='k-num' aria-label='Seconds left'>{Math.ceil(left / 1000)}s</span>
      </div>
      <div className='k-bar' aria-hidden='true'><i style={{ width: `${(left / total) * 100}%` }} /></div>
      <PartLine part={ping.part} vehicle={ping.vehicle} large />
      <div className='k-ping__pay'>
        <span className='k-soft'>You get</span>
        <span className='k-big k-num'>{rupees(ping.payout)}</span>
      </div>
      <div className='k-ping__actions'>
        <Btn size='huge' busy={busy === `YES-${ping.id}`} disabled={Boolean(busy) || left <= 0} onClick={() => onAnswer('YES')}>Yes</Btn>
        <Btn size='huge' tone='line' busy={busy === `NO-${ping.id}`} disabled={Boolean(busy) || left <= 0} onClick={() => onAnswer('NO')}>No</Btn>
      </div>
      <p className='k-small k-soft'>
        {confirm ? 'The customer has ordered and paid. Yes means you will pack it now.' : 'Yes means you have it and will hold it for 10 minutes. You never type a price.'}
      </p>
    </article>
  )
}

const RING_KEY = 'pk.partner.ring'
const readRing = () => {
  try {
    return localStorage.getItem(RING_KEY) !== 'off'
  } catch {
    return true
  }
}

/**
 * The phone rings until the shop answers. In a browser that is a repeating two-tone beep. Browsers
 * only allow sound after a tap on the page, so the ringer starts on the first tap and the page says
 * so while it is still silent. The choice is remembered.
 */
function useRing(active: boolean) {
  const ctx = useRef<AudioContext | null>(null)
  const [on, setOn] = useState(readRing)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!on || ready) return
    const unlock = () => {
      ctx.current ??= new AudioContext()
      ctx.current.resume().then(() => setReady(ctx.current?.state === 'running')).catch(() => {})
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [on, ready])
  useEffect(() => {
    if (!on || !active) return
    const beep = () => {
      const a = ctx.current
      if (!a) return
      for (const [at, hz] of [[0, 880], [0.22, 1175]] as const) {
        const o = a.createOscillator()
        const g = a.createGain()
        o.frequency.value = hz
        g.gain.setValueAtTime(0.0001, a.currentTime + at)
        g.gain.exponentialRampToValueAtTime(0.25, a.currentTime + at + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + at + 0.18)
        o.connect(g).connect(a.destination)
        o.start(a.currentTime + at)
        o.stop(a.currentTime + at + 0.2)
      }
    }
    beep()
    const t = setInterval(beep, 1400)
    return () => clearInterval(t)
  }, [on, active])
  const toggle = (next: boolean) => {
    if (next && !ctx.current) ctx.current = new AudioContext()
    if (next) ctx.current?.resume().then(() => setReady(ctx.current?.state === 'running')).catch(() => {})
    try {
      localStorage.setItem(RING_KEY, next ? 'on' : 'off')
    } catch {}
    setOn(next)
  }
  return { on, toggle, silent: on && !ready }
}

/** A desktop notification for each new ping, so a shop working in another tab still sees it. */
function useDesktopAlerts(pings: Ping[]) {
  const seen = useRef<Set<number> | null>(null)
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  )
  useEffect(() => {
    const ids = new Set(pings.map(p => p.id))
    if (seen.current === null) {
      seen.current = ids
      return
    }
    if (permission === 'granted') {
      for (const p of pings) {
        if (seen.current.has(p.id)) continue
        try {
          const n = new Notification(p.kind === 'CONFIRM' ? `Confirm order ${p.orderCode ?? ''}` : 'Do you have this part?', {
            body: `${p.part.title}, ${p.part.partNumber}. You get ₹${p.payout}.`,
            tag: `ping-${p.id}`,
            requireInteraction: true
          })
          n.onclick = () => window.focus()
        } catch {}
      }
    }
    seen.current = ids
  }, [pings, permission])
  const ask = async () => {
    if (typeof Notification === 'undefined') return
    setPermission(await Notification.requestPermission())
  }
  return { permission, ask }
}

const ANSWER: Record<string, [string, 'solid' | 'line' | 'soft']> = { YES: ['Yes', 'solid'], NO: ['No', 'line'], EXPIRED: ['Missed', 'soft'] }

function Pings({ st, now, reload }: { st: PState; now: number; reload: () => void }) {
  const { busy, error, run } = useAction()
  const ring = useRing(st.pings.length > 0)
  const alerts = useDesktopAlerts(st.pings)
  const answer = (p: Ping, a: 'YES' | 'NO') => run(`${a}-${p.id}`, async () => { await api(`/partner/pings/${p.id}/answer`, { answer: a }); reload() })
  return (
    <div className='k-stack'>
      <ErrorNote>{error}</ErrorNote>
      {ring.silent && st.pings.length ? (
        <button type='button' className='k-btn k-btn--full' onClick={() => ring.toggle(true)}>Tap to hear the ringer</button>
      ) : null}
      {st.health.problems.length ? (
        <section className='k-panel k-panel--tight k-stack' style={{ gap: 6, borderColor: 'var(--k-ink)' }} role='status'>
          <h3 className='k-h3'>Why you might not get pings</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {st.health.problems.map(p => <li key={p} className='k-small'>{p}</li>)}
          </ul>
        </section>
      ) : null}
      {!st.store.open ? (
        <div className='k-empty'>You are marked Closed, so no pings will come. Switch to Open when you are back at the counter.</div>
      ) : st.pings.length ? (
        st.pings.map(p => <PingCard key={p.id} ping={p} now={now} busy={busy} onAnswer={a => answer(p, a)} />)
      ) : (
        <div className='k-empty'>No pings right now. Keep this open: it rings when a customer near you needs a part you deal in.</div>
      )}

      <div className='k-panel k-panel--tight k-stack' style={{ gap: 12 }}>
        <Switch on={ring.on} onChange={ring.toggle} label='Ring out loud for new pings' />
        {alerts.permission === 'default' ? (
          <Btn tone='line' size='sm' onClick={alerts.ask}>Show ping alerts on this computer</Btn>
        ) : alerts.permission === 'denied' ? (
          <p className='k-small k-soft'>Alerts are blocked for this site in the browser settings, so pings show only on this page.</p>
        ) : alerts.permission === 'granted' ? (
          <p className='k-small k-soft'>New pings also pop up on this computer, even in another tab.</p>
        ) : null}
        <p className='k-small k-soft'>Pings this hour: <span className='k-num'>{st.health.pingsThisHour}</span> of {st.health.pingLimit}. {st.health.pushDevice ? 'Your phone app gets them too, even when closed.' : 'Install the Partner app on your phone to get pings when this page is closed.'}</p>
        <LocalNote>
          <div className='k-stack' style={{ gap: 10 }}>
            <Switch
              on={st.store.manual || !st.autopilot} disabled={!st.autopilot} label='Answer pings myself'
              onChange={v => run('manual', async () => { await api('/partner/store', { manual: v }); reload() })}
            />
            <p>
              <b>Local build.</b>{' '}
              {!st.autopilot
                ? 'Autopilot is off for the whole demo, so every shop waits for a person. Start a search as a customer near ' + st.store.area + ' and the ping lands here.'
                : st.store.manual
                  ? 'You answer for this shop. Start a search as a customer near ' + st.store.area + ' and the ping lands here.'
                  : 'This shop is on autopilot and answers by itself, so the customer side can be tried alone. Turn this on to answer here.'}
            </p>
          </div>
        </LocalNote>
      </div>

      {st.notices.length ? (
        <section className='k-panel k-panel--tight'>
          <h3 className='k-h3' style={{ marginBottom: 10 }}>Notifications</h3>
          <ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {st.notices.slice(0, 5).map(n => (
              <li key={n.id} style={{ padding: '10px 0' }}>
                <p className='k-small'><b style={{ fontWeight: 500 }}>{n.title}</b> <span className='k-mono k-soft'>{timeOf(n.at)}{n.channel === 'sms' ? ' · SMS' : ''}</span></p>
                <p className='k-small k-soft'>{n.body}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {st.recent.length ? (
        <section className='k-panel k-panel--tight'>
          <div className='k-row k-row--between' style={{ marginBottom: 10 }}>
            <h3 className='k-h3'>Your answers</h3>
            <span className='k-mono k-soft'>Answer score {st.store.answerScore}%</span>
          </div>
          <ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {st.recent.map(p => (
              <li key={p.id} className='k-row k-row--between' style={{ padding: '10px 0', flexWrap: 'nowrap' }}>
                <div className='k-grow'>
                  <p className='k-small'>{p.part.title}</p>
                  <p className='k-mono k-soft'>{p.part.partNumber} · {timeOf(p.sentAt)}{p.kind === 'CONFIRM' ? ' · confirm' : ''}</p>
                </div>
                <Chip tone={ANSWER[p.status]?.[1] ?? 'soft'}>{ANSWER[p.status]?.[0] ?? p.status}</Chip>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

function Orders({ st, reload }: { st: PState; reload: () => void }) {
  const { busy, error, run } = useAction()
  if (!st.orders.length) return <div className='k-empty'>No orders yet. When a customer pays for a part you said Yes to, it appears here with “Order confirmed, pack it”.</div>
  return (
    <div className='k-stack'>
      <ErrorNote>{error}</ErrorNote>
      {st.orders.map(o => (
        <article key={o.id} className={`k-panel k-stack${o.toPack ? '' : ' k-panel--tight'}`} style={o.toPack ? { borderColor: 'var(--k-ink)', borderWidth: 2 } : undefined}>
          <div className='k-row k-row--between'>
            <span className='k-mono'>{o.code}</span>
            <Chip tone={o.toPack ? 'solid' : 'soft'}>{o.toPack ? 'Pack it' : (STATUS_LABEL[o.status] ?? o.status)}</Chip>
          </div>
          <PartLine part={o.part} vehicle={o.vehicle} />
          {o.toPack ? (
            <div className='k-ping__pay'>
              <div>
                <p className='k-soft k-small'>Pickup code. Read it to the rider.</p>
                <p className='k-small'>{o.rider ? `${o.rider} is coming` : 'A rider is being assigned'}</p>
              </div>
              <span className='k-big k-num'>{o.pickupCode}</span>
            </div>
          ) : null}
          <div className='k-row k-row--between'>
            <span className='k-small'>You get <b className='k-num'>{rupees(o.payout)}</b></span>
            <label className='k-link k-small' style={{ cursor: 'pointer' }}>
              {busy === `inv-${o.id}` ? 'Uploading' : o.hasInvoice ? 'Invoice attached. Replace' : 'Upload invoice'}
              <input
                type='file' accept='image/*,application/pdf' hidden
                onChange={async e => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  const file = await readFile(f)
                  run(`inv-${o.id}`, async () => { await api(`/partner/orders/${o.id}/invoice`, { file }); reload() })
                }}
              />
            </label>
          </div>
        </article>
      ))}
    </div>
  )
}

type Ledger = {
  commissionPct: number; pending: number; paid: number
  days: { day: string; n: number; sales: number; commission: number; payout: number; paid: boolean; paid_at: string | null; ref: string | null; rows: { code: string; sale: number; commission: number; payout: number; title: string }[] }[]
}

function Payouts() {
  const { data } = usePoll<Ledger>('/partner/payouts', 8000)
  if (!data) return <Loading />
  return (
    <div className='k-stack'>
      <div className='k-grid2'>
        <div className='k-stat'><b className='k-num'>{rupees(data.pending)}</b><span>Coming in the next daily payout</span></div>
        <div className='k-stat'><b className='k-num'>{rupees(data.paid)}</b><span>Paid out so far</span></div>
      </div>
      <p className='k-small k-soft'>Each day you are paid your sales at the catalog price minus our commission.</p>
      {data.days.length ? (
        data.days.map(d => (
          <details key={d.day} className='k-panel k-panel--tight'>
            <summary className='k-row k-row--between' style={{ cursor: 'pointer', listStyle: 'none' }}>
              <span><b style={{ fontWeight: 500 }}>{dayOf(`${d.day}T12:00:00+05:30`)}</b> <span className='k-soft k-small'>· {d.n} order{d.n === 1 ? '' : 's'}</span></span>
              <span className='k-row' style={{ gap: 10 }}>
                <span className='k-num'>{rupees(d.payout)}</span>
                <Chip tone={d.paid ? 'solid' : 'dash'}>{d.paid ? 'Paid' : 'Pending'}</Chip>
              </span>
            </summary>
            <div className='k-tablewrap' style={{ marginTop: 12 }}>
              <table className='k-table'>
                <thead><tr><th>Order</th><th>Part</th><th className='k-r'>Sale</th><th className='k-r'>Commission</th><th className='k-r'>You get</th></tr></thead>
                <tbody>
                  {d.rows.map(r => (
                    <tr key={r.code}>
                      <td className='k-mono'>{r.code}</td><td>{r.title}</td>
                      <td className='k-r k-num'>{rupees(r.sale)}</td><td className='k-r k-num'>{rupees(r.commission)}</td><td className='k-r k-num'>{rupees(r.payout)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.paid && d.paid_at ? <p className='k-mono k-soft' style={{ marginTop: 8 }}>Paid {dateTime(d.paid_at)} · {d.ref}</p> : null}
          </details>
        ))
      ) : (
        <div className='k-empty'>No sales yet. Your first delivered order starts the ledger.</div>
      )}
    </div>
  )
}

type Stock = {
  mode: string; software: string | null
  lastImport: { filename: string; total: number; matched: number; review: number; unmatched: number; at: string } | null
  waitingReview: number
  demoStock: boolean
  rows: { partId: number; title: string; partNumber: string; quantity: number | null; learned: boolean; demo: boolean; stale: boolean; at: string | null }[]
}

function Shop({ st, reload, onSignOut }: { st: PState; reload: () => void; onSignOut: () => void }) {
  const { data: stock, reload: reloadStock } = usePoll<Stock>('/partner/stock', 10000)
  const { busy, error, run } = useAction()
  const [result, setResult] = useState<{ filename: string; total: number; matched: number; review: number; unmatched: number } | null>(null)
  const typeA = st.store.type === 'A'

  const upload = async (file: File | undefined) => {
    if (!file) return
    const data = await readFile(file)
    run('upload', async () => {
      setResult(await api<{ filename: string; total: number; matched: number; review: number; unmatched: number }>('/partner/stock/import', { filename: file.name, data }))
      await reloadStock()
      reload()
    })
  }

  return (
    <div className='k-stack'>
      <section className='k-panel k-stack'>
        <div className='k-row k-row--between'>
          <h2 className='k-h2'>Stock list</h2>
          <Chip tone='solid'>Type {st.store.type}</Chip>
        </div>
        <p className='k-small k-soft'>
          {typeA
            ? `Customers see your stock at once, at the catalog price. You still confirm each order with one tap, because the list can go out of date between uploads.${st.store.software ? ` Exported from ${st.store.software}.` : ''}`
            : 'You have no stock list with us, so we ask you by ping. If you use billing software or an Excel sheet, upload its stock export here and customers will see your stock at once.'}
        </p>
        <label className='k-btn k-btn--full' style={{ cursor: busy ? 'wait' : 'pointer' }}>
          {busy === 'upload' ? <span className='k-spinner' aria-hidden='true' /> : null}
          {typeA ? 'Upload a new stock list' : 'Upload a stock list'}
          <input type='file' accept='.csv,.xlsx,text/csv' hidden disabled={Boolean(busy)} onChange={e => { upload(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        <p className='k-small k-soft'>Excel (.xlsx) or CSV, with the item name, the part number if you have it, and the closing quantity.</p>
        <ErrorNote>{error}</ErrorNote>
        {result ? (
          <div className='k-panel k-panel--tight k-stack' style={{ gap: 8, borderColor: 'var(--k-ink)' }} role='status'>
            <p><b style={{ fontWeight: 500 }}>{result.filename}</b> is in. {result.total} lines read.</p>
            <dl className='k-dl'>
              <dt>Matched to the catalog</dt><dd className='k-num'>{result.matched}</dd>
              <dt>Waiting for our team to check</dt><dd className='k-num'>{result.review}</dd>
              <dt>Not in the catalog</dt><dd className='k-num'>{result.unmatched}</dd>
            </dl>
          </div>
        ) : null}
        <LocalNote>
          <b>Local build.</b> No billing software here?{' '}
          <a className='k-link' href='/api/partner/stock/sample' download>Download a sample export</a> for this shop, written the way a counter would type it, then upload it.
        </LocalNote>
      </section>

      {stock?.rows.length ? (
        <section className='k-panel'>
          <div className='k-row k-row--between' style={{ marginBottom: 6 }}>
            <h3 className='k-h3'>What we have on file</h3>
            {stock.lastImport ? <span className='k-mono k-soft'>{stock.lastImport.filename} · {dateTime(stock.lastImport.at)}</span> : null}
          </div>
          {stock.demoStock ? <p className='k-small k-soft' style={{ marginBottom: 6 }}>Demo stock: these lines were made up for the demo and are not this shop’s real shelf.</p> : null}
          {stock.waitingReview ? <p className='k-small k-soft' style={{ marginBottom: 6 }}>{stock.waitingReview} line{stock.waitingReview === 1 ? ' is' : 's are'} waiting for our team to match by hand.</p> : null}
          <div className='k-tablewrap'>
            <table className='k-table'>
              <thead><tr><th>Part</th><th className='k-r'>Qty</th></tr></thead>
              <tbody>
                {stock.rows.slice(0, 60).map(r => (
                  <tr key={r.partId}>
                    <td>{r.title}<br /><span className='k-mono k-soft'>{r.partNumber}</span></td>
                    <td className='k-r'>{r.learned ? <Chip tone='soft'>Said Yes {r.at ? dayOf(r.at) : ''}</Chip> : <span className='k-num'>{r.quantity}{r.stale ? ' · old' : ''}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stock.rows.length > 60 ? <p className='k-small k-soft' style={{ marginTop: 8 }}>And {stock.rows.length - 60} more lines.</p> : null}
        </section>
      ) : null}

      <ShopProfile st={st} reload={reload} onSignOut={onSignOut} />
    </div>
  )
}

/** The shop's own profile: who runs it, its address and the map pin riders navigate to. */
function ShopProfile({ st, reload, onSignOut }: { st: PState; reload: () => void; onSignOut: () => void }) {
  const { busy, error, run } = useAction()
  const [owner, setOwner] = useState(st.store.owner)
  const [line, setLine] = useState(st.store.addressLine ?? '')
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null)
  const [saved, setSaved] = useState(false)
  const point = pin ?? { lat: st.store.lat, lng: st.store.lng }
  const save = () =>
    run('profile', async () => {
      await api('/partner/profile', { owner, addressLine: line, ...(pin ?? {}) })
      setPin(null)
      setSaved(true)
      reload()
    })
  const here = () =>
    navigator.geolocation?.getCurrentPosition(
      p => setPin({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => run('geo', async () => { throw new Error('Location is blocked or unavailable. Click the map to place the pin instead.') }),
      { enableHighAccuracy: true, timeout: 10000 }
    )
  return (
    <section className='k-panel k-stack'>
      <div className='k-row k-row--between'>
        <h2 className='k-h2'>{st.store.name}</h2>
        <Chip tone='line'>{st.store.typeLabel}</Chip>
      </div>
      {st.store.demo ? (
        <LocalNote>
          <b>Demo listing.</b> This is a real shop name used for the demo. The shop has not joined Parts Kart, and the stock, brands and answers shown are made up.
        </LocalNote>
      ) : null}
      <Field label='Owner or manager'>
        <input className='k-input' value={owner} onChange={e => { setOwner(e.target.value); setSaved(false) }} autoComplete='name' />
      </Field>
      <Field label='Shop address' hint='Shop number, street and landmark, so riders find the counter.'>
        <input className='k-input' value={line} onChange={e => { setLine(e.target.value); setSaved(false) }} placeholder={`For example: 12, ${st.store.area}`} autoComplete='street-address' />
      </Field>
      <div className='k-stack' style={{ gap: 6 }}>
        <p className='k-small'>
          <b style={{ fontWeight: 500 }}>Map pin</b>{' '}
          <span className='k-soft'>{pin ? 'New point, not saved yet.' : st.store.locationExact ? 'Set by you.' : `Placed roughly in ${st.store.area}. Set the exact spot so riders come to your door.`}</span>
        </p>
        <PkMap markers={[{ ...point, label: 'S', title: st.store.name }]} height={220} onPick={p => { setPin(p); setSaved(false) }} caption='Click the map to move the pin' />
        <Btn tone='line' size='sm' onClick={here}>Use my current location</Btn>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <Btn busy={busy === 'profile'} onClick={save}>{saved ? 'Saved' : 'Save shop details'}</Btn>
      <dl className='k-dl'>
        <dt>Area</dt><dd>{st.store.area}{st.store.pincode ? `, ${st.store.pincode}` : ''}</dd>
        <dt>Answer score</dt><dd className='k-num'>{st.store.answerScore}%</dd>
        {st.store.categories.map(c => (<Fragment key={c.name}><dt>{c.name}</dt><dd>{c.brands.split(',').join(', ')}</dd></Fragment>))}
      </dl>
      <p className='k-small k-soft'>A missed ping counts as No and lowers the answer score. Shops with a higher score are asked first.</p>
      <Btn tone='line' onClick={onSignOut}>Sign out</Btn>
    </section>
  )
}

function Home({ onSignOut }: { onSignOut: () => void }) {
  const { data: st, error, reload, skew } = usePoll<PState>('/partner/state', 1500, { background: true })
  const now = useNow(skew)
  const [tab, setTab] = useState<'pings' | 'orders' | 'payouts' | 'shop'>('pings')
  const { run } = useAction()

  if (error && !st) return <div className='k-page k-page--phone'><ErrorNote>{error.message}</ErrorNote><Btn tone='line' onClick={onSignOut} style={{ marginTop: 16 }}>Sign out</Btn></div>
  if (!st) return <Loading />

  if (st.store.status !== 'ACTIVE') {
    return (
      <main className='k-page k-page--phone k-stack'>
        <h1 className='k-h1'>{st.store.status === 'PENDING' ? 'Your shop is being checked' : 'Your shop was not approved'}</h1>
        <p className='k-lede'>
          {st.store.status === 'PENDING'
            ? `Our team is going through the details for ${st.store.name}. You will get an SMS when the shop is live, and pings start after that.`
            : 'Talk to our field team if you think this is a mistake.'}
        </p>
        <LocalNote><b>Local build.</b> Approve it yourself in <Link className='k-link' href='/admin'>Admin, Shops</Link>.</LocalNote>
        <Btn tone='line' onClick={onSignOut}>Sign out</Btn>
      </main>
    )
  }

  return (
    <>
      <header className='k-top'>
        <div className='k-grow' style={{ minWidth: 0 }}>
          <p style={{ fontWeight: 500, lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{st.store.name}</p>
          <p className='k-mono k-soft'>{st.store.area} · {st.store.typeLabel}{st.store.demo ? ' · demo listing' : ''}</p>
        </div>
        <Switch on={st.store.open} label={st.store.open ? 'Open' : 'Closed'} onChange={v => run('open', async () => { await api('/partner/store', { open: v }); reload() })} />
      </header>
      <main className='k-page k-page--phone'>
        {tab === 'pings' ? <Pings st={st} now={now} reload={reload} /> : null}
        {tab === 'orders' ? <Orders st={st} reload={reload} /> : null}
        {tab === 'payouts' ? <Payouts /> : null}
        {tab === 'shop' ? <Shop st={st} reload={reload} onSignOut={onSignOut} /> : null}
      </main>
      <nav className='k-tabs' aria-label='Partner app'>
        <div className='k-tabs__in' role='tablist'>
          {([['pings', 'Pings', st.pings.length], ['orders', 'Orders', st.toPack], ['payouts', 'Payouts', 0], ['shop', 'Shop', 0]] as const).map(([key, label, n]) => (
            <button key={key} type='button' role='tab' aria-selected={tab === key} onClick={() => setTab(key)}>
              <span className='k-row' style={{ gap: 6 }}>{label}{n ? <span className='k-badge'>{n}</span> : null}</span>
            </button>
          ))}
        </div>
      </nav>
    </>
  )
}

export default function PartnerApp() {
  const [state, setState] = useState<'loading' | 'in' | 'out'>('loading')
  const demo = useDemoAccounts('shops')
  useEffect(() => {
    api<{ user: unknown }>('/auth/me?realm=shop').then(o => setState(o.user ? 'in' : 'out')).catch(() => setState('out'))
  }, [])
  const signOut = async () => {
    await api('/auth/logout', { realm: 'shop' }).catch(() => {})
    setState('out')
  }
  return (
    <div className='k-app'>
      {state === 'loading' ? (
        <Loading />
      ) : state === 'out' ? (
        <>
          <header className='k-top'><Brand sub='Partner' /></header>
          <main className='k-page k-page--phone k-stack k-stack--lg'>
            <Login
              realm='shop' title='Partner app' lede='For spare parts shops. Get a ping, tap Yes or No, get paid every day.'
              suggestions={demo} onDone={() => setState('in')}
            />
            <p className='k-small k-soft'>Not a partner yet? <Link className='k-link' href='/partner/join'>List your shop</Link>. It takes three questions.</p>
          </main>
        </>
      ) : (
        <Home onSignOut={signOut} />
      )}
    </div>
  )
}
