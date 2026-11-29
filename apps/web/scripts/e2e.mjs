/**
 * End-to-end checks for the local build. Talks to a running server over HTTP, the same way the
 * four interfaces do, and walks every path in the plan: stock-list offers, ping waves, the hub
 * fallback, checkout, shop confirmation and rerouting, rider pickup and drop, the garage, stock
 * list import, onboarding and payouts.
 *
 *   npm run dev            (in one terminal)
 *   npm run test:e2e       (in another)
 *
 * It RESETS the local demo database before and after. Takes about two minutes, because one check
 * waits for a real one-minute hold to run out. Set PK_URL to test another address.
 */

import fs from 'node:fs'
import path from 'node:path'

const BASE = (process.env.PK_URL ?? 'http://localhost:3010').replace(/\/$/, '')
const jars = {}

// The demo team password lives in apps/api/.env (PK_SEED_ADMIN_PASSWORD), never in this file.
function teamPassword() {
  if (process.env.PK_SEED_ADMIN_PASSWORD) return process.env.PK_SEED_ADMIN_PASSWORD
  const file = path.resolve(import.meta.dirname, '../../api/.env')
  const line = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).find(l => l.startsWith('PK_SEED_ADMIN_PASSWORD=')) : null
  const value = line?.slice('PK_SEED_ADMIN_PASSWORD='.length).trim()
  if (!value) throw new Error('Set PK_SEED_ADMIN_PASSWORD (or put it in apps/api/.env) so the checks can sign in as the team.')
  return value
}

async function api(who, method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', cookie: Object.entries(jars[who] ?? {}).map(([k, v]) => `${k}=${v}`).join('; ') },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const pair = c.split(';')[0]
    const i = pair.indexOf('=')
    ;(jars[who] ??= {})[pair.slice(0, i)] = pair.slice(i + 1)
  }
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = text
  }
  return { status: res.status, json, type: res.headers.get('content-type') }
}

async function must(who, method, path, body) {
  const r = await api(who, method, path, body)
  if (r.status !== 200) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`)
  return r.json
}

async function login(who, phone, realm) {
  const otp = await must(who, 'POST', '/auth/otp', { phone, realm })
  if (!otp.localCode) throw new Error('This server does not show login codes (PK_LOCAL=0), so the checks cannot sign in.')
  await must(who, 'POST', '/auth/verify', { phone, realm, code: otp.localCode, name: 'E2E Tester' })
}

async function adminLogin(who, email = 'admin@partskart.local') {
  await must(who, 'POST', '/auth/admin/login', { email, password: teamPassword() })
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
let passed = 0
let failed = 0
function check(cond, label, extra = '') {
  if (cond) passed++
  else failed++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? `  ${extra}` : ''}`)
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

// ---------- setup ----------
await must('x', 'POST', '/demo/reset', {})
const demo = await must('x', 'GET', '/demo')
const phoneOf = Object.fromEntries(demo.accounts.shops.map(s => [s.name, s.phone]))
const scenario = Object.fromEntries(demo.scenarios.map(s => [s.key, s]))
const requestFor = s => {
  const u = new URL(`http://x${s.link}`)
  return { partId: s.part.id, vehicleId: Number(u.searchParams.get('v')), year: Number(u.searchParams.get('y')), fuel: u.searchParams.get('f'), pincode: s.pincode }
}
const shop = async name => {
  const who = `shop:${name}`
  if (!jars[who]) await login(who, phoneOf[name], 'shop')
  return who
}
await adminLogin('admin')
await login('cust', '9333333001', 'customer')
await login('cust2', '9333333003', 'customer')
const pingsOf = async publicId => (await must('admin', 'GET', '/admin/requests')).requests.find(r => r.publicId === publicId)
const board = async code => (await must('admin', 'GET', '/admin/orders')).orders.find(o => o.code === code)
// A shop can have pings from several requests open; the newest one belongs to the latest request.
const newestPing = async (who, kind = 'AVAILABILITY') => (await must(who, 'GET', '/partner/state')).pings.filter(p => p.kind === kind).at(-1)
const payOnline = async (who, requestId) => {
  const p = await must(who, 'POST', '/payments', { requestId, method: 'upi' })
  await must(who, 'POST', `/payments/${p.id}/complete`, { outcome: 'success' })
  return p.id
}

