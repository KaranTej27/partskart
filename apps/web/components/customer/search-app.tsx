'use client'

/**
 * Storefront, step one (plan §3.1 and §3.2): pick the vehicle and the pin code, then find one
 * exact part by name or by OEM number. The catalog gives the price.
 */

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { api, rupees, useAction } from '@/lib/client/api'
import { Btn, Chip, ErrorNote, Field, Loading, PartIcon, type PartDto } from '@/components/pk/ui'
import { CustomerShell, savedVehicle, useCustomer, VEHICLE_KEY } from './shell'

type Vehicle = { id: number; kind: 'car' | 'bike'; make: string; model: string; yearFrom: number; yearTo: number; fuels: string[] }
type Category = { id: number; slug: string; name: string }
type Pin = { pincode: string; serviceable: boolean; area?: string; city?: string; zone?: string }
type Result = PartDto & { fits: boolean }

const cap = (s: string) => (s === 'cng' ? 'CNG' : s[0].toUpperCase() + s.slice(1))

function Search() {
  const router = useRouter()
  const params = useSearchParams()
  const { me } = useCustomer()
  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [kind, setKind] = useState<'car' | 'bike'>('car')
  const [make, setMake] = useState('')
  const [vehicleId, setVehicleId] = useState(0)
  const [year, setYear] = useState(0)
  const [fuel, setFuel] = useState('')
  const [pincode, setPincode] = useState('')
  const [pinInfo, setPinInfo] = useState<Pin | null>(null)
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [found, setFound] = useState<{ key: string; parts: Result[]; byNumber: boolean } | null>(null)
  const { busy, error, run } = useAction()

  // Load the vehicle list, then restore the selection from the link or from last time.
  useEffect(() => {
    let live = true
    api<{ vehicles: Vehicle[]; categories: Category[] }>('/catalog/vehicles').then(out => {
      if (!live) return
      setVehicles(out.vehicles)
      setCategories(out.categories)
      const saved = savedVehicle()
      const v = Number(params.get('v')) || saved?.v || 0
      const found = out.vehicles.find(x => x.id === v)
      if (found) {
        setKind(found.kind)
        setMake(found.make)
        setVehicleId(found.id)
        const y = Number(params.get('y')) || saved?.y || found.yearTo
        setYear(Math.min(found.yearTo, Math.max(found.yearFrom, y)))
        const f = params.get('f') || saved?.f || found.fuels[0]
        setFuel(found.fuels.includes(f) ? f : found.fuels[0])
      }
      setPincode(params.get('pin') || saved?.pin || '')
      setQ(params.get('q') ?? '')
      setCategory(params.get('c') ?? '')
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const vehicle = vehicles?.find(v => v.id === vehicleId)
  const makes = useMemo(() => [...new Set((vehicles ?? []).filter(v => v.kind === kind).map(v => v.make))], [vehicles, kind])
  const models = (vehicles ?? []).filter(v => v.kind === kind && v.make === make)
  const years = vehicle ? Array.from({ length: vehicle.yearTo - vehicle.yearFrom + 1 }, (_, i) => vehicle.yearTo - i) : []

  // Pin code: is it inside a zone we serve?
  useEffect(() => {
    if (!/^\d{6}$/.test(pincode)) return
    let live = true
    api<Pin>(`/pincode/${pincode}`).then(p => live && setPinInfo(p)).catch(() => {})
    return () => {
      live = false
    }
  }, [pincode])

  const pin = pinInfo?.pincode === pincode ? pinInfo : null
  const ready = Boolean(vehicle && year && fuel && pin?.serviceable)
  const searchKey = ready && vehicle ? `${vehicle.id}|${fuel}|${q}|${category}` : ''
  const results = found && found.key === searchKey ? found : null

  // Remember the vehicle, and keep the address bar in step so the page can be shared or reloaded.
  useEffect(() => {
    if (!vehicle || !vehicles) return
    const label = `${vehicle.make} ${vehicle.model} ${year} ${fuel}`
    try {
      localStorage.setItem(VEHICLE_KEY, JSON.stringify({ v: vehicle.id, y: year, f: fuel, pin: pincode, label }))
    } catch {}
    const next = new URLSearchParams({ v: String(vehicle.id), y: String(year), f: fuel })
    if (pincode) next.set('pin', pincode)
    if (q) next.set('q', q)
    if (category) next.set('c', category)
    window.history.replaceState(null, '', `/search?${next}`)
  }, [vehicle, vehicles, year, fuel, pincode, q, category])

  // Search as you type.
  useEffect(() => {
    if (!searchKey || !vehicle) return
    let live = true
    const t = setTimeout(() => {
      const s = new URLSearchParams({ vehicleId: String(vehicle.id), fuel, q, category })
      api<{ parts: Result[]; byNumber: boolean }>(`/catalog/search?${s}`)
        .then(out => live && setFound({ key: searchKey, ...out }))
        .catch(() => live && setFound({ key: searchKey, parts: [], byNumber: false }))
    }, 220)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [searchKey, vehicle, fuel, q, category])

  const check = (part: Result) =>
    run(`check-${part.id}`, async () => {
      const out = await api<{ id: string }>('/requests', { partId: part.id, vehicleId, year, fuel, pincode })
      router.push(`/check/${out.id}`)
    })

  if (!vehicles) return <Loading label='Loading the catalog' />

  const pickKind = (k: 'car' | 'bike') => {
    setKind(k)
    setMake('')
    setVehicleId(0)
  }
  const pickModel = (id: number) => {
    const v = vehicles.find(x => x.id === id)
    setVehicleId(id)
    if (v) {
      setYear(y => (y >= v.yearFrom && y <= v.yearTo ? y : v.yearTo))
      setFuel(f => (v.fuels.includes(f) ? f : v.fuels[0]))
    }
  }

  return (
    <div className='k-stack k-stack--lg'>
      <div className='k-stack' style={{ gap: 8 }}>
        <h1 className='k-h1'>Find a part</h1>
        <p className='k-lede'>Tell us the vehicle and where you are. We check the shops near you and bring it over.</p>
      </div>

      <section className='k-panel k-stack' aria-label='Your vehicle'>
        <div className='k-row k-row--between'>
          <h2 className='k-h2'>Your vehicle</h2>
          <div className='k-seg' role='group' aria-label='Vehicle type'>
            <button type='button' aria-pressed={kind === 'car'} onClick={() => pickKind('car')}>Car</button>
            <button type='button' aria-pressed={kind === 'bike'} onClick={() => pickKind('bike')}>Bike or scooter</button>
          </div>
        </div>
        <div className='k-grid2 k-grid2--fold'>
          <Field label='Make'>
            <select className='k-select' value={make} onChange={e => { setMake(e.target.value); setVehicleId(0) }}>
              <option value=''>Choose make</option>
              {makes.map(m => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label='Model'>
            <select className='k-select' value={vehicleId || ''} disabled={!make} onChange={e => pickModel(Number(e.target.value))}>
              <option value=''>Choose model</option>
              {models.map(m => <option key={m.id} value={m.id}>{m.model}</option>)}
            </select>
          </Field>
          <Field label='Year'>
            <select className='k-select' value={year || ''} disabled={!vehicle} onChange={e => setYear(Number(e.target.value))}>
              {vehicle ? null : <option value=''>Year</option>}
              {years.map(y => <option key={y}>{y}</option>)}
            </select>
          </Field>
          <Field label='Fuel'>
            <select className='k-select' value={fuel} disabled={!vehicle} onChange={e => setFuel(e.target.value)}>
              {vehicle ? null : <option value=''>Fuel</option>}
              {(vehicle?.fuels ?? []).map(f => <option key={f} value={f}>{cap(f)}</option>)}
            </select>
          </Field>
        </div>
        <hr className='k-rule' />
        <div className='k-grid2 k-grid2--fold' style={{ alignItems: 'end' }}>
          <Field label='Delivery pin code'>
            <input
              className='k-input k-num' inputMode='numeric' maxLength={6} placeholder='6 digits' autoComplete='postal-code'
              value={pincode} onChange={e => setPincode(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          <p className='k-small' style={{ paddingBottom: 12 }} aria-live='polite'>
            {pin?.serviceable ? (
              <><b style={{ fontWeight: 500 }}>{pin.area}, {pin.city}.</b> <span className='k-soft'>We deliver here.</span></>
            ) : pin ? (
              <span>We are not in this pin code yet.</span>
            ) : (
              <span className='k-soft'>We use it to find shops inside your delivery radius.</span>
            )}
          </p>
        </div>
      </section>

      {ready ? (
        <section className='k-stack' aria-label='Parts'>
          <Field label='Which part?'>
            <input
              className='k-input' type='search' placeholder='Part name or OEM number, for example oil filter or MS-16511'
              value={q} onChange={e => setQ(e.target.value)}
            />
          </Field>
          <div className='k-row' style={{ gap: 8 }} role='group' aria-label='Category'>
            <button type='button' className='k-chip k-chip--btn' aria-pressed={category === ''} onClick={() => setCategory('')}>All</button>
            {categories.map(c => (
              <button key={c.slug} type='button' className='k-chip k-chip--btn' aria-pressed={category === c.slug} onClick={() => setCategory(c.slug)}>
                {c.name}
              </button>
            ))}
          </div>
          <ErrorNote>{error}</ErrorNote>

          {!results ? (
            <Loading label='Searching' />
          ) : results.parts.length ? (
            <div className='k-panel'>
              <p className='k-mono k-soft' style={{ marginBottom: 14 }}>
                {results.parts.length} {results.parts.length === 1 ? 'part' : 'parts'} for {vehicle!.make} {vehicle!.model} {year} {cap(fuel)}
                {results.byNumber ? ', matched by number' : ''}
              </p>
              <ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {results.parts.map(p => (
                  <li key={p.id} className='k-row k-row--top' style={{ flexWrap: 'nowrap' }}>
                    <PartIcon category={p.category} />
                    <div className='k-grow'>
                      <p className='k-part__name'>{p.title}</p>
                      <p className='k-part__meta'>
                        <span className='k-mono'>{p.partNumber}</span>
                        {p.oemNumber ? <span className='k-mono'> · OEM {p.oemNumber}</span> : null}
                      </p>
                      {p.spec ? <p className='k-part__meta'>{p.spec}</p> : null}
                      <div className='k-row k-row--between' style={{ marginTop: 10 }}>
                        <p>
                          <span className='k-num' style={{ fontSize: 18 }}>{rupees(p.price)}</span>{' '}
                          {p.mrp > p.price ? <span className='k-num k-small k-strike'>{rupees(p.mrp)}</span> : null}
                        </p>
                        {p.fits ? (
                          <Btn size='sm' busy={busy === `check-${p.id}`} disabled={Boolean(busy)} onClick={() => check(p)}>Check availability</Btn>
                        ) : (
                          <Chip tone='dash'>Does not fit this vehicle</Chip>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className='k-empty k-stack' style={{ alignItems: 'center' }}>
              <p>{q ? `Nothing in the catalog matches “${q}” for this vehicle.` : 'No parts in this category for this vehicle yet.'}</p>
              <p className='k-small'>The launch catalog covers filters, brake pads, oils, batteries and spark plugs.</p>
            </div>
          )}

          <p className='k-small k-soft'>
            Can’t find it? <Link className='k-link' href={`/request${q ? `?part=${encodeURIComponent(q)}` : ''}`}>Request a part</Link> and our garage’s desk will source it by hand.
            {me ? null : ' You only sign in when you order.'}
          </p>
        </section>
      ) : (
        <div className='k-empty'>Choose your vehicle and enter a pin code we deliver to. The parts that fit will show here.</div>
      )}
    </div>
  )
}

export default function SearchApp() {
  return (
    <CustomerShell>
      <Search />
    </CustomerShell>
  )
}
