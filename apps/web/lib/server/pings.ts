/**
 * Availability and shop pings (plan §3 and §5; modules: availability, pings).
 *
 * One request is one customer asking for one exact catalog part at one pin code.
 *   1. Type A shops and the hub's stock inside the radius answer at once.
 *   2. Otherwise the nearest Type B shops get a Yes or No ping, a wave at a time.
 *   3. The first Yes wins and holds the part. Later Yes answers are kept as backups.
 *   4. If no wave produces a Yes, the request goes to the hub.
 */

import { all, get, run, tx } from './db'
import { ApiError, fail, int, iso, km, ms, nowMs, rand, round1, setting, str, token } from './core'
import { findPin, partById, partDto, partFits, vehicleLabel, type PartRow } from './catalog'
import { notify } from './notify'
import { shopHasPart } from './sim'
import { onOrderPingAnswer, onOrderPingExpired } from './orders'

export type StoreRow = {
  id: number; city_id: number; zone_id: number; owner_user_id: number | null; name: string; owner: string; area: string
  pincode: string | null; lat: number; lng: number; inventory_mode: 'SYNCED' | 'PING' | 'HUB'; billing_software: string | null
  can_export: number; gstin: string | null; status: string; is_open: number; manual: number; last_seen_at: string | null; answer_score: number; joined_at: string
}

export type RequestRow = {
  id: number; public_id: string; user_id: number | null; part_id: number; vehicle_model_id: number | null; year: number | null
  fuel: string | null; pincode: string; zone_id: number; lat: number; lng: number; status: string; source: string | null
  stock_label: string | null; wave: number; wave_ends_at: string | null; auto_answer: number; winner_store_id: number | null
  distance_km: number | null; hold_until: string | null; no_shop_at: string | null; offered_at: string | null; order_id: number | null
  created_at: string
}

export type PingRow = {
  id: number; token: string; request_id: number | null; order_id: number | null; store_id: number; part_id: number
  kind: 'AVAILABILITY' | 'CONFIRM'; wave: number; status: string; payout: number; sent_at: string; expires_at: string
  delivered_at: string | null; sms_sent_at: string | null; answered_at: string | null; answer_ms: number | null
  wrong_yes: number; sim_answer: string | null; sim_at: string | null
}

export const storeById = (id: number) => get<StoreRow>('SELECT * FROM stores WHERE id = ?', id)

export const hubStore = (cityId: number) =>
  get<StoreRow>(`SELECT * FROM stores WHERE city_id = ? AND inventory_mode = 'HUB' LIMIT 1`, cityId) ?? fail(500, 'This city has no flagship hub yet.')

export const commissionFor = (price: number) => Math.round((price * setting('commission_pct')) / 100)

/**
 * Local demo: is a person answering for this shop right now? True when the shop chose to answer
 * for itself and its Partner app has been open in the last few seconds. Otherwise the autopilot
 * answers, so a closed app never leaves a shop silent.
 */
export const personAt = (s: StoreRow) => Boolean(s.manual) && ms(s.last_seen_at) > nowMs() - 20_000

// ---------- sources ----------
export type InstantSource = { store: StoreRow; kind: 'TYPE_A' | 'HUB_STOCK'; label: 'IN_STOCK' | 'LIKELY'; distance: number }

/** Shops with a stock list, and the hub's own shelf. No waiting: the data is already here. */
export function instantSources(partId: number, lat: number, lng: number, cityId: number, radiusKm: number, exclude: number[] = []): InstantSource[] {
  const staleBefore = nowMs() - setting('stale_days') * 86_400_000
  const rows = all<StoreRow & { last_synced_at: string | null }>(
    `SELECT s.*, i.last_synced_at FROM stores s JOIN store_inventory i ON i.store_id = s.id AND i.part_id = ?
     WHERE s.city_id = ? AND s.status = 'ACTIVE' AND s.is_open = 1 AND s.inventory_mode IN ('SYNCED', 'HUB') AND i.quantity > 0`,
    partId,
    cityId
  )
  const out: InstantSource[] = []
  for (const s of rows) {
    if (exclude.includes(s.id)) continue
    const distance = km(lat, lng, s.lat, s.lng)
    if (s.inventory_mode === 'HUB') out.push({ store: s, kind: 'HUB_STOCK', label: 'IN_STOCK', distance })
    else if (distance <= radiusKm) out.push({ store: s, kind: 'TYPE_A', label: ms(s.last_synced_at) >= staleBefore ? 'IN_STOCK' : 'LIKELY', distance })
  }
  const rank = (x: InstantSource) => (x.kind === 'HUB_STOCK' ? 2 : x.label === 'IN_STOCK' ? 0 : 1)
  return out.sort((a, b) => rank(a) - rank(b) || a.distance - b.distance)
}

