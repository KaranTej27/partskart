/**
 * Local demo only. Stands in for the real world the system cannot see: whether a shop actually
 * has a part on its shelf. Seeded stock lists and the shops' own answers on autopilot both read
 * this, so they agree with each other.
 */

import { get } from './db'

const mix = (a: number, b: number) => {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) >>> 0
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

type PartLike = { id: number; category_id: number; brand: string; sim_scarce?: number }

/** Does this shop deal in the part's category and brand at all? */
export function shopDealsIn(storeId: number, part: PartLike): boolean {
  const row = get<{ brands: string }>(
    'SELECT brands FROM store_categories WHERE store_id = ? AND category_id = ?',
    storeId,
    part.category_id
  )
  if (!row) return false
  return row.brands
    .split(',')
    .map(b => b.trim().toLowerCase())
    .includes(part.brand.toLowerCase())
}

/** The hidden truth: is the part on this shop's shelf right now? */
export function shopHasPart(storeId: number, part: PartLike): boolean {
  if (part.sim_scarce) return false
  if (!shopDealsIn(storeId, part)) return false
  return mix(storeId, part.id) % 100 < 55
}

/** A repeatable 0..1 number for a pair of ids, for seeded variety. */
export const chance = (a: number, b: number) => (mix(a + 17, b + 91) % 10_000) / 10_000
