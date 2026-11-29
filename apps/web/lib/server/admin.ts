/** Read models for the admin dashboard and the garage ERP (plan §8). */

import { all, get, run } from './db'
import { fail, int, iso, maskPhone, setting, str } from './core'
import { partById, partDto, vehicleLabel } from './catalog'
import { ACTIVE, type OrderRow } from './orders'
import type { PingRow, RequestRow } from './pings'
import type { User } from './auth'

const vehicleOf = (o: { vehicle_model_id: number | null; year: number | null; fuel: string | null }) =>
  vehicleLabel(get('SELECT make, model FROM vehicle_models WHERE id = ?', o.vehicle_model_id), o.year, o.fuel)

export function overview() {
  const n = (sql: string, ...p: unknown[]) => get<{ n: number }>(sql, ...p)!.n ?? 0
  const marks = ACTIVE.map(() => '?').join(',')
  return {
    activeOrders: n(`SELECT COUNT(*) n FROM orders WHERE status IN (${marks})`, ...ACTIVE),
    liveRequests: n(`SELECT COUNT(*) n FROM part_requests WHERE status IN ('PINGING', 'OFFERED')`),
    needRider: n(`SELECT COUNT(*) n FROM orders WHERE status = 'SHOP_CONFIRMED'`),
    deskOrders: n(`SELECT COUNT(*) n FROM orders WHERE status = 'HUB_FALLBACK'`),
    pendingShops: n(`SELECT COUNT(*) n FROM stores WHERE status = 'PENDING'`),
    reviewLines: n(`SELECT COUNT(*) n FROM import_rows WHERE status = 'REVIEW'`),
    partRequests: n(`SELECT COUNT(*) n FROM catalog_requests WHERE status IN ('NEW', 'SOURCING')`),
    unpaid: n(`SELECT COALESCE(SUM(payout), 0) n FROM payout_ledger WHERE settlement_id IS NULL`),
    autopilot: Boolean(setting('autopilot'))
  }
}

/** The live order board. */
export function orderBoard() {
  const rows = all<OrderRow & { store: string; mode: string; phone: string }>(
    `SELECT o.*, s.name store, s.inventory_mode mode, u.phone FROM orders o JOIN stores s ON s.id = o.store_id JOIN users u ON u.id = o.user_id
     ORDER BY (o.status IN ('DELIVERED', 'INSTALLED', 'CANCELLED', 'REFUNDED')), o.updated_at DESC LIMIT 60`
  )
  return rows.map(o => {
    const part = partById(o.part_id)!
    const d = get<{ rider_id: number; name: string; token: string; status: string }>(
      `SELECT d.rider_id, r.name, d.token, d.status FROM deliveries d JOIN riders r ON r.id = d.rider_id
       WHERE d.order_id = ? AND d.status IN ('ASSIGNED', 'PICKED_UP', 'DROPPED') ORDER BY d.id DESC LIMIT 1`,
      o.id
    )
    const events = all<{ status: string; note: string | null; at: string }>('SELECT status, note, at FROM order_events WHERE order_id = ? ORDER BY id', o.id)
    const first = events[0]?.at
    const done = events.find(e => e.status === 'DELIVERED' || e.status === 'AT_GARAGE')?.at
    const booking = get<{ slot_at: string; name: string }>('SELECT b.slot_at, g.name FROM service_bookings b JOIN garage_bays g ON g.id = b.bay_id WHERE b.order_id = ?', o.id)
    return {
      id: o.id,
      code: o.code,
      status: o.status,
      routing: o.status === 'PLACED' ? o.route_state : null,
      active: ACTIVE.includes(o.status),
      title: `${part.brand} ${part.name}`,
      partNumber: part.part_number,
      vehicle: vehicleOf(o),
      customer: o.customer_name,
      phone: maskPhone(o.phone),
      pincode: o.pincode,
      delivery: o.delivery,
      payment: o.payment,
      price: o.price,
      commission: o.commission,
      store: o.store,
      source: o.source,
      pickupCode: o.otp,
      rider: d ? { id: d.rider_id, name: d.name, token: d.token } : null,
      slot: booking ? { at: booking.slot_at, bay: booking.name } : null,
      autopilot: Boolean(o.auto_advance),
      events,
      minutes: first && done ? Math.round((Date.parse(done) - Date.parse(first)) / 60_000) : null,
      createdAt: o.created_at,
      updatedAt: o.updated_at
    }
  })
}