// ---------- 1. the five paths, on autopilot ----------
console.log('\nThe five paths, with shops, riders and the garage on autopilot')
await must('x', 'POST', '/demo/settings', { autopilot: 1, wave_window_s: 12, confirm_window_s: 12, auto_step_s: 2 })
const EXPECT = { stock: ['TYPE_A', 'IN_STOCK'], likely: ['TYPE_A', 'LIKELY'], ping: ['TYPE_B', 'HELD'], hub: ['HUB_STOCK', 'IN_STOCK'], desk: ['HUB_DESK', 'DESK'] }
for (const s of demo.scenarios) {
  const { id } = await must('cust', 'POST', '/requests', requestFor(s))
  let st
  for (let i = 0; i < 80; i++) {
    st = await must('cust', 'GET', `/requests/${id}`)
    if (st.status !== 'PINGING') break
    await sleep(700)
  }
  const [source, label] = EXPECT[s.key]
  check(st.status === 'OFFERED' && st.source === source && st.offer?.label === label, `${s.key}: offer comes from the right source`, `(${st.source}, ${st.offer?.label}, waves ${st.wave})`)
  if (st.status !== 'OFFERED') continue
  const garage = s.key === 'hub'
  const cod = s.key === 'ping'
  const paymentId = cod ? undefined : await payOnline('cust', id)
  const { code } = await must('cust', 'POST', '/orders', { requestId: id, delivery: garage ? 'garage' : 'door', payment: cod ? 'cod' : 'upi', paymentId, name: 'E2E Tester', address: '12 Test Lane, near the temple' })
  let o
  for (let i = 0; i < 100; i++) {
    o = await must('cust', 'GET', `/orders/${code}`)
    if (o.status === 'AT_GARAGE') await must('cust', 'POST', `/orders/${code}/slot`, { slotAt: o.slots.find(x => x.free).at })
    if (['DELIVERED', 'INSTALLED', 'CANCELLED', 'REFUNDED'].includes(o.status)) break
    await sleep(600)
  }
  const want = garage ? 'INSTALLED' : 'DELIVERED'
  const paid = cod ? 'COD_COLLECTED' : 'PAID'
  check(o.status === want && o.payment.status === paid, `${s.key}: order runs through to ${want.toLowerCase()}`, `(${o.events.map(e => e.status).join(' > ')})`)
}

// A person signed in to a shop answers its pings; the autopilot keeps its hands off.
{
  const near = (await must('x', 'GET', `/demo/near/${scenario.ping.pincode}`)).shops.filter(s => s.type === 'B')
  const name = near[0].name
  const who = await shop(name)
  await must(who, 'GET', '/partner/state')
  const id = (await must('cust', 'POST', '/requests', requestFor(scenario.ping))).id
  const mine = (await pingsOf(id)).pings.find(p => p.store === name)
  check(!mine || mine.auto === false, 'the autopilot does not answer for a shop someone is signed in to', `(${name})`)
  const state = await must(who, 'GET', '/partner/state')
  check(state.health && state.health.answeringInPerson === true, 'the Partner app knows a person is answering')
}

// ---------- 2. by hand ----------
console.log('\nEdge paths, with autopilot off so every step is deliberate')
await must('x', 'POST', '/demo/reset', {})
for (const k of Object.keys(jars)) delete jars[k]
await adminLogin('admin')
await login('cust', '9333333001', 'customer')
await login('cust2', '9333333003', 'customer')
await must('x', 'POST', '/demo/settings', { autopilot: 0, hold_minutes: 1 })

