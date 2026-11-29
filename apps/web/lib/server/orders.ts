/**
 * Orders from checkout to payout (plan §3, §11; modules: orders, routing, dispatch, payments, garage).
 *
 *   PLACED -> SHOP_CONFIRMED -> RIDER_ASSIGNED -> PICKED_UP -> DELIVERED
 *                                                          \-> AT_GARAGE -> SLOT_BOOKED -> INSTALLED
 *   Side exits: NO_SHOP_FOUND -> HUB_FALLBACK, CANCELLED, REFUNDED
 *
 * REQUESTED and OFFERED happen before the order exists; their times are copied into order_events
 * so one table still holds the whole timeline.
 */

import { all, get, run, tx } from './db'
import { dayOf, digits, fail, int, iso, km, ms, nowMs, round1, setting, str, token } from './core'
import { findPin, partById, partDto, vehicleLabel } from './catalog'
import { notify } from './notify'
import {
  commissionFor, createPing, hubStore, instantSources, penaliseWrongYes, personAt, pingCandidates, requestByPublicId, storeById,
  type PingRow, type StoreRow
} from './pings'
import type { User } from './auth'

export type OrderRow = {
  id: number; code: string; request_id: number | null; user_id: number; part_id: number; store_id: number; source: string
  vehicle_model_id: number | null; year: number | null; fuel: string | null; pincode: string; zone_id: number; lat: number; lng: number
  customer_name: string; address: string; delivery: 'door' | 'garage'; payment: string; price: number; commission: number
  status: string; otp: string; route_state: string | null; route_wave: number; route_ends_at: string | null; auto_advance: number
  next_auto_at: string | null; invoice_file_id: number | null; cancel_reason: string | null; created_at: string; updated_at: string
}

type DeliveryRow = {
  id: number; order_id: number; rider_id: number; store_id: number; token: string; status: string; photo_file_id: number | null
  cash_collected: number; fail_reason: string | null; assigned_at: string; picked_at: string | null; dropped_at: string | null
}
type RiderRow = { id: number; user_id: number; city_id: number; name: string; lat: number; lng: number; is_active: number }

