/**
 * Loose text matching, used twice: customer search ("oil filtar swift") and matching a shop's own
 * item names to the catalog ("brk pad swift frnt"). Phase 1 of the plan uses database search for
 * this; Meilisearch replaces it in Phase 2.
 */

const SYNONYMS: Record<string, string> = {
  frnt: 'front', fr: 'front', rr: 'rear', bty: 'battery', batt: 'battery', batri: 'battery',
  eng: 'engine', plg: 'plug', fltr: 'filter', filtar: 'filter', filtr: 'filter', brk: 'brake',
  pad: 'pads', shoe: 'shoes', ltr: 'l', litre: 'l', liter: 'l', maruti: 'maruti', suzuki: 'suzuki',
  msil: 'maruti', hyd: 'hyundai', re: 'royal', syn: 'synthetic', dsl: 'diesel', ptl: 'petrol'
}

const STOP = new Set(['for', 'the', 'of', 'and', 'with', 'set', 'pc', 'pcs', 'nos', 'no', 'type', 'single', 'piece', 'a', 'in'])

export const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()
/** Part numbers compare with every separator removed: "BOS-OF 0101" is "BOSOF0101". */
export const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

export function tokens(s: string): string[] {
  return normalize(s)
    .split(' ')
    .map(w => SYNONYMS[w] ?? w)
    .filter(w => w && !STOP.has(w))
}

const skeleton = (w: string) => (w.length > 3 ? w[0] + w.slice(1).replace(/[aeiou]/g, '') : w)

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, cur[j])
    }
    if (best > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

/** How well one typed word matches one catalog word, 0..1. */
export function wordScore(q: string, w: string): number {
  if (q === w) return 1
  if (/^\d/.test(q) || /^\d/.test(w)) return 0 // numbers and specs must match exactly: 35 is not 45
  if (q.length >= 3 && w.startsWith(q)) return 0.9
  if (q.length >= 4 && w.length >= 4 && skeleton(q) === skeleton(w)) return 0.85
  if (q.length >= 3 && q.length <= 5 && skeleton(w) === q) return 0.85 // "brk" for "brake", "frnt" for "front"
  const max = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0
  if (max && editDistance(q, w, max) <= max) return 0.75
  return 0
}

/** Share of the query's words found in the text, weighted by how well each one matched. */
export function textScore(queryTokens: string[], textTokens: string[]): number {
  if (!queryTokens.length) return 0
  let total = 0
  for (const q of queryTokens) {
    let best = 0
    for (const w of textTokens) {
      const s = wordScore(q, w)
      if (s > best) best = s
      if (best === 1) break
    }
    total += best
  }
  return total / queryTokens.length
}