check((await api('nobody', 'GET', '/admin/orders')).status === 401, 'admin API refuses a visitor with no session')
check((await api('cust', 'GET', '/admin/orders')).status === 401, 'admin API refuses a customer session')
check((await api('cust', 'POST', '/requests', { ...requestFor(scenario.ping), pincode: '400001' })).status === 422, 'a request outside the served pin codes is refused')
check((await api('cust', 'POST', '/requests', { ...requestFor(scenario.ping), vehicleId: 12 })).status === 422, 'a part that does not fit the vehicle is refused')
check((await api('cust', 'POST', '/requests', { ...requestFor(scenario.ping), vehicleId: 999 })).status === 422, 'a vehicle that is not in the car list is refused')
check((await api('x', 'POST', '/auth/otp', { phone: '9222220001', realm: 'shop' })).status === 404, 'a rider number cannot sign in to the Partner app')
check((await api('x', 'POST', '/auth/verify', { phone: '9333333001', realm: 'customer', code: '000000' })).status === 401, 'a wrong login code is refused')

// The Android app signs in with a token instead of a cookie.
{
  const otp = await must('x', 'POST', '/auth/otp', { phone: phoneOf['SRS Automobiles And Agro Spare'], realm: 'shop' })
  const asApp = await must('x', 'POST', '/auth/verify', { phone: phoneOf['SRS Automobiles And Agro Spare'], realm: 'shop', code: otp.localCode, client: 'app' })
  const bearer = token => fetch(`${BASE}/api/partner/state`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  const withToken = await bearer(asApp.token)
  check(typeof asApp.token === 'string' && withToken.status === 200 && (await withToken.json()).store.name === 'SRS Automobiles And Agro Spare', 'the app signs in with a token and reads its shop with it')
  check((await bearer('not-a-real-token')).status === 401 && (await bearer(null)).status === 401, 'a wrong or missing token is refused')
  check((await fetch(`${BASE}/api/orders`, { headers: { Authorization: `Bearer ${asApp.token}` } })).status === 401, 'a shop token cannot read customer orders')
  const web = await must('y', 'POST', '/auth/otp', { phone: '9333333004', realm: 'customer' })
  check(!('token' in (await must('y', 'POST', '/auth/verify', { phone: '9333333004', realm: 'customer', code: web.localCode }))), 'the website’s own sign-in never puts the token in the page')
  await fetch(`${BASE}/api/auth/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asApp.token}` }, body: JSON.stringify({ realm: 'shop' }) })
  check((await bearer(asApp.token)).status === 401, 'signing out in the app ends that token')
}

// A hold that will be left to run out. Started first, checked last.
const holdReq = (await must('cust2', 'POST', '/requests', requestFor(scenario.ping))).id
const holdShopName = (await pingsOf(holdReq)).pings[0].store
const holdShop = await shop(holdShopName)
const holdPing = await newestPing(holdShop)
await must(holdShop, 'POST', `/partner/pings/${holdPing.id}/answer`, { answer: 'YES' })
const holdStarted = Date.now()
check((await must('cust2', 'GET', `/requests/${holdReq}`)).status === 'OFFERED', 'the first Yes turns the request into a held offer', `(${holdShopName})`)
check((await api(holdShop, 'POST', `/partner/pings/${holdPing.id}/answer`, { answer: 'NO' })).status === 409, 'a ping cannot be answered twice')

