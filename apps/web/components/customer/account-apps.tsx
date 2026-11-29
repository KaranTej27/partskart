'use client'

/** The smaller storefront pages: sign in, your orders, and "Request a part". */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { api, dateTime, readFile, rupees, STATUS_LABEL, useAction, usePoll } from '@/lib/client/api'
import { Btn, Chip, ErrorNote, Field, Loading, PartIcon } from '@/components/pk/ui'
import { Login, type Suggestion } from '@/components/pk/login'
import { CustomerShell, savedVehicle, useCustomer } from './shell'

/** Seeded accounts for the local build's login screens. Empty when local helpers are off. */
export function useDemoAccounts(kind: 'customers' | 'shops' | 'riders' | 'team'): Suggestion[] {
  const [list, setList] = useState<Suggestion[]>([])
  useEffect(() => {
    let live = true
    api<{ accounts: Record<string, { name: string; phone: string; area?: string; type?: string; role?: string }[]> }>('/demo')
      .then(out => {
        if (!live) return
        setList(
          (out.accounts[kind] ?? []).slice(0, 24).map(a => ({
            label: a.type ? `${a.name}, ${a.area} · Type ${a.type}` : a.name,
            phone: a.phone
          }))
        )
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [kind])
  return list
}

// ---------- /login ----------
function SignIn() {
  const router = useRouter()
  const params = useSearchParams()
  const { me, ready, refresh, signOut } = useCustomer()
  const demo = useDemoAccounts('customers')
  const next = params.get('next')
  const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/orders'

  if (!ready) return <Loading />
  if (me) {
    return (
      <div className='k-stack'>
        <h1 className='k-h1'>You are signed in</h1>
        <p className='k-lede'>{me.name || 'Customer'}, +91 {me.phone}{me.role === 'mechanic' ? ', mechanic account' : ''}.</p>
        <div className='k-row'>
          <Link className='k-btn' href='/search'>Find a part</Link>
          <Link className='k-btn k-btn--line' href='/orders'>Your orders</Link>
          <Btn tone='ghost' onClick={signOut}>Sign out</Btn>
        </div>
      </div>
    )
  }
  return (
    <div className='k-panel'>
      <Login
        realm='customer' title='Sign in' lede='For vehicle owners and mechanics. New here? The same steps create your account.'
        suggestions={demo} onDone={async () => { await refresh(); router.push(target) }}
      />
    </div>
  )
}

export function LoginApp() {
  return (
    <CustomerShell narrow>
      <SignIn />
    </CustomerShell>
  )
}

// ---------- /orders ----------
type Row = { code: string; status: string; title: string; category: string; price: number; createdAt: string; vehicle: string; delivery: string }

function OrderList() {
  const { me, ready, refresh } = useCustomer()
  const demo = useDemoAccounts('customers')
  const { data, reload } = usePoll<{ orders: Row[] }>(me ? '/orders' : null, 5000)

  if (!ready) return <Loading />
  if (!me) {
    return (
      <div className='k-panel'>
        <Login realm='customer' title='Your orders' lede='Sign in with the number you ordered with.' suggestions={demo} onDone={async () => { await refresh(); reload() }} />
      </div>
    )
  }
  return (
    <div className='k-stack k-stack--lg'>
      <div className='k-row k-row--between'>
        <h1 className='k-h1'>Your orders</h1>
        <Link className='k-btn k-btn--line' href='/search'>Find a part</Link>
      </div>
      {!data ? (
        <Loading />
      ) : data.orders.length ? (
        <div className='k-panel'>
          <ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {data.orders.map(o => (
              <li key={o.code}>
                <Link href={`/order/${o.code}`} className='k-row' style={{ textDecoration: 'none', flexWrap: 'nowrap' }}>
                  <PartIcon category={o.category} />
                  <div className='k-grow'>
                    <p className='k-part__name'>{o.title}</p>
                    <p className='k-part__meta'>{o.vehicle} · <span className='k-mono'>{o.code}</span> · {dateTime(o.createdAt)}</p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <p className='k-num'>{rupees(o.price)}</p>
                    <Chip tone={['DELIVERED', 'INSTALLED'].includes(o.status) ? 'solid' : ['CANCELLED', 'REFUNDED'].includes(o.status) ? 'soft' : 'dash'}>{STATUS_LABEL[o.status] ?? o.status}</Chip>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className='k-empty'>No orders yet. When you order a part it shows up here with live tracking.</div>
      )}
    </div>
  )
}

export function OrdersApp() {
  return (
    <CustomerShell narrow>
      <OrderList />
    </CustomerShell>
  )
}

// ---------- /request ----------
function RequestForm() {
  const params = useSearchParams()
  const { me, ready, refresh } = useCustomer()
  const [description, setDescription] = useState(params.get('part') ?? '')
  // This form only renders in the browser, after sign-in, so reading the last search here is safe.
  const [vehicle, setVehicle] = useState(() => savedVehicle()?.label ?? '')
  const [pincode, setPincode] = useState(() => savedVehicle()?.pin ?? '')
  const [photo, setPhoto] = useState<{ name: string; data: string } | null>(null)
  const [sent, setSent] = useState(false)
  const { busy, error, run } = useAction()

  if (sent) {
    return (
      <div className='k-stack'>
        <h1 className='k-h1'>Sent to the garage desk</h1>
        <p className='k-lede'>Our flagship garage’s technical desk sources parts like this by hand. They will get back to you on the number you signed in with.</p>
        <div className='k-row'>
          <Link className='k-btn' href='/search'>Find another part</Link>
          <Btn tone='line' onClick={() => { setSent(false); setDescription(''); setPhoto(null) }}>Request one more</Btn>
        </div>
      </div>
    )
  }

  return (
    <div className='k-stack k-stack--lg'>
      <div className='k-stack' style={{ gap: 8 }}>
        <h1 className='k-h1'>Request a part</h1>
        <p className='k-lede'>For anything outside the catalog. Describe it, add a photo if you can, and the garage’s desk finds it for you.</p>
      </div>
      {!ready ? (
        <Loading />
      ) : !me ? (
        <div className='k-panel'>
          <Login realm='customer' title='Sign in first' lede='So the desk knows who to get back to.' onDone={refresh} />
        </div>
      ) : (
        <form className='k-panel k-stack' onSubmit={e => { e.preventDefault(); run('send', async () => { await api('/part-requests', { description, vehicle, pincode, photo: photo?.data }); setSent(true) }) }}>
          <Field label='What do you need?' hint='The name, the side, anything written on the old part.'>
            <textarea className='k-textarea' value={description} onChange={e => setDescription(e.target.value)} placeholder='For example: clutch plate set with pressure plate' />
          </Field>
          <div className='k-grid2 k-grid2--fold'>
            <Field label='Vehicle'>
              <input className='k-input' value={vehicle} onChange={e => setVehicle(e.target.value)} placeholder='Make, model, year, fuel' />
            </Field>
            <Field label='Pin code'>
              <input className='k-input k-num' inputMode='numeric' maxLength={6} value={pincode} onChange={e => setPincode(e.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <Field label='Photo of the part' hint={photo ? `${photo.name} attached.` : 'Optional. A photo of the old part or its label helps most.'}>
            <input
              className='k-input' type='file' accept='image/*' style={{ paddingTop: 11 }}
              onChange={async e => {
                const f = e.target.files?.[0]
                setPhoto(f ? { name: f.name, data: await readFile(f) } : null)
              }}
            />
          </Field>
          <ErrorNote>{error}</ErrorNote>
          <Btn type='submit' busy={busy === 'send'} disabled={description.trim().length < 4}>Send to the desk</Btn>
        </form>
      )}
    </div>
  )
}

export function RequestApp() {
  return (
    <CustomerShell narrow>
      <RequestForm />
    </CustomerShell>
  )
}
