/**
 * Type A shops: getting the stock list in (plan §4; module: inventory).
 *
 * A shop exports its stock from its billing software and uploads the file. Each line is matched
 * to the catalog in three steps: exact part or OEM number, then a fuzzy match on the name, then a
 * person approves the uncertain ones. Approved matches are saved per shop, so the second upload
 * from the same shop needs almost no manual work.
 */

import zlib from 'node:zlib'
import { all, get, run, tx } from './db'
import { fail, int, iso, str } from './core'
import { partById, partDto, type PartRow } from './catalog'
import { normalize, squash, textScore, tokens } from './match'
import { hubStore, storeById, type StoreRow } from './pings'
import { chance, shopDealsIn, shopHasPart } from './sim'

// ---------- reading the file ----------
function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.slice(0, src.indexOf('\n') === -1 ? src.length : src.indexOf('\n'))
  const delim = [',', ';', '\t', '|'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''))
}

/** The files inside a .xlsx, which is a zip archive. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66_000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) fail(422, 'That Excel file could not be opened. Save it as .xlsx or .csv and try again.')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + size)
    if (method === 0) files.set(name, raw)
    else if (method === 8) files.set(name, zlib.inflateRawSync(raw))
    p += 46 + nameLen + extraLen + commentLen
  }
  return files
}

const xmlText = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&')

function parseXlsx(buf: Buffer): string[][] {
  const files = unzip(buf)
  const shared: string[] = []
  const sst = files.get('xl/sharedStrings.xml')?.toString('utf8') ?? ''
  for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    shared.push(xmlText([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')))
  }
  const sheetName = [...files.keys()].filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0]
  if (!sheetName) fail(422, 'That Excel file has no sheet in it.')
  const sheet = files.get(sheetName)!.toString('utf8')
  const rows: string[][] = []
  for (const r of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = []
    let next = 0
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(c[1])?.[1]
      const col = ref ? [...ref].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next
      next = col + 1
      const type = /\bt="(\w+)"/.exec(c[1])?.[1]
      const inner = c[2] ?? ''
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      let value = ''
      if (type === 's') value = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') value = xmlText([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join(''))
      else if (v !== undefined) value = xmlText(v)
      row[col] = value.trim()
    }
    rows.push(Array.from(row, c => c ?? ''))
  }
  return rows.filter(r => r.some(c => c !== ''))
}

const HEAD = {
  name: ['item name', 'item', 'name', 'description', 'particulars', 'product', 'stock item', 'part name', 'item description', 'product name'],
  number: ['part no', 'part number', 'part no.', 'part#', 'code', 'item code', 'sku', 'oem', 'oem no', 'oem number', 'alias', 'part code'],
  qty: ['qty', 'quantity', 'stock', 'closing', 'closing stock', 'closing qty', 'closing quantity', 'balance', 'on hand', 'available', 'cl. qty', 'cl qty']
}

type SheetRow = { name: string; number: string; qty: number }

function readRows(table: string[][]): SheetRow[] {
  let headAt = -1
  let cols = { name: 0, number: -1, qty: -1 }
  for (let i = 0; i < Math.min(table.length, 12); i++) {
    const cells = table[i].map(c => c.toLowerCase().replace(/\s+/g, ' ').trim())
    const name = cells.findIndex(c => HEAD.name.includes(c))
    if (name < 0) continue
    headAt = i
    cols = { name, number: cells.findIndex(c => HEAD.number.includes(c)), qty: cells.findIndex(c => HEAD.qty.includes(c)) }
    break
  }
  const body = table.slice(headAt + 1)
  if (headAt < 0) {
    // No header row: the first column is the item, the last all-number column is the quantity.
    const width = Math.max(...body.map(r => r.length), 1)
    for (let c = width - 1; c > 0; c--) {
      if (body.every(r => r[c] === undefined || r[c] === '' || /^-?[\d,.]+$/.test(r[c]))) { cols.qty = c; break }
    }
  }
  return body
    .map(r => ({
      name: (r[cols.name] ?? '').slice(0, 160),
      number: cols.number >= 0 ? (r[cols.number] ?? '').slice(0, 60) : '',
      qty: cols.qty >= 0 ? Math.max(0, Math.round(Number(String(r[cols.qty] ?? '').replace(/[^\d.-]/g, '')) || 0)) : 1
    }))
    .filter(r => r.name && !/^(total|grand total)$/i.test(r.name))
}

// ---------- matching ----------
type Candidate = { part: PartRow; text: string[]; title: string; number: string; oem: string }

function candidates(): Candidate[] {
  const aliases = new Map<number, string>()
  for (const a of all<{ part_id: number; alias: string }>('SELECT part_id, alias FROM part_aliases WHERE part_id IS NOT NULL')) {
    aliases.set(a.part_id, `${aliases.get(a.part_id) ?? ''} ${a.alias}`)
  }
  return all<PartRow>('SELECT p.*, c.slug, c.name category FROM parts p JOIN categories c ON c.id = p.category_id WHERE p.active = 1').map(part => ({
    part,
    text: tokens(`${part.name} ${part.brand} ${part.spec ?? ''} ${aliases.get(part.id) ?? ''}`),
    title: [...new Set(tokens(`${part.brand} ${part.name}`))].sort().join(' '),
    number: squash(part.part_number),
    oem: squash(part.oem_number ?? '')
  }))
}

type Match = { partId: number | null; score: number; how: string | null; status: 'MATCHED' | 'REVIEW' | 'UNMATCHED' }

function matchRow(row: SheetRow, store: StoreRow, cands: Candidate[], saved: Map<string, number>): Match {
  const key = normalize(row.name)
  const remembered = saved.get(key)
  if (remembered) return { partId: remembered, score: 1, how: 'saved', status: 'MATCHED' }

  // 1. Exact match on the part or OEM number, from its own column or from inside the item name.
  const numbers = [row.number, ...row.name.split(/\s+/)].map(squash).filter(n => n.length >= 5 && /\d/.test(n))
  for (const n of numbers) {
    const hit = cands.find(c => c.number === n || (c.oem && c.oem === n))
    if (hit) return { partId: hit.part.id, score: 1, how: 'number', status: 'MATCHED' }
  }

  // 2. Fuzzy match on the name.
  const qt = tokens(row.name)
  if (!qt.length) return { partId: null, score: 0, how: null, status: 'UNMATCHED' }
  // The line is word for word one catalog part's brand and name, and only one part is called that.
  const words = [...new Set(qt)].sort().join(' ')
  const same = cands.filter(c => c.title === words)
  if (same.length === 1) return { partId: same[0].part.id, score: 1, how: 'name', status: 'MATCHED' }
  const ranked = cands
    .map(c => ({ c, score: textScore(qt, c.text) + (shopDealsIn(store.id, c.part) ? 0.001 : 0) }))
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]
  const second = ranked[1]
  if (!best || best.score < 0.5) return { partId: null, score: best?.score ?? 0, how: null, status: 'UNMATCHED' }
  const clear = best.score >= 0.85 && (!second || best.score - second.score >= 0.08)
  // 3. Anything less than clear waits for a person.
  return { partId: best.c.part.id, score: Math.min(1, best.score), how: 'name', status: clear ? 'MATCHED' : 'REVIEW' }
}

function setStock(storeId: number, partId: number, quantity: number, source: 'upload' | 'hub') {
  run(
    `INSERT INTO store_inventory (store_id, part_id, quantity, source, last_synced_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(store_id, part_id) DO UPDATE SET quantity = excluded.quantity, source = excluded.source, last_synced_at = excluded.last_synced_at`,
    storeId, partId, quantity, source, iso()
  )
}

/** Take one uploaded stock list in. The file is a full snapshot: items missing from it go to zero. */
export function importStock(store: StoreRow, input: { filename?: unknown; data?: unknown; software?: unknown }) {
  const filename = str(input.filename, 120) || 'stock.csv'
  const m = /^data:[^;]*;base64,(.+)$/.exec(typeof input.data === 'string' ? input.data : '')
  if (!m) fail(422, 'Choose a .csv or .xlsx file to upload.')
  const buf = Buffer.from(m![1], 'base64')
  if (buf.length > 5_000_000) fail(422, 'Stock lists can be up to 5 MB.')
  let table: string[][]
  if (/\.xlsx$/i.test(filename)) table = parseXlsx(buf)
  else if (/\.xls$/i.test(filename)) return fail(422, 'Old .xls files are not supported. Save the sheet as .xlsx or .csv.')
  else table = parseCsv(buf.toString('utf8'))
  const rows = readRows(table).slice(0, 3000)
  if (!rows.length) fail(422, 'No stock lines were found in that file.')

  return tx(() => {
    const cands = candidates()
    const saved = new Map<string, number>()
    for (const r of all<{ raw_name: string; part_id: number }>('SELECT raw_name, part_id FROM store_item_matches WHERE store_id = ?', store.id)) saved.set(r.raw_name, r.part_id)

    const importId = run(`INSERT INTO inventory_imports (store_id, filename, rows_total, rows_matched, created_at) VALUES (?, ?, ?, 0, ?)`, store.id, filename, rows.length, iso())
    run(`UPDATE store_inventory SET quantity = 0, last_synced_at = ? WHERE store_id = ? AND source IN ('upload', 'sync')`, iso(), store.id)

    const totals = new Map<number, number>()
    const count = { MATCHED: 0, REVIEW: 0, UNMATCHED: 0 }
    for (const row of rows) {
      const match = matchRow(row, store, cands, saved)
      count[match.status] += 1
      run(
        'INSERT INTO import_rows (import_id, store_id, raw_name, raw_number, quantity, part_id, score, how, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        importId, store.id, row.name, row.number || null, row.qty, match.partId, match.score, match.how, match.status
      )
      if (match.status === 'MATCHED') totals.set(match.partId!, (totals.get(match.partId!) ?? 0) + row.qty)
    }
    for (const [partId, qty] of totals) setStock(store.id, partId, qty, 'upload')
    run('UPDATE inventory_imports SET rows_matched = ?, rows_review = ?, rows_unmatched = ? WHERE id = ?', count.MATCHED, count.REVIEW, count.UNMATCHED, importId)

    // A shop with a stock list is a Type A shop from now on.
    if (store.inventory_mode === 'PING' && count.MATCHED > 0) {
      run(`UPDATE stores SET inventory_mode = 'SYNCED', can_export = 1, billing_software = COALESCE(?, billing_software) WHERE id = ?`, str(input.software, 40) || null, store.id)
    }
    return { importId, filename, total: rows.length, matched: count.MATCHED, review: count.REVIEW, unmatched: count.UNMATCHED }
  })
}