// A Type A shop says No on confirm: the order moves on.
{
  const id = (await must('cust', 'POST', '/requests', requestFor(scenario.stock))).id
  const st = await must('cust', 'GET', `/requests/${id}`)
  check(st.status === 'OFFERED' && st.source === 'TYPE_A' && st.shops.length === 0, 'stock list: instant offer, no pings sent')
  const paymentId = await payOnline('cust', id)
  const { code } = await must('cust', 'POST', '/orders', { requestId: id, delivery: 'door', payment: 'upi', paymentId, name: 'Demo Customer', address: '5, 3rd Cross, Santepet' })
  let o = await board(code)
  check(o.status === 'PLACED' && o.routing === 'CONFIRM', 'stock list: the order waits for the shop’s one-tap confirm', `(${o.store})`)
  for (let i = 0; i < 8 && o.status === 'PLACED' && o.routing === 'CONFIRM'; i++) {
    const who = await shop(o.store)
    const p = await newestPing(who, 'CONFIRM')
    check(i > 0 || p?.orderCode === code, 'the shop sees a confirm ping for that order')
    await must(who, 'POST', `/partner/pings/${p.id}/answer`, { answer: 'NO' })
    o = await board(code)
  }
  check(o.events.some(e => /said No on confirm/.test(e.note ?? '')), 'the timeline records the failed confirm')
  if (o.status === 'PLACED' && o.routing === 'WAVE') {
    let taker = null
    for (const s of (await must('admin', 'GET', '/admin/stores')).stores.filter(x => x.type === 'B')) {
      const who = await shop(s.name)
      const p = (await must(who, 'GET', '/partner/state')).pings.find(x => x.orderCode === code)
      if (!p) continue
      await must(who, 'POST', `/partner/pings/${p.id}/answer`, { answer: 'YES' })
      taker = s.name
      break
    }
    o = await board(code)
    check(o.status === 'SHOP_CONFIRMED' && o.store === taker && o.source === 'TYPE_B', 'reroute: a pinged Type B shop says Yes and takes the order', `(${taker})`)
  } else {
    check(['SHOP_CONFIRMED', 'HUB_FALLBACK'].includes(o.status), 'reroute: the order found another source', `(${o.status}, ${o.store})`)
  }
  await must('cust', 'POST', `/orders/${code}/cancel`, {})
  const after = await must('cust', 'GET', `/orders/${code}`)
  check(after.status === 'REFUNDED' && after.payment.status === 'REFUNDED', 'cancelling before pickup refunds a paid order')
  check((await api('cust', 'POST', `/orders/${code}/cancel`, {})).status === 409, 'a cancelled order cannot be cancelled again')
  check((await api('cust2', 'GET', `/orders/${code}`)).status === 404, 'another customer cannot open the order')
}

// A wrong Yes at pickup: the order moves to the backup shop.
{
  const id = (await must('cust', 'POST', '/requests', requestFor(scenario.ping))).id
  const names = (await pingsOf(id)).pings.map(p => p.store)
  check(names.length === 5, 'ping wave: the five nearest shops are asked', `(${names.join(', ')})`)
  const [s1, s2, s3] = [await shop(names[0]), await shop(names[1]), await shop(names[2])]
  await must(s3, 'POST', `/partner/pings/${(await newestPing(s3)).id}/answer`, { answer: 'NO' })
  const p1 = await newestPing(s1)
  await must(s1, 'POST', `/partner/pings/${p1.id}/answer`, { answer: 'YES' })
  await must(s2, 'POST', `/partner/pings/${(await newestPing(s2)).id}/answer`, { answer: 'YES' })
  const st = await must('cust', 'GET', `/requests/${id}`)
  check(st.status === 'OFFERED' && st.shops.filter(x => x.status === 'YES').length === 2 && st.shops.filter(x => x.winner).length === 1, 'the first Yes wins; a later Yes is kept as a backup')
  check((await api(s2, 'POST', `/partner/pings/${p1.id}/answer`, { answer: 'YES' })).status === 404, 'a shop cannot answer another shop’s ping')
  const { code } = await must('cust', 'POST', '/orders', { requestId: id, delivery: 'door', payment: 'cod', name: 'Demo Customer', address: '9, B H Road, near Caltex Circle' })
  let o = await board(code)
  check(o.status === 'SHOP_CONFIRMED' && o.store === names[0], 'a Type B order is confirmed at once, with no second ask')
  const scoreOf = async name => (await must('admin', 'GET', '/admin/stores')).stores.find(s => s.name === name).answerScore
  const before = await scoreOf(names[0])
  await must('admin', 'POST', `/admin/orders/${o.id}/assign`, {})
  o = await board(code)
  check((await api('rider', 'POST', `/job/${o.rider.token}/pickup`, { otp: '0000' === o.pickupCode ? '1111' : '0000', photo: PNG })).status === 422, 'pickup with the wrong code is refused')
  check((await api('rider', 'POST', `/job/${o.rider.token}/pickup`, { otp: o.pickupCode })).status === 422, 'pickup without a photo is refused')
  await must('rider', 'POST', `/job/${o.rider.token}/fail`, { reason: 'The part number does not match' })
  o = await board(code)
  check(o.status === 'SHOP_CONFIRMED' && o.store === names[1], 'wrong part at pickup: the order moves to the backup shop without new pings', `(${names[0]} to ${o.store})`)
  check((await scoreOf(names[0])) < before, 'a wrong Yes lowers the shop’s answer score')
  await must('admin', 'POST', `/admin/orders/${o.id}/assign`, {})
  o = await board(code)
  await must('rider', 'POST', `/job/${o.rider.token}/pickup`, { otp: o.pickupCode, photo: PNG })
  check((await api('rider', 'POST', `/job/${o.rider.token}/drop`, {})).status === 422, 'a cash order cannot be marked delivered before the cash is collected')
  await must('rider', 'POST', `/job/${o.rider.token}/drop`, { cash: true })
  check((await board(code)).status === 'DELIVERED', 'the rerouted order is delivered')
  const ledger = await must(s2, 'GET', '/partner/payouts')
  check(ledger.days[0].rows.some(r => r.code === code) && ledger.pending > 0, 'the supplying shop’s ledger shows the sale as a pending payout')
  check(!(await must(s1, 'GET', '/partner/payouts')).days.some(d => d.rows.some(r => r.code === code)), 'the shop that failed the pickup is not paid for it')
}

