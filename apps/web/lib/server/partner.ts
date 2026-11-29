/** Shops: onboarding, profile and the Partner app's home state (plan §2, §5; module: stores). */

import { all, get, run, tx } from './db'
import { cleanPhone, fail, iso, nowMs, setting, str } from './core'
import { categories, findPin } from './catalog'
import { noticesFor, notify } from './notify'
import { ordersForStore } from './orders'
import { pingCard, type PingRow, type StoreRow } from './pings'
import type { User } from './auth'

export const storeForUser = (user: User) =>
  get<StoreRow>('SELECT * FROM stores WHERE owner_user_id = ?', user.id) ?? fail(404, 'No shop is linked to this login.')

const storeDto = (s: StoreRow) => ({
  id: s.id,
  name: s.name,
  owner: s.owner,
  area: s.area,
  type: s.inventory_mode === 'SYNCED' ? 'A' : s.inventory_mode === 'PING' ? 'B' : 'HUB',
  mode: s.inventory_mode,
  software: s.billing_software,
  status: s.status,
  open: Boolean(s.is_open),
  manual: Boolean(s.manual),
  answerScore: Math.round(s.answer_score * 100),
  categories: all<{ name: string; brands: string }>(
    'SELECT c.name, sc.brands FROM store_categories sc JOIN categories c ON c.id = sc.category_id WHERE sc.store_id = ? ORDER BY c.id',
    s.id
  )
})

/** One call feeds the whole Partner app. Fetching it also tells us the push reached the phone. */
export function partnerState(store: StoreRow) {
  const now = iso()
  run(`UPDATE pings SET delivered_at = ? WHERE store_id = ? AND status = 'PENDING' AND delivered_at IS NULL`, now, store.id)
  run('UPDATE stores SET last_seen_at = ? WHERE id = ?', now, store.id)
  const pending = all<PingRow>(`SELECT * FROM pings WHERE store_id = ? AND status = 'PENDING' AND expires_at > ? ORDER BY id`, store.id, now)
  const recent = all<PingRow>(`SELECT * FROM pings WHERE store_id = ? AND status != 'PENDING' ORDER BY id DESC LIMIT 12`, store.id)
  const orders = ordersForStore(store.id)
  return {
    now,
    autopilot: Boolean(setting('autopilot')),
    store: storeDto(store),
    pings: pending.map(pingCard),
    recent: recent.map(pingCard),
    orders,
    toPack: orders.filter(o => o.toPack).length,
    notices: noticesFor('shop', store.id, 8).map(n => ({ id: n.id, title: n.title, body: n.body, at: n.created_at, channel: n.channel }))
  }
}

export function updateStore(store: StoreRow, input: Record<string, unknown>) {
  if (typeof input.open === 'boolean') run('UPDATE stores SET is_open = ? WHERE id = ?', input.open ? 1 : 0, store.id)
  if (typeof input.manual === 'boolean') {
    run('UPDATE stores SET manual = ? WHERE id = ?', input.manual ? 1 : 0, store.id)
    // Pings already out lose their scripted answer when a person takes over.
    if (input.manual) run(`UPDATE pings SET sim_answer = NULL, sim_at = NULL WHERE store_id = ? AND status = 'PENDING'`, store.id)
  }
  return { ok: true }
}

/**
 * The onboarding form. Three questions decide the shop type: do you use billing software, which
 * one, and can you export a stock list.
 */