// ---------- what the shop sees ----------
export function stockForStore(store: StoreRow) {
  const staleBefore = Date.now() - Number(get<{ value: string }>(`SELECT value FROM settings WHERE key = 'stale_days'`)?.value ?? 3) * 86_400_000
  const rows = all<{ part_id: number; quantity: number | null; source: string; last_synced_at: string | null; last_confirmed_at: string | null; title: string; part_number: string }>(
    `SELECT i.part_id, i.quantity, i.source, i.last_synced_at, i.last_confirmed_at, p.brand || ' ' || p.name title, p.part_number
     FROM store_inventory i JOIN parts p ON p.id = i.part_id WHERE i.store_id = ? ORDER BY (i.quantity IS NULL), p.category_id, title LIMIT 400`,
    store.id
  )
  const last = get<{ id: number; filename: string; rows_total: number; rows_matched: number; rows_review: number; rows_unmatched: number; created_at: string }>(
    'SELECT * FROM inventory_imports WHERE store_id = ? ORDER BY id DESC LIMIT 1',
    store.id
  )
  return {
    mode: store.inventory_mode,
    software: store.billing_software,
    lastImport: last ? { filename: last.filename, total: last.rows_total, matched: last.rows_matched, review: last.rows_review, unmatched: last.rows_unmatched, at: last.created_at } : null,
    waitingReview: get<{ n: number }>(`SELECT COUNT(*) n FROM import_rows WHERE store_id = ? AND status = 'REVIEW'`, store.id)!.n,
    rows: rows.map(r => ({
      partId: r.part_id,
      title: r.title,
      partNumber: r.part_number,
      quantity: r.quantity,
      learned: r.source === 'answer',
      stale: r.source !== 'answer' && r.last_synced_at !== null && Date.parse(r.last_synced_at) < staleBefore,
      at: r.source === 'answer' ? r.last_confirmed_at : r.last_synced_at
    }))
  }
}