// Deliver and fit at the garage.
{
  const id = (await must('cust', 'POST', '/requests', requestFor(scenario.hub))).id
  const { code } = await must('cust', 'POST', '/orders', { requestId: id, delivery: 'garage', payment: 'cod', name: 'Demo Customer', address: '' })
  let o = await board(code)
  check(o.status === 'SHOP_CONFIRMED' && o.commission === 0, 'a hub order carries no shop commission')
  await must('admin', 'POST', `/admin/orders/${o.id}/assign`, {})
  o = await board(code)
  await must('rider', 'POST', `/job/${o.rider.token}/pickup`, { otp: o.pickupCode, photo: PNG })
  await must('rider', 'POST', `/job/${o.rider.token}/drop`, {})
  let c = await must('cust', 'GET', `/orders/${code}`)
  check(c.status === 'AT_GARAGE' && c.slots.length > 0, 'garage path: the part reaches the garage and slots are offered')
  await must('cust', 'POST', `/orders/${code}/slot`, { slotAt: c.slots[0].at })
  check((await api('cust', 'POST', `/orders/${code}/slot`, { slotAt: c.slots[1].at })).status === 409, 'a second slot cannot be booked for the same order')
  await must('admin', 'POST', `/admin/orders/${o.id}/installed`, {})
  c = await must('cust', 'GET', `/orders/${code}`)
  check(c.status === 'INSTALLED' && c.payment.status === 'COD_COLLECTED', 'the garage marks it fitted and collects the cash')
}

// Shop onboarding.
{
  const a = await api('x', 'POST', '/partner/join', { name: 'Test Auto House', owner: 'Test Owner', phone: '9444400001', pincode: '572101', usesSoftware: true, software: 'Tally', canExport: true, categories: [{ slug: 'filters', brands: 'Bosch' }] })
  check(a.status === 200 && a.json.type === 'A', 'onboarding: billing software with an export makes a Type A shop')
  const b = await api('x', 'POST', '/partner/join', { name: 'Test Car Point', owner: 'Second Owner', phone: '9444400002', pincode: '572106', usesSoftware: false, categories: [{ slug: 'oils', brands: 'Castrol, Motul' }] })
  check(b.status === 200 && b.json.type === 'B', 'onboarding: no stock list makes a Type B shop')
  check((await api('x', 'POST', '/partner/join', { name: 'X', owner: 'Y', phone: '9444400003', pincode: '400001', usesSoftware: false, categories: [{ slug: 'oils', brands: 'Castrol' }] })).status === 422, 'onboarding outside the served area is refused')
  await login('newshop', '9444400002', 'shop')
  check((await must('newshop', 'GET', '/partner/state')).store.status === 'PENDING', 'a new shop waits for approval')
  const row = (await must('admin', 'GET', '/admin/stores')).stores.find(s => s.name === 'Test Car Point')
  await must('admin', 'POST', `/admin/stores/${row.id}`, { status: 'ACTIVE' })
  check((await must('newshop', 'GET', '/partner/state')).store.status === 'ACTIVE', 'approval in admin makes the shop live')
}

