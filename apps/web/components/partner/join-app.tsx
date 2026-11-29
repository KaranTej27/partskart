'use client'

/**
 * Shop onboarding (plan §2). Three questions decide the shop type: do you use billing software,
 * which one, and can you export a stock list. Yes to the first and last makes a Type A shop;
 * anything else is Type B and answers pings.
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { api, useAction } from '@/lib/client/api'
import { Brand, Btn, ErrorNote, Field, LocalNote } from '@/components/pk/ui'

type Category = { id: number; slug: string; name: string }
const SOFTWARE = ['Tally', 'Busy', 'Marg', 'Vyapar', 'Excel sheet', 'Other']
const BRAND_HINT: Record<string, string> = {
  filters: 'Bosch, Purolator', 'brake-pads': 'Brembo, Bosch, ASK', oils: 'Castrol, Shell, Motul', batteries: 'Exide, Amaron', 'spark-plugs': 'NGK, Bosch'
}

const YesNo = ({ value, onChange, label }: { value: boolean | null; onChange: (v: boolean) => void; label: string }) => (
  <div className='k-field'>
    <span>{label}</span>
    <div className='k-choices k-choices--2' role='radiogroup' aria-label={label}>
      <button type='button' role='radio' aria-checked={value === true} className='k-choice' onClick={() => onChange(true)}><b>Yes</b></button>
      <button type='button' role='radio' aria-checked={value === false} className='k-choice' onClick={() => onChange(false)}><b>No</b></button>
    </div>
  </div>
)

export default function JoinApp() {
  const [categories, setCategories] = useState<Category[]>([])
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('')
  const [phone, setPhone] = useState('')
  const [pincode, setPincode] = useState('')
  const [looked, setLooked] = useState<{ pincode: string; area: string | false } | null>(null)
  const [gstin, setGstin] = useState('')
  const [brands, setBrands] = useState<Record<string, string>>({})
  const [usesSoftware, setUsesSoftware] = useState<boolean | null>(null)
  const [software, setSoftware] = useState('')
  const [canExport, setCanExport] = useState<boolean | null>(null)
  const [done, setDone] = useState<{ type: string } | null>(null)
  const { busy, error, run } = useAction()

  useEffect(() => {
    api<{ categories: Category[] }>('/catalog/vehicles').then(o => setCategories(o.categories)).catch(() => {})
  }, [])

  useEffect(() => {
    if (!/^\d{6}$/.test(pincode)) return
    let live = true
    api<{ serviceable: boolean; area?: string; city?: string }>(`/pincode/${pincode}`)
      .then(p => live && setLooked({ pincode, area: p.serviceable ? `${p.area}, ${p.city}` : false }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [pincode])

  const area = looked?.pincode === pincode ? looked.area : null
  const picked = Object.entries(brands).filter(([, b]) => b.trim())
  const type = usesSoftware && canExport ? 'A' : 'B'
  const complete = name && owner && phone.length === 10 && area && picked.length && usesSoftware !== null && (!usesSoftware || (software && canExport !== null))

  const submit = () =>
    run('join', async () => {
      const out = await api<{ type: string }>('/partner/join', {
        name, owner, phone, pincode, gstin, usesSoftware, software, canExport,
        categories: picked.map(([slug, b]) => ({ slug, brands: b.split(',').map(x => x.trim()).filter(Boolean).join(',') }))
      })
      setDone(out)
    })

  return (
    <div className='k-app'>
      <header className='k-top'>
        <Brand sub='Partner' />
        <nav className='k-top__nav'><Link href='/partner'>Sign in</Link></nav>
      </header>
      <main className='k-page k-page--narrow k-stack k-stack--lg'>
        {done ? (
          <>
            <h1 className='k-h1'>Thanks. Your shop is with our team.</h1>
            <p className='k-lede'>
              You are set up as a Type {done.type} shop: {done.type === 'A' ? 'customers will see your stock from the list you upload, and you confirm each order with one tap.' : 'you will get a Yes or No ping when a customer near you needs a part you deal in.'}{' '}
              We text you when the shop is live. After that, sign in to the Partner app with {phone}.
            </p>
            <LocalNote><b>Local build.</b> Approve the shop yourself in <Link className='k-link' href='/admin'>Admin, Shops</Link>, then <Link className='k-link' href='/partner'>sign in</Link>.</LocalNote>
          </>
        ) : (
          <>
            <div className='k-stack' style={{ gap: 8 }}>
              <h1 className='k-h1'>List your shop on Parts Kart</h1>
              <p className='k-lede'>Customers near you ask for one exact part. You tap Yes or No. We pay you the catalog price minus our commission, every day.</p>
            </div>

            <section className='k-panel k-stack'>
              <h2 className='k-h2'>The shop</h2>
              <div className='k-grid2 k-grid2--fold'>
                <Field label='Shop name'><input className='k-input' value={name} onChange={e => setName(e.target.value)} autoComplete='organization' /></Field>
                <Field label='Owner’s name'><input className='k-input' value={owner} onChange={e => setOwner(e.target.value)} autoComplete='name' /></Field>
                <Field label='Mobile number' hint='You sign in with it. Customers never see it.'>
                  <input className='k-input k-num' inputMode='numeric' maxLength={10} value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, ''))} autoComplete='tel-national' />
                </Field>
                <Field label='Shop pin code' hint={area ? `${area}. We are live here.` : area === false ? 'We are not in this pin code yet.' : '6 digits'}>
                  <input className='k-input k-num' inputMode='numeric' maxLength={6} value={pincode} onChange={e => setPincode(e.target.value.replace(/\D/g, ''))} />
                </Field>
              </div>
              <Field label='GSTIN' hint='Optional for now. Needed before your first payout.'>
                <input className='k-input k-num' maxLength={15} value={gstin} onChange={e => setGstin(e.target.value.toUpperCase())} />
              </Field>
            </section>

            <section className='k-panel k-stack'>
              <h2 className='k-h2'>What you deal in</h2>
              <p className='k-small k-soft'>Write the brands for each category you stock, separated by commas. Leave the others empty. We only ping you for these.</p>
              {categories.map(c => (
                <Field key={c.slug} label={c.name}>
                  <input className='k-input' placeholder={`For example: ${BRAND_HINT[c.slug] ?? ''}`} value={brands[c.slug] ?? ''} onChange={e => setBrands({ ...brands, [c.slug]: e.target.value })} />
                </Field>
              ))}
            </section>

            <section className='k-panel k-stack'>
              <h2 className='k-h2'>Three questions about your stock</h2>
              <YesNo label='1. Do you use billing software or an Excel sheet for stock?' value={usesSoftware} onChange={setUsesSoftware} />
              {usesSoftware ? (
                <>
                  <Field label='2. Which one?'>
                    <select className='k-select' value={software} onChange={e => setSoftware(e.target.value)}>
                      <option value=''>Choose</option>
                      {SOFTWARE.map(s => <option key={s}>{s}</option>)}
                    </select>
                  </Field>
                  <YesNo label='3. Can you export a stock list from it?' value={canExport} onChange={setCanExport} />
                </>
              ) : null}
              {usesSoftware !== null && (!usesSoftware || canExport !== null) ? (
                <p className='k-panel k-panel--tight k-small' role='status'>
                  {type === 'A'
                    ? 'You will be a Type A shop. Upload your stock list and customers see your stock at once. You confirm each order with one tap.'
                    : 'You will be a Type B shop. No stock list needed: the app rings, you tap Yes or No. You can move to a stock list at any time.'}
                </p>
              ) : null}
            </section>

            <ErrorNote>{error}</ErrorNote>
            <Btn busy={busy === 'join'} disabled={!complete} onClick={submit}>Send for approval</Btn>
          </>
        )}
      </main>
    </div>
  )
}