/**
 * Local demo: a stock export the way a shop's billing software would write it, with the shop's own
 * shorthand, so the importer and the review queue have something real to chew on.
 */
export function sampleExport(store: StoreRow): string {
  const short: Record<string, string> = { brake: 'brk', front: 'frnt', filter: 'fltr', battery: 'bty', pads: 'pad', engine: 'eng', spark: 'sprk' }
  const lines = ['Item Name,Part No,Closing Qty,Rate']
  const parts = all<PartRow>('SELECT p.*, c.slug, c.name category FROM parts p JOIN categories c ON c.id = p.category_id WHERE p.active = 1')
  for (const p of parts) {
    if (!shopHasPart(store.id, p) && chance(store.id, p.id) > 0.03) continue
    const model = /For (.+)$/.exec(p.spec ?? '')?.[1]?.split(' ').slice(-1)[0] ?? ''
    const style = Math.floor(chance(p.id, store.id + 5) * 10)
    const qty = 1 + Math.floor(chance(p.id + 3, store.id) * 9)
    let name: string
    let number = ''
    if (style < 5) {
      name = `${p.brand} ${p.name} ${model}`.toUpperCase().trim()
      number = p.part_number
    } else if (style < 8) {
      name = `${p.name} ${model}`.toLowerCase().split(' ').map(w => short[w] ?? w).join(' ').trim()
    } else {
      name = `${p.name} ${p.brand}`.trim()
      number = p.oem_number ?? ''
    }
    lines.push(`${name},${number},${qty},${p.price - 40}`)
  }
  lines.push('WIPER BLADE 20 INCH,,6,310', 'HORN 12V TWIN TONE,,3,540', 'Seat cover activa,,2,450', 'HEADLIGHT BULB H4,,10,180')
  return lines.join('\r\n')
}

