/** Zones and the catalog (plan §9: zones, catalog). */

import { all, get, run, tx } from './db'
import { fail, int, str } from './core'
import { squash, textScore, tokens } from './match'

// ---------- zones ----------
export type Pin = { pincode: string; area: string; lat: number; lng: number; zone_id: number; zone: string; radius_km: number; city_id: number; city: string }

export function findPin(pincode: unknown): Pin | undefined {
  return get<Pin>(
    `SELECT p.pincode, p.area, p.lat, p.lng, p.zone_id, z.name zone, z.radius_km, z.city_id, c.name city
     FROM pincodes p JOIN zones z ON z.id = p.zone_id JOIN cities c ON c.id = z.city_id WHERE p.pincode = ?`,
    str(pincode, 6)
  )
}

export function pinInfo(pincode: string) {
  if (!/^\d{6}$/.test(pincode)) fail(422, 'A pin code has 6 digits.')
  const pin = findPin(pincode)
  if (!pin) return { pincode, serviceable: false as const }
  return { pincode, serviceable: true as const, area: pin.area, zone: pin.zone, city: pin.city }
}

// ---------- vehicles ----------
export type Vehicle = { id: number; kind: string; make: string; model: string; year_from: number; year_to: number; fuels: string }

export const vehicles = () =>
  all<Vehicle>('SELECT * FROM vehicle_models ORDER BY kind DESC, make, model').map(v => ({
    id: v.id,
    kind: v.kind,
    make: v.make,
    model: v.model,
    yearFrom: v.year_from,
    yearTo: v.year_to,
    fuels: v.fuels.split(',')
  }))

export const vehicleLabel = (v: { make: string; model: string } | undefined, year?: number | null, fuel?: string | null) =>
  v ? [v.make, v.model, year || '', fuel && fuel !== 'any' ? fuel : ''].filter(Boolean).join(' ') : ''

export const categories = () => all<{ id: number; slug: string; name: string }>('SELECT id, slug, name FROM categories ORDER BY id')

// ---------- parts ----------
export type PartRow = {
  id: number; category_id: number; name: string; brand: string; part_number: string; oem_number: string | null
  spec: string | null; mrp: number; price: number; active: number; sim_scarce: number; slug: string; category: string
}

const PART_SQL = `SELECT p.*, c.slug, c.name category FROM parts p JOIN categories c ON c.id = p.category_id`

export const partById = (id: number) => get<PartRow>(`${PART_SQL} WHERE p.id = ?`, id)

export const partDto = (p: PartRow) => ({
  id: p.id,
  name: p.name,
  brand: p.brand,
  title: `${p.brand} ${p.name}`,
  partNumber: p.part_number,
  oemNumber: p.oem_number,
  spec: p.spec,
  mrp: p.mrp,
  price: p.price,
  category: p.slug,
  categoryName: p.category,
  active: Boolean(p.active)
})

function aliasMap(): Map<number, string> {
  const m = new Map<number, string>()
  for (const a of all<{ part_id: number; alias: string }>('SELECT part_id, alias FROM part_aliases WHERE part_id IS NOT NULL')) {
    m.set(a.part_id, `${m.get(a.part_id) ?? ''} ${a.alias}`)
  }
  return m
}