/**
 * Type B shops worth pinging: open, inside the radius, dealing in the category and brand, and
 * under their hourly limit. Nearest and most reliable first; a shop that has said Yes to this
 * part before moves up.
 */
export function pingCandidates(part: PartRow, lat: number, lng: number, cityId: number, radiusKm: number, exclude: number[]) {
  const limit = setting('pings_per_hour')
  const hourAgo = iso(nowMs() - 3600_000)
  const shops = all<StoreRow & { brands: string }>(
    `SELECT s.*, sc.brands FROM stores s JOIN store_categories sc ON sc.store_id = s.id AND sc.category_id = ?
     WHERE s.city_id = ? AND s.status = 'ACTIVE' AND s.is_open = 1 AND s.inventory_mode = 'PING'`,
    part.category_id,
    cityId
  )
  const brand = part.brand.toLowerCase()
  const out: { store: StoreRow; distance: number; rank: number }[] = []
  for (const s of shops) {
    if (exclude.includes(s.id)) continue
    if (!s.brands.split(',').some(b => b.trim().toLowerCase() === brand)) continue
    const distance = km(lat, lng, s.lat, s.lng)
    if (distance > radiusKm) continue
    const recent = get<{ n: number }>('SELECT COUNT(*) n FROM pings WHERE store_id = ? AND sent_at >= ?', s.id, hourAgo)!.n
    if (recent >= limit) continue
    const known = get(`SELECT 1 FROM store_inventory WHERE store_id = ? AND part_id = ? AND source = 'answer'`, s.id, part.id)
    out.push({ store: s, distance, rank: ((distance + 0.3) / (0.4 + s.answer_score)) * (known ? 0.6 : 1) })
  }
  return out.sort((a, b) => a.rank - b.rank)
}

// ---------- sending ----------
export function createPing(opts: {
  requestId?: number | null; orderId?: number | null; store: StoreRow; part: PartRow; kind: 'AVAILABILITY' | 'CONFIRM'
  wave: number; windowS: number; auto: boolean; vehicle: string; orderCode?: string
  /** A person is answering for another shop in this wave, so scripted shops hold their Yes back. */
  holdYes?: boolean
}): number {
  const { store, part, kind } = opts
  const now = nowMs()
  const payout = part.price - commissionFor(part.price)
  let simAnswer: string | null = null
  let simAt: string | null = null
  let delivered: string | null = null
  if (opts.auto && !personAt(store)) {
    // Local demo: the shop answers by itself, from the same hidden shelf the seeded stock lists used.
    const missedPush = rand() < 0.12
    const responds = rand() < (kind === 'CONFIRM' ? 0.95 : store.answer_score)
    const delayS = kind === 'CONFIRM' ? 4 + rand() * 6 : missedPush ? setting('sms_backup_s') + 4 + rand() * 18 : 4 + rand() * rand() * 26
    if (responds) {
      simAnswer = shopHasPart(store.id, part) ? 'YES' : 'NO'
      // The person gets to answer first. Their answer, or three quarters of the window, releases the rest.
      const waitS = opts.holdYes && simAnswer === 'YES' ? opts.windowS * 0.75 : Math.min(delayS, opts.windowS * 0.85)
      simAt = iso(now + waitS * 1000)
    }
    delivered = missedPush && kind === 'AVAILABILITY' ? null : iso(now)
  }
  const id = run(
    `INSERT INTO pings (token, request_id, order_id, store_id, part_id, kind, wave, status, payout, sent_at, expires_at, delivered_at, sim_answer, sim_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?)`,
    token(12), opts.requestId ?? null, opts.orderId ?? null, store.id, part.id, kind, opts.wave, payout, iso(now), iso(now + opts.windowS * 1000), delivered, simAnswer, simAt
  )
  const what = `${part.brand} ${part.name}, ${part.part_number}${opts.vehicle ? `, for ${opts.vehicle}` : ''}`
  notify(
    'push', 'shop', store.id, store.name,
    kind === 'CONFIRM' ? `Confirm order ${opts.orderCode ?? ''}`.trim() : 'Do you have this part?',
    `${what}. You get ₹${payout}. Tap Yes or No.`,
    '/partner'
  )
  return id
}

