'use client'

/**
 * The rider's side (plan §8, Phase 1): an SMS with pickup details and a link. The link opens this
 * mobile page with the route, the pickup photo, the OTP check and cash collection. No app install.
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { api, readFile, rupees, timeOf, useAction, usePoll } from '@/lib/client/api'
import { Brand, Btn, Chip, ErrorNote, Field, Loading, LocalNote, PartLine, Switch, type PartDto } from '@/components/pk/ui'
import { Login } from '@/components/pk/login'
import { useDemoAccounts } from '@/components/customer/account-apps'
import { PkMap } from '@/components/pk/map'

type Job = {
  token: string; now: string; code: string; status: string; orderStatus: string; rider: string; autopilot: boolean
  part: PartDto; vehicle: string
  pickup: { name: string; area: string; isHub: boolean; lat: number; lng: number; exact: boolean; mapsUrl: string; route: { km: number; minutes: number; source: string } | null }
  drop: { name: string; address: string; toGarage: boolean; lat: number; lng: number; distanceKm: number; minutes: number; routeSource: 'google' | 'estimate'; mapsUrl: string }
  cash: number; hasPhoto: boolean; assignedAt: string; pickedAt: string | null; droppedAt: string | null
}

const JOB_LABEL: Record<string, string> = { ASSIGNED: 'Go to pickup', PICKED_UP: 'Out for drop', DROPPED: 'Done', FAILED: 'Pickup failed', CANCELLED: 'Cancelled' }
const REASONS = ['The part number does not match', 'The shop does not have it', 'The part is damaged', 'The shop is closed']

// ---------- /r/[token] ----------
export function JobApp() {
  const { token } = useParams<{ token: string }>()
  const { data: job, error, reload } = usePoll<Job>(`/job/${token}`, 2000)
  const [otp, setOtp] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [cash, setCash] = useState(false)
  const [failing, setFailing] = useState(false)
  const [reason, setReason] = useState(REASONS[0])
  const { busy, error: actionError, run } = useAction()
  const post = (key: string, path: string, body: unknown) => run(key, async () => { await api(`/job/${token}/${path}`, body); await reload() })

  return (
    <div className='k-app'>
      <header className='k-top'>
        <Brand sub='Rider' href='/rider' />
        {job ? <span className='k-top__nav k-mono'>{job.code}</span> : null}
      </header>
      <main className='k-page k-page--phone k-stack'>
        {error && !job ? (
          <>
            <h1 className='k-h1'>This job link is not valid</h1>
            <p className='k-lede'>{error.message}</p>
          </>
        ) : !job ? (
          <Loading />
        ) : (
          <>
            <div className='k-row k-row--between'>
              <p className='k-soft'>{job.rider}</p>
              <Chip tone={job.status === 'DROPPED' ? 'solid' : 'dash'}>{JOB_LABEL[job.status] ?? job.status}</Chip>
            </div>

            {job.autopilot && ['ASSIGNED', 'PICKED_UP'].includes(job.status) ? (
              <LocalNote>
                <div className='k-stack' style={{ gap: 10 }}>
                  <p><b>Local build.</b> The autopilot is riding this job and will finish it by itself in a few seconds.</p>
                  <Btn size='sm' tone='line' busy={busy === 'manual'} onClick={() => post('manual', 'manual', {})}>Take over and do it by hand</Btn>
                </div>
              </LocalNote>
            ) : null}

            {['ASSIGNED', 'PICKED_UP'].includes(job.status) ? (
              <PkMap
                markers={[
                  { lat: job.pickup.lat, lng: job.pickup.lng, label: job.pickup.isHub ? 'H' : 'S', title: job.pickup.name },
                  { lat: job.drop.lat, lng: job.drop.lng, label: 'D', title: job.drop.toGarage ? 'Parts Kart garage' : 'Drop', tone: 'blue' }
                ]}
                height={220}
                caption={`${job.drop.distanceKm} km, about ${job.drop.minutes} min from pickup to drop${job.drop.routeSource === 'estimate' ? ' (estimate)' : ''}${job.pickup.exact ? '' : '. The shop pin is the locality, not the door'}`}
              />
            ) : null}

            <section className='k-panel k-stack'>
              <h2 className='k-h2'>The part</h2>
              <PartLine part={job.part} vehicle={job.vehicle} />
              <p className='k-panel k-panel--tight k-num' style={{ fontSize: 22, textAlign: 'center', letterSpacing: '0.04em' }}>{job.part.partNumber}</p>
              <p className='k-small k-soft'>Check this number against the box before you take it.</p>
            </section>

            <ErrorNote>{actionError}</ErrorNote>

            <section className='k-panel k-stack' style={job.status === 'ASSIGNED' ? { borderColor: 'var(--k-ink)', borderWidth: 2 } : undefined}>
              <div className='k-row k-row--between'>
                <h2 className='k-h2'>1. Pick up</h2>
                {job.pickedAt ? <Chip tone='solid'>Picked up {timeOf(job.pickedAt)}</Chip> : null}
              </div>
              <div>
                <p style={{ fontWeight: 500 }}>{job.pickup.name}</p>
                <p className='k-soft k-small'>{job.pickup.area}</p>
              </div>
              {job.status === 'ASSIGNED' ? (
                failing ? (
                  <>
                    <Field label='What went wrong?'>
                      <select className='k-select' value={reason} onChange={e => setReason(e.target.value)}>
                        {REASONS.map(r => <option key={r}>{r}</option>)}
                      </select>
                    </Field>
                    <p className='k-small k-soft'>The order moves to another shop and this shop’s score goes down.</p>
                    <div className='k-row'>
                      <Btn busy={busy === 'fail'} onClick={() => post('fail', 'fail', { reason })}>Report it</Btn>
                      <Btn tone='line' onClick={() => setFailing(false)}>Back</Btn>
                    </div>
                  </>
                ) : (
                  <>
                    <a className='k-btn k-btn--line k-btn--full' href={job.pickup.mapsUrl} target='_blank' rel='noreferrer'>Open the route in Google Maps</a>
                    <Field label='Photo of the part number' hint={photo ? 'Photo taken.' : 'Take it at the counter, with the number readable.'}>
                      <input
                        className='k-input' type='file' accept='image/*' capture='environment' style={{ paddingTop: 11 }}
                        onChange={async e => { const f = e.target.files?.[0]; setPhoto(f ? await readFile(f) : null) }}
                      />
                    </Field>
                    <Field label='Pickup code' hint={job.pickup.isHub ? 'The garage desk has it.' : 'The shop sees it in its app and reads it to you.'}>
                      <input className='k-input k-code' inputMode='numeric' maxLength={4} value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} />
                    </Field>
                    <Btn full busy={busy === 'pickup'} disabled={otp.length !== 4 || !photo} onClick={() => post('pickup', 'pickup', { otp, photo })}>Confirm pickup</Btn>
                    <button type='button' className='k-link k-small' style={{ alignSelf: 'flex-start' }} onClick={() => setFailing(true)}>Wrong part, or the shop does not have it</button>
                  </>
                )
              ) : null}
            </section>

            <section className='k-panel k-stack' style={job.status === 'PICKED_UP' ? { borderColor: 'var(--k-ink)', borderWidth: 2 } : undefined}>
              <div className='k-row k-row--between'>
                <h2 className='k-h2'>2. {job.drop.toGarage ? 'Drop at the garage' : 'Deliver'}</h2>
                {job.droppedAt ? <Chip tone='solid'>Done {timeOf(job.droppedAt)}</Chip> : <span className='k-mono k-soft'>{job.drop.distanceKm} km · {job.drop.minutes} min{job.drop.routeSource === 'estimate' ? ' est.' : ''}</span>}
              </div>
              <div>
                <p style={{ fontWeight: 500 }}>{job.drop.name}</p>
                <p className='k-soft k-small'>{job.drop.address}</p>
              </div>
              {job.status === 'PICKED_UP' ? (
                <>
                  <a className='k-btn k-btn--line k-btn--full' href={job.drop.mapsUrl} target='_blank' rel='noreferrer'>Open the route in Google Maps</a>
                  {job.cash ? (
                    <button type='button' role='checkbox' aria-checked={cash} className='k-choice' onClick={() => setCash(!cash)}>
                      <b>{cash ? 'Collected' : 'Collect'} {rupees(job.cash)} in cash</b>
                      <small>Cash on delivery. Tap once you have the money.</small>
                    </button>
                  ) : (
                    <p className='k-small k-soft'>{job.drop.toGarage ? 'Hand it to the garage desk. Nothing to collect.' : 'Already paid online. Nothing to collect.'}</p>
                  )}
                  <Btn full busy={busy === 'drop'} disabled={Boolean(job.cash) && !cash} onClick={() => post('drop', 'drop', { cash })}>
                    {job.drop.toGarage ? 'Handed over at the garage' : 'Mark delivered'}
                  </Btn>
                </>
              ) : null}
            </section>

            {job.status === 'FAILED' ? <div className='k-empty'>You reported a problem at pickup. This job is closed; the order has moved to another shop.</div> : null}
            {job.status === 'CANCELLED' ? <div className='k-empty'>This job was cancelled or moved to another rider.</div> : null}
          </>
        )}
      </main>
    </div>
  )
}

// ---------- /rider ----------
/**
 * While on duty and this page is open, the browser reports the rider's position every few seconds.
 * Customers see it only for their own order while it is on the way; shops never see it.
 */