// Request a part.
{
  const r = await api('cust', 'POST', '/part-requests', { description: 'Rear shock absorber, left side', vehicle: 'Hyundai i20 2019 petrol', pincode: '572106', photo: PNG })
  const mine = (await must('admin', 'GET', '/admin/desk')).requests.find(d => d.id === r.json.id)
  check(r.status === 200 && Boolean(mine?.photo) && mine.status === 'NEW', '“Request a part” reaches the desk with its photo')
  check((await fetch(BASE + mine.photo)).headers.get('content-type') === 'image/png', 'the attached photo is served back')
}

// Stock list import and the match review queue.
{
  const who = await shop('Tumkur Auto Mobiles')
  const before = (await must(who, 'GET', '/partner/state')).store.type
  const csv = (await api(who, 'GET', '/partner/stock/sample')).json
  const data = `data:text/csv;base64,${Buffer.from(csv).toString('base64')}`
  const first = await must(who, 'POST', '/partner/stock/import', { filename: 'stock.csv', data, software: 'Vyapar' })
  check(first.matched > 0 && first.review > 0 && first.unmatched >= 4, 'import: lines are sorted into matched, to review, and not in the catalog', `(${first.total} lines: ${first.matched}, ${first.review}, ${first.unmatched})`)
  check(before === 'B' && (await must(who, 'GET', '/partner/state')).store.type === 'A', 'a Type B shop that uploads a stock list becomes Type A')
  const queue = (await must('admin', 'GET', '/admin/matches')).rows
  check(queue.length === first.review && queue.every(r => r.options.length > 0), 'uncertain lines wait in the review queue with suggestions', `(“${queue[0]?.rawName}” may be ${queue[0]?.options[0]?.title})`)
  for (const row of queue) await must('admin', 'POST', `/admin/matches/${row.id}`, { action: 'approve', partId: row.options[0].id })
  const second = await must(who, 'POST', '/partner/stock/import', { filename: 'stock-next-week.csv', data })
  check(second.review === 0 && second.matched === first.matched + first.review, 'the second upload from the same shop needs no manual work')
  check((await api(who, 'POST', '/partner/stock/import', { filename: 'old.xls', data })).status === 422, 'an old .xls file is refused with a clear message')
}

// Catalog editor.
{
  const p = await must('admin', 'GET', '/admin/parts/1')
  check((await api('admin', 'POST', '/admin/parts/1', { ...p, price: p.mrp + 10 })).status === 422, 'a selling price above MRP is refused')
  await must('admin', 'POST', '/admin/parts/1', { ...p, price: p.mrp - 30 })
  const seen = (await must('cust', 'GET', `/catalog/search?vehicleId=1&fuel=petrol&q=${p.partNumber}`)).parts[0]
  check(seen.price === p.mrp - 30, 'a price change in the catalog editor is what customers see')
  await must('admin', 'POST', '/admin/parts', { category: 'filters', name: 'Cabin Filter', brand: 'Bosch', partNumber: 'BOS-CF-9001', oemNumber: 'MS-99001', spec: 'Activated carbon', mrp: 480, price: 440, active: true, fitment: [{ vehicleId: 1, fuel: 'any' }] })
  check((await must('cust', 'GET', '/catalog/search?vehicleId=1&fuel=petrol&q=cabin+filtar')).parts.some(x => x.partNumber === 'BOS-CF-9001'), 'a new part shows up in search, even with a typo')
  check((await must('cust', 'GET', '/catalog/search?vehicleId=2&fuel=petrol&q=MS-99001')).parts[0]?.fits === false, 'an OEM number for another vehicle is found but marked as not fitting')
}

