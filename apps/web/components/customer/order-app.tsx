'use client'

/** Order tracking (plan §11). Every status change on the server is one row in this timeline. */

import { useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { api, dateTime, rupees, slotLabel, STATUS_LABEL, timeOf, useAction, useNow, usePoll } from '@/lib/client/api'
import { Btn, Chip, ErrorNote, Loading, LocalNote, PartLine, type PartDto } from '@/components/pk/ui'
import { Login } from '@/components/pk/login'
import { PkMap } from '@/components/pk/map'
import { CustomerShell, useCustomer } from './shell'

type Order = {
  code: string; now: string; status: string; routing: string | null; part: PartDto; vehicle: string; price: number
  delivery: 'door' | 'garage'; payment: { method: string; status: string }; from: string; desk: boolean; address: string
  garage: { name: string; area: string }; rider: string | null; events: { status: string; note: string | null; at: string }[]
  canCancel: boolean; slot: { at: string; bay: string } | null; slots: { at: string; free: boolean }[]; autopilot: boolean
  targetMin: number; createdAt: string
  destination: { lat: number; lng: number }
  riderLocation: { lat: number; lng: number; at: string; minutes: number; km: number; source: 'google' | 'estimate' } | null
}

const DONE = ['DELIVERED', 'INSTALLED', 'CANCELLED', 'REFUNDED']
const PAY: Record<string, string> = { upi: 'UPI', card: 'Card', netbanking: 'Netbanking', cod: 'Cash' }
const PAY_STATUS: Record<string, string> = { PAID: 'paid', COD_PENDING: 'to be collected', COD_COLLECTED: 'collected', REFUNDED: 'refunded', CREATED: 'pending', FAILED: 'failed' }

function headline(o: Order): [string, string] {
  const toGarage = o.delivery === 'garage'
  switch (o.status) {
    case 'PLACED':
      return o.routing === 'CONFIRM'
        ? ['Waiting for the shop to confirm', 'Its stock list says it has your part. It confirms with one tap.']
        : ['Finding another shop', 'The first shop could not supply it. We are asking others near you.']
    case 'NO_SHOP_FOUND':
    case 'HUB_FALLBACK':
      return ['Our garage desk is sourcing your part', 'No shop near you had it. We confirm the delivery time once it is found.']
    case 'SHOP_CONFIRMED':
      return [o.desk ? 'The garage has your part' : 'The shop is packing your part', 'A rider is being assigned.']
    case 'RIDER_ASSIGNED':
      return [`${o.rider ?? 'A rider'} is on the way to collect it`, 'The part number is checked by photo and code at pickup.']
    case 'PICKED_UP':
      return [toGarage ? 'On the way to the garage' : 'On the way to you', `${o.rider ?? 'The rider'} has your part.`]
    case 'DELIVERED':
      return ['Delivered', 'Thank you for ordering with Parts Kart.']
    case 'AT_GARAGE':
      return ['Your part is at the garage', 'Pick a time to have it fitted.']
    case 'SLOT_BOOKED':
      return ['Fitting booked', o.slot ? `${slotLabel(o.slot.at)}, ${o.slot.bay}, ${o.garage.name}.` : '']
    case 'INSTALLED':
      return ['Fitted', 'Your part is on the vehicle.']
    case 'CANCELLED':
      return ['Order cancelled', 'Nothing more will happen on this order.']
    case 'REFUNDED':
      return ['Cancelled and refunded', `${rupees(o.price)} is on its way back to the way you paid.`]
    default:
      return [STATUS_LABEL[o.status] ?? o.status, '']
  }
}

/** The steps still ahead, so the timeline shows where the order is going. */
function ahead(o: Order): string[] {
  const door = ['SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'DELIVERED']
  const garage = ['SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'AT_GARAGE', 'SLOT_BOOKED', 'INSTALLED']
  const path = o.delivery === 'garage' ? garage : door
  if (DONE.includes(o.status)) return []
  const at = path.indexOf(o.status)
  return at === -1 ? path : path.slice(at + 1)
}

function Tracking({ code }: { code: string }) {
  const { refresh } = useCustomer()
  const { data: o, error, reload, skew } = usePoll<Order>(`/orders/${code}`, 1500)
  const now = useNow(skew)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const { busy, error: actionError, run } = useAction()

  if (error && !o) {
    if (error.status === 401) {
      return (
        <div className='k-panel'>
          <Login realm='customer' title={`Sign in to see order ${code}`} lede='Use the number you ordered with.' onDone={async () => { await refresh(); reload() }} />
        </div>
      )
    }
    return (
      <div className='k-stack'>
        <h1 className='k-h1'>We could not find that order</h1>
        <p className='k-lede'>{error.message}</p>
        <Link className='k-btn' href='/orders' style={{ alignSelf: 'flex-start' }}>Your orders</Link>
      </div>
    )
  }
  if (!o) return <Loading label='Loading your order' />

  const [title, sub] = headline(o)
  const active = !DONE.includes(o.status)
  const started = Date.parse(o.events[0]?.at ?? o.createdAt)
  const arrived = o.events.find(e => e.status === 'DELIVERED' || e.status === 'AT_GARAGE')
  const minutes = arrived ? Math.round((Date.parse(arrived.at) - started) / 60_000) : now ? Math.max(0, Math.round((now - started) / 60_000)) : null
  const todo = ahead(o)

  return (
    <div className='k-split'>
      <div className='k-stack'>
        <section className={`k-panel k-stack${active ? ' k-panel--ink' : ''}`} aria-live='polite'>
          <div className='k-row k-row--between'>
            <span className='k-mono'>Order {o.code}</span>
            <span className='k-chip'>{active ? <i className='k-dot k-dot--live' style={{ borderColor: 'currentColor', background: 'currentColor' }} /> : null}{STATUS_LABEL[o.status] ?? o.status}</span>
          </div>
          <div className='k-stack' style={{ gap: 6 }}>
            <h1 className='k-h1'>{title}</h1>
            {sub ? <p className='k-soft'>{sub}</p> : null}
          </div>
          {minutes !== null && !o.desk && !['CANCELLED', 'REFUNDED'].includes(o.status) ? (
            <p className='k-mono k-soft'>
              {arrived ? `Arrived in ${minutes} min` : `${minutes} min so far`} · target {o.targetMin} min
            </p>
          ) : null}
        </section>

        {o.riderLocation ? (
          <section className='k-panel k-stack' aria-label='Where your rider is'>
            <div className='k-row k-row--between'>
              <h2 className='k-h3'>{o.rider ?? 'Your rider'} is about {o.riderLocation.minutes} min away</h2>
              <span className='k-mono k-soft'>{o.riderLocation.source === 'estimate' ? 'estimate' : 'Google Maps'} · {timeOf(o.riderLocation.at)}</span>
            </div>
            <PkMap
              markers={[
                { lat: o.riderLocation.lat, lng: o.riderLocation.lng, label: 'R', title: o.rider ?? 'Rider', tone: 'red' },
                { ...o.destination, label: 'D', title: 'Delivery point', tone: 'blue' }
              ]}
              height={240}
              caption='The rider’s position comes from their phone and updates every few seconds while they share it.'
            />
          </section>
        ) : null}

        {o.status === 'AT_GARAGE' ? (
          <section className='k-panel k-stack'>
            <h2 className='k-h2'>Pick a fitting slot</h2>
            <p className='k-soft k-small'>{o.garage.name}, {o.garage.area}. Bring the vehicle at the time you pick.</p>
            <div className='k-choices k-choices--2'>
              {o.slots.map(s => (
                <button key={s.at} type='button' className='k-choice' disabled={!s.free || Boolean(busy)} style={s.free ? undefined : { opacity: 0.4, cursor: 'not-allowed' }}
                  onClick={() => run('slot', async () => { await api(`/orders/${o.code}/slot`, { slotAt: s.at }); await reload() })}>
                  <b>{slotLabel(s.at)}</b>
                  <small>{s.free ? 'Free' : 'Taken'}</small>
                </button>
              ))}
            </div>
            <ErrorNote>{actionError}</ErrorNote>
          </section>
        ) : null}

        <section className='k-panel'>
          <ol className='k-steps'>
            {o.events.map((e, i) => (
              <li key={i} data-state={i === o.events.length - 1 && active ? 'now' : 'done'}>
                <b>{STATUS_LABEL[e.status] ?? e.status}</b>
                {e.note ? <span>{e.note}</span> : null}
                <time dateTime={e.at}>{timeOf(e.at)}</time>
              </li>
            ))}
            {todo.map(s => (
              <li key={s} data-state='todo'><b>{STATUS_LABEL[s]}</b></li>
            ))}
          </ol>
        </section>

        {o.autopilot && active ? (
          <LocalNote>
            <b>Local build.</b> The autopilot is playing the shop, the rider and the garage, one step every few seconds. To do those steps by hand, turn it off for this order in{' '}
            <Link className='k-link' href='/admin'>Admin</Link>.
          </LocalNote>
        ) : null}

        {o.canCancel ? (
          confirmCancel ? (
            <div className='k-panel k-stack'>
              <p>Cancel order {o.code}? {o.payment.status === 'PAID' ? `${rupees(o.price)} goes back to the way you paid.` : 'Nothing has been charged.'}</p>
              <ErrorNote>{actionError}</ErrorNote>
              <div className='k-row'>
                <Btn busy={busy === 'cancel'} onClick={() => run('cancel', async () => { await api(`/orders/${o.code}/cancel`, {}); setConfirmCancel(false); await reload() })}>Yes, cancel it</Btn>
                <Btn tone='line' onClick={() => setConfirmCancel(false)}>Keep the order</Btn>
              </div>
            </div>
          ) : (
            <button type='button' className='k-link k-small' style={{ alignSelf: 'flex-start' }} onClick={() => setConfirmCancel(true)}>Cancel this order</button>
          )
        ) : null}
      </div>

      <aside className='k-panel k-stack'>
        <PartLine part={o.part} vehicle={o.vehicle} />
        <hr className='k-rule' />
        <dl className='k-dl'>
          <dt>From</dt><dd>{o.from}</dd>
          <dt>{o.delivery === 'garage' ? 'Fit at' : 'Deliver to'}</dt><dd>{o.address}</dd>
          {o.slot ? <><dt>Slot</dt><dd>{slotLabel(o.slot.at)}</dd></> : null}
          <dt>Payment</dt><dd>{PAY[o.payment.method] ?? o.payment.method}, {PAY_STATUS[o.payment.status] ?? o.payment.status}</dd>
          <dt>Total</dt><dd className='k-num'>{rupees(o.price)}</dd>
          <dt>Ordered</dt><dd>{dateTime(o.createdAt)}</dd>
        </dl>
        <Chip tone='soft'>Phone numbers stay hidden both ways</Chip>
      </aside>
    </div>
  )
}

export default function OrderApp() {
  const { code } = useParams<{ code: string }>()
  return (
    <CustomerShell>
      <Tracking code={code} />
    </CustomerShell>
  )
}