function useShareLocation(onDuty: boolean) {
  const [state, setState] = useState<'asking' | 'on' | 'denied' | 'unavailable'>('asking')
  const [wanted, setWantedRaw] = useState(false)
  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator
  useEffect(() => {
    if (!onDuty || !wanted || !supported) return
    let last = 0
    const id = navigator.geolocation.watchPosition(
      p => {
        setState('on')
        if (Date.now() - last < 10_000) return
        last = Date.now()
        api('/rider/location', { lat: p.coords.latitude, lng: p.coords.longitude }).catch(() => {})
      },
      e => setState(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 }
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [onDuty, wanted, supported])
  const setWanted = (v: boolean) => {
    setState('asking')
    setWantedRaw(v)
  }
  const shown: 'off' | 'asking' | 'on' | 'denied' | 'unavailable' = !onDuty || !wanted ? 'off' : supported ? state : 'unavailable'
  return { state: shown, wanted, setWanted }
}

type RiderProfile = { name: string; email: string | null; phone: string; rider: { vehicleNumber: string | null; onDuty: boolean; delivered: number } }

function RiderProfilePanel({ onSignOut }: { onSignOut: () => void }) {
  const { data: p, reload } = usePoll<RiderProfile>('/profile?realm=rider', 60000)
  const { busy, error, run } = useAction()
  const [form, setForm] = useState<{ name: string; email: string; vehicleNumber: string } | null>(null)
  if (!p) return null
  const f = form ?? { name: p.name, email: p.email ?? '', vehicleNumber: p.rider.vehicleNumber ?? '' }
  return (
    <form className='k-panel k-stack' onSubmit={e => { e.preventDefault(); run('save', async () => { await api('/profile?realm=rider', f); setForm(null); await reload() }) }}>
      <h2 className='k-h3'>Your profile</h2>
      <p className='k-small k-soft'>+91 {p.phone} · {p.rider.delivered} delivered</p>
      <Field label='Name'><input className='k-input' value={f.name} onChange={e => setForm({ ...f, name: e.target.value })} /></Field>
      <Field label='Vehicle number'><input className='k-input' value={f.vehicleNumber} onChange={e => setForm({ ...f, vehicleNumber: e.target.value })} placeholder='KA06 AB 1234' /></Field>
      <Field label='Email' hint='Optional.'><input className='k-input' type='email' value={f.email} onChange={e => setForm({ ...f, email: e.target.value })} /></Field>
      <ErrorNote>{error}</ErrorNote>
      <div className='k-row'>
        <Btn type='submit' busy={busy === 'save'} disabled={!form}>Save</Btn>
        <Btn type='button' tone='ghost' onClick={onSignOut}>Sign out</Btn>
      </div>
    </form>
  )
}

const LOCATION_TEXT: Record<string, string> = {
  off: 'Not sharing your location.',
  asking: 'Waiting for the browser to allow location…',
  on: 'Sharing your location while you are on duty.',
  denied: 'Location is blocked for this site. Allow it in the browser settings to share it.',
  unavailable: 'Your location is not available right now (GPS off or no signal).'
}

function Jobs({ onSignOut }: { onSignOut: () => void }) {
  const { data, error, reload } = usePoll<{ rider: string; onDuty: boolean; active: boolean; jobs: Job[] }>('/rider/jobs', 3000, { background: true })
  const { busy, error: dutyError, run } = useAction()
  const share = useShareLocation(Boolean(data?.onDuty))
  if (error && !data) return <><ErrorNote>{error.message}</ErrorNote><Btn tone='line' onClick={onSignOut}>Sign out</Btn></>
  if (!data) return <Loading />
  const open = data.jobs.filter(j => ['ASSIGNED', 'PICKED_UP'].includes(j.status))
  const rest = data.jobs.filter(j => !['ASSIGNED', 'PICKED_UP'].includes(j.status))
  const row = (j: Job) => (
    <li key={j.token}>
      <Link href={`/r/${j.token}`} className='k-row k-row--between' style={{ textDecoration: 'none', flexWrap: 'nowrap' }}>
        <div className='k-grow'>
          <p className='k-part__name'>{j.pickup.name} to {j.drop.toGarage ? 'the garage' : j.drop.name}</p>
          <p className='k-part__meta'><span className='k-mono'>{j.code}</span> · {j.part.title} · {timeOf(j.assignedAt)}</p>
        </div>
        <Chip tone={j.status === 'DROPPED' ? 'soft' : 'solid'}>{JOB_LABEL[j.status] ?? j.status}</Chip>
      </Link>
    </li>
  )
  return (
    <div className='k-stack k-stack--lg'>
      <div className='k-row k-row--between'>
        <h1 className='k-h1'>{data.rider}</h1>
        <Switch on={data.onDuty} label={data.onDuty ? 'On duty' : 'Off duty'} onChange={v => run('duty', async () => { await api('/rider/duty', { on: v }); await reload() })} />
      </div>
      <ErrorNote>{dutyError}</ErrorNote>
      {!data.active ? <div className='k-empty'>Operations has switched your account off, so no jobs will come. Talk to the Parts Kart team.</div> : null}
      {data.onDuty ? (
        <div className='k-panel k-panel--tight k-stack' style={{ gap: 8 }}>
          <Switch on={share.wanted} onChange={share.setWanted} label='Share my location' />
          <p className='k-small k-soft'>{LOCATION_TEXT[share.state]} The customer sees where you are only for their own order, while you are bringing it. Shops never see it.</p>
        </div>
      ) : <p className='k-small k-soft'>Go on duty to get new jobs. {busy === 'duty' ? 'Saving…' : ''}</p>}
      {open.length ? (
        <section className='k-panel'><ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>{open.map(row)}</ul></section>
      ) : (
        <div className='k-empty'>No open jobs. A new pickup arrives as a phone notification and an SMS with a link, and shows up here.</div>
      )}
      {rest.length ? (
        <section className='k-stack'>
          <h2 className='k-h3'>Earlier</h2>
          <div className='k-panel'><ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>{rest.map(row)}</ul></div>
        </section>
      ) : null}
      <RiderProfilePanel onSignOut={onSignOut} />
    </div>
  )
}

export function RiderApp() {
  const [state, setState] = useState<'loading' | 'in' | 'out'>('loading')
  const demo = useDemoAccounts('riders')
  useEffect(() => {
    api<{ user: unknown }>('/auth/me?realm=rider').then(o => setState(o.user ? 'in' : 'out')).catch(() => setState('out'))
  }, [])
  const signOut = async () => {
    await api('/auth/logout', { realm: 'rider' }).catch(() => {})
    setState('out')
  }
  return (
    <div className='k-app'>
      <header className='k-top'><Brand sub='Rider' href='/rider' /></header>
      <main className='k-page k-page--phone'>
        {state === 'loading' ? <Loading /> : state === 'out' ? (
          <Login realm='rider' title='Rider' lede='Your pickups and drops. Each job also comes as an SMS with a link.' suggestions={demo} onDone={() => setState('in')} />
        ) : (
          <Jobs onSignOut={signOut} />
        )}
      </main>
    </div>
  )
}