// Closed shops and the hourly limit.
{
  const asked = (await pingsOf((await must('cust', 'POST', '/requests', requestFor(scenario.ping))).id)).pings.map(p => p.store)
  const who = await shop(asked[0])
  await must(who, 'POST', '/partner/store', { open: false })
  const asked2 = (await pingsOf((await must('cust', 'POST', '/requests', requestFor(scenario.ping))).id)).pings.map(p => p.store)
  check(!asked2.includes(asked[0]), 'a shop marked Closed is skipped', `(${asked[0]})`)
  await must(who, 'POST', '/partner/store', { open: true })
  await must('x', 'POST', '/demo/settings', { pings_per_hour: 1 })
  const id3 = (await must('cust', 'POST', '/requests', requestFor(scenario.ping))).id
  const asked3 = ((await pingsOf(id3))?.pings ?? []).map(p => p.store)
  check(!asked3.some(n => asked.includes(n) || asked2.includes(n)), 'the hourly limit keeps already-pinged shops out of the next wave')
  await must('x', 'POST', '/demo/settings', { pings_per_hour: 12 })
}

// Team sign-in and roles.
{
  check((await api('x', 'POST', '/auth/otp', { phone: '9333333001', realm: 'admin' })).status === 400, 'team accounts cannot sign in with a phone code')
  check((await api('x', 'POST', '/auth/admin/login', { email: 'admin@partskart.local', password: 'wrong-password-1' })).status === 401, 'a wrong team password is refused')
  await adminLogin('garage', 'garage@partskart.local')
  check((await api('garage', 'GET', '/admin/orders')).status === 200, 'garage staff can open the order board')
  check((await api('garage', 'GET', '/admin/settings')).status === 403 && (await api('garage', 'POST', '/admin/payouts/settle', {})).status === 403, 'garage staff cannot change settings or pay shops')
  const me = await must('garage', 'GET', '/auth/me?realm=admin')
  check(me.user.role === 'garage' && !me.user.permissions.includes('settings'), 'the dashboard is told what the role may do')
  check((await api('cust', 'GET', '/profile?realm=admin')).status === 401, 'a customer session is not a team session')
}

// Profiles for every role.
{
  const p = await must('cust', 'GET', '/profile?realm=customer')
  check(p.role === 'customer' && p.phone.includes('••'), 'a customer profile loads, with the phone masked')
  await must('cust', 'POST', '/profile?realm=customer', { name: 'Demo Customer', email: 'demo.customer@example.com' })
  check((await api('cust', 'POST', '/profile?realm=customer', { email: 'not-an-email' })).status === 422, 'a bad email is refused')
  const a = await must('cust', 'POST', '/profile/addresses', { label: 'Home', line: '14, 2nd Cross, SIT Extension', pincode: '572103', lat: 13.342, lng: 77.115 })
  check(a.addresses.some(x => x.id === a.id && x.serviceable && x.isDefault), 'a customer saves a delivery address with its map point')
  check((await api('cust2', 'POST', `/profile/addresses/${a.id}/remove`, {})).status === 404, 'another customer cannot remove that address')
  const sp = await must(await shop('Essarr Automotives'), 'GET', '/profile?realm=shop')
  check(sp.shop.name === 'Essarr Automotives' && sp.shop.demo === true && sp.shop.typeLabel.includes('Type B'), 'a shop profile shows its shop, labelled as a demo listing')
  await login('rider1', '9222220001', 'rider')
  const rp = await must('rider1', 'GET', '/profile?realm=rider')
  check(Boolean(rp.rider.vehicleNumber) && rp.rider.onDuty, 'a rider profile shows the vehicle number and duty status')
  const ap = await must('admin', 'GET', '/profile?realm=admin')
  check(ap.email === 'admin@partskart.local' && ap.permissions.includes('settings'), 'an admin profile shows the email and permissions')
}

