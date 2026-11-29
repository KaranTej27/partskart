'use client'

/**
 * Admin screens added with the Python backend: team sign-in, riders, the live map, the team list and
 * the signed-in person's own account.
 */

import { useState, type FormEvent } from 'react'
import { api, dateTime, timeOf, useAction, usePoll } from '@/lib/client/api'
import { Btn, Chip, ErrorNote, Field, Loading, LocalNote, Switch } from '@/components/pk/ui'
import { PkMap, useSiteConfig, type Marker } from '@/components/pk/map'
import { Section } from './section'

export type TeamMe = { name: string; role: 'admin' | 'garage'; email: string; permissions: string[] }

// ---------- sign in ----------
type DemoTeam = { name: string; role: string; email: string }

export function AdminLogin({ onDone, demo }: { onDone: () => void; demo: DemoTeam[] }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run('login', async () => {
      await api('/auth/admin/login', { email, password })
      onDone()
    })
  }
  return (
    <form className='k-stack' onSubmit={submit} noValidate>
      <div className='k-stack' style={{ gap: 8 }}>
        <h1 className='k-h1'>Parts Kart team</h1>
        <p className='k-lede'>Operations and the flagship garage. Sign in with your work email.</p>
      </div>
      <Field label='Work email'>
        <input className='k-input' type='email' autoComplete='username' value={email} onChange={e => setEmail(e.target.value)} required />
      </Field>
      <Field label='Password'>
        <input className='k-input' type='password' autoComplete='current-password' value={password} onChange={e => setPassword(e.target.value)} required />
      </Field>
      <ErrorNote>{error}</ErrorNote>
      <Btn type='submit' full busy={busy === 'login'}>Sign in</Btn>
      <p className='k-small k-soft'>Five wrong passwords lock the sign-in for 15 minutes. Forgot it? An admin can reset it from Team, or run <span className='k-mono'>python -m app.cli set-password</span> on the server.</p>
      {demo.length ? (
        <LocalNote>
          <b>Local build.</b> Demo team accounts:{' '}
          {demo.map((d, i) => (
            <span key={d.email}>
              {i ? ', ' : ''}
              <button type='button' className='k-link' onClick={() => setEmail(d.email)}>{d.email}</button> ({d.role})
            </span>
          ))}
          . The password is <span className='k-mono'>PK_SEED_ADMIN_PASSWORD</span> in <span className='k-mono'>apps/api/.env</span>.
        </LocalNote>
      ) : null}
    </form>
  )
}

// ---------- riders ----------
type RiderRow = {
  id: number; name: string; phone: string; vehicleNumber: string | null; active: boolean; onDuty: boolean; jobs: number; delivered: number
  location: { lat: number; lng: number; at: string } | null
}