export const ACTIVE = ['PLACED', 'NO_SHOP_FOUND', 'HUB_FALLBACK', 'SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'AT_GARAGE', 'SLOT_BOOKED']
const CANCELLABLE = ['PLACED', 'NO_SHOP_FOUND', 'HUB_FALLBACK', 'SHOP_CONFIRMED', 'RIDER_ASSIGNED']

export const orderById = (id: number) => get<OrderRow>('SELECT * FROM orders WHERE id = ?', id)
export const orderByCode = (code: string) => get<OrderRow>('SELECT * FROM orders WHERE code = ?', str(code, 20).toUpperCase())

const vehicleOf = (o: { vehicle_model_id: number | null; year: number | null; fuel: string | null }) =>
  vehicleLabel(get('SELECT make, model FROM vehicle_models WHERE id = ?', o.vehicle_model_id), o.year, o.fuel)

const cityOfZone = (zoneId: number) => get<{ city_id: number; radius_km: number }>('SELECT city_id, radius_km FROM zones WHERE id = ?', zoneId)!

function event(orderId: number, status: string, note?: string | null, at?: string) {
  run('INSERT INTO order_events (order_id, status, note, at) VALUES (?, ?, ?, ?)', orderId, status, note ?? null, at ?? iso())
}

/** Every status change writes one row to order_events. */
function setStatus(orderId: number, status: string, note?: string | null) {
  const o = orderById(orderId)!
  const next = o.auto_advance ? iso(nowMs() + setting('auto_step_s') * 1000) : null
  run('UPDATE orders SET status = ?, updated_at = ?, next_auto_at = ? WHERE id = ?', status, iso(), next, orderId)
  event(orderId, status, note)
}

// ---------- payments ----------
// Razorpay in production. Locally the checkout sheet has two buttons: paid, or failed.
export function createPayment(user: User, input: Record<string, unknown>) {
  const req = requestByPublicId(str(input.requestId, 40))
  const method = str(input.method, 12)
  if (!['upi', 'card', 'netbanking'].includes(method)) fail(422, 'Pick UPI, card or netbanking.')
  if (req.status !== 'OFFERED') fail(409, 'This offer is no longer open. Check availability again.')
  const part = partById(req.part_id)!
  const ref = `order_LOCAL${token(8)}`
  const id = run(
    `INSERT INTO payments (request_id, user_id, method, amount, status, gateway_ref, created_at) VALUES (?, ?, ?, ?, 'CREATED', ?, ?)`,
    req.id, user.id, method, part.price, ref, iso()
  )
  return { id, amount: part.price, ref, method }
}

export function completePayment(user: User, paymentId: number, outcome: unknown) {
  const p = get<{ id: number; user_id: number; status: string }>('SELECT id, user_id, status FROM payments WHERE id = ?', paymentId)
  if (!p || p.user_id !== user.id) fail(404, 'Payment not found.')
  if (p!.status !== 'CREATED') fail(409, 'This payment is already closed.')
  if (outcome === 'success') {
    run(`UPDATE payments SET status = 'PAID', paid_at = ?, gateway_ref = ? WHERE id = ?`, iso(), `pay_LOCAL${token(8)}`, paymentId)
    return { status: 'PAID' }
  }
  run(`UPDATE payments SET status = 'FAILED' WHERE id = ?`, paymentId)
  return { status: 'FAILED' }
}

// ---------- placing an order ----------
function newCode(): string {
  for (;;) {
    const code = `PK-${digits(5)}`
    if (!get('SELECT 1 FROM orders WHERE code = ?', code)) return code
  }
}

export function placeOrder(user: User, input: Record<string, unknown>) {
  const req = requestByPublicId(str(input.requestId, 40))
  const delivery = str(input.delivery, 10)
  const payment = str(input.payment, 12)
  const name = str(input.name, 80)
  const address = str(input.address, 240)
  if (req.status === 'ORDERED') fail(409, 'This part is already ordered.')
  if (req.status !== 'OFFERED' || ms(req.hold_until) < nowMs()) fail(409, 'The hold on this part has run out. Check availability again.')
  if (delivery !== 'door' && delivery !== 'garage') fail(422, 'Choose home delivery or fitting at the garage.')
  if (!['upi', 'card', 'netbanking', 'cod'].includes(payment)) fail(422, 'Choose how you want to pay.')
  if (!name) fail(422, 'Tell us the name for this order.')
  if (delivery === 'door' && address.length < 6) fail(422, 'Add the delivery address.')

  const part = partById(req.part_id)!
  const store = storeById(req.winner_store_id!)!
  const source = req.source!
  const pay =
    payment === 'cod'
      ? null
      : get<{ id: number; status: string; method: string }>(
          `SELECT id, status, method FROM payments WHERE id = ? AND request_id = ? AND user_id = ? AND order_id IS NULL`,
          int(input.paymentId), req.id, user.id
        )
  if (payment !== 'cod' && pay?.status !== 'PAID') fail(402, 'The payment did not go through. Try again or choose cash on delivery.')

  return tx(() => {
    const now = iso()
    const auto = setting('autopilot') ? 1 : 0
    const orderId = run(
      `INSERT INTO orders (code, request_id, user_id, part_id, store_id, source, vehicle_model_id, year, fuel, pincode, zone_id, lat, lng,
         customer_name, address, delivery, payment, price, commission, status, otp, auto_advance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?)`,
      newCode(), req.id, user.id, part.id, store.id, source, req.vehicle_model_id, req.year, req.fuel, req.pincode, req.zone_id, req.lat, req.lng,
      name, address, delivery, payment, part.price, source.startsWith('HUB') ? 0 : commissionFor(part.price), digits(4), auto, now, now
    )
    event(orderId, 'REQUESTED', null, req.created_at)
    if (req.no_shop_at) event(orderId, 'NO_SHOP_FOUND', 'No shop said Yes in the ping waves', req.no_shop_at)
    event(
      orderId, 'OFFERED',
      { TYPE_A: 'On a shop stock list', TYPE_B: 'First Yes from a shop nearby', HUB_STOCK: 'In the garage buffer stock', HUB_DESK: 'Offered by the garage desk' }[source] ?? null,
      req.offered_at ?? now
    )
    event(orderId, 'PLACED', payment === 'cod' ? 'Cash on delivery' : `Paid by ${payment === 'upi' ? 'UPI' : payment}`, now)

    if (pay) run('UPDATE payments SET order_id = ? WHERE id = ?', orderId, pay.id)
    else run(`INSERT INTO payments (order_id, request_id, user_id, method, amount, status, created_at) VALUES (?, ?, ?, 'cod', ?, 'COD_PENDING', ?)`, orderId, req.id, user.id, part.price, now)
    run(`UPDATE part_requests SET status = 'ORDERED', order_id = ?, user_id = ? WHERE id = ?`, orderId, user.id, req.id)
    if (!user.name) run('UPDATE users SET name = ? WHERE id = ?', name, user.id)
    if (req.vehicle_model_id) {
      run('INSERT OR IGNORE INTO user_vehicles (user_id, vehicle_model_id, year, fuel) VALUES (?, ?, ?, ?)', user.id, req.vehicle_model_id, req.year, req.fuel)
    }

    const order = orderById(orderId)!
    notify('sms', 'customer', user.id, name, `Order ${order.code} placed`, `${part.brand} ${part.name} for ₹${part.price}. Track it here:`, `/order/${order.code}`)
    if (source === 'TYPE_B') shopConfirmed(orderId, store.id, 'The shop had already said Yes')
    else if (source === 'TYPE_A') sendConfirm(orderId, store)
    else if (source === 'HUB_STOCK') shopConfirmed(orderId, store.id, 'Packed from the garage buffer stock')
    else setStatus(orderId, 'HUB_FALLBACK', 'The garage desk is sourcing this part by hand')
    return { code: order.code }
  })
}

// ---------- routing: lock a shop to the order ----------
/** A Type A shop confirms with one tap, because its stock list may be out of date. */
function sendConfirm(orderId: number, store: StoreRow) {
  const o = orderById(orderId)!
  const windowS = setting('confirm_window_s')
  run(`UPDATE orders SET store_id = ?, source = 'TYPE_A', route_state = 'CONFIRM', route_ends_at = ?, updated_at = ? WHERE id = ?`, store.id, iso(nowMs() + windowS * 1000), iso(), orderId)
  createPing({ orderId, store, part: partById(o.part_id)!, kind: 'CONFIRM', wave: 0, windowS, auto: Boolean(o.auto_advance), vehicle: vehicleOf(o), orderCode: o.code })
}

function shopConfirmed(orderId: number, storeId: number, note: string) {
  const o = orderById(orderId)!
  const store = storeById(storeId)!
  const part = partById(o.part_id)!
  const hub = store.inventory_mode === 'HUB'
  const source = hub ? (o.source === 'HUB_DESK' ? 'HUB_DESK' : 'HUB_STOCK') : store.inventory_mode === 'SYNCED' ? 'TYPE_A' : 'TYPE_B'
  run(
    `UPDATE orders SET store_id = ?, source = ?, commission = ?, route_state = NULL, route_ends_at = NULL WHERE id = ?`,
    storeId, source, hub ? 0 : commissionFor(o.price), orderId
  )
  // Sale deduction: selling through us lowers our copy of the stock.
  run(
    `UPDATE store_inventory SET quantity = MAX(quantity - 1, 0), last_confirmed_at = ? WHERE store_id = ? AND part_id = ? AND quantity IS NOT NULL`,
    iso(), storeId, o.part_id
  )
  setStatus(orderId, 'SHOP_CONFIRMED', note)
  if (!hub) {
    notify('push', 'shop', store.id, store.name, 'Order confirmed, pack it', `${o.code}: ${part.brand} ${part.name} (${part.part_number}). A rider is on the way. The pickup code is in Orders.`, '/partner')
  }
}

function triedStores(o: OrderRow): number[] {
  const ids = new Set<number>()
  for (const r of all<{ store_id: number }>(`SELECT store_id FROM pings WHERE order_id = ? AND (status IN ('NO', 'EXPIRED') OR wrong_yes = 1)`, o.id)) ids.add(r.store_id)
  if (o.request_id) {
    for (const r of all<{ store_id: number }>(`SELECT store_id FROM pings WHERE request_id = ? AND order_id IS NULL AND (status IN ('NO', 'EXPIRED') OR wrong_yes = 1)`, o.request_id)) ids.add(r.store_id)
  }
  for (const r of all<{ store_id: number }>(`SELECT store_id FROM deliveries WHERE order_id = ? AND status = 'FAILED'`, o.id)) ids.add(r.store_id)
  return [...ids]
}

/**
 * The shop the order was with cannot supply it. Try, in order: a backup shop that already said
 * Yes, another shop with a stock list, a fresh ping wave, and last the hub.
 */
function reroute(orderId: number, failedStoreId: number | null, why: string) {
  const o = orderById(orderId)!
  if (!['PLACED', 'SHOP_CONFIRMED', 'RIDER_ASSIGNED'].includes(o.status)) return
  if (o.status !== 'PLACED') setStatus(orderId, 'PLACED', why)
  else event(orderId, 'PLACED', why)

  const tried = triedStores(o)
  if (failedStoreId && !tried.includes(failedStoreId)) tried.push(failedStoreId)
  const part = partById(o.part_id)!
  const zone = cityOfZone(o.zone_id)

  const backup = get<{ store_id: number }>(
    `SELECT p.store_id FROM pings p JOIN stores s ON s.id = p.store_id
     WHERE p.status = 'YES' AND p.wrong_yes = 0 AND p.kind = 'AVAILABILITY' AND (p.order_id = ? OR (p.request_id = ? AND p.order_id IS NULL))
       AND s.status = 'ACTIVE' AND p.store_id NOT IN (${tried.map(() => '?').join(',') || '-1'})
     ORDER BY p.answered_at LIMIT 1`,
    o.id, o.request_id, ...tried
  )
  if (backup) return shopConfirmed(orderId, backup.store_id, 'Moved to a backup shop that had also said Yes')

  const instant = instantSources(o.part_id, o.lat, o.lng, zone.city_id, zone.radius_km, tried)
  const typeA = instant.find(x => x.kind === 'TYPE_A')
  if (typeA) return sendConfirm(orderId, typeA.store)

  if (o.route_wave < setting('max_waves')) {
    const pinged = all<{ store_id: number }>('SELECT store_id FROM pings WHERE order_id = ? OR (request_id = ? AND order_id IS NULL)', o.id, o.request_id).map(r => r.store_id)
    const shops = pingCandidates(part, o.lat, o.lng, zone.city_id, zone.radius_km, [...new Set([...tried, ...pinged])]).slice(0, setting('wave_size'))
    if (shops.length) {
      const windowS = setting('wave_window_s')
      const wave = o.route_wave + 1
      const holdYes = shops.some(s => personAt(s.store))
      for (const s of shops) {
        createPing({ orderId, store: s.store, part, kind: 'AVAILABILITY', wave, windowS, auto: Boolean(o.auto_advance), vehicle: vehicleOf(o), orderCode: o.code, holdYes })
      }
      run(`UPDATE orders SET route_state = 'WAVE', route_wave = ?, route_ends_at = ?, updated_at = ? WHERE id = ?`, wave, iso(nowMs() + windowS * 1000), iso(), orderId)
      return
    }
  }

  const hub = hubStore(zone.city_id)
  if (instant.some(x => x.kind === 'HUB_STOCK')) return shopConfirmed(orderId, hub.id, 'Filled from the garage buffer stock')
  run(`UPDATE orders SET store_id = ?, source = 'HUB_DESK', commission = 0, route_state = NULL, route_ends_at = NULL WHERE id = ?`, hub.id, orderId)
  setStatus(orderId, 'NO_SHOP_FOUND', 'No other shop in the radius has it')
  setStatus(orderId, 'HUB_FALLBACK', 'The garage desk is sourcing this part by hand')
}

/** Called by the ping module when a shop answers a ping that belongs to an order. */
export function onOrderPingAnswer(ping: PingRow, answer: 'YES' | 'NO') {
  const o = orderById(ping.order_id!)
  if (!o || o.status !== 'PLACED') return
  if (ping.kind === 'CONFIRM') {
    if (o.route_state !== 'CONFIRM' || o.store_id !== ping.store_id) return
    if (answer === 'YES') return shopConfirmed(o.id, ping.store_id, 'The shop confirmed with one tap')
    // The stock list was wrong. Correct our copy and move on.
    run(`UPDATE store_inventory SET quantity = 0, last_confirmed_at = ? WHERE store_id = ? AND part_id = ?`, iso(), ping.store_id, o.part_id)
    return reroute(o.id, ping.store_id, 'The shop said No on confirm. Finding another shop')
  }
  if (answer === 'YES' && o.route_state === 'WAVE') shopConfirmed(o.id, ping.store_id, 'A shop nearby said Yes')
}

export function onOrderPingExpired(ping: PingRow) {
  const o = orderById(ping.order_id!)
  if (!o || o.status !== 'PLACED') return
  if (ping.kind === 'CONFIRM' && o.route_state === 'CONFIRM' && o.store_id === ping.store_id) {
    reroute(o.id, ping.store_id, 'The shop did not confirm in time. Finding another shop')
  }
}

// ---------- dispatch ----------
export const riderById = (id: number) => get<RiderRow>('SELECT * FROM riders WHERE id = ?', id)

function pickRider(cityId: number, store: StoreRow): RiderRow | undefined {
  const riders = all<RiderRow & { busy: number }>(
    `SELECT r.*, (SELECT COUNT(*) FROM deliveries d WHERE d.rider_id = r.id AND d.status IN ('ASSIGNED', 'PICKED_UP')) busy
     FROM riders r WHERE r.city_id = ? AND r.is_active = 1`,
    cityId
  )
  return riders.sort((a, b) => a.busy - b.busy || km(a.lat, a.lng, store.lat, store.lng) - km(b.lat, b.lng, store.lat, store.lng))[0]
}

/** Phase 1 is manual assignment from the order board. Without a rider id, the nearest free rider is taken. */
export function assignRider(orderId: number, riderId?: number) {
  return tx(() => {
    const o = orderById(orderId) ?? fail(404, 'Order not found.')
    if (!['SHOP_CONFIRMED', 'RIDER_ASSIGNED'].includes(o.status)) fail(409, 'A rider can be assigned once the shop has confirmed.')
    const store = storeById(o.store_id)!
    const rider = riderId ? riderById(riderId) : pickRider(store.city_id, store)
    if (!rider || !rider.is_active) return fail(409, 'No rider is free right now.')
    const old = get<DeliveryRow>(`SELECT * FROM deliveries WHERE order_id = ? AND status = 'ASSIGNED'`, orderId)
    if (old) {
      if (old.rider_id === rider.id) return { ok: true }
      run(`UPDATE deliveries SET status = 'CANCELLED' WHERE id = ?`, old.id)
      const prev = riderById(old.rider_id)!
      notify('sms', 'rider', prev.id, prev.name, `Pickup ${o.code} reassigned`, 'This job has moved to another rider. No action needed.')
    }
    const jobToken = token(12)
    run(`INSERT INTO deliveries (order_id, rider_id, store_id, token, status, assigned_at) VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`, orderId, rider.id, store.id, jobToken, iso())
    setStatus(orderId, 'RIDER_ASSIGNED', `${rider.name} is heading to the ${store.inventory_mode === 'HUB' ? 'garage' : 'shop'}`)
    const part = partById(o.part_id)!
    notify('sms', 'rider', rider.id, rider.name, `Pickup ${o.code}`, `Collect ${part.brand} ${part.name} (${part.part_number}) from ${store.name}, ${store.area}. Open the job:`, `/r/${jobToken}`)
    return { ok: true }
  })
}

const mapsUrl = (fromLat: number, fromLng: number, toLat: number, toLng: number) =>
  `https://www.google.com/maps/dir/?api=1&origin=${fromLat},${fromLng}&destination=${toLat},${toLng}&travelmode=two-wheeler`

/** What the rider's page shows. No phone numbers, in either direction. */
export function jobDto(d: DeliveryRow) {
  const o = orderById(d.order_id)!
  const part = partById(o.part_id)!
  const store = storeById(d.store_id)!
  const rider = riderById(d.rider_id)!
  const hub = hubStore(store.city_id)
  const pin = findPin(o.pincode)
  const toGarage = o.delivery === 'garage'
  const drop = toGarage ? { lat: hub.lat, lng: hub.lng } : { lat: o.lat, lng: o.lng }
  return {
    token: d.token,
    now: iso(),
    code: o.code,
    status: d.status,
    orderStatus: o.status,
    rider: rider.name,
    autopilot: Boolean(o.auto_advance),
    part: partDto(part),
    vehicle: vehicleOf(o),
    pickup: { name: store.name, area: store.area, isHub: store.inventory_mode === 'HUB', mapsUrl: mapsUrl(rider.lat, rider.lng, store.lat, store.lng) },
    drop: {
      name: toGarage ? hub.name : o.customer_name,
      address: toGarage ? `${hub.area}, ${hub.pincode ?? ''}` : `${o.address}, ${pin?.area ?? ''} ${o.pincode}`,
      toGarage,
      distanceKm: round1(km(store.lat, store.lng, drop.lat, drop.lng)),
      mapsUrl: mapsUrl(store.lat, store.lng, drop.lat, drop.lng)
    },
    cash: o.payment === 'cod' && !toGarage ? o.price : 0,
    hasPhoto: Boolean(d.photo_file_id),
    assignedAt: d.assigned_at,
    pickedAt: d.picked_at,
    droppedAt: d.dropped_at
  }
}

export const jobByToken = (t: string) => get<DeliveryRow>('SELECT * FROM deliveries WHERE token = ?', str(t, 40)) ?? fail(404, 'This job link is not valid.')

export const riderJobs = (riderId: number) =>
  all<DeliveryRow>(`SELECT * FROM deliveries WHERE rider_id = ? AND status != 'CANCELLED' ORDER BY id DESC LIMIT 20`, riderId).map(jobDto)

export function saveFile(dataUrl: unknown, name: string): number {
  const m = /^data:([a-z0-9.+/-]+);base64,(.+)$/i.exec(typeof dataUrl === 'string' ? dataUrl : '')
  if (!m) return fail(422, 'That file could not be read.')
  const data = Buffer.from(m[2], 'base64')
  if (!data.length || data.length > 6_000_000) fail(422, 'Files can be up to 6 MB.')
  return run('INSERT INTO files (token, mime, name, data, created_at) VALUES (?, ?, ?, ?, ?)', token(12), m[1], name, data, iso())
}

/** Pickup is checked twice: a photo of the part number, and the code the shop reads out. */
export function pickup(d: DeliveryRow, input: { otp?: unknown; photo?: unknown }, auto = false) {
  return tx(() => {
    const o = orderById(d.order_id)!
    if (d.status !== 'ASSIGNED' || o.status !== 'RIDER_ASSIGNED') fail(409, 'This pickup is no longer open.')
    let photoId: number | null = null
    if (!auto) {
      if (str(input.otp, 8) !== o.otp) fail(422, 'That pickup code is not right. Ask the shop to read it again.')
      if (!input.photo) fail(422, 'Take a photo of the part number first.')
      photoId = saveFile(input.photo, `pickup-${o.code}`)
    }
    run(`UPDATE deliveries SET status = 'PICKED_UP', picked_at = ?, photo_file_id = ? WHERE id = ?`, iso(), photoId, d.id)
    setStatus(o.id, 'PICKED_UP', auto ? 'Autopilot: photo and code check skipped' : 'Part number checked by photo and OTP')
    return { ok: true }
  })
}

/** The shop said Yes but does not have the exact part. */
export function pickupFailed(d: DeliveryRow, reason: unknown) {
  return tx(() => {
    const o = orderById(d.order_id)!
    if (d.status !== 'ASSIGNED' || o.status !== 'RIDER_ASSIGNED') fail(409, 'This pickup is no longer open.')
    const why = str(reason, 120) || 'Wrong part at pickup'
    run(`UPDATE deliveries SET status = 'FAILED', fail_reason = ? WHERE id = ?`, why, d.id)
    const yes = get<{ id: number }>(
      `SELECT id FROM pings WHERE store_id = ? AND status = 'YES' AND (order_id = ? OR (request_id = ? AND order_id IS NULL)) ORDER BY id DESC LIMIT 1`,
      d.store_id, o.id, o.request_id
    )
    penaliseWrongYes(d.store_id, yes?.id)
    run(`UPDATE store_inventory SET quantity = 0 WHERE store_id = ? AND part_id = ? AND quantity IS NOT NULL`, d.store_id, o.part_id)
    reroute(o.id, d.store_id, `Pickup failed: ${why}. Finding another shop`)
    return { ok: true }
  })
}

function writeLedger(o: OrderRow) {
  const store = storeById(o.store_id)!
  if (store.inventory_mode === 'HUB') return
  if (get('SELECT 1 FROM payout_ledger WHERE order_id = ?', o.id)) return
  run('INSERT INTO payout_ledger (store_id, order_id, sale, commission, payout, day) VALUES (?, ?, ?, ?, ?, ?)', store.id, o.id, o.price, o.commission, o.price - o.commission, dayOf())
}

export function drop(d: DeliveryRow, input: { cash?: unknown }, auto = false) {
  return tx(() => {
    const o = orderById(d.order_id)!
    if (d.status !== 'PICKED_UP' || o.status !== 'PICKED_UP') fail(409, 'This delivery is not out for drop.')
    const cod = o.payment === 'cod' && o.delivery === 'door'
    if (cod && !auto && input.cash !== true) fail(422, `Collect ₹${o.price} in cash before you mark it delivered.`)
    run(`UPDATE deliveries SET status = 'DROPPED', dropped_at = ?, cash_collected = ? WHERE id = ?`, iso(), cod ? 1 : 0, d.id)
    if (cod) run(`UPDATE payments SET status = 'COD_COLLECTED', paid_at = ? WHERE order_id = ? AND status = 'COD_PENDING'`, iso(), o.id)
    writeLedger(o)
    if (o.delivery === 'garage') {
      setStatus(o.id, 'AT_GARAGE', 'The part is at the Parts Kart garage')
      notify('sms', 'customer', o.user_id, o.customer_name, `Order ${o.code}: pick a fitting slot`, 'Your part has reached our garage. Choose a time:', `/order/${o.code}`)
    } else {
      setStatus(o.id, 'DELIVERED', cod ? `Delivered. ₹${o.price} collected in cash` : 'Delivered')
    }
    return { ok: true }
  })
}

// ---------- garage ----------
const SLOT_HOURS = [10, 11, 12, 14, 15, 16, 17] // India time

export function slotsFor(o: OrderRow) {
  const city = cityOfZone(o.zone_id).city_id
  const bays = get<{ n: number }>('SELECT COUNT(*) n FROM garage_bays WHERE city_id = ?', city)!.n
  const out: { at: string; free: boolean }[] = []
  const now = nowMs()
  const IST = 5.5 * 3600_000
  const dayStart = Math.floor((now + IST) / 86_400_000) * 86_400_000 - IST
  for (let day = 0; day < 3 && out.length < 10; day++) {
    for (const h of SLOT_HOURS) {
      const at = dayStart + day * 86_400_000 + h * 3600_000
      if (at < now + 20 * 60_000) continue
      const taken = get<{ n: number }>(`SELECT COUNT(*) n FROM service_bookings WHERE slot_at = ? AND status = 'BOOKED'`, iso(at))!.n
      out.push({ at: iso(at), free: taken < bays })
      if (out.length >= 10) break
    }
  }
  return out
}

export function bookSlot(o: OrderRow, slotAt: unknown) {
  return tx(() => {
    if (o.status !== 'AT_GARAGE') fail(409, 'A slot can be booked once the part reaches the garage.')
    const slot = slotsFor(o).find(s => s.at === slotAt)
    if (!slot || !slot.free) return fail(409, 'That slot is taken. Pick another.')
    const city = cityOfZone(o.zone_id).city_id
    const bay = get<{ id: number; name: string }>(
      `SELECT id, name FROM garage_bays WHERE city_id = ? AND id NOT IN (SELECT bay_id FROM service_bookings WHERE slot_at = ? AND status = 'BOOKED') ORDER BY id LIMIT 1`,
      city, slot.at
    )!
    run(`INSERT INTO service_bookings (order_id, bay_id, slot_at) VALUES (?, ?, ?)`, o.id, bay.id, slot.at)
    setStatus(o.id, 'SLOT_BOOKED', `Fitting booked in ${bay.name}`)
    return { ok: true }
  })
}

export function markInstalled(orderId: number, auto = false) {
  return tx(() => {
    const o = orderById(orderId) ?? fail(404, 'Order not found.')
    if (o.status !== 'SLOT_BOOKED') fail(409, 'Only a booked order can be marked installed.')
    run(`UPDATE service_bookings SET status = 'DONE' WHERE order_id = ?`, orderId)
    if (o.payment === 'cod') run(`UPDATE payments SET status = 'COD_COLLECTED', paid_at = ? WHERE order_id = ? AND status = 'COD_PENDING'`, iso(), orderId)
    setStatus(orderId, 'INSTALLED', auto ? 'Autopilot: fitted at the garage' : o.payment === 'cod' ? `Fitted. ₹${o.price} collected at the garage` : 'Fitted at the garage')
    return { ok: true }
  })
}

/** The hub's technical desk found the part by hand. */
export function deskSourced(orderId: number, auto = false) {
  return tx(() => {
    const o = orderById(orderId) ?? fail(404, 'Order not found.')
    if (o.status !== 'HUB_FALLBACK') fail(409, 'This order is not waiting on the desk.')
    shopConfirmed(orderId, o.store_id, auto ? 'Autopilot: the garage desk sourced the part' : 'The garage desk sourced the part')
    return { ok: true }
  })
}

// ---------- cancel and refund ----------
export function cancelOrder(o: OrderRow, reason: string) {
  return tx(() => {
    if (!CANCELLABLE.includes(o.status)) fail(409, 'This order has already been picked up, so it cannot be cancelled here.')
    const store = storeById(o.store_id)!
    run(`UPDATE pings SET status = 'EXPIRED' WHERE order_id = ? AND status = 'PENDING'`, o.id)
    const d = get<DeliveryRow>(`SELECT * FROM deliveries WHERE order_id = ? AND status = 'ASSIGNED'`, o.id)
    if (d) {
      run(`UPDATE deliveries SET status = 'CANCELLED' WHERE id = ?`, d.id)
      const r = riderById(d.rider_id)!
      notify('sms', 'rider', r.id, r.name, `Pickup ${o.code} cancelled`, 'The customer cancelled this order. No pickup needed.')
    }
    if (['SHOP_CONFIRMED', 'RIDER_ASSIGNED'].includes(o.status)) {
      run(`UPDATE store_inventory SET quantity = quantity + 1 WHERE store_id = ? AND part_id = ? AND quantity IS NOT NULL`, o.store_id, o.part_id)
      if (store.inventory_mode !== 'HUB') notify('push', 'shop', store.id, store.name, `Order ${o.code} cancelled`, 'The customer cancelled. The part is free to sell.', '/partner')
    }
    run(`UPDATE orders SET cancel_reason = ?, route_state = NULL, auto_advance = 0 WHERE id = ?`, reason, o.id)
    setStatus(o.id, 'CANCELLED', reason)
    const paid = get<{ id: number }>(`SELECT id FROM payments WHERE order_id = ? AND status = 'PAID'`, o.id)
    if (paid) {
      run(`UPDATE payments SET status = 'REFUNDED' WHERE id = ?`, paid.id)
      setStatus(o.id, 'REFUNDED', `₹${o.price} sent back to the original payment method`)
    }
    return { ok: true }
  })
}

// ---------- payouts ----------
/** Each day we pay the shop its sales minus our commission. */
export function settle(day: unknown) {
  const upTo = /^\d{4}-\d{2}-\d{2}$/.test(String(day)) ? String(day) : dayOf()
  return tx(() => {
    const groups = all<{ store_id: number; day: string; n: number; sales: number; commission: number; payout: number }>(
      `SELECT store_id, day, COUNT(*) n, SUM(sale) sales, SUM(commission) commission, SUM(payout) payout
       FROM payout_ledger WHERE settlement_id IS NULL AND day <= ? GROUP BY store_id, day`,
      upTo
    )
    for (const g of groups) {
      const id = run(
        'INSERT INTO settlements (store_id, day, orders_count, sales, commission, payout, ref, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        g.store_id, g.day, g.n, g.sales, g.commission, g.payout, `pout_LOCAL${token(6)}`, iso()
      )
      run('UPDATE payout_ledger SET settlement_id = ? WHERE store_id = ? AND day = ? AND settlement_id IS NULL', id, g.store_id, g.day)
      const s = storeById(g.store_id)!
      notify('push', 'shop', s.id, s.name, 'Payout sent', `₹${g.payout} for ${g.n} order${g.n === 1 ? '' : 's'} on ${g.day}.`, '/partner')
    }
    return { settled: groups.length, total: groups.reduce((a, g) => a + g.payout, 0) }
  })
}

// ---------- what each side sees ----------
const eventsOf = (orderId: number) => all<{ status: string; note: string | null; at: string }>('SELECT status, note, at FROM order_events WHERE order_id = ? ORDER BY id', orderId)

export function orderForCustomer(o: OrderRow) {
  const part = partById(o.part_id)!
  const store = storeById(o.store_id)!
  const hub = hubStore(store.city_id)
  const pay = get<{ method: string; status: string }>('SELECT method, status FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1', o.id)
  const d = get<DeliveryRow>(`SELECT * FROM deliveries WHERE order_id = ? AND status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED') ORDER BY id DESC LIMIT 1`, o.id)
  const booking = get<{ slot_at: string; name: string }>('SELECT b.slot_at, g.name FROM service_bookings b JOIN garage_bays g ON g.id = b.bay_id WHERE b.order_id = ?', o.id)
  const pin = findPin(o.pincode)
  return {
    code: o.code,
    now: iso(),
    status: o.status,
    routing: o.status === 'PLACED' ? o.route_state : null,
    part: partDto(part),
    vehicle: vehicleOf(o),
    price: o.price,
    delivery: o.delivery,
    payment: { method: o.payment, status: pay?.status ?? 'CREATED' },
    from: o.status === 'PLACED' && o.route_state === 'WAVE' ? 'Asking shops near you' : store.inventory_mode === 'HUB' ? 'Parts Kart flagship garage' : `A partner shop in ${store.area}`,
    desk: o.source === 'HUB_DESK',
    address: o.delivery === 'garage' ? `${hub.name}, ${hub.area}` : `${o.address}, ${pin?.area ?? ''} ${o.pincode}`,
    garage: { name: hub.name, area: hub.area },
    rider: d ? riderById(d.rider_id)!.name : null,
    events: eventsOf(o.id),
    canCancel: CANCELLABLE.includes(o.status),
    slot: booking ? { at: booking.slot_at, bay: booking.name } : null,
    slots: o.status === 'AT_GARAGE' ? slotsFor(o) : [],
    autopilot: Boolean(o.auto_advance),
    targetMin: setting('delivery_target_min'),
    createdAt: o.created_at
  }
}

export const ordersForUser = (userId: number) =>
  all<OrderRow>('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 30', userId).map(o => {
    const part = partById(o.part_id)!
    return { code: o.code, status: o.status, title: `${part.brand} ${part.name}`, category: part.slug, price: o.price, createdAt: o.created_at, vehicle: vehicleOf(o), delivery: o.delivery }
  })

/** Orders as a shop sees them: its payout, the pickup code, never the customer's number. */
export function ordersForStore(storeId: number) {
  return all<OrderRow>(`SELECT * FROM orders WHERE store_id = ? AND status NOT IN ('PLACED') ORDER BY id DESC LIMIT 25`, storeId).map(o => {
    const part = partById(o.part_id)!
    const d = get<DeliveryRow>(`SELECT * FROM deliveries WHERE order_id = ? AND store_id = ? AND status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED') ORDER BY id DESC LIMIT 1`, o.id, storeId)
    const waiting = ['SHOP_CONFIRMED', 'RIDER_ASSIGNED'].includes(o.status)
    return {
      id: o.id,
      code: o.code,
      status: o.status,
      toPack: waiting,
      part: partDto(part),
      vehicle: vehicleOf(o),
      payout: o.price - o.commission,
      pickupCode: waiting ? o.otp : null,
      rider: d ? riderById(d.rider_id)!.name : null,
      hasInvoice: Boolean(o.invoice_file_id),
      at: o.updated_at
    }
  })
}

export function attachInvoice(storeId: number, orderId: number, file: unknown) {
  const o = orderById(orderId)
  if (!o || o.store_id !== storeId) fail(404, 'Order not found.')
  const fileId = saveFile(file, `invoice-${o!.code}`)
  run('UPDATE orders SET invoice_file_id = ? WHERE id = ?', fileId, orderId)
  return { ok: true }
}

export function ledgerForStore(storeId: number) {
  const days = all<{ day: string; n: number; sales: number; commission: number; payout: number; paid: number; paid_at: string | null; ref: string | null }>(
    `SELECT l.day, COUNT(*) n, SUM(l.sale) sales, SUM(l.commission) commission, SUM(l.payout) payout,
            MIN(CASE WHEN l.settlement_id IS NULL THEN 0 ELSE 1 END) paid, MAX(s.paid_at) paid_at, MAX(s.ref) ref
     FROM payout_ledger l LEFT JOIN settlements s ON s.id = l.settlement_id WHERE l.store_id = ? GROUP BY l.day ORDER BY l.day DESC LIMIT 30`,
    storeId
  )
  const rows = all<{ day: string; code: string; sale: number; commission: number; payout: number; title: string }>(
    `SELECT l.day, o.code, l.sale, l.commission, l.payout, p.brand || ' ' || p.name title
     FROM payout_ledger l JOIN orders o ON o.id = l.order_id JOIN parts p ON p.id = o.part_id WHERE l.store_id = ? ORDER BY l.id DESC LIMIT 60`,
    storeId
  )
  return {
    commissionPct: setting('commission_pct'),
    pending: days.filter(d => !d.paid).reduce((a, d) => a + d.payout, 0),
    paid: days.filter(d => d.paid).reduce((a, d) => a + d.payout, 0),
    days: days.map(d => ({ ...d, paid: Boolean(d.paid), rows: rows.filter(r => r.day === d.day) }))
  }
}

// ---------- the clock ----------
export function tickOrders() {
  const now = nowMs()
  const nowIso = iso(now)

  // An order's own ping wave ran out with no Yes: next wave, or the hub.
  for (const o of all<OrderRow>(`SELECT * FROM orders WHERE status = 'PLACED' AND route_state = 'WAVE'`)) {
    const pending = get<{ n: number }>(`SELECT COUNT(*) n FROM pings WHERE order_id = ? AND wave = ? AND kind = 'AVAILABILITY' AND status = 'PENDING'`, o.id, o.route_wave)!.n
    if (pending > 0 && now < ms(o.route_ends_at)) continue
    tx(() => reroute(o.id, null, 'No Yes in that wave. Trying further'))
  }

  // Local demo autopilot: the desk, the rider and the garage act by themselves.
  for (const o of all<OrderRow>(`SELECT * FROM orders WHERE auto_advance = 1 AND next_auto_at IS NOT NULL AND next_auto_at <= ? AND status IN ('HUB_FALLBACK', 'SHOP_CONFIRMED', 'RIDER_ASSIGNED', 'PICKED_UP', 'SLOT_BOOKED')`, nowIso)) {
    try {
      if (o.status === 'HUB_FALLBACK') deskSourced(o.id, true)
      else if (o.status === 'SHOP_CONFIRMED') assignRider(o.id)
      else if (o.status === 'SLOT_BOOKED') markInstalled(o.id, true)
      else {
        const d = get<DeliveryRow>(`SELECT * FROM deliveries WHERE order_id = ? AND status IN ('ASSIGNED', 'PICKED_UP') ORDER BY id DESC LIMIT 1`, o.id)
        if (!d) continue
        if (o.status === 'RIDER_ASSIGNED') pickup(d, {}, true)
        else drop(d, {}, true)
      }
    } catch {
      // Could not move this step (for example, no rider free). Try again on a later tick.
      run('UPDATE orders SET next_auto_at = ? WHERE id = ?', iso(now + setting('auto_step_s') * 1000), o.id)
    }
  }
}