function sendWave(req: RequestRow, wave: number): boolean {
  const part = partById(req.part_id)!
  const pin = findPin(req.pincode)!
  const already = all<{ store_id: number }>('SELECT store_id FROM pings WHERE request_id = ?', req.id).map(r => r.store_id)
  const shops = pingCandidates(part, req.lat, req.lng, pin.city_id, pin.radius_km, already).slice(0, setting('wave_size'))
  if (!shops.length) return false
  const windowS = setting('wave_window_s')
  const vehicle = vehicleLabel(get('SELECT make, model FROM vehicle_models WHERE id = ?', req.vehicle_model_id), req.year, req.fuel)
  const holdYes = shops.some(s => personAt(s.store))
  for (const s of shops) createPing({ requestId: req.id, store: s.store, part, kind: 'AVAILABILITY', wave, windowS, auto: Boolean(req.auto_answer), vehicle, holdYes })
  run(`UPDATE part_requests SET status = 'PINGING', wave = ?, wave_ends_at = ? WHERE id = ?`, wave, iso(nowMs() + windowS * 1000), req.id)
  return true
}

function offer(reqId: number, storeId: number, source: string, label: string, distance: number, noShop = false) {
  const now = iso()
  run(
    `UPDATE part_requests SET status = 'OFFERED', winner_store_id = ?, source = ?, stock_label = ?, distance_km = ?, offered_at = ?,
       hold_until = ?, no_shop_at = CASE WHEN ? THEN ? ELSE no_shop_at END WHERE id = ?`,
    storeId, source, label, round1(distance), now, iso(nowMs() + setting('hold_minutes') * 60_000), noShop ? 1 : 0, now, reqId
  )
}

/** No shop said Yes: the hub takes it, from its shelf or through its technical desk. */
function hubFallback(req: RequestRow) {
  const pin = findPin(req.pincode)!
  const hub = hubStore(pin.city_id)
  const stock = get(`SELECT 1 FROM store_inventory WHERE store_id = ? AND part_id = ? AND quantity > 0`, hub.id, req.part_id)
  offer(req.id, hub.id, stock ? 'HUB_STOCK' : 'HUB_DESK', stock ? 'IN_STOCK' : 'DESK', km(req.lat, req.lng, hub.lat, hub.lng), true)
}

// ---------- a customer's request ----------
export function startRequest(userId: number | null, input: Record<string, unknown>) {
  const partId = int(input.partId)
  const vehicleId = int(input.vehicleId)
  const fuel = str(input.fuel, 12) || 'petrol'
  const year = int(input.year)
  const part = partById(partId)
  if (!part || !part.active) fail(404, 'That part is not in the catalog.')
  const pin = findPin(input.pincode) ?? fail(422, 'We do not deliver to this pin code yet.')
  if (Number.isInteger(vehicleId) && !partFits(partId, vehicleId, fuel)) fail(422, 'This part does not fit the vehicle you picked.')

  return tx(() => {
    const publicId = token(9)
    const reqId = run(
      `INSERT INTO part_requests (public_id, user_id, part_id, vehicle_model_id, year, fuel, pincode, zone_id, lat, lng, status, auto_answer, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PINGING', ?, ?)`,
      publicId, userId, partId, Number.isInteger(vehicleId) ? vehicleId : null, Number.isInteger(year) ? year : null, fuel,
      pin.pincode, pin.zone_id, pin.lat, pin.lng, setting('autopilot') ? 1 : 0, iso()
    )
    const instant = instantSources(partId, pin.lat, pin.lng, pin.city_id, pin.radius_km)
    if (instant.length) {
      const first = instant[0]
      offer(reqId, first.store.id, first.kind, first.label, first.distance)
    } else {
      const req = get<RequestRow>('SELECT * FROM part_requests WHERE id = ?', reqId)!
      if (!sendWave(req, 1)) hubFallback(req)
    }
    return { id: publicId }
  })
}

export const requestByPublicId = (publicId: string) =>
  get<RequestRow>('SELECT * FROM part_requests WHERE public_id = ?', str(publicId, 40)) ?? fail(404, 'We could not find that request.')