// ---------- admin: the review queue ----------
export function reviewQueue() {
  const rows = all<{ id: number; store_id: number; store: string; raw_name: string; raw_number: string | null; quantity: number; part_id: number | null; score: number }>(
    `SELECT r.id, r.store_id, s.name store, r.raw_name, r.raw_number, r.quantity, r.part_id, r.score
     FROM import_rows r JOIN stores s ON s.id = r.store_id WHERE r.status = 'REVIEW' ORDER BY r.id LIMIT 120`
  )
  if (!rows.length) return []
  const cands = candidates()
  return rows.map(r => {
    const qt = tokens(r.raw_name)
    const options = cands
      .map(c => ({ c, score: textScore(qt, c.text) }))
      .filter(x => x.score >= 0.5)
      .sort((a, b) => b.score - a.score || (b.c.part.id === r.part_id ? 1 : 0) - (a.c.part.id === r.part_id ? 1 : 0))
      .slice(0, 4)
      .map(x => ({ ...partDto(x.c.part), score: Math.round(Math.min(1, x.score) * 100) }))
    return { id: r.id, store: r.store, rawName: r.raw_name, rawNumber: r.raw_number, quantity: r.quantity, suggestedId: r.part_id, options }
  })
}

export function resolveMatch(rowId: number, input: { action?: unknown; partId?: unknown }) {
  return tx(() => {
    const row = get<{ id: number; store_id: number; raw_name: string; quantity: number; status: string; part_id: number | null }>('SELECT * FROM import_rows WHERE id = ?', rowId)
    if (!row || row.status !== 'REVIEW') return fail(404, 'That line is no longer waiting for review.')
    if (input.action === 'reject') {
      run(`UPDATE import_rows SET status = 'REJECTED' WHERE id = ?`, rowId)
      return { ok: true }
    }
    const partId = Number.isInteger(int(input.partId)) ? int(input.partId) : row.part_id
    if (!partId || !partById(partId)) return fail(422, 'Pick the catalog part this line means.')
    run(`UPDATE import_rows SET status = 'APPROVED', part_id = ? WHERE id = ?`, partId, rowId)
    run(
      'INSERT INTO store_item_matches (store_id, raw_name, part_id) VALUES (?, ?, ?) ON CONFLICT(store_id, raw_name) DO UPDATE SET part_id = excluded.part_id',
      row.store_id, normalize(row.raw_name), partId
    )
    const current = get<{ quantity: number | null; source: string }>('SELECT quantity, source FROM store_inventory WHERE store_id = ? AND part_id = ?', row.store_id, partId)
    setStock(row.store_id, partId, (current && current.source !== 'answer' ? (current.quantity ?? 0) : 0) + row.quantity, 'upload')
    return { ok: true }
  })
}

// ---------- admin: hub stock ----------
export function hubStock(cityId: number) {
  const hub = hubStore(cityId)
  return all<{ part_id: number; quantity: number; title: string; part_number: string; category: string; last_synced_at: string | null }>(
    `SELECT i.part_id, i.quantity, p.brand || ' ' || p.name title, p.part_number, c.name category, i.last_synced_at
     FROM store_inventory i JOIN parts p ON p.id = i.part_id JOIN categories c ON c.id = p.category_id
     WHERE i.store_id = ? ORDER BY p.category_id, title`,
    hub.id
  ).map(r => ({ partId: r.part_id, quantity: r.quantity, title: r.title, partNumber: r.part_number, category: r.category, at: r.last_synced_at }))
}

export function setHubStock(cityId: number, input: { partId?: unknown; quantity?: unknown }) {
  const hub = hubStore(cityId)
  const partId = int(input.partId)
  const quantity = int(input.quantity)
  if (!partById(partId)) fail(404, 'Part not found.')
  if (!(quantity >= 0 && quantity <= 9999)) fail(422, 'Quantity must be a whole number from 0 to 9999.')
  setStock(hub.id, partId, quantity, 'hub')
  return { ok: true }
}

export { storeById }