export function setOrderAutopilot(orderId: number, on: unknown) {
  run('UPDATE orders SET auto_advance = ?, next_auto_at = ? WHERE id = ?', on ? 1 : 0, on ? iso(Date.now() + setting('auto_step_s') * 1000) : null, orderId)
  return { ok: true }
}

export const ridersList = () =>
  all<{ id: number; name: string; is_active: number; busy: number }>(
    `SELECT r.id, r.name, r.is_active, (SELECT COUNT(*) FROM deliveries d WHERE d.rider_id = r.id AND d.status IN ('ASSIGNED', 'PICKED_UP')) busy FROM riders r ORDER BY r.name`
  ).map(r => ({ id: r.id, name: r.name, active: Boolean(r.is_active), jobs: r.busy }))

/** Live part requests and the pings behind each one. */
export function liveRequests() {
  const rows = all<RequestRow>(`SELECT * FROM part_requests ORDER BY id DESC LIMIT 25`)
  return rows.map(r => {
    const part = partById(r.part_id)!
    const pings = all<PingRow & { store: string }>(
      'SELECT p.*, s.name store FROM pings p JOIN stores s ON s.id = p.store_id WHERE p.request_id = ? AND p.order_id IS NULL ORDER BY p.wave, p.id',
      r.id
    )
    const winner = r.winner_store_id ? get<{ name: string }>('SELECT name FROM stores WHERE id = ?', r.winner_store_id)?.name : null
    return {
      id: r.id,
      publicId: r.public_id,
      status: r.status,
      source: r.source,
      wave: r.wave,
      title: `${part.brand} ${part.name}`,
      partNumber: part.part_number,
      vehicle: vehicleOf(r),
      pincode: r.pincode,
      winner,
      holdUntil: r.hold_until,
      createdAt: r.created_at,
      pings: pings.map(p => ({ store: p.store, wave: p.wave, status: p.status, ms: p.answer_ms, sms: Boolean(p.sms_sent_at), auto: Boolean(p.sim_at) }))
    }
  })
}

/** Parts with a high share of No answers: a sign the catalog price is set too low. */
export function noAnswerReport() {
  return all<{ part_id: number; total: number; yes: number; no: number; missed: number }>(
    `SELECT part_id, COUNT(*) total, SUM(status = 'YES') yes, SUM(status = 'NO') no, SUM(status = 'EXPIRED') missed
     FROM pings WHERE kind = 'AVAILABILITY' AND status != 'PENDING' GROUP BY part_id HAVING COUNT(*) >= 2 ORDER BY (SUM(status = 'NO') * 1.0 / COUNT(*)) DESC, total DESC LIMIT 25`
  ).map(r => {
    const p = partById(r.part_id)!
    return { ...partDto(p), pings: r.total, yes: r.yes ?? 0, no: r.no ?? 0, missed: r.missed ?? 0, noShare: Math.round(((r.no ?? 0) / r.total) * 100) }
  })
}

// ---------- the part request desk ----------
export function deskList() {
  return all<{ id: number; name: string | null; phone: string | null; description: string; vehicle: string | null; pincode: string | null; photo_file_id: number | null; status: string; note: string | null; created_at: string }>(
    'SELECT * FROM catalog_requests ORDER BY (status IN (\'ANSWERED\', \'CLOSED\')), id DESC LIMIT 80'
  ).map(r => ({
    id: r.id,
    name: r.name,
    phone: maskPhone(r.phone ?? ''),
    description: r.description,
    vehicle: r.vehicle,
    pincode: r.pincode,
    photo: r.photo_file_id ? `/api/files/${get<{ token: string }>('SELECT token FROM files WHERE id = ?', r.photo_file_id)!.token}` : null,
    status: r.status,
    note: r.note,
    createdAt: r.created_at
  }))
}