/** Everything the "Checking shops near you" screen shows. Shops stay anonymous. */
export function requestState(publicId: string) {
  const req = requestByPublicId(publicId)
  const part = partById(req.part_id)!
  const pin = findPin(req.pincode)
  const pings = all<PingRow>('SELECT * FROM pings WHERE request_id = ? AND order_id IS NULL ORDER BY wave, id', req.id)
  const winner = req.winner_store_id ? storeById(req.winner_store_id) : undefined
  const order = req.order_id ? get<{ code: string }>('SELECT code FROM orders WHERE id = ?', req.order_id) : undefined
  const desk = req.source === 'HUB_DESK'
  return {
    id: req.public_id,
    now: iso(),
    status: req.status,
    source: req.source,
    wave: req.wave,
    maxWaves: setting('max_waves'),
    waveSize: setting('wave_size'),
    waveEndsAt: req.wave_ends_at,
    waveWindowS: setting('wave_window_s'),
    holdUntil: req.hold_until,
    holdMinutes: setting('hold_minutes'),
    autopilot: Boolean(req.auto_answer),
    part: partDto(part),
    vehicle: vehicleLabel(get('SELECT make, model FROM vehicle_models WHERE id = ?', req.vehicle_model_id), req.year, req.fuel),
    vehicleId: req.vehicle_model_id,
    year: req.year,
    fuel: req.fuel,
    pincode: req.pincode,
    area: pin?.area ?? '',
    shops: pings.map((p, i) => {
      const s = storeById(p.store_id)!
      return { slot: i + 1, wave: p.wave, status: p.status, distanceKm: round1(km(req.lat, req.lng, s.lat, s.lng)), winner: p.store_id === req.winner_store_id && p.status === 'YES' }
    }),
    offer:
      winner && (req.status === 'OFFERED' || req.status === 'ORDERED')
        ? {
            from: winner.inventory_mode === 'HUB' ? 'Parts Kart flagship garage' : `A partner shop in ${winner.area}`,
            hub: winner.inventory_mode === 'HUB',
            distanceKm: req.distance_km,
            label: req.stock_label, // IN_STOCK | LIKELY | HELD | DESK
            price: part.price,
            mrp: part.mrp,
            etaMin: desk ? null : setting('delivery_target_min'),
            afterNoShop: Boolean(req.no_shop_at)
          }
        : null,
    orderCode: order?.code ?? null
  }
}

// ---------- answers ----------
function bumpScore(storeId: number, answered: boolean) {
  run('UPDATE stores SET answer_score = MAX(0.05, MIN(1, answer_score * 0.9 + ? * 0.1)) WHERE id = ?', answered ? 1 : 0, storeId)
}

/** A wrong Yes costs more than a missed ping. */
export function penaliseWrongYes(storeId: number, pingId?: number) {
  if (pingId) run('UPDATE pings SET wrong_yes = 1 WHERE id = ?', pingId)
  run('UPDATE stores SET answer_score = MAX(0.05, answer_score - 0.15) WHERE id = ?', storeId)
}

export function answerPing(ping: PingRow, answer: unknown) {
  if (answer !== 'YES' && answer !== 'NO') fail(422, 'Answer Yes or No.')
  if (ping.status !== 'PENDING') fail(409, ping.status === 'EXPIRED' ? 'This ping has timed out.' : 'This ping was already answered.')
  const now = nowMs()
  if (now > ms(ping.expires_at)) fail(409, 'This ping has timed out.')

  tx(() => {
    run('UPDATE pings SET status = ?, answered_at = ?, answer_ms = ?, delivered_at = COALESCE(delivered_at, ?) WHERE id = ?', answer, iso(now), now - ms(ping.sent_at), iso(now), ping.id)
    bumpScore(ping.store_id, true)
    if (ping.kind === 'AVAILABILITY' && personAt(storeById(ping.store_id)!)) {
      // The person has answered: scripted shops in the same wave stop holding back.
      run(
        `UPDATE pings SET sim_at = ? WHERE status = 'PENDING' AND sim_answer IS NOT NULL AND id != ? AND ${ping.order_id ? 'order_id = ?' : 'request_id = ? AND order_id IS NULL'}`,
        iso(now + 1500), ping.id, ping.order_id ?? ping.request_id
      )
    }
    if (answer === 'YES' && ping.kind === 'AVAILABILITY') {
      // Every Yes teaches us what this shop carries.
      run(
        `INSERT INTO store_inventory (store_id, part_id, quantity, source, last_confirmed_at) VALUES (?, ?, NULL, 'answer', ?)
         ON CONFLICT(store_id, part_id) DO UPDATE SET last_confirmed_at = excluded.last_confirmed_at`,
        ping.store_id, ping.part_id, iso(now)
      )
    }
    if (ping.order_id) return onOrderPingAnswer(ping, answer as 'YES' | 'NO')
    if (!ping.request_id || answer !== 'YES') return
    const req = get<RequestRow>('SELECT * FROM part_requests WHERE id = ?', ping.request_id)!
    if (req.status === 'PINGING') {
      // The first Yes wins and holds the part.
      const s = storeById(ping.store_id)!
      offer(req.id, s.id, 'TYPE_B', 'HELD', km(req.lat, req.lng, s.lat, s.lng))
    }
    // A later Yes stays on the ping row as a backup.
  })
  return { ok: true }
}

