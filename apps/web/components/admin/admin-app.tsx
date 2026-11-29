'use client'

/**
 * Admin and garage ERP (plan §8, Phase 1): the live order board with manual rider assignment,
 * live pings, shop onboarding, the catalog editor, match review, the part request desk, hub
 * stock, the garage, zones and pin codes, the settlement report and the tunable settings.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { api, dateTime, rupees, slotLabel, STATUS_LABEL, timeOf, useAction, useNow, usePoll } from '@/lib/client/api'
import { Brand, Btn, Chip, ErrorNote, Loading, LocalNote, Switch } from '@/components/pk/ui'
import { Catalog, Desk, HubStock, Matches, Settings, Zones } from './admin-catalog'
import { Account, AdminLogin, MapView, Riders, Team, type TeamMe } from './admin-more'
import { Section } from './section'

type Overview = { activeOrders: number; liveRequests: number; needRider: number; deskOrders: number; pendingShops: number; reviewLines: number; partRequests: number; unpaid: number; autopilot: boolean }

// ---------- orders ----------
type Rider = { id: number; name: string; active: boolean; jobs: number }
type BoardOrder = {
  id: number; code: string; status: string; routing: string | null; active: boolean; title: string; partNumber: string; vehicle: string
  customer: string; phone: string; pincode: string; delivery: string; payment: string; price: number; commission: number; store: string
  source: string; pickupCode: string; rider: { id: number; name: string; token: string } | null; slot: { at: string; bay: string } | null
  autopilot: boolean; events: { status: string; note: string | null; at: string }[]; minutes: number | null; createdAt: string; updatedAt: string
}
const SOURCE: Record<string, string> = { TYPE_A: 'Type A shop', TYPE_B: 'Type B shop', HUB_STOCK: 'Hub stock', HUB_DESK: 'Hub desk' }

function Orders() {
  const { data, reload } = usePoll<{ orders: BoardOrder[]; riders: Rider[] }>('/admin/orders', 2000)
  const { busy, error, run } = useAction()
  const [pick, setPick] = useState<Record<number, string>>({})
  const [showDone, setShowDone] = useState(false)
  if (!data) return <Loading />
  const act = (key: string, path: string, body: unknown = {}) => run(key, async () => { await api(path, body); await reload() })
  const live = data.orders.filter(o => o.active)
  const done = data.orders.filter(o => !o.active)

  const card = (o: BoardOrder) => (
    <article key={o.id} className='k-panel k-stack' style={{ gap: 12 }}>
      <div className='k-row k-row--between'>
        <div className='k-row' style={{ gap: 10 }}>
          <span className='k-mono'>{o.code}</span>
          <Chip tone={o.active ? 'solid' : 'soft'}>{STATUS_LABEL[o.status] ?? o.status}{o.routing ? (o.routing === 'CONFIRM' ? ', waiting on confirm' : ', pinging shops') : ''}</Chip>
          {o.minutes !== null ? <span className='k-mono k-soft'>{o.minutes} min door to door</span> : null}
        </div>
        <span className='k-mono k-soft'>{dateTime(o.createdAt)}</span>
      </div>
      <div className='k-grid2 k-grid2--fold'>
        <dl className='k-dl'>
          <dt>Part</dt><dd>{o.title}<br /><span className='k-mono k-soft'>{o.partNumber}</span></dd>
          <dt>Vehicle</dt><dd>{o.vehicle || 'Not given'}</dd>
          <dt>Customer</dt><dd>{o.customer} · <span className='k-mono'>{o.phone}</span> · {o.pincode}</dd>
        </dl>
        <dl className='k-dl'>
          <dt>Supplier</dt><dd>{o.routing === 'WAVE' ? `Looking for a shop. ${o.store} could not supply` : `${o.store} · ${SOURCE[o.source] ?? o.source}`}</dd>
          <dt>Money</dt><dd><span className='k-num'>{rupees(o.price)}</span> {o.payment === 'cod' ? 'cash' : o.payment} · commission <span className='k-num'>{rupees(o.commission)}</span></dd>
          <dt>{o.delivery === 'garage' ? 'Fit at garage' : 'To the door'}</dt>
          <dd>{o.rider ? <>{o.rider.name} · <Link className='k-link' href={`/r/${o.rider.token}`} target='_blank'>rider page</Link></> : 'No rider yet'}{o.slot ? ` · ${slotLabel(o.slot.at)}` : ''}</dd>
        </dl>
      </div>
      {o.active ? (
        <div className='k-row' style={{ gap: 10 }}>
          {['SHOP_CONFIRMED', 'RIDER_ASSIGNED'].includes(o.status) ? (
            <>
              <select className='k-select k-select--sm' style={{ width: 'auto' }} value={pick[o.id] ?? ''} onChange={e => setPick({ ...pick, [o.id]: e.target.value })} aria-label='Rider'>
                <option value=''>Nearest free rider</option>
                {data.riders.filter(r => r.active).map(r => <option key={r.id} value={r.id}>{r.name}{r.jobs ? ` (${r.jobs} on)` : ''}</option>)}
              </select>
              <Btn size='sm' busy={busy === `as-${o.id}`} onClick={() => act(`as-${o.id}`, `/admin/orders/${o.id}/assign`, { riderId: pick[o.id] || undefined })}>
                {o.status === 'RIDER_ASSIGNED' ? 'Reassign' : 'Assign rider'}
              </Btn>
              <span className='k-mono k-soft'>Pickup code {o.pickupCode}</span>
            </>
          ) : null}
          {o.status === 'HUB_FALLBACK' ? <Btn size='sm' busy={busy === `src-${o.id}`} onClick={() => act(`src-${o.id}`, `/admin/orders/${o.id}/sourced`)}>Desk has sourced it</Btn> : null}
          {o.status === 'SLOT_BOOKED' ? <Btn size='sm' busy={busy === `in-${o.id}`} onClick={() => act(`in-${o.id}`, `/admin/orders/${o.id}/installed`)}>Mark fitted</Btn> : null}
          {['PLACED', 'NO_SHOP_FOUND', 'HUB_FALLBACK', 'SHOP_CONFIRMED', 'RIDER_ASSIGNED'].includes(o.status) ? (
            <Btn size='sm' tone='line' busy={busy === `x-${o.id}`} onClick={() => act(`x-${o.id}`, `/admin/orders/${o.id}/cancel`)}>Cancel{o.payment === 'cod' ? '' : ' and refund'}</Btn>
          ) : null}
          <span style={{ marginLeft: 'auto' }}>
            <Switch on={o.autopilot} label='Autopilot' onChange={v => act(`ap-${o.id}`, `/admin/orders/${o.id}/autopilot`, { on: v })} />
          </span>
        </div>
      ) : null}
      <details>
        <summary className='k-link k-small' style={{ cursor: 'pointer' }}>Timeline, {o.events.length} events</summary>
        <ol className='k-steps' style={{ marginTop: 12 }}>
          {o.events.map((e, i) => (
            <li key={i} data-state='done'><b>{STATUS_LABEL[e.status] ?? e.status}</b>{e.note ? <span>{e.note}</span> : null}<time dateTime={e.at}>{timeOf(e.at)}</time></li>
          ))}
        </ol>
      </details>
    </article>
  )

  return (
    <Section title='Order board' lede='Every order that is moving. Assign riders by hand here; the status and the timeline update as shops and riders act.'>
      <ErrorNote>{error}</ErrorNote>
      {live.length ? live.map(card) : <div className='k-empty'>Nothing is moving right now. Place an order from the storefront and it appears here.</div>}
      {done.length ? (
        <>
          <button type='button' className='k-link k-small' style={{ alignSelf: 'flex-start' }} onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} {done.length} finished orders</button>
          {showDone ? done.map(card) : null}
        </>
      ) : null}
    </Section>
  )
}

// ---------- live pings ----------
type LiveRequest = {
  id: number; publicId: string; status: string; source: string | null; wave: number; title: string; partNumber: string; vehicle: string
  pincode: string; winner: string | null; holdUntil: string | null; createdAt: string
  pings: { store: string; wave: number; status: string; ms: number | null; sms: boolean; auto: boolean }[]
}
const REQ: Record<string, string> = { PINGING: 'Pinging shops', OFFERED: 'Offer open', ORDERED: 'Ordered', RELEASED: 'Released' }
const PING: Record<string, ['solid' | 'line' | 'dash' | 'soft', string]> = { PENDING: ['dash', 'Asked'], YES: ['solid', 'Yes'], NO: ['line', 'No'], EXPIRED: ['soft', 'No answer'] }

function Pings() {
  const { data, skew } = usePoll<{ requests: LiveRequest[] }>('/admin/requests', 1500)
  const now = useNow(skew)
  if (!data) return <Loading />
  return (
    <Section title='Live pings' lede='Each customer request and the shops asked. The first Yes wins; later Yes answers stay as backups.'>
      {data.requests.length ? data.requests.map(r => (
        <article key={r.id} className='k-panel k-stack' style={{ gap: 12 }}>
          <div className='k-row k-row--between'>
            <div className='k-row' style={{ gap: 10 }}>
              <Chip tone={r.status === 'PINGING' ? 'dash' : r.status === 'OFFERED' ? 'solid' : 'soft'}>{REQ[r.status] ?? r.status}</Chip>
              <span style={{ fontWeight: 500 }}>{r.title}</span>
              <span className='k-mono k-soft'>{r.partNumber}</span>
            </div>
            <span className='k-mono k-soft'>{r.pincode} · {timeOf(r.createdAt)}</span>
          </div>
          <p className='k-small k-soft'>
            {r.vehicle}{r.winner ? ` · ${SOURCE[r.source ?? ''] ?? ''}: ${r.winner}` : ''}
            {r.status === 'OFFERED' && r.holdUntil && now ? ` · hold ends in ${Math.max(0, Math.ceil((Date.parse(r.holdUntil) - now) / 1000))}s` : ''}
          </p>
          {r.pings.length ? (
            <div className='k-row' style={{ gap: 8 }}>
              {r.pings.map((p, i) => (
                <span key={i} className={`k-chip${PING[p.status][0] === 'line' ? '' : ` k-chip--${PING[p.status][0]}`}`} title={`Wave ${p.wave}${p.auto ? ', autopilot' : ''}`}>
                  {p.store}: {PING[p.status][1]}{p.ms ? ` ${(p.ms / 1000).toFixed(0)}s` : ''}{p.sms ? ' · SMS' : ''}
                </span>
              ))}
            </div>
          ) : (
            <p className='k-small k-soft'>No pings needed: answered from a stock list or the hub.</p>
          )}
        </article>
      )) : <div className='k-empty'>No requests yet.</div>}
    </Section>
  )
}

// ---------- shops ----------
type Shop = {
  id: number; name: string; owner: string; area: string; type: string; mode: string; software: string | null; status: string; open: boolean
  answerScore: number; categories: { name: string; brands: string }[]; pincode: string | null; gstin: string | null; joinedAt: string
  pings: { total: number; yes: number; no: number; missed: number }; stockLines: number
  typeLabel: string; demo: boolean; health: { pingsThisHour: number; pingLimit: number; pushDevice: boolean; problems: string[] } | null
}

function Shops() {
  const { data, reload } = usePoll<{ stores: Shop[] }>('/admin/stores', 5000)
  const { busy, error, run } = useAction()
  if (!data) return <Loading />
  const act = (id: number, body: unknown) => run(`s-${id}`, async () => { await api(`/admin/stores/${id}`, body); await reload() })
  return (
    <Section title='Shops' lede='Approve new shops and see how each one is doing. Type A: we hold its stock list, so customers get an instant answer and the shop confirms with one tap. Type B: no stock list, so we ask it by ping. Demo listings are real shop names with made-up stock.' aside={<Link className='k-btn k-btn--line k-btn--sm' href='/partner/join' target='_blank'>Onboarding form</Link>}>
      <ErrorNote>{error}</ErrorNote>
      <div className='k-panel'>
        <div className='k-tablewrap'>
          <table className='k-table'>
            <thead><tr><th>Shop</th><th>Type</th><th>Deals in</th><th className='k-r' title='Yes, No, Missed'>Pings (Y N M)</th><th className='k-r' title='Share of pings answered'>Answer score</th><th>State</th><th /></tr></thead>
            <tbody>
              {data.stores.map(s => (
                <tr key={s.id}>
                  <td><b style={{ fontWeight: 500 }}>{s.name}</b>{s.demo ? <> <Chip tone='soft'>Demo listing</Chip></> : null}<br /><span className='k-soft'>{s.area} {s.pincode ?? ''}</span>{s.health?.problems.length ? <><br /><span className='k-small' title={s.health.problems.join(' ')}>Not getting pings: {s.health.problems[0]}</span></> : null}</td>
                  <td>{s.type === 'HUB' ? <Chip tone='solid'>Parts Kart hub</Chip> : <Chip>{s.typeLabel}</Chip>}{s.software ? <><br /><span className='k-mono k-soft'>{s.software}</span></> : null}</td>
                  <td className='k-small k-soft' style={{ maxWidth: 260 }}>{s.categories.map(c => c.name).join(', ')}<br /><span className='k-mono'>{s.stockLines} stock lines</span></td>
                  <td className='k-r k-mono'>{s.pings.total ? `${s.pings.yes}Y ${s.pings.no}N ${s.pings.missed}M` : '0'}</td>
                  <td className='k-r k-num'>{s.type === 'HUB' ? '' : `${s.answerScore}%`}</td>
                  <td><Chip tone={s.status === 'ACTIVE' ? (s.open ? 'line' : 'soft') : 'dash'}>{s.status === 'ACTIVE' ? (s.open ? 'Open' : 'Closed') : s.status === 'PENDING' ? 'Waiting' : 'Rejected'}</Chip></td>
                  <td>
                    {s.type === 'HUB' ? null : s.status === 'PENDING' ? (
                      <div className='k-row' style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <Btn size='sm' busy={busy === `s-${s.id}`} onClick={() => act(s.id, { status: 'ACTIVE' })}>Approve</Btn>
                        <Btn size='sm' tone='line' onClick={() => act(s.id, { status: 'REJECTED' })}>Reject</Btn>
                      </div>
                    ) : (
                      <Btn size='sm' tone='ghost' onClick={() => act(s.id, { mode: s.mode === 'SYNCED' ? 'PING' : 'SYNCED' })}>Make Type {s.type === 'A' ? 'B' : 'A'}</Btn>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Section>
  )
}

// ---------- garage ----------
type GarageOrder = { id: number; code: string; status: string; title: string; partNumber: string; vehicle: string; customer: string; payment: string; price: number; slot: { at: string; bay: string } | null }

function Garage() {
  const { data, reload } = usePoll<{ orders: GarageOrder[] }>('/admin/garage', 4000)
  const { busy, error, run } = useAction()
  if (!data) return <Loading />
  return (
    <Section title='Garage' lede='Parts delivered to the flagship garage for fitting. The customer picks a slot once the part arrives.'>
      <ErrorNote>{error}</ErrorNote>
      {data.orders.length ? (
        <div className='k-panel'>
          <div className='k-tablewrap'>
            <table className='k-table'>
              <thead><tr><th>Order</th><th>Part</th><th>Customer</th><th>Slot</th><th>State</th><th /></tr></thead>
              <tbody>
                {data.orders.map(o => (
                  <tr key={o.id}>
                    <td className='k-mono'>{o.code}</td>
                    <td>{o.title}<br /><span className='k-soft'>{o.vehicle}</span></td>
                    <td>{o.customer}{o.payment === 'cod' ? <><br /><span className='k-soft'>Collect {rupees(o.price)}</span></> : null}</td>
                    <td>{o.slot ? `${slotLabel(o.slot.at)}, ${o.slot.bay}` : 'Not picked yet'}</td>
                    <td><Chip tone={o.status === 'INSTALLED' ? 'soft' : 'solid'}>{STATUS_LABEL[o.status]}</Chip></td>
                    <td>{o.status === 'SLOT_BOOKED' ? <Btn size='sm' busy={busy === `g-${o.id}`} onClick={() => run(`g-${o.id}`, async () => { await api(`/admin/orders/${o.id}/installed`, {}); await reload() })}>Mark fitted</Btn> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : <div className='k-empty'>No garage jobs yet. Order a part with “Deliver and fit at the garage” to see one here.</div>}
    </Section>
  )
}

// ---------- payouts ----------
type PayoutReport = {
  commissionPct: number; unpaidTotal: number; unpaidDays: string[]
  unpaid: { storeId: number; store: string; day: string; orders: number; sales: number; commission: number; payout: number }[]
  paid: { id: number; store: string; day: string; orders: number; sales: number; commission: number; payout: number; ref: string; paidAt: string }[]
}

function Payouts() {
  const { data, reload } = usePoll<PayoutReport>('/admin/payouts', 6000)
  const { busy, error, run } = useAction()
  if (!data) return <Loading />
  const table = (rows: { store: string; day: string; orders: number; sales: number; commission: number; payout: number; ref?: string }[]) => (
    <div className='k-tablewrap'>
      <table className='k-table'>
        <thead><tr><th>Day</th><th>Shop</th><th className='k-r'>Orders</th><th className='k-r'>Sales</th><th className='k-r'>Commission</th><th className='k-r'>Payout</th>{rows[0]?.ref ? <th>Reference</th> : null}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className='k-mono'>{r.day}</td><td>{r.store}</td><td className='k-r k-num'>{r.orders}</td>
              <td className='k-r k-num'>{rupees(r.sales)}</td><td className='k-r k-num'>{rupees(r.commission)}</td><td className='k-r k-num'>{rupees(r.payout)}</td>
              {r.ref ? <td className='k-mono k-soft'>{r.ref}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  return (
    <Section title='Shop payouts' lede={`Each day we pay every shop its sales minus our commission, currently ${data.commissionPct}%. The commission rate is still an open decision; change it in Settings.`}>
      <ErrorNote>{error}</ErrorNote>
      <div className='k-panel k-stack'>
        <div className='k-row k-row--between'>
          <h2 className='k-h2'>To pay: <span className='k-num'>{rupees(data.unpaidTotal)}</span></h2>
          <Btn size='sm' busy={busy === 'settle'} disabled={!data.unpaid.length} onClick={() => run('settle', async () => { await api('/admin/payouts/settle', {}); await reload() })}>Run the daily payout</Btn>
        </div>
        {data.unpaid.length ? table(data.unpaid) : <p className='k-soft'>Every delivered order has been paid out.</p>}
        <LocalNote><b>Local build.</b> Razorpay Route is not connected. Running the payout records the settlement and tells each shop; no money moves.</LocalNote>
      </div>
      {data.paid.length ? <div className='k-panel k-stack'><h2 className='k-h2'>Paid</h2>{table(data.paid)}</div> : null}
    </Section>
  )
}

// ---------- reports ----------
type NoPart = { id: number; title: string; partNumber: string; price: number; mrp: number; pings: number; yes: number; no: number; missed: number; noShare: number }

function Reports() {
  const { data } = usePoll<{ parts: NoPart[] }>('/admin/reports/no-answers', 8000)
  if (!data) return <Loading />
  return (
    <Section title='Parts shops say No to' lede='A shop that finds the payout too low taps No. A high share of No answers is a sign the catalog price is set too low.'>
      {data.parts.length ? (
        <div className='k-panel'>
          <div className='k-tablewrap'>
            <table className='k-table'>
              <thead><tr><th>Part</th><th className='k-r'>Price</th><th className='k-r'>MRP</th><th className='k-r'>Pings</th><th className='k-r'>Yes</th><th className='k-r'>No</th><th className='k-r'>Missed</th><th className='k-r'>No share</th></tr></thead>
              <tbody>
                {data.parts.map(p => (
                  <tr key={p.id}>
                    <td>{p.title}<br /><span className='k-mono k-soft'>{p.partNumber}</span></td>
                    <td className='k-r k-num'>{rupees(p.price)}</td><td className='k-r k-num'>{rupees(p.mrp)}</td><td className='k-r k-num'>{p.pings}</td>
                    <td className='k-r k-num'>{p.yes}</td><td className='k-r k-num'>{p.no}</td><td className='k-r k-num'>{p.missed}</td>
                    <td className='k-r'><Chip tone={p.noShare >= 60 ? 'solid' : 'line'}>{p.noShare}%</Chip></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : <div className='k-empty'>Not enough ping answers yet.</div>}
    </Section>
  )
}

// ---------- outbox ----------
export type Message = { id: number; channel: string; audience: string; to_label: string; title: string; body: string; link: string | null; created_at: string }

export function MessageList({ messages }: { messages: Message[] }) {
  if (!messages.length) return <div className='k-empty'>Nothing sent yet.</div>
  return (
    <div className='k-panel'>
      <ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {messages.map(m => (
          <li key={m.id} className='k-row k-row--top' style={{ flexWrap: 'nowrap', padding: '12px 0' }}>
            <Chip tone={m.channel === 'sms' ? 'solid' : 'line'}>{m.channel === 'sms' ? 'SMS' : 'Push'}</Chip>
            <div className='k-grow'>
              <p className='k-small'><b style={{ fontWeight: 500 }}>{m.title}</b> <span className='k-soft'>to {m.to_label}</span></p>
              <p className='k-small k-soft'>{m.body} {m.link ? <Link className='k-link' href={m.link} target='_blank'>{m.link}</Link> : null}</p>
            </div>
            <span className='k-mono k-soft'>{timeOf(m.created_at)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Outbox() {
  const { data } = usePoll<{ messages: Message[] }>('/admin/outbox', 2500)
  if (!data) return <Loading />
  return (
    <Section title='Messages sent' lede='Every phone notification and SMS the system sends: pings, the backup SMS, order updates, rider jobs and login codes.'>
      <LocalNote><b>Delivery.</b> Phone notifications go out through Expo push to shops and riders who have the app installed. SMS is not connected yet (no SMS provider), so SMS lines are only recorded here. The links work.</LocalNote>
      <MessageList messages={data.messages} />
    </Section>
  )
}

// ---------- shell ----------
// Grouped by the job at hand. `perm` is what the team role needs; the API checks the same thing.
const GROUPS = [
  { title: 'Today', items: [
    ['orders', 'Order board', 'Every moving order. Assign riders, cancel, follow the timeline.', 'orders'],
    ['pings', 'Live pings', 'Customer requests and which shops were asked, live.', 'pings'],
    ['garage', 'Garage', 'Parts waiting to be fitted at the flagship garage.', 'garage'],
    ['desk', 'Part requests', 'Parts outside the catalog, sourced by hand.', 'desk']
  ] },
  { title: 'Shops and stock', items: [
    ['shops', 'Shops', 'Approve shops; Type A (stock list) and Type B (pings).', 'shops'],
    ['matches', 'Stock list review', 'Uploaded stock lines the importer was unsure about.', 'matches'],
    ['hub', 'Garage stock', 'The flagship garage’s own buffer stock.', 'hub']
  ] },
  { title: 'Delivery', items: [
    ['riders', 'Riders', 'Who is on duty, their jobs, add or switch off riders.', 'riders'],
    ['map', 'Map', 'Shops, the garage and riders on a Google map.', 'orders']
  ] },
  { title: 'Catalog and money', items: [
    ['catalog', 'Parts catalog', 'Parts, prices and which cars they fit.', 'catalog'],
    ['payouts', 'Shop payouts', 'What each shop is owed; pay the daily settlement.', 'payouts'],
    ['reports', 'Reports', 'Parts shops keep saying No to.', 'reports']
  ] },
  { title: 'Setup', items: [
    ['zones', 'Delivery areas', 'Zones, their radius, and the pin codes we serve.', 'zones'],
    ['settings', 'Settings', 'Ping waves, holds, commission and autopilot.', 'settings'],
    ['team', 'Team', 'Who can sign in here, and their role.', 'team'],
    ['outbox', 'Messages sent', 'Every notification and SMS the system sent.', 'outbox'],
    ['account', 'My account', 'Your profile and password.', '']
  ] }
] as const
type Tab = (typeof GROUPS)[number]['items'][number][0]
const ALL_TABS = GROUPS.flatMap(g => g.items.map(i => i[0])) as Tab[]

function subscribeHash(listener: () => void) {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

function Dashboard({ me, onSignOut, onChanged }: { me: TeamMe; onSignOut: () => void; onChanged: () => void }) {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => '')
  const allowed = (perm: string) => !perm || me.permissions.includes(perm)
  const groups = GROUPS.map(g => ({ ...g, items: g.items.filter(i => allowed(i[3])) })).filter(g => g.items.length)
  const visible = groups.flatMap(g => g.items.map(i => i[0])) as Tab[]
  const tab: Tab = ALL_TABS.includes(hash as Tab) && visible.includes(hash as Tab) ? (hash as Tab) : 'orders'
  const { data: ov } = usePoll<Overview>('/admin/overview', 3000)
  const badge: Partial<Record<Tab, number>> = ov
    ? { orders: ov.activeOrders, pings: ov.liveRequests, shops: ov.pendingShops, matches: ov.reviewLines, desk: ov.partRequests }
    : {}
  const go = (t: Tab) => {
    window.history.pushState(null, '', `#${t}`)
    window.dispatchEvent(new Event('hashchange'))
    window.scrollTo({ top: 0 })
  }
  return (
    <>
      <header className='k-top'>
        <Brand sub='Admin' href='/admin' />
        <nav className='k-top__nav'>
          {ov ? <span className='k-chip' title='Local demo: shops, riders and the garage act by themselves'>{ov.autopilot ? 'Demo autopilot on' : 'Demo autopilot off'}</span> : null}
          <span className='k-soft k-small'>{me.name} · {me.role === 'admin' ? 'Admin' : 'Garage staff'}</span>
          <Link href='/demo'>Demo guide</Link>
          <button type='button' onClick={onSignOut}>Sign out</button>
        </nav>
      </header>
      <div className='k-admin'>
        <nav className='k-side' aria-label='Admin sections'>
          {groups.map(g => (
            <div key={g.title} className='k-stack' style={{ gap: 2, marginBottom: 12 }}>
              <p className='k-mono k-soft' style={{ padding: '0 12px', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{g.title}</p>
              {g.items.map(([key, label, hint]) => (
                <button key={key} type='button' aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)} title={hint}>
                  <span>{label}</span>
                  {badge[key] ? <span className='k-badge'>{badge[key]}</span> : null}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <main className='k-main'>
          {tab === 'orders' ? (
            <div className='k-stack k-stack--lg'>
              {ov ? (
                <div className='k-stats'>
                  <div className='k-stat'><b className='k-num'>{ov.activeOrders}</b><span>Orders moving</span></div>
                  <div className='k-stat'><b className='k-num'>{ov.needRider}</b><span>Need a rider</span></div>
                  <div className='k-stat'><b className='k-num'>{ov.deskOrders}</b><span>With the garage desk</span></div>
                  <div className='k-stat'><b className='k-num'>{ov.liveRequests}</b><span>Requests open</span></div>
                  <div className='k-stat'><b className='k-num'>{rupees(ov.unpaid)}</b><span>Owed to shops</span></div>
                </div>
              ) : null}
              <Orders />
            </div>
          ) : null}
          {tab === 'pings' ? <Pings /> : null}
          {tab === 'shops' ? <Shops /> : null}
          {tab === 'catalog' ? <Catalog /> : null}
          {tab === 'matches' ? <Matches /> : null}
          {tab === 'desk' ? <Desk /> : null}
          {tab === 'hub' ? <HubStock /> : null}
          {tab === 'garage' ? <Garage /> : null}
          {tab === 'zones' ? <Zones /> : null}
          {tab === 'payouts' ? <Payouts /> : null}
          {tab === 'reports' ? <Reports /> : null}
          {tab === 'outbox' ? <Outbox /> : null}
          {tab === 'settings' ? <Settings /> : null}
          {tab === 'riders' ? <Riders /> : null}
          {tab === 'map' ? <MapView /> : null}
          {tab === 'team' ? <Team me={me} /> : null}
          {tab === 'account' ? <Account me={me} onChanged={onChanged} /> : null}
        </main>
      </div>
    </>
  )
}

export default function AdminApp() {
  const [me, setMe] = useState<TeamMe | null | 'loading'>('loading')
  const [demo, setDemo] = useState<{ name: string; role: string; email: string }[]>([])
  const load = () =>
    api<{ user: TeamMe | null }>('/auth/me?realm=admin').then(o => setMe(o.user)).catch(() => setMe(null))
  useEffect(() => {
    load()
    api<{ accounts: { team: { name: string; role: string; email: string }[] } }>('/demo').then(d => setDemo(d.accounts.team)).catch(() => setDemo([]))
  }, [])
  const signOut = async () => {
    await api('/auth/logout', { realm: 'admin' }).catch(() => {})
    setMe(null)
  }
  return (
    <div className='k-app'>
      {me === 'loading' ? <Loading /> : me === null ? (
        <>
          <header className='k-top'><Brand sub='Admin' /></header>
          <main className='k-page k-page--narrow'>
            <div className='k-panel'>
              <AdminLogin demo={demo} onDone={load} />
            </div>
          </main>
        </>
      ) : (
        <Dashboard me={me} onSignOut={signOut} onChanged={load} />
      )}
    </div>
  )
}