/** Search by part name or by OEM or part number, for one vehicle. */
export function searchParts(input: { vehicleId?: unknown; fuel?: unknown; q?: unknown; category?: unknown }) {
  const vehicleId = int(input.vehicleId)
  const fuel = str(input.fuel, 12) || 'petrol'
  const q = str(input.q, 80)
  const category = str(input.category, 30)

  const fitting = Number.isInteger(vehicleId)
    ? all<PartRow>(
        `${PART_SQL} WHERE p.active = 1 AND p.id IN
           (SELECT part_id FROM part_fitment WHERE vehicle_model_id = ? AND (fuel = 'any' OR fuel = ?))`,
        vehicleId,
        fuel
      )
    : all<PartRow>(`${PART_SQL} WHERE p.active = 1`)
  const fitIds = new Set(fitting.map(p => p.id))

  let pool = category ? fitting.filter(p => p.slug === category) : fitting
  if (!q) {
    return { query: q, byNumber: false, parts: pool.sort((a, b) => a.category_id - b.category_id || a.price - b.price).map(p => ({ ...partDto(p), fits: true })) }
  }

  // A part or OEM number is looked up across the whole catalog, so a wrong-vehicle number can say so.
  const key = squash(q)
  if (key.length >= 4 && /\d/.test(key)) {
    const byNumber = all<PartRow>(`${PART_SQL} WHERE p.active = 1`).filter(p => {
      const pn = squash(p.part_number)
      const oem = squash(p.oem_number ?? '')
      return pn === key || oem === key || (key.length >= 5 && (pn.startsWith(key) || oem.startsWith(key)))
    })
    if (byNumber.length) {
      return { query: q, byNumber: true, parts: byNumber.map(p => ({ ...partDto(p), fits: !Number.isInteger(vehicleId) || fitIds.has(p.id) })) }
    }
  }

  const qt = tokens(q)
  const aliases = aliasMap()
  const rank = (rows: PartRow[]) =>
    rows
      .map(p => ({ p, score: textScore(qt, tokens(`${p.name} ${p.brand} ${p.spec ?? ''} ${p.category} ${aliases.get(p.id) ?? ''}`)) }))
      .filter(x => x.score >= 0.6)
      .sort((a, b) => b.score - a.score || a.p.price - b.p.price)
  let scored = rank(pool)
  // Nothing in the chosen category: the words may belong to another one.
  if (!scored.length && category) scored = rank((pool = fitting))
  return { query: q, byNumber: false, parts: scored.map(x => ({ ...partDto(x.p), fits: true })) }
}

export function partFits(partId: number, vehicleId: number, fuel: string) {
  return Boolean(
    get('SELECT 1 FROM part_fitment WHERE part_id = ? AND vehicle_model_id = ? AND (fuel = ? OR fuel = ?)', partId, vehicleId, 'any', fuel)
  )
}

// ---------- admin: the catalog editor ----------
export function adminParts(input: { q?: unknown; category?: unknown }) {
  const q = str(input.q, 80)
  const category = str(input.category, 30)
  let rows = all<PartRow>(`${PART_SQL} ORDER BY p.category_id, p.name, p.brand`)
  if (category) rows = rows.filter(p => p.slug === category)
  if (q) {
    const key = squash(q)
    const qt = tokens(q)
    rows = rows.filter(
      p => squash(p.part_number).includes(key) || squash(p.oem_number ?? '').includes(key) || textScore(qt, tokens(`${p.name} ${p.brand} ${p.spec ?? ''}`)) >= 0.6
    )
  }
  const fit = new Map<number, number>()
  for (const f of all<{ part_id: number; n: number }>('SELECT part_id, COUNT(DISTINCT vehicle_model_id) n FROM part_fitment GROUP BY part_id')) fit.set(f.part_id, f.n)
  return rows.slice(0, 300).map(p => ({ ...partDto(p), fitsCount: fit.get(p.id) ?? 0 }))
}

export function adminPart(id: number) {
  const p = partById(id) ?? fail(404, 'Part not found.')
  const fitment = all<{ vehicle_model_id: number; fuel: string }>('SELECT vehicle_model_id, fuel FROM part_fitment WHERE part_id = ?', id)
  return { ...partDto(p), fitment: fitment.map(f => ({ vehicleId: f.vehicle_model_id, fuel: f.fuel })) }
}