// The rider app: jobs, live location, pickup and drop.
{
  const id = (await must('cust', 'POST', '/requests', requestFor(scenario.hub))).id
  const { code } = await must('cust', 'POST', '/orders', { requestId: id, delivery: 'door', payment: 'cod', name: 'Demo Customer', address: '14, 2nd Cross, SIT Extension', lat: 13.342, lng: 77.115 })
  let o = await board(code)
  await must('admin', 'POST', `/admin/orders/${o.id}/assign`, { riderId: 1 })
  o = await board(code)
  const job = (await must('rider1', 'GET', '/rider/jobs')).jobs.find(j => j.code === code)
  check(Boolean(job) && job.pickup.lat && job.drop.lat && job.drop.minutes > 0, 'the rider app lists the job with pickup, drop and a travel estimate', `(${job?.drop.distanceKm} km, ${job?.drop.routeSource})`)
  await must('rider1', 'POST', '/rider/location', { lat: 13.3321, lng: 77.1131 })
  check((await api('rider1', 'POST', '/rider/location', { lat: 0, lng: 0 })).status === 422, 'a nonsense location is refused')
  check((await api('rider1', 'POST', `/rider/jobs/${job.token}/pickup`, { otp: o.pickupCode })).status === 422, 'the rider app also needs the pickup photo')
  await must('rider1', 'POST', `/rider/jobs/${job.token}/pickup`, { otp: o.pickupCode, photo: PNG })
  await must('rider1', 'POST', '/rider/location', { lat: 13.338, lng: 77.114 })
  const live = await must('cust', 'GET', `/orders/${code}`)
  check(live.status === 'PICKED_UP' && live.riderLocation && Math.abs(live.riderLocation.lat - 13.338) < 1e-6, 'the customer sees the rider’s real position while the part is on the way')
  check((await api('cust2', 'GET', `/orders/${code}`)).status === 404, 'nobody else can see that position')
  check((await api('rider1', 'POST', '/rider/duty', { on: false })).status === 409, 'a rider cannot go off duty mid-job')
  await must('rider1', 'POST', `/rider/jobs/${job.token}/drop`, { cash: true })
  check((await must('cust', 'GET', `/orders/${code}`)).status === 'DELIVERED', 'the rider app delivers the order')
  await login('rider2', '9222220002', 'rider')
  check((await api('rider2', 'GET', `/rider/jobs/${job.token}`)).status === 404, 'another rider cannot open that job in the app')
}

// Cars only, health check, push tokens.
{
  const v = await must('x', 'GET', '/catalog/vehicles')
  check(v.vehicles.length > 0 && v.vehicles.every(x => x.kind === 'car'), 'the catalog has cars only: the bike option is gone')
  const h = await must('x', 'GET', '/health')
  check(h.ok === true && h.db === 'up', 'the health check reports the API and database up')
  check((await api('cust', 'POST', '/push/register?realm=customer', { token: 'not-a-token' })).status === 422, 'a malformed push token is refused')
  check((await api('cust', 'POST', '/push/register?realm=customer', { token: 'ExponentPushToken[e2e-test-token]' })).status === 200, 'a phone registers for push notifications')
  await must('cust', 'POST', '/push/unregister', { token: 'ExponentPushToken[e2e-test-token]' })
}

// Daily payout.
{
  const report = await must('admin', 'GET', '/admin/payouts')
  const out = await must('admin', 'POST', '/admin/payouts/settle', {})
  check(report.unpaidTotal > 0 && out.total === report.unpaidTotal && (await must('admin', 'GET', '/admin/payouts')).unpaidTotal === 0, 'the daily payout settles every unpaid sale', `(₹${out.total} to ${out.settled} shop-days)`)
}

// The hold started at the top has had its minute.
{
  const wait = 66_000 - (Date.now() - holdStarted)
  if (wait > 0) {
    console.log(`      waiting ${Math.ceil(wait / 1000)}s for the one-minute hold to run out`)
    await sleep(wait)
  }
  check((await must('cust2', 'GET', `/requests/${holdReq}`)).status === 'RELEASED', 'an unpaid hold is released when it runs out')
  check((await must(holdShop, 'GET', '/partner/state')).notices.some(n => n.title === 'Hold released'), 'the shop is told the hold is released')
  check((await api('cust2', 'POST', '/orders', { requestId: holdReq, delivery: 'door', payment: 'cod', name: 'Kavya', address: '1 Test Street' })).status === 409, 'an expired hold cannot be ordered')
}

await must('x', 'POST', '/demo/reset', {})
console.log(`\n${passed} passed, ${failed} failed. The demo database has been reset.`)
process.exit(failed ? 1 : 0)
