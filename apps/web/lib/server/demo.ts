/** Local demo helpers: who to sign in as, and requests that show each path through the system. */

import { all, get } from './db'
import { km } from './core'
import { findPin, partDto, type PartRow } from './catalog'
import { instantSources, pingCandidates } from './pings'
import { shopHasPart } from './sim'

/** PK_LOCAL=0 switches the local-only helpers off (login codes on screen, the outbox, reset). */
export const LOCAL = process.env.PK_LOCAL !== '0'

export function accounts() {
  const users = all<{ phone: string; name: string; role: string }>(`SELECT phone, name, role FROM users WHERE role IN ('admin', 'garage', 'customer', 'mechanic') ORDER BY id LIMIT 6`)
  const shops = all<{ name: string; area: string; inventory_mode: string; status: string; phone: string }>(
    `SELECT s.name, s.area, s.inventory_mode, s.status, u.phone FROM stores s JOIN users u ON u.id = s.owner_user_id ORDER BY s.inventory_mode DESC, s.name`
  )
  const riders = all<{ name: string; phone: string }>('SELECT r.name, u.phone FROM riders r JOIN users u ON u.id = r.user_id ORDER BY r.id')
  return {
    team: users.filter(u => u.role === 'admin' || u.role === 'garage'),
    customers: users.filter(u => u.role === 'customer' || u.role === 'mechanic'),
    shops: shops.map(s => ({ name: s.name, area: s.area, type: s.inventory_mode === 'SYNCED' ? 'A' : 'B', status: s.status, phone: s.phone })),
    riders
  }
}

type Scenario = { key: string; title: string; what: string; pincode: string; area: string; vehicle: string; link: string; part: ReturnType<typeof partDto> }

/** One ready-made request for each path: stock list, likely, ping wave, hub shelf, hub desk. */
export function scenarios(): Scenario[] {
  const parts = all<PartRow>('SELECT p.*, c.slug, c.name category FROM parts p JOIN categories c ON c.id = p.category_id WHERE p.active = 1 ORDER BY p.id')
  const out: Scenario[] = []
  const want: [string, string, string, string][] = [
    ['stock', 'On a shop’s stock list', 'A Type A shop has it on its uploaded list. The offer is instant; the shop confirms with one tap after you pay.', '411038'],
    ['likely', 'Likely available', 'The only stock list that has it is days old, so it shows as likely available, not in stock.', '411045'],
    ['ping', 'Ask the shops', 'No stock list has it. The nearest five shops get a Yes or No ping and the first Yes holds the part.', '411030'],
    ['hub', 'From the garage shelf', 'No shop list has it, but the flagship garage keeps it as buffer stock.', '411021'],
    ['desk', 'Nobody has it', 'Two waves of shops say No. The request falls back to the garage’s technical desk. Takes up to two wave windows.', '411004']
  ]
  for (const [key, title, what, pincode] of want) {
    const pin = findPin(pincode)
    if (!pin) continue
    for (const p of parts) {
      const instant = instantSources(p.id, pin.lat, pin.lng, pin.city_id, pin.radius_km)
      const first = instant[0]
      let ok = false
      if (key === 'stock') ok = first?.kind === 'TYPE_A' && first.label === 'IN_STOCK' && shopHasPart(first.store.id, p)
      else if (key === 'likely') ok = first?.kind === 'TYPE_A' && first.label === 'LIKELY'
      else if (key === 'hub') ok = first?.kind === 'HUB_STOCK'
      else if (!instant.length) {
        const shops = pingCandidates(p, pin.lat, pin.lng, pin.city_id, pin.radius_km, [])
        if (key === 'ping') ok = shops.length >= 3 && shops.slice(0, 5).some(s => shopHasPart(s.store.id, p) && s.store.answer_score >= 0.85)
        else ok = Boolean(p.sim_scarce) && shops.length > 0
      }
      if (!ok) continue
      const fit = get<{ vehicle_model_id: number; fuel: string; make: string; model: string; fuels: string; year_to: number }>(
        `SELECT f.vehicle_model_id, f.fuel, v.make, v.model, v.fuels, v.year_to FROM part_fitment f JOIN vehicle_models v ON v.id = f.vehicle_model_id WHERE f.part_id = ? ORDER BY f.vehicle_model_id LIMIT 1`,
        p.id
      )
      if (!fit) continue
      const fuel = fit.fuel === 'any' ? fit.fuels.split(',')[0] : fit.fuel
      const year = fit.year_to - 3
      out.push({
        key, title, what, pincode, area: pin.area,
        vehicle: `${fit.make} ${fit.model} ${year} ${fuel}`,
        part: partDto(p),
        link: `/search?v=${fit.vehicle_model_id}&y=${year}&f=${fuel}&pin=${pincode}&q=${encodeURIComponent(p.part_number)}`
      })
      break
    }
  }
  return out
}

/** Shops near a pin code, nearest first, so the demo page can say which shop to sign in as. */
export function shopsNear(pincode: string) {
  const pin = findPin(pincode)
  if (!pin) return []
  return all<{ id: number; name: string; area: string; lat: number; lng: number; inventory_mode: string }>(`SELECT * FROM stores WHERE status = 'ACTIVE' AND inventory_mode != 'HUB'`)
    .map(s => ({ name: s.name, area: s.area, type: s.inventory_mode === 'SYNCED' ? 'A' : 'B', km: Math.round(km(pin.lat, pin.lng, s.lat, s.lng) * 10) / 10 }))
    .sort((a, b) => a.km - b.km)
    .slice(0, 6)
}