export function savePart(id: number | null, input: Record<string, unknown>) {
  const name = str(input.name, 120)
  const brand = str(input.brand, 60)
  const partNumber = str(input.partNumber, 40).toUpperCase()
  const mrp = int(input.mrp)
  const price = int(input.price)
  const cat = get<{ id: number }>('SELECT id FROM categories WHERE slug = ?', str(input.category, 30))
  if (!name || !brand || !partNumber) fail(422, 'Name, brand and part number are needed.')
  if (!cat) fail(422, 'Pick a category.')
  if (!(mrp > 0) || !(price > 0)) fail(422, 'MRP and price must be whole rupees above zero.')
  if (price > mrp) fail(422, 'The selling price must be at or below MRP.')
  const clash = get<{ id: number }>('SELECT id FROM parts WHERE part_number = ? AND id IS NOT ?', partNumber, id)
  if (clash) fail(409, 'Another part already uses this part number.')

  return tx(() => {
    const fields = [cat!.id, name, brand, partNumber, str(input.oemNumber, 40) || null, str(input.spec, 200) || null, mrp, price, input.active === false ? 0 : 1]
    let partId = id
    if (partId) {
      run('UPDATE parts SET category_id = ?, name = ?, brand = ?, part_number = ?, oem_number = ?, spec = ?, mrp = ?, price = ?, active = ? WHERE id = ?', ...fields, partId)
    } else {
      partId = run('INSERT INTO parts (category_id, name, brand, part_number, oem_number, spec, mrp, price, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ...fields)
    }
    if (Array.isArray(input.fitment)) {
      run('DELETE FROM part_fitment WHERE part_id = ?', partId)
      for (const f of input.fitment as { vehicleId?: unknown; fuel?: unknown }[]) {
        const vid = int(f.vehicleId)
        const fuel = str(f.fuel, 12) || 'any'
        if (!get('SELECT 1 FROM vehicle_models WHERE id = ?', vid)) continue
        run('INSERT OR IGNORE INTO part_fitment (part_id, vehicle_model_id, fuel) VALUES (?, ?, ?)', partId, vid, fuel)
      }
    }
    return adminPart(partId!)
  })
}

// ---------- admin: zones and pin codes ----------
export function adminZones() {
  return {
    cities: all('SELECT * FROM cities'),
    zones: all<{ id: number; city_id: number; name: string; lat: number; lng: number; radius_km: number }>('SELECT * FROM zones ORDER BY id'),
    pincodes: all<{ pincode: string; zone_id: number; area: string; lat: number; lng: number }>('SELECT * FROM pincodes ORDER BY zone_id, pincode')
  }
}

export function saveZone(id: number, input: Record<string, unknown>) {
  const z = get<{ id: number; name: string; radius_km: number }>('SELECT * FROM zones WHERE id = ?', id) ?? fail(404, 'Zone not found.')
  const name = str(input.name, 60) || z.name
  const radius = Number(input.radiusKm ?? z.radius_km)
  if (!(radius >= 1 && radius <= 25)) fail(422, 'The radius must be between 1 and 25 km.')
  run('UPDATE zones SET name = ?, radius_km = ? WHERE id = ?', name, radius, id)
}

export function savePincode(input: Record<string, unknown>) {
  const pincode = str(input.pincode, 6)
  const area = str(input.area, 60)
  const zoneId = int(input.zoneId)
  const zone = get<{ lat: number; lng: number }>('SELECT lat, lng FROM zones WHERE id = ?', zoneId)
  if (!/^\d{6}$/.test(pincode)) fail(422, 'A pin code has 6 digits.')
  if (!area) fail(422, 'Give the area a name.')
  if (!zone) fail(422, 'Pick a zone.')
  const lat = Number(input.lat) || zone!.lat
  const lng = Number(input.lng) || zone!.lng
  run(
    `INSERT INTO pincodes (pincode, zone_id, area, lat, lng) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(pincode) DO UPDATE SET zone_id = excluded.zone_id, area = excluded.area, lat = excluded.lat, lng = excluded.lng`,
    pincode,
    zoneId,
    area,
    lat,
    lng
  )
}

export function removePincode(pincode: string) {
  run('DELETE FROM pincodes WHERE pincode = ?', pincode)
}