export function joinPartner(input: Record<string, unknown>) {
  const name = str(input.name, 80)
  const owner = str(input.owner, 80)
  const phone = cleanPhone(input.phone)
  const pin = findPin(input.pincode)
  const usesSoftware = input.usesSoftware === true
  const software = usesSoftware ? str(input.software, 40) : ''
  const canExport = usesSoftware && input.canExport === true
  const cats = Array.isArray(input.categories) ? (input.categories as { slug?: unknown; brands?: unknown }[]) : []
  if (!name || !owner) fail(422, 'Tell us the shop name and the owner’s name.')
  if (!phone) fail(422, 'Enter a 10 digit mobile number.')
  if (!pin) return fail(422, 'We are not in this pin code yet. Leave your number with our team and we will call when we are.')
  if (get('SELECT 1 FROM users WHERE phone = ?', phone)) fail(409, 'This number already has an account. Sign in, or use another number.')
  const known = categories()
  const picked = cats
    .map(c => ({ cat: known.find(k => k.slug === c.slug), brands: str(c.brands, 200) }))
    .filter((c): c is { cat: { id: number; slug: string; name: string }; brands: string } => Boolean(c.cat && c.brands))
  if (!picked.length) fail(422, 'Pick at least one category and name the brands you deal in.')

  return tx(() => {
    const userId = run(`INSERT INTO users (phone, name, role, created_at) VALUES (?, ?, 'shop', ?)`, phone, owner, iso())
    const jitter = ((nowMs() % 1000) - 500) / 250_000
    const storeId = run(
      `INSERT INTO stores (city_id, zone_id, owner_user_id, name, owner, area, pincode, lat, lng, inventory_mode, billing_software, can_export, gstin, status, answer_score, joined_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0.8, ?)`,
      pin.city_id, pin.zone_id, userId, name, owner, pin.area, pin.pincode, pin.lat + jitter, pin.lng - jitter,
      canExport ? 'SYNCED' : 'PING', software || null, canExport ? 1 : 0, str(input.gstin, 20).toUpperCase() || null, iso()
    )
    for (const c of picked) run('INSERT INTO store_categories (store_id, category_id, brands) VALUES (?, ?, ?)', storeId, c.cat.id, c.brands)
    notify('push', 'admin', null, 'Operations', 'New shop waiting for approval', `${name}, ${pin.area}. ${canExport ? 'Type A: has a stock list.' : 'Type B: answers pings.'}`, '/admin')
    return { ok: true, type: canExport ? 'A' : 'B' }
  })
}

// ---------- admin ----------
export function adminStores() {
  const rows = all<StoreRow>(`SELECT * FROM stores ORDER BY (status = 'PENDING') DESC, (inventory_mode = 'HUB') DESC, name`)
  return rows.map(s => {
    const p = get<{ total: number; yes: number; no: number; missed: number }>(
      `SELECT COUNT(*) total, SUM(status = 'YES') yes, SUM(status = 'NO') no, SUM(status = 'EXPIRED') missed FROM pings WHERE store_id = ?`,
      s.id
    )!
    const stock = get<{ n: number }>('SELECT COUNT(*) n FROM store_inventory WHERE store_id = ? AND (quantity IS NULL OR quantity > 0)', s.id)!.n
    return { ...storeDto(s), pincode: s.pincode, gstin: s.gstin, joinedAt: s.joined_at, pings: { total: p.total, yes: p.yes ?? 0, no: p.no ?? 0, missed: p.missed ?? 0 }, stockLines: stock }
  })
}

export function adminUpdateStore(id: number, input: Record<string, unknown>) {
  const s = get<StoreRow>('SELECT * FROM stores WHERE id = ?', id) ?? fail(404, 'Shop not found.')
  if (s.inventory_mode === 'HUB') fail(409, 'The hub is managed under Hub stock.')
  if (input.status === 'ACTIVE' || input.status === 'REJECTED') {
    run('UPDATE stores SET status = ? WHERE id = ?', input.status, id)
    if (input.status === 'ACTIVE' && s.status !== 'ACTIVE') {
      notify('sms', 'shop', s.id, s.name, 'Your shop is live on Parts Kart', 'Sign in to the Partner app with this number to start getting pings:', '/partner')
    }
  }
  if (input.mode === 'SYNCED' || input.mode === 'PING') run('UPDATE stores SET inventory_mode = ?, can_export = ? WHERE id = ?', input.mode, input.mode === 'SYNCED' ? 1 : 0, id)
  if (typeof input.open === 'boolean') run('UPDATE stores SET is_open = ? WHERE id = ?', input.open ? 1 : 0, id)
  return { ok: true }
}
