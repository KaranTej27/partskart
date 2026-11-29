'use client'

/**
 * "Checking shops near you", the offer, and checkout (plan §3.3 to §3.5).
 * The page follows one request: while shops are being pinged it shows the wave and its countdown;
 * when a source is found it shows the offer with its hold, and takes delivery choice and payment.
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { api, clock, rupees, useAction, useNow, usePoll } from '@/lib/client/api'
import { Btn, Chip, Countdown, ErrorNote, Field, Loading, LocalNote, PartLine, type PartDto } from '@/components/pk/ui'
import { Login } from '@/components/pk/login'
import { AddressSearch, PkMap } from '@/components/pk/map'
import { CustomerShell, useCustomer } from './shell'

type Shop = { slot: number; wave: number; status: string; distanceKm: number; winner: boolean }
type Offer = { from: string; hub: boolean; distanceKm: number | null; label: string; price: number; mrp: number; etaMin: number | null; afterNoShop: boolean }
type State = {
  id: string; now: string; status: string; source: string | null; wave: number; maxWaves: number; waveSize: number
  waveEndsAt: string | null; waveWindowS: number; holdUntil: string | null; holdMinutes: number; autopilot: boolean
  part: PartDto; vehicle: string; vehicleId: number | null; year: number | null; fuel: string | null; pincode: string; area: string
  shops: Shop[]; offer: Offer | null; orderCode: string | null
}

const SLOT_WORD: Record<string, string> = { PENDING: 'Asked', YES: 'Yes', NO: 'No', EXPIRED: 'No answer' }

function Checking({ s, now }: { s: State; now: number }) {
  const wave = s.shops.filter(x => x.wave === s.wave)
  const earlier = s.shops.filter(x => x.wave < s.wave)
  return (
    <section className='k-panel k-panel--ink k-stack' aria-live='polite'>
      <div className='k-row k-row--between k-row--top'>
        <div className='k-stack' style={{ gap: 6 }}>
          <h1 className='k-h1'>Checking shops near you</h1>
          <p className='k-soft'>
            We asked the {wave.length === 1 ? 'nearest shop' : `${wave.length} nearest shops`} that deal in {s.part.brand}. The first Yes holds the part for you.
          </p>
        </div>
        <span className='k-chip'>Wave {s.wave} of {s.maxWaves}</span>
      </div>
      <Countdown until={s.waveEndsAt} now={now} totalMs={s.waveWindowS * 1000} />
      <div className='k-slots' style={{ gridTemplateColumns: `repeat(${Math.min(5, Math.max(wave.length, 1))}, minmax(0, 1fr))` }}>
        {wave.map(x => (
          <div key={x.slot} className={`k-slot${x.status === 'YES' ? ' k-slot--yes' : x.status === 'NO' ? ' k-slot--no' : x.status === 'EXPIRED' ? ' k-slot--none' : ''}`}>
            <b>{x.distanceKm} km</b>
            <span>{x.status === 'PENDING' ? <span className='k-row' style={{ gap: 6, justifyContent: 'center' }}><i className='k-dot k-dot--live' style={{ borderColor: 'currentColor', background: 'currentColor' }} />Asked</span> : SLOT_WORD[x.status]}</span>
          </div>
        ))}
      </div>
      {earlier.length ? <p className='k-small k-soft'>Wave 1: {earlier.filter(x => x.status === 'NO').length} said No, {earlier.filter(x => x.status === 'EXPIRED').length} did not answer.</p> : null}
      <p className='k-small k-soft'>
        If nobody says Yes in this window we ask the next shops{s.wave >= s.maxWaves ? ', then' : '. After that,'} our own garage steps in.
      </p>
    </section>
  )
}

const HEAD: Record<string, [string, string]> = {
  HELD: ['A shop near you has it.', 'It said Yes to this exact part and is holding it for you.'],
  IN_STOCK: ['In stock near you.', 'It is on the shop’s stock list. The shop confirms with one tap right after you order.'],
  LIKELY: ['Likely available near you.', 'This shop’s stock list is a few days old. It confirms right after you order. If it has sold out, we move your order to another shop.'],
  DESK: ['No shop near you has it right now.', 'Our flagship garage’s desk can source it by hand. We confirm the delivery time once the part is found.']
}

type SavedAddress = { id: number; label: string; line: string; pincode: string; lat: number | null; lng: number | null; isDefault: boolean }

function Checkout({ s, now, onPlaced }: { s: State; now: number; onPlaced: (code: string) => void }) {
  const { me, ready, refresh } = useCustomer()
  const offer = s.offer!
  const [delivery, setDelivery] = useState<'door' | 'garage'>('door')
  const [payment, setPayment] = useState<'upi' | 'card' | 'netbanking' | 'cod'>('upi')
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [addressId, setAddressId] = useState<number | null>(null)
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null)
  const [saved, setSaved] = useState<SavedAddress[]>([])
  useEffect(() => {
    if (!me) return
    api<{ addresses: SavedAddress[] }>('/profile?realm=customer')
      .then(p => {
        const here = p.addresses.filter(a => a.pincode === s.pincode)
        setSaved(here)
        const first = here.find(a => a.isDefault) ?? here[0]
        if (first) {
          setAddressId(first.id)
          setAddress(first.line)
        }
      })
      .catch(() => setSaved([]))
  }, [me, s.pincode])
  const [sheet, setSheet] = useState<{ id: number; amount: number; ref: string } | null>(null)
  const { busy, error, run } = useAction()
  const left = s.holdUntil && now ? Date.parse(s.holdUntil) - now : 1
  const expired = left <= 0
  const fullName = name || me?.name || ''

  const place = (paymentId?: number) =>
    run('place', async () => {
      const out = await api<{ code: string }>('/orders', { requestId: s.id, delivery, payment, paymentId, name: fullName, address, addressId: addressId ?? undefined, ...(point && !addressId ? point : {}) })
      onPlaced(out.code)
    })

  const pay = () => {
    if (payment === 'cod') return place()
    return run('pay', async () => setSheet(await api<{ id: number; amount: number; ref: string }>('/payments', { requestId: s.id, method: payment })))
  }

  const finishPayment = (outcome: 'success' | 'failure') =>
    run(outcome, async () => {
      const id = sheet!.id
      await api(`/payments/${id}/complete`, { outcome })
      setSheet(null)
      if (outcome === 'failure') throw new Error('The payment failed. Nothing was charged. Try again or pick another way to pay.')
      await place(id)
    })

  const [title, body] = offer.hub && offer.label === 'IN_STOCK' ? ['In stock at our garage.', 'The Parts Kart flagship garage has this part on its shelf.'] : (HEAD[offer.label] ?? HEAD.IN_STOCK)

  return (
    <div className='k-split'>
      <div className='k-stack'>
        <section className='k-panel k-panel--ink k-stack'>
          <div className='k-stack' style={{ gap: 6 }}>
            <h1 className='k-h1'>{title}</h1>
            <p className='k-soft'>{body}</p>
          </div>
          <dl className='k-dl'>
            <dt>From</dt>
            <dd>{offer.from}{offer.distanceKm !== null && !offer.hub ? `, ${offer.distanceKm} km away` : ''}</dd>
            <dt>Price</dt>
            <dd>
              <span className='k-num'>{rupees(offer.price)}</span>{' '}
              {offer.mrp > offer.price ? <span className='k-num k-strike k-small'>MRP {rupees(offer.mrp)}</span> : null}
            </dd>
            <dt>Delivery</dt>
            <dd>{offer.etaMin ? `About ${offer.etaMin} minutes, our target` : 'Time confirmed once the part is found'}</dd>
            <dt>{offer.label === 'HELD' ? 'Held for you for' : 'Offer open for'}</dt>
            <dd className='k-num'>{now ? clock(left) : '-:--'}</dd>
          </dl>
        </section>

        {expired ? null : !ready ? (
          <Loading />
        ) : !me ? (
          <section className='k-panel'>
            <Login realm='customer' title='Sign in to order' lede='Your number is how the rider and our team reach you. The shop never sees it.' onDone={refresh} />
          </section>
        ) : (
          <section className='k-panel k-stack'>
            <h2 className='k-h2'>How do you want it?</h2>
            <div className='k-choices k-choices--2 k-choices--stack' role='radiogroup' aria-label='Delivery'>
              <button type='button' role='radio' aria-checked={delivery === 'door'} className='k-choice' onClick={() => setDelivery('door')}>
                <b>Deliver to me</b>
                <small>A rider brings it to your door or your workshop.</small>
              </button>
              <button type='button' role='radio' aria-checked={delivery === 'garage'} className='k-choice' onClick={() => setDelivery('garage')}>
                <b>Deliver and fit at the garage</b>
                <small>The rider takes it to the Parts Kart garage. You pick a fitting slot.</small>
              </button>
            </div>
            {me.name ? null : (
              <Field label='Your name'>
                <input className='k-input' autoComplete='name' value={name} onChange={e => setName(e.target.value)} />
              </Field>
            )}
            {delivery === 'door' ? (
              <div className='k-stack' style={{ gap: 10 }}>
                {saved.length ? (
                  <div className='k-choices' role='radiogroup' aria-label='Saved addresses'>
                    {saved.map(a => (
                      <button key={a.id} type='button' role='radio' aria-checked={addressId === a.id} className='k-choice' onClick={() => { setAddressId(a.id); setAddress(a.line); setPoint(null) }}>
                        <b>{a.label}</b>
                        <small>{a.line}</small>
                      </button>
                    ))}
                    <button type='button' role='radio' aria-checked={addressId === null} className='k-choice' onClick={() => { setAddressId(null); setAddress('') }}>
                      <b>Another address</b>
                      <small>Type it below</small>
                    </button>
                  </div>
                ) : null}
                {addressId === null ? (
                  <>
                    <AddressSearch
                      placeholder={`Search your address in ${s.area}`}
                      onPlace={p => {
                        if (p.pincode && p.pincode !== s.pincode) {
                          setPoint(null)
                          setAddress('')
                          return alert(`That address is in ${p.pincode}. This part was checked for ${s.pincode}; start a new search for the other pin code.`)
                        }
                        setAddress(p.formatted ?? '')
                        setPoint({ lat: p.lat, lng: p.lng })
                      }}
                    />
                    <Field label='Delivery address' hint={`In ${s.area}, pin code ${s.pincode}. Change the pin code by starting a new search.`}>
                      <textarea className='k-textarea' autoComplete='street-address' placeholder='Flat or shop number, street, landmark' value={address} onChange={e => setAddress(e.target.value)} />
                    </Field>
                    {point ? <PkMap markers={[{ ...point, label: 'D', title: 'Delivery point', tone: 'blue' }]} height={180} onPick={setPoint} caption='The rider comes here. Click the map to move the pin.' /> : null}
                  </>
                ) : null}
              </div>
            ) : null}

            <h2 className='k-h2' style={{ marginTop: 8 }}>How do you want to pay?</h2>
            <div className='k-choices k-choices--4' role='radiogroup' aria-label='Payment'>
              {([['upi', 'UPI'], ['card', 'Card'], ['netbanking', 'Netbanking'], ['cod', delivery === 'garage' ? 'Pay at garage' : 'Cash on delivery']] as const).map(([key, label]) => (
                <button key={key} type='button' role='radio' aria-checked={payment === key} className='k-choice' onClick={() => setPayment(key)}>
                  <b>{label}</b>
                </button>
              ))}
            </div>
            <ErrorNote>{error}</ErrorNote>
            <Btn busy={busy === 'pay' || busy === 'place'} disabled={!fullName || (delivery === 'door' && address.trim().length < 6)} onClick={pay}>
              {payment === 'cod' ? `Place order, pay ${rupees(offer.price)} ${delivery === 'garage' ? 'at the garage' : 'in cash'}` : `Pay ${rupees(offer.price)}`}
            </Btn>
            <p className='k-small k-soft'>One catalog price, whichever shop supplies it. Payment goes through Parts Kart.</p>
          </section>
        )}
      </div>

      <aside className='k-panel k-stack'>
        <PartLine part={s.part} vehicle={s.vehicle} />
        <hr className='k-rule' />
        <dl className='k-dl'>
          <dt>Deliver to</dt>
          <dd>{s.area}, {s.pincode}</dd>
          <dt>Total</dt>
          <dd className='k-num'>{rupees(offer.price)}</dd>
        </dl>
      </aside>

      {sheet ? (
        <div className='k-scrim' role='dialog' aria-modal='true' aria-label='Payment'>
          <div className='k-sheet'>
            <div className='k-row k-row--between'>
              <h2 className='k-h2'>Pay {rupees(sheet.amount)}</h2>
              <Chip tone='dash'>Stand-in</Chip>
            </div>
            <LocalNote>
              <b>Local build.</b> Razorpay is not connected, so no money moves. This window stands where its checkout would open. Choose how the payment ends.
            </LocalNote>
            <dl className='k-dl'>
              <dt>Method</dt><dd>{payment === 'upi' ? 'UPI' : payment === 'card' ? 'Card' : 'Netbanking'}</dd>
              <dt>Reference</dt><dd className='k-mono'>{sheet.ref}</dd>
            </dl>
            <ErrorNote>{error}</ErrorNote>
            <Btn busy={busy === 'success' || busy === 'place'} onClick={() => finishPayment('success')}>Payment succeeds</Btn>
            <Btn tone='line' busy={busy === 'failure'} onClick={() => finishPayment('failure')}>Payment fails</Btn>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Check() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { data: s, error, skew } = usePoll<State>(id ? `/requests/${id}` : null, 1000)
  const now = useNow(skew)
  const { busy, error: actionError, run } = useAction()

  if (error && !s) {
    return (
      <div className='k-stack'>
        <h1 className='k-h1'>We could not find that request</h1>
        <p className='k-lede'>{error.message}</p>
        <Link className='k-btn' href='/search' style={{ alignSelf: 'flex-start' }}>Back to search</Link>
      </div>
    )
  }
  if (!s) return <Loading label='Checking' />

  const again = () =>
    run('again', async () => {
      const out = await api<{ id: string }>('/requests', { partId: s.part.id, vehicleId: s.vehicleId, year: s.year, fuel: s.fuel, pincode: s.pincode })
      router.replace(`/check/${out.id}`)
    })

  const holdGone = s.status === 'RELEASED' || (s.status === 'OFFERED' && now > 0 && s.holdUntil !== null && Date.parse(s.holdUntil) <= now)

  if (s.status === 'ORDERED' && s.orderCode) {
    return (
      <div className='k-stack'>
        <h1 className='k-h1'>This part is ordered</h1>
        <Link className='k-btn' href={`/order/${s.orderCode}`} style={{ alignSelf: 'flex-start' }}>Track order {s.orderCode}</Link>
      </div>
    )
  }

  if (holdGone) {
    return (
      <div className='k-stack'>
        <h1 className='k-h1'>The hold ran out</h1>
        <p className='k-lede'>A part is held for {s.holdMinutes} minutes. The shop has been told it is free to sell. Check again and we will ask afresh.</p>
        <div className='k-panel'><PartLine part={s.part} vehicle={s.vehicle} /></div>
        <ErrorNote>{actionError}</ErrorNote>
        <div className='k-row'>
          <Btn busy={busy === 'again'} onClick={again}>Check again</Btn>
          <Link className='k-btn k-btn--line' href='/search'>Back to search</Link>
        </div>
      </div>
    )
  }

  if (s.status === 'PINGING') {
    return (
      <div className='k-split'>
        <div className='k-stack'>
          <Checking s={s} now={now} />
          {s.autopilot ? (
            <LocalNote>
              <b>Local build.</b> Shops are on autopilot and answer by themselves in a few seconds. To answer as a shop yourself, open the{' '}
              <Link className='k-link' href='/demo'>demo guide</Link>.
            </LocalNote>
          ) : null}
        </div>
        <aside className='k-panel k-stack'>
          <PartLine part={s.part} vehicle={s.vehicle} />
          <hr className='k-rule' />
          <dl className='k-dl'>
            <dt>Deliver to</dt><dd>{s.area}, {s.pincode}</dd>
            <dt>Price</dt><dd className='k-num'>{rupees(s.part.price)}</dd>
          </dl>
        </aside>
      </div>
    )
  }

  return <Checkout s={s} now={now} onPlaced={code => router.push(`/order/${code}`)} />
}

export default function CheckApp() {
  return (
    <CustomerShell>
      <Check />
    </CustomerShell>
  )
}
