'use client'

/** Admin screens that edit data: catalog, match review, the part request desk, hub stock, zones and settings. */

import { useCallback, useEffect, useState } from 'react'
import { api, dateTime, rupees, useAction, usePoll } from '@/lib/client/api'
import { Btn, Chip, ErrorNote, Field, Loading, LocalNote, Switch, type PartDto } from '@/components/pk/ui'
import { Section } from './section'

type Vehicle = { id: number; kind: string; make: string; model: string; fuels: string[] }
type Category = { id: number; slug: string; name: string }
type AdminPart = PartDto & { active: boolean; fitsCount: number }
type Fit = { vehicleId: number; fuel: string }
type Draft = { id: number | null; category: string; name: string; brand: string; partNumber: string; oemNumber: string; spec: string; mrp: string; price: string; active: boolean; fitment: Fit[] }

const EMPTY: Draft = { id: null, category: 'filters', name: '', brand: '', partNumber: '', oemNumber: '', spec: '', mrp: '', price: '', active: true, fitment: [] }

// ---------- catalog ----------
export function Catalog() {
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [data, setData] = useState<{ parts: AdminPart[]; categories: Category[]; vehicles: Vehicle[] } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const { busy, error, run } = useAction()

  const load = useCallback(async () => {
    setData(await api(`/admin/catalog?${new URLSearchParams({ q, category })}`))
  }, [q, category])
  useEffect(() => {
    const t = setTimeout(() => load().catch(() => {}), 200)
    return () => clearTimeout(t)
  }, [load])

  const edit = (id: number) =>
    run(`e-${id}`, async () => {
      const p = await api<PartDto & { active: boolean; fitment: Fit[] }>(`/admin/parts/${id}`)
      setDraft({ id, category: p.category, name: p.name, brand: p.brand, partNumber: p.partNumber, oemNumber: p.oemNumber ?? '', spec: p.spec ?? '', mrp: String(p.mrp), price: String(p.price), active: p.active, fitment: p.fitment })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    })

  const save = () =>
    run('save', async () => {
      const d = draft!
      await api(d.id ? `/admin/parts/${d.id}` : '/admin/parts', { ...d, mrp: Number(d.mrp), price: Number(d.price) })
      setDraft(null)
      await load()
    })

  if (!data) return <Loading />
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(d => (d ? { ...d, [key]: value } : d))
  const fitOf = (vid: number) => draft?.fitment.find(f => f.vehicleId === vid)
  const toggleFit = (v: Vehicle, fuel: string | null) =>
    setDraft(d => (d ? { ...d, fitment: [...d.fitment.filter(f => f.vehicleId !== v.id), ...(fuel ? [{ vehicleId: v.id, fuel }] : [])] } : d))

  return (
    <Section title='Parts catalog' lede='Every part has one selling price, at or below its MRP. Shops answer Yes or No and never quote; the price here is what the customer pays.' aside={<Btn size='sm' onClick={() => setDraft({ ...EMPTY })}>New part</Btn>}>
      {draft ? (
        <div className='k-panel k-stack' style={{ borderColor: 'var(--k-ink)', borderWidth: 2 }}>
          <h2 className='k-h2'>{draft.id ? 'Edit part' : 'New part'}</h2>
          <div className='k-grid2 k-grid2--fold'>
            <Field label='Category'>
              <select className='k-select' value={draft.category} onChange={e => set('category', e.target.value)}>
                {data.categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
              </select>
            </Field>
            <Field label='Brand'><input className='k-input' value={draft.brand} onChange={e => set('brand', e.target.value)} /></Field>
            <Field label='Name'><input className='k-input' value={draft.name} onChange={e => set('name', e.target.value)} /></Field>
            <Field label='Part number'><input className='k-input k-num' value={draft.partNumber} onChange={e => set('partNumber', e.target.value.toUpperCase())} /></Field>
            <Field label='OEM number'><input className='k-input k-num' value={draft.oemNumber} onChange={e => set('oemNumber', e.target.value.toUpperCase())} /></Field>
            <Field label='Spec'><input className='k-input' value={draft.spec} onChange={e => set('spec', e.target.value)} /></Field>
            <Field label='MRP, rupees'><input className='k-input k-num' inputMode='numeric' value={draft.mrp} onChange={e => set('mrp', e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label='Selling price, rupees' hint={Number(draft.price) > Number(draft.mrp) ? 'Above MRP. It must be at or below.' : 'At or below MRP.'}>
              <input className='k-input k-num' inputMode='numeric' value={draft.price} onChange={e => set('price', e.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <Switch on={draft.active} onChange={v => set('active', v)} label='Shown to customers' />
          <div className='k-stack' style={{ gap: 8 }}>
            <h3 className='k-h3'>Fits these vehicles</h3>
            <div className='k-grid2 k-grid2--fold' style={{ gap: 8 }}>
              {data.vehicles.map(v => {
                const f = fitOf(v.id)
                return (
                  <div key={v.id} className='k-row k-row--between' style={{ flexWrap: 'nowrap', gap: 8 }}>
                    <label className='k-row k-small' style={{ gap: 8, cursor: 'pointer', flexWrap: 'nowrap' }}>
                      <input type='checkbox' checked={Boolean(f)} onChange={e => toggleFit(v, e.target.checked ? 'any' : null)} style={{ width: 18, height: 18, accentColor: '#0e0e0e' }} />
                      {v.make} {v.model}
                    </label>
                    {f && v.fuels.length > 1 ? (
                      <select className='k-select k-select--sm' style={{ width: 'auto' }} value={f.fuel} onChange={e => toggleFit(v, e.target.value)} aria-label={`Fuel for ${v.model}`}>
                        <option value='any'>Any fuel</option>
                        {v.fuels.map(x => <option key={x} value={x}>{x}</option>)}
                      </select>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </div>
          <ErrorNote>{error}</ErrorNote>
          <div className='k-row'>
            <Btn busy={busy === 'save'} onClick={save}>Save part</Btn>
            <Btn tone='line' onClick={() => setDraft(null)}>Cancel</Btn>
          </div>
        </div>
      ) : null}

      <div className='k-row'>
        <input className='k-input' style={{ maxWidth: 360 }} type='search' placeholder='Search by name, brand or number' value={q} onChange={e => setQ(e.target.value)} />
        <select className='k-select' style={{ width: 'auto' }} value={category} onChange={e => setCategory(e.target.value)} aria-label='Category'>
          <option value=''>All categories</option>
          {data.categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        <span className='k-mono k-soft'>{data.parts.length} parts</span>
      </div>
      <div className='k-panel'>
        <div className='k-tablewrap'>
          <table className='k-table'>
            <thead><tr><th>Part</th><th>Numbers</th><th className='k-r'>Fits</th><th className='k-r'>MRP</th><th className='k-r'>Price</th><th /></tr></thead>
            <tbody>
              {data.parts.map(p => (
                <tr key={p.id} style={p.active ? undefined : { opacity: 0.5 }}>
                  <td><b style={{ fontWeight: 500 }}>{p.title}</b><br /><span className='k-soft'>{p.spec}</span></td>
                  <td className='k-mono'>{p.partNumber}<br /><span className='k-soft'>{p.oemNumber ?? ''}</span></td>
                  <td className='k-r k-num'>{p.fitsCount}</td>
                  <td className='k-r k-num'>{rupees(p.mrp)}</td>
                  <td className='k-r k-num'>{rupees(p.price)}</td>
                  <td className='k-r'><Btn size='sm' tone='ghost' busy={busy === `e-${p.id}`} onClick={() => edit(p.id)}>Edit</Btn></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Section>
  )
}

// ---------- match review ----------
type ReviewRow = { id: number; store: string; rawName: string; rawNumber: string | null; quantity: number; suggestedId: number | null; options: (PartDto & { score: number })[] }

export function Matches() {
  const { data, reload } = usePoll<{ rows: ReviewRow[] }>('/admin/matches', 6000)
  const [choice, setChoice] = useState<Record<number, number>>({})
  const { busy, error, run } = useAction()
  if (!data) return <Loading />
  const resolve = (row: ReviewRow, action: 'approve' | 'reject') =>
    run(`${action}-${row.id}`, async () => {
      await api(`/admin/matches/${row.id}`, { action, partId: choice[row.id] ?? row.suggestedId })
      await reload()
    })
  return (
    <Section title='Stock list review' lede='Lines from shops’ uploaded stock lists that could not be matched to a catalog part with confidence. Pick the right part once; the choice is saved for that shop, so its next upload matches by itself.'>
      <ErrorNote>{error}</ErrorNote>
      {data.rows.length ? data.rows.map(r => {
        const picked = choice[r.id] ?? r.suggestedId
        return (
          <article key={r.id} className='k-panel k-stack' style={{ gap: 12 }}>
            <div className='k-row k-row--between'>
              <p><span className='k-mono' style={{ fontSize: 15 }}>“{r.rawName}”</span>{r.rawNumber ? <span className='k-mono k-soft'> · {r.rawNumber}</span> : null}</p>
              <span className='k-mono k-soft'>{r.store} · qty {r.quantity}</span>
            </div>
            <div className='k-choices k-choices--2 k-choices--stack' role='radiogroup' aria-label='Which catalog part is this?'>
              {r.options.map(o => (
                <button key={o.id} type='button' role='radio' aria-checked={picked === o.id} className='k-choice' onClick={() => setChoice({ ...choice, [r.id]: o.id })}>
                  <b>{o.title}</b>
                  <small>{o.spec}</small>
                  <small className='k-mono'>{o.partNumber} · {o.score}% alike</small>
                </button>
              ))}
            </div>
            <div className='k-row'>
              <Btn size='sm' busy={busy === `approve-${r.id}`} disabled={!picked} onClick={() => resolve(r, 'approve')}>Approve match</Btn>
              <Btn size='sm' tone='line' busy={busy === `reject-${r.id}`} onClick={() => resolve(r, 'reject')}>Not in the catalog</Btn>
            </div>
          </article>
        )
      }) : <div className='k-empty'>Nothing waiting. Uncertain lines from the next stock upload will queue here.</div>}
    </Section>
  )
}

// ---------- part request desk ----------
type DeskRow = { id: number; name: string | null; phone: string; description: string; vehicle: string | null; pincode: string | null; photo: string | null; status: string; note: string | null; createdAt: string }
const DESK: Record<string, string> = { NEW: 'New', SOURCING: 'Sourcing', ANSWERED: 'Answered', CLOSED: 'Closed' }

export function Desk() {
  const { data, reload } = usePoll<{ requests: DeskRow[] }>('/admin/desk', 8000)
  const [notes, setNotes] = useState<Record<number, string>>({})
  const { busy, error, run } = useAction()
  if (!data) return <Loading />
  const save = (r: DeskRow, status?: string) =>
    run(`d-${r.id}`, async () => {
      await api(`/admin/desk/${r.id}`, { status, note: notes[r.id] ?? r.note ?? '' })
      await reload()
    })
  return (
    <Section title='Part requests' lede='Parts outside the catalog, sent from “Request a part”. The technical desk sources them by hand. They also tell us what to add to the catalog next.'>
      <ErrorNote>{error}</ErrorNote>
      {data.requests.length ? data.requests.map(r => (
        <article key={r.id} className='k-panel k-stack' style={{ gap: 12 }}>
          <div className='k-row k-row--between'>
            <Chip tone={r.status === 'NEW' ? 'solid' : r.status === 'SOURCING' ? 'dash' : 'soft'}>{DESK[r.status] ?? r.status}</Chip>
            <span className='k-mono k-soft'>{dateTime(r.createdAt)}</span>
          </div>
          <p style={{ fontWeight: 500 }}>{r.description}</p>
          <p className='k-small k-soft'>{[r.vehicle, r.pincode, r.name, r.phone].filter(Boolean).join(' · ')}</p>
          {r.photo ? <a className='k-link k-small' href={r.photo} target='_blank' rel='noreferrer'>See the photo</a> : null}
          <Field label='Desk note'>
            <textarea className='k-textarea' style={{ minHeight: 64 }} value={notes[r.id] ?? r.note ?? ''} onChange={e => setNotes({ ...notes, [r.id]: e.target.value })} placeholder='Who you called, the price you found, what you told the customer' />
          </Field>
          <div className='k-row'>
            <select className='k-select k-select--sm' style={{ width: 'auto' }} value={r.status} onChange={e => save(r, e.target.value)} aria-label='Status'>
              {Object.entries(DESK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <Btn size='sm' tone='line' busy={busy === `d-${r.id}`} onClick={() => save(r)}>Save note</Btn>
          </div>
        </article>
      )) : <div className='k-empty'>No part requests yet.</div>}
    </Section>
  )
}

// ---------- hub stock ----------
type HubRow = { partId: number; quantity: number; title: string; partNumber: string; category: string; at: string | null }

export function HubStock() {
  const { data, reload } = usePoll<{ stock: HubRow[] }>('/admin/hub', 8000)
  const [qty, setQty] = useState<Record<number, string>>({})
  const [find, setFind] = useState('')
  const [found, setFound] = useState<AdminPart[]>([])
  const { busy, error, run } = useAction()

  useEffect(() => {
    if (find.trim().length < 2) return
    const t = setTimeout(() => {
      api<{ parts: AdminPart[] }>(`/admin/catalog?${new URLSearchParams({ q: find })}`).then(o => setFound(o.parts.slice(0, 6))).catch(() => {})
    }, 200)
    return () => clearTimeout(t)
  }, [find])

  if (!data) return <Loading />
  const save = (partId: number, quantity: number) => run(`h-${partId}`, async () => { await api('/admin/hub', { partId, quantity }); setQty(q => ({ ...q, [partId]: '' })); await reload() })
  const have = new Set(data.stock.map(s => s.partId))
  return (
    <Section title='Garage stock' lede='The flagship garage’s own buffer stock (the hub). It is exact and live, so the garage can answer at once and is the fallback when no shop can supply.'>
      <ErrorNote>{error}</ErrorNote>
      <div className='k-panel k-stack'>
        <Field label='Add a part to the shelf'>
          <input className='k-input' type='search' placeholder='Search the catalog by name or number' value={find} onChange={e => setFind(e.target.value)} />
        </Field>
        {(find.trim().length < 2 ? [] : found).filter(p => !have.has(p.id)).map(p => (
          <div key={p.id} className='k-row k-row--between'>
            <span className='k-small'>{p.title} <span className='k-mono k-soft'>{p.partNumber}</span></span>
            <Btn size='sm' tone='line' busy={busy === `h-${p.id}`} onClick={() => save(p.id, 1)}>Add with 1 in stock</Btn>
          </div>
        ))}
      </div>
      <div className='k-panel'>
        <div className='k-tablewrap'>
          <table className='k-table'>
            <thead><tr><th>Part</th><th>Category</th><th className='k-r'>In stock</th><th className='k-r'>Set to</th><th /></tr></thead>
            <tbody>
              {data.stock.map(s => (
                <tr key={s.partId}>
                  <td>{s.title}<br /><span className='k-mono k-soft'>{s.partNumber}</span></td>
                  <td className='k-soft'>{s.category}</td>
                  <td className='k-r k-num'>{s.quantity}</td>
                  <td className='k-r'><input className='k-input k-input--sm k-num' style={{ width: 80, textAlign: 'right' }} inputMode='numeric' value={qty[s.partId] ?? ''} placeholder={String(s.quantity)} onChange={e => setQty({ ...qty, [s.partId]: e.target.value.replace(/\D/g, '') })} aria-label={`Quantity for ${s.title}`} /></td>
                  <td><Btn size='sm' tone='ghost' busy={busy === `h-${s.partId}`} disabled={!qty[s.partId]} onClick={() => save(s.partId, Number(qty[s.partId]))}>Save</Btn></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Section>
  )
}

// ---------- zones ----------
type ZoneData = { cities: { id: number; name: string }[]; zones: { id: number; city_id: number; name: string; radius_km: number }[]; pincodes: { pincode: string; zone_id: number; area: string }[] }

export function Zones() {
  const { data, reload } = usePoll<ZoneData>('/admin/zones', 10000)
  const [radius, setRadius] = useState<Record<number, string>>({})
  const [pin, setPin] = useState({ pincode: '', area: '', zoneId: '' })
  const { busy, error, run } = useAction()
  if (!data) return <Loading />
  return (
    <Section title='Delivery areas' lede='The pin codes we deliver to, grouped into zones. We ask shops within the zone’s radius of the customer. A new pin code without coordinates is placed with Google geocoding.'>
      <ErrorNote>{error}</ErrorNote>
      <LocalNote><b>Demo data.</b> The pilot city and its first zone are still undecided. {data.cities.map(c => c.name).join(', ')} is seeded here only so there is something to run.</LocalNote>
      {data.zones.map(z => (
        <div key={z.id} className='k-panel k-stack'>
          <div className='k-row k-row--between'>
            <h2 className='k-h2'>{z.name}</h2>
            <div className='k-row' style={{ gap: 8 }}>
              <span className='k-small k-soft'>Radius, km</span>
              <input className='k-input k-input--sm k-num' style={{ width: 70 }} inputMode='decimal' value={radius[z.id] ?? String(z.radius_km)} onChange={e => setRadius({ ...radius, [z.id]: e.target.value })} aria-label={`Radius for ${z.name}`} />
              <Btn size='sm' tone='line' busy={busy === `z-${z.id}`} onClick={() => run(`z-${z.id}`, async () => { await api(`/admin/zones/${z.id}`, { radiusKm: Number(radius[z.id] ?? z.radius_km) }); await reload() })}>Save</Btn>
            </div>
          </div>
          <div className='k-row' style={{ gap: 8 }}>
            {data.pincodes.filter(p => p.zone_id === z.id).map(p => (
              <span key={p.pincode} className='k-chip' style={{ height: 30 }}>
                {p.pincode} {p.area}
                <button type='button' aria-label={`Remove ${p.pincode}`} style={{ border: 0, background: 'none', cursor: 'pointer', padding: '0 0 0 4px', font: 'inherit' }} onClick={() => run(`p-${p.pincode}`, async () => { await api(`/admin/pincodes/${p.pincode}/remove`, {}); await reload() })}>×</button>
              </span>
            ))}
          </div>
        </div>
      ))}
      <div className='k-panel k-stack'>
        <h2 className='k-h2'>Add a pin code</h2>
        <div className='k-row' style={{ alignItems: 'flex-end' }}>
          <Field label='Pin code'><input className='k-input k-num' style={{ width: 130 }} inputMode='numeric' maxLength={6} value={pin.pincode} onChange={e => setPin({ ...pin, pincode: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label='Area name'><input className='k-input' value={pin.area} onChange={e => setPin({ ...pin, area: e.target.value })} /></Field>
          <Field label='Zone'>
            <select className='k-select' value={pin.zoneId} onChange={e => setPin({ ...pin, zoneId: e.target.value })}>
              <option value=''>Choose</option>
              {data.zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          </Field>
          <Btn busy={busy === 'pin'} disabled={pin.pincode.length !== 6 || !pin.area || !pin.zoneId} onClick={() => run('pin', async () => { await api('/admin/pincodes', { ...pin, zoneId: Number(pin.zoneId) }); setPin({ pincode: '', area: '', zoneId: '' }); await reload() })}>Add</Btn>
        </div>
      </div>
    </Section>
  )
}

// ---------- settings ----------
const FIELDS: [string, string, string][] = [
  ['wave_size', 'Shops per ping wave', 'The nearest shops asked at once.'],
  ['wave_window_s', 'Wave window, seconds', 'How long a wave waits for a Yes before the next shops are asked.'],
  ['max_waves', 'Waves before the hub', 'After this many waves with no Yes, the request goes to the hub.'],
  ['hold_minutes', 'Hold, minutes', 'How long a Yes holds the part while the customer pays.'],
  ['sms_backup_s', 'SMS backup, seconds', 'If the push has not reached the phone by then, an SMS with a link follows.'],
  ['confirm_window_s', 'Type A confirm window, seconds', 'How long a stock-list shop has to confirm an order with one tap.'],
  ['pings_per_hour', 'Pings per shop per hour', 'The limit that keeps the app from turning into noise.'],
  ['stale_days', 'Stock goes stale after, days', 'Older stock rows show as “likely available”, not “in stock”.'],
  ['commission_pct', 'Commission, percent', 'A placeholder. The real rate is still to be decided.'],
  ['delivery_target_min', 'Delivery target, minutes', 'Shown to customers as a target, not a promise.']
]

export function Settings() {
  const [values, setValues] = useState<Record<string, string> | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const { busy, error, run } = useAction()
  useEffect(() => {
    api<Record<string, number>>('/admin/settings').then(v => setValues(Object.fromEntries(Object.entries(v).map(([k, n]) => [k, String(n)])))).catch(() => {})
  }, [])
  if (!values) return <Loading />
  const save = (patch?: Record<string, number>) =>
    run('save', async () => {
      const body = patch ?? Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)]))
      const next = await api<Record<string, number>>('/admin/settings', body)
      setValues(Object.fromEntries(Object.entries(next).map(([k, n]) => [k, String(n)])))
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    })
  return (
    <Section title='Settings' lede='How pings, holds and payouts behave. These are the plan’s starting values, meant to be tuned during the pilot. Autopilot is for the local demo only.'>
      <div className='k-panel k-stack'>
        <div className='k-grid2 k-grid2--fold'>
          {FIELDS.map(([key, label, hint]) => (
            <Field key={key} label={label} hint={hint}>
              <input className='k-input k-num' inputMode='decimal' value={values[key] ?? ''} onChange={e => setValues({ ...values, [key]: e.target.value.replace(/[^\d.]/g, '') })} />
            </Field>
          ))}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className='k-row'>
          <Btn busy={busy === 'save'} onClick={() => save()}>Save settings</Btn>
          {saved ? <span className='k-small' role='status'>Saved.</span> : null}
        </div>
      </div>

      <div className='k-local k-stack'>
        <p><b>Local build.</b> These two only exist so the whole flow can be run by one person on one machine.</p>
        <Switch on={values.autopilot === '1'} onChange={v => save({ autopilot: v ? 1 : 0 })} label='Autopilot: shops answer pings, and riders and the garage finish jobs, by themselves' />
        <Field label='Seconds between autopilot steps'>
          <input className='k-input k-num' style={{ maxWidth: 140 }} inputMode='numeric' value={values.auto_step_s ?? ''} onChange={e => setValues({ ...values, auto_step_s: e.target.value.replace(/\D/g, '') })} />
        </Field>
        <p>With autopilot off, new requests and orders wait for a person: answer pings in the Partner app, assign riders on the order board, and finish jobs on the rider page.</p>
        {confirmReset ? (
          <div className='k-row'>
            <span>Erase every order, ping and edit, and seed the demo data again?</span>
            <Btn size='sm' busy={busy === 'reset'} onClick={() => run('reset', async () => { await api('/demo/reset', {}); window.location.reload() })}>Yes, reset</Btn>
            <Btn size='sm' tone='line' onClick={() => setConfirmReset(false)}>Keep it</Btn>
          </div>
        ) : (
          <button type='button' className='k-link' style={{ alignSelf: 'flex-start' }} onClick={() => setConfirmReset(true)}>Reset the demo data</button>
        )}
      </div>
    </Section>
  )
}