export const pingById = (id: number) => get<PingRow>('SELECT * FROM pings WHERE id = ?', id)
export const pingByToken = (t: string) => get<PingRow>('SELECT * FROM pings WHERE token = ?', str(t, 40))

/** The card a shop sees: the part, the vehicle, the payout and the countdown. */
export function pingCard(p: PingRow) {
  const part = partById(p.part_id)!
  const src = p.order_id
    ? get<{ vehicle_model_id: number | null; year: number | null; fuel: string | null; code: string }>('SELECT vehicle_model_id, year, fuel, code FROM orders WHERE id = ?', p.order_id)
    : get<{ vehicle_model_id: number | null; year: number | null; fuel: string | null; code?: string }>('SELECT vehicle_model_id, year, fuel FROM part_requests WHERE id = ?', p.request_id)
  return {
    id: p.id,
    token: p.token,
    kind: p.kind,
    status: p.status,
    sentAt: p.sent_at,
    expiresAt: p.expires_at,
    answeredAt: p.answered_at,
    payout: p.payout,
    orderCode: src?.code ?? null,
    part: partDto(part),
    vehicle: vehicleLabel(get('SELECT make, model FROM vehicle_models WHERE id = ?', src?.vehicle_model_id), src?.year, src?.fuel)
  }
}

// ---------- the clock ----------
export function tickPings() {
  const now = nowMs()
  const nowIso = iso(now)

  // Local demo: shops on autopilot answer by themselves.
  for (const p of all<PingRow>(`SELECT * FROM pings WHERE status = 'PENDING' AND sim_at IS NOT NULL AND sim_at <= ? AND expires_at > ?`, nowIso, nowIso)) {
    try {
      answerPing(p, p.sim_answer)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    }
  }

  // No answer counts as No and lowers the shop's answer score.
  for (const p of all<PingRow>(`SELECT * FROM pings WHERE status = 'PENDING' AND expires_at <= ?`, nowIso)) {
    tx(() => {
      run(`UPDATE pings SET status = 'EXPIRED' WHERE id = ?`, p.id)
      bumpScore(p.store_id, false)
      if (p.order_id) onOrderPingExpired(p)
    })
  }

  // A push that has not reached the phone in 30 seconds is followed by an SMS with a link.
  const smsBefore = iso(now - setting('sms_backup_s') * 1000)
  for (const p of all<PingRow>(`SELECT * FROM pings WHERE status = 'PENDING' AND delivered_at IS NULL AND sms_sent_at IS NULL AND sent_at <= ?`, smsBefore)) {
    const s = storeById(p.store_id)!
    const part = partById(p.part_id)!
    run('UPDATE pings SET sms_sent_at = ? WHERE id = ?', nowIso, p.id)
    notify('sms', 'shop', s.id, s.name, 'Parts Kart ping', `Do you have ${part.brand} ${part.name} (${part.part_number})? You get ₹${p.payout}. Answer here:`, `/p/${p.token}`)
  }

  // Waves: when a wave is spent with no Yes, ping the next shops, then fall back to the hub.
  for (const req of all<RequestRow>(`SELECT * FROM part_requests WHERE status = 'PINGING'`)) {
    const pending = get<{ n: number }>(`SELECT COUNT(*) n FROM pings WHERE request_id = ? AND order_id IS NULL AND wave = ? AND status = 'PENDING'`, req.id, req.wave)!.n
    if (pending > 0 && now < ms(req.wave_ends_at)) continue
    tx(() => {
      if (req.wave < setting('max_waves') && sendWave(req, req.wave + 1)) return
      hubFallback(req)
    })
  }

  // A hold that runs out without payment is released, and the shop is told.
  for (const req of all<RequestRow>(`SELECT * FROM part_requests WHERE status = 'OFFERED' AND order_id IS NULL AND hold_until <= ?`, nowIso)) {
    tx(() => {
      run(`UPDATE part_requests SET status = 'RELEASED' WHERE id = ?`, req.id)
      run(`UPDATE pings SET status = 'EXPIRED' WHERE request_id = ? AND order_id IS NULL AND status = 'PENDING'`, req.id)
      if (req.source === 'TYPE_B' && req.winner_store_id) {
        const s = storeById(req.winner_store_id)!
        const part = partById(req.part_id)!
        notify('push', 'shop', s.id, s.name, 'Hold released', `The customer did not pay in time. ${part.brand} ${part.name} (${part.part_number}) is free to sell.`, '/partner')
      }
    })
  }
}