export function deskUpdate(id: number, input: Record<string, unknown>) {
  const row = get('SELECT id FROM catalog_requests WHERE id = ?', id) ?? fail(404, 'Request not found.')
  const status = str(input.status, 12)
  if (status && !['NEW', 'SOURCING', 'ANSWERED', 'CLOSED'].includes(status)) fail(422, 'Unknown status.')
  if (status) run('UPDATE catalog_requests SET status = ? WHERE id = ?', status, id)
  if (typeof input.note === 'string') run('UPDATE catalog_requests SET note = ? WHERE id = ?', str(input.note, 400), id)
  return { ok: Boolean(row) }
}

export function createPartRequest(user: User | null, input: Record<string, unknown>, photoFileId: number | null) {
  const description = str(input.description, 400)
  if (description.length < 4) fail(422, 'Describe the part you need.')
  const phone = user?.phone ?? ''
  const id = run(
    'INSERT INTO catalog_requests (user_id, name, phone, description, vehicle, pincode, photo_file_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, \'NEW\', ?)',
    user?.id ?? null, str(input.name, 80) || user?.name || null, phone, description, str(input.vehicle, 120) || null, str(input.pincode, 6) || null, photoFileId, iso()
  )
  return { id }
}

// ---------- settlement report ----------
export function payoutReport() {
  const unpaid = all<{ store_id: number; store: string; day: string; n: number; sales: number; commission: number; payout: number }>(
    `SELECT l.store_id, s.name store, l.day, COUNT(*) n, SUM(l.sale) sales, SUM(l.commission) commission, SUM(l.payout) payout
     FROM payout_ledger l JOIN stores s ON s.id = l.store_id WHERE l.settlement_id IS NULL GROUP BY l.store_id, l.day ORDER BY l.day, s.name`
  )
  const paid = all<{ id: number; store: string; day: string; orders_count: number; sales: number; commission: number; payout: number; ref: string; paid_at: string }>(
    `SELECT t.id, s.name store, t.day, t.orders_count, t.sales, t.commission, t.payout, t.ref, t.paid_at
     FROM settlements t JOIN stores s ON s.id = t.store_id ORDER BY t.paid_at DESC, t.id DESC LIMIT 60`
  )
  const days = [...new Set(unpaid.map(u => u.day))]
  return {
    commissionPct: setting('commission_pct'),
    unpaid: unpaid.map(u => ({ storeId: u.store_id, store: u.store, day: u.day, orders: u.n, sales: u.sales, commission: u.commission, payout: u.payout })),
    unpaidDays: days,
    unpaidTotal: unpaid.reduce((a, u) => a + u.payout, 0),
    paid: paid.map(p => ({ id: p.id, store: p.store, day: p.day, orders: p.orders_count, sales: p.sales, commission: p.commission, payout: p.payout, ref: p.ref, paidAt: p.paid_at }))
  }
}

// ---------- garage ----------
export function garageBoard() {
  const rows = all<OrderRow>(`SELECT * FROM orders WHERE delivery = 'garage' AND status IN ('AT_GARAGE', 'SLOT_BOOKED', 'INSTALLED') ORDER BY (status = 'INSTALLED'), updated_at DESC LIMIT 40`)
  return rows.map(o => {
    const part = partById(o.part_id)!
    const booking = get<{ slot_at: string; name: string }>('SELECT b.slot_at, g.name FROM service_bookings b JOIN garage_bays g ON g.id = b.bay_id WHERE b.order_id = ?', o.id)
    return {
      id: o.id, code: o.code, status: o.status, title: `${part.brand} ${part.name}`, partNumber: part.part_number, vehicle: vehicleOf(o),
      customer: o.customer_name, payment: o.payment, price: o.price, slot: booking ? { at: booking.slot_at, bay: booking.name } : null
    }
  })
}

export const idParam = (v: string) => {
  const n = int(v)
  return Number.isInteger(n) ? n : fail(400, 'Bad id.')
}