export function Riders() {
  const { data, reload } = usePoll<{ riders: RiderRow[] }>('/admin/riders', 5000)
  const { busy, error, run } = useAction()
  const [form, setForm] = useState({ name: '', phone: '', vehicleNumber: '' })
  if (!data) return <Loading />
  const add = (e: FormEvent) => {
    e.preventDefault()
    run('add', async () => {
      await api('/admin/riders', form)
      setForm({ name: '', phone: '', vehicleNumber: '' })
      await reload()
    })
  }
  return (
    <Section title='Riders' lede='Who delivers, who is on duty and where they are. A rider goes on duty in the rider app; you switch a rider off here when they stop working with us.'>
      <ErrorNote>{error}</ErrorNote>
      <div className='k-panel'>
        <div className='k-tablewrap'>
          <table className='k-table'>
            <thead><tr><th>Rider</th><th>Vehicle</th><th>Duty</th><th className='k-r'>Jobs now</th><th className='k-r'>Delivered</th><th>Location</th><th>Account</th></tr></thead>
            <tbody>
              {data.riders.map(r => (
                <tr key={r.id}>
                  <td><b style={{ fontWeight: 500 }}>{r.name}</b><br /><span className='k-mono k-soft'>{r.phone}</span></td>
                  <td className='k-mono'>{r.vehicleNumber ?? '—'}</td>
                  <td><Chip tone={r.onDuty ? 'solid' : 'soft'}>{r.onDuty ? 'On duty' : 'Off duty'}</Chip></td>
                  <td className='k-r k-num'>{r.jobs}</td>
                  <td className='k-r k-num'>{r.delivered}</td>
                  <td className='k-small'>{r.location ? `Shared ${timeOf(r.location.at)}` : <span className='k-soft'>Not shared</span>}</td>
                  <td><Switch on={r.active} label={r.active ? 'Active' : 'Off'} onChange={v => run(`r-${r.id}`, async () => { await api(`/admin/riders/${r.id}`, { active: v }); await reload() })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <form className='k-panel k-stack' onSubmit={add} style={{ maxWidth: 520 }}>
        <h2 className='k-h3'>Add a rider</h2>
        <Field label='Name'><input className='k-input' value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label='Mobile number' hint='The rider signs in to the rider app with this number.'><input className='k-input k-num' inputMode='numeric' value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
        <Field label='Vehicle number'><input className='k-input' value={form.vehicleNumber} onChange={e => setForm({ ...form, vehicleNumber: e.target.value })} placeholder='KA06 AB 1234' /></Field>
        <Btn type='submit' busy={busy === 'add'}>Add rider</Btn>
      </form>
    </Section>
  )
}

// ---------- map ----------
type MapData = {
  center: { lat: number; lng: number } | null
  zones: { id: number; name: string; lat: number; lng: number; radius_km: number }[]
  shops: { id: number; name: string; area: string; lat: number; lng: number; type: 'A' | 'B' | 'HUB'; status: string; open: boolean; exact: boolean; demo: boolean }[]
  riders: { id: number; name: string; lat: number; lng: number; at: string; onDuty: boolean }[]
}

export function MapView() {
  const { data } = usePoll<MapData>('/admin/map', 8000)
  const [show, setShow] = useState({ a: true, b: true, riders: true })
  if (!data) return <Loading />
  const markers: Marker[] = [
    ...data.shops
      .filter(s => s.type === 'HUB' || (s.type === 'A' ? show.a : show.b))
      .map(s => ({ lat: s.lat, lng: s.lng, label: s.type === 'HUB' ? 'H' : s.type, title: `${s.name}, ${s.area}`, tone: s.type === 'HUB' ? ('grey' as const) : s.type === 'A' ? ('blue' as const) : ('ink' as const) })),
    ...(show.riders ? data.riders.map(r => ({ lat: r.lat, lng: r.lng, label: 'R', title: `${r.name}, ${timeOf(r.at)}`, tone: 'red' as const })) : [])
  ]
  return (
    <Section title='Map' lede='Shops by type, the garage, and riders who are sharing their location. Circles are the delivery zones: we ask shops within a zone’s radius of the customer.'>
      <div className='k-row' style={{ gap: 16 }}>
        <Switch on={show.a} onChange={v => setShow({ ...show, a: v })} label='Type A shops (stock list)' />
        <Switch on={show.b} onChange={v => setShow({ ...show, b: v })} label='Type B shops (pings)' />
        <Switch on={show.riders} onChange={v => setShow({ ...show, riders: v })} label={`Riders (${data.riders.length} sharing)`} />
      </div>
      <PkMap markers={markers} circles={data.zones.map(z => ({ lat: z.lat, lng: z.lng, radiusKm: z.radius_km }))} height={480} caption='A, B: shops · H: Parts Kart garage · R: rider' />
      <p className='k-small k-soft'>Seeded shops are placed at their locality, not their exact door, until the shop sets its own pin in the Partner app. Rider positions older than three minutes are not shown.</p>
    </Section>
  )
}

// ---------- team ----------
type Member = { id: number; name: string; email: string; role: 'admin' | 'garage'; active: boolean; createdAt: string }

export function Team({ me }: { me: TeamMe }) {
  const { data, reload } = usePoll<{ team: Member[] }>('/admin/team', 10000)
  const { busy, error, run } = useAction()
  const [form, setForm] = useState({ name: '', email: '', role: 'garage', password: '' })
  if (!data) return <Loading />
  const add = (e: FormEvent) => {
    e.preventDefault()
    run('add', async () => {
      await api('/admin/team', form)
      setForm({ name: '', email: '', role: 'garage', password: '' })
      await reload()
    })
  }
  return (
    <Section title='Team' lede='Who can open this dashboard. Admins can do everything. Garage staff see orders, live pings, the garage, part requests and garage stock, and cannot change settings, shops, the catalog or payouts.'>
      <ErrorNote>{error}</ErrorNote>
      <div className='k-panel'>
        <div className='k-tablewrap'>
          <table className='k-table'>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Since</th><th>Account</th></tr></thead>
            <tbody>
              {data.team.map(m => (
                <tr key={m.id}>
                  <td>{m.name}{m.email === me.email ? <span className='k-soft'> (you)</span> : null}</td>
                  <td className='k-mono'>{m.email}</td>
                  <td>
                    <select className='k-select k-select--sm' style={{ width: 'auto' }} value={m.role} disabled={m.email === me.email} onChange={e => run(`role-${m.id}`, async () => { await api(`/admin/team/${m.id}`, { role: e.target.value }); await reload() })} aria-label={`Role for ${m.name}`}>
                      <option value='admin'>Admin</option>
                      <option value='garage'>Garage staff</option>
                    </select>
                  </td>
                  <td className='k-small'>{dateTime(m.createdAt)}</td>
                  <td><Switch on={m.active} disabled={m.email === me.email} label={m.active ? 'Active' : 'Off'} onChange={v => run(`a-${m.id}`, async () => { await api(`/admin/team/${m.id}`, { active: v }); await reload() })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <form className='k-panel k-stack' onSubmit={add} style={{ maxWidth: 520 }}>
        <h2 className='k-h3'>Add a team member</h2>
        <Field label='Name'><input className='k-input' value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label='Work email'><input className='k-input' type='email' value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label='Role'>
          <select className='k-select' value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
            <option value='garage'>Garage staff</option>
            <option value='admin'>Admin</option>
          </select>
        </Field>
        <Field label='First password' hint='At least 10 characters, letters and numbers. Share it in person; they change it under My account.'>
          <input className='k-input' type='password' autoComplete='new-password' value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Btn type='submit' busy={busy === 'add'}>Add team member</Btn>
      </form>
    </Section>
  )
}

// ---------- my account ----------
const PERMISSION_LABEL: Record<string, string> = {
  orders: 'Order board', pings: 'Live pings', garage: 'Garage', desk: 'Part requests', hub: 'Garage stock', shops: 'Shops', riders: 'Riders',
  catalog: 'Parts catalog', matches: 'Stock list review', zones: 'Delivery areas', payouts: 'Shop payouts', reports: 'Reports', outbox: 'Messages sent',
  settings: 'Settings', team: 'Team'
}

export function Account({ me, onChanged }: { me: TeamMe; onChanged: () => void }) {
  const { busy, error, run } = useAction()
  const [name, setName] = useState(me.name)
  const [email, setEmail] = useState(me.email)
  const [pw, setPw] = useState({ current: '', next: '' })
  const [done, setDone] = useState<string | null>(null)
  const site = useSiteConfig()
  return (
    <Section title='My account' lede='Your name, sign-in email and password, and what your role can do here.'>
      <ErrorNote>{error}</ErrorNote>
      {done ? <p className='k-small' role='status'>{done}</p> : null}
      <div className='k-grid2 k-grid2--fold'>
        <form className='k-panel k-stack' onSubmit={e => { e.preventDefault(); run('p', async () => { await api('/profile?realm=admin', { name, email }); setDone('Profile saved.'); onChanged() }) }}>
          <h2 className='k-h3'>Profile</h2>
          <Field label='Name'><input className='k-input' value={name} onChange={e => setName(e.target.value)} /></Field>
          <Field label='Work email' hint='You sign in with this.'><input className='k-input' type='email' value={email} onChange={e => setEmail(e.target.value)} /></Field>
          <p className='k-small'>Role: <b style={{ fontWeight: 500 }}>{me.role === 'admin' ? 'Admin' : 'Garage staff'}</b></p>
          <Btn type='submit' busy={busy === 'p'}>Save profile</Btn>
        </form>
        <form className='k-panel k-stack' onSubmit={e => { e.preventDefault(); run('pw', async () => { await api('/profile/password', pw); setPw({ current: '', next: '' }); setDone('Password changed.') }) }}>
          <h2 className='k-h3'>Password</h2>
          <Field label='Current password'><input className='k-input' type='password' autoComplete='current-password' value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label='New password' hint='At least 10 characters, with letters and numbers.'><input className='k-input' type='password' autoComplete='new-password' value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} /></Field>
          <Btn type='submit' busy={busy === 'pw'}>Change password</Btn>
        </form>
      </div>
      <div className='k-panel k-stack' style={{ gap: 8 }}>
        <h2 className='k-h3'>What you can open</h2>
        <div className='k-row' style={{ gap: 6 }}>{me.permissions.map(p => <Chip key={p}>{PERMISSION_LABEL[p] ?? p}</Chip>)}</div>
        {site ? <p className='k-small k-soft'>Maps: {site.maps.browserKey ? 'interactive Google map' : site.maps.server ? 'Google map images' : 'no Google Maps key set yet'}. City: {site.city}.</p> : null}
      </div>
    </Section>
  )
}
