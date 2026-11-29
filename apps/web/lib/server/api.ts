/**
 * The HTTP API: one table of routes over the backend modules. The apps talk only to this
 * (plan §6); nothing in the browser touches the database or an outside service directly.
 * It maps one to one onto the NestJS controllers the plan describes.
 */

import { get } from './db'
import { ApiError, allSettings, fail, iso, saveSettings, str } from './core'
import { cookieName, endSession, REALMS, requestOtp, sessionUser, verifyOtp, type Realm, type User } from './auth'
import * as catalog from './catalog'
import * as pings from './pings'
import * as orders from './orders'
import * as partner from './partner'
import * as inventory from './inventory'
import * as admin from './admin'
import { accounts, LOCAL, scenarios, shopsNear } from './demo'
import { resetDatabase } from './db'
import { ensureEngine, tick } from './engine'
import { outbox } from './notify'

type Ctx = {
  params: Record<string, string>
  query: URLSearchParams
  body: Record<string, unknown>
  user: (realm: Realm) => User | null
  need: (realm: Realm) => User
  setCookie: (realm: Realm, value: string | null) => void
}
type Handler = (c: Ctx) => unknown
type Route = { method: string; parts: string[]; handler: Handler }

const routes: Route[] = []
const on = (method: string, path: string, handler: Handler) => routes.push({ method, parts: path.split('/').filter(Boolean), handler })
const id = admin.idParam

// ---------- login ----------
on('POST', '/auth/otp', c => {
  const out = requestOtp(c.body)
  return LOCAL ? out : { sent: out.sent, known: out.known }
})
on('POST', '/auth/verify', c => {
  const { user, sessionToken } = verifyOtp(c.body)
  c.setCookie(c.body.realm as Realm, sessionToken)
  // The Android app has no cookie jar to rely on: it keeps the token and sends it as a Bearer header.
  return { user: { name: user.name, role: user.role }, ...(c.body.client === 'app' ? { token: sessionToken } : {}) }
})
on('GET', '/auth/me', c => {
  const realm = c.query.get('realm') as Realm
  if (!REALMS.includes(realm)) fail(400, 'Unknown login type.')
  const u = c.user(realm)
  return { user: u ? { name: u.name, role: u.role, phone: `${u.phone.slice(0, 2)}••••••${u.phone.slice(-2)}` } : null }
})
on('POST', '/auth/logout', c => {
  const realm = c.body.realm as Realm
  if (!REALMS.includes(realm)) fail(400, 'Unknown login type.')
  c.setCookie(realm, null)
  return { ok: true }
})

// ---------- customer: catalog ----------
on('GET', '/catalog/vehicles', () => ({ vehicles: catalog.vehicles(), categories: catalog.categories() }))
on('GET', '/catalog/search', c =>
  catalog.searchParts({ vehicleId: c.query.get('vehicleId'), fuel: c.query.get('fuel'), q: c.query.get('q'), category: c.query.get('category') })
)
on('GET', '/pincode/:pin', c => catalog.pinInfo(c.params.pin))

// ---------- customer: availability, checkout, tracking ----------
on('POST', '/requests', c => pings.startRequest(c.user('customer')?.id ?? null, c.body))
on('GET', '/requests/:id', c => pings.requestState(c.params.id))
on('POST', '/payments', c => orders.createPayment(c.need('customer'), c.body))
on('POST', '/payments/:id/complete', c => orders.completePayment(c.need('customer'), id(c.params.id), c.body.outcome))
on('POST', '/orders', c => orders.placeOrder(c.need('customer'), c.body))
on('GET', '/orders', c => ({ orders: orders.ordersForUser(c.need('customer').id) }))

const myOrder = (c: Ctx) => {
  const o = orders.orderByCode(c.params.code)
  const me = c.user('customer')
  const staff = c.user('admin')
  if (!o || (!staff && (!me || o.user_id !== me.id))) return fail(me || staff ? 404 : 401, me || staff ? 'We could not find that order.' : 'Sign in to see this order.')
  return o
}
on('GET', '/orders/:code', c => orders.orderForCustomer(myOrder(c)))
on('POST', '/orders/:code/cancel', c => orders.cancelOrder(myOrder(c), str(c.body.reason, 120) || 'Cancelled by the customer'))
on('POST', '/orders/:code/slot', c => orders.bookSlot(myOrder(c), c.body.slotAt))
on('POST', '/part-requests', c => {
  const photo = c.body.photo ? orders.saveFile(c.body.photo, 'part-request') : null
  return admin.createPartRequest(c.user('customer'), c.body, photo)
})

// ---------- partner app ----------
const myStore = (c: Ctx) => partner.storeForUser(c.need('shop'))
on('POST', '/partner/join', c => partner.joinPartner(c.body))
on('GET', '/partner/state', c => partner.partnerState(myStore(c)))
on('POST', '/partner/store', c => partner.updateStore(myStore(c), c.body))
on('POST', '/partner/pings/:id/answer', c => {
  const s = myStore(c)
  const p = pings.pingById(id(c.params.id))
  if (!p || p.store_id !== s.id) return fail(404, 'Ping not found.')
  return pings.answerPing(p, c.body.answer)
})
on('GET', '/partner/payouts', c => orders.ledgerForStore(myStore(c).id))
on('GET', '/partner/stock', c => inventory.stockForStore(myStore(c)))
on('POST', '/partner/stock/import', c => inventory.importStock(myStore(c), c.body))
on('GET', '/partner/stock/sample', c => {
  const s = myStore(c)
  return new Response(inventory.sampleExport(s), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-stock-export.csv"` }
  })
})
on('POST', '/partner/orders/:id/invoice', c => orders.attachInvoice(myStore(c).id, id(c.params.id), c.body.file))

// The backup SMS link: the same Yes or No card, opened in the browser without a login.
on('GET', '/ping/:token', c => {
  const p = pings.pingByToken(c.params.token) ?? fail(404, 'This link is not valid.')
  const s = pings.storeById(p.store_id)!
  return { now: iso(), shop: s.name, ping: pings.pingCard(p) }
})
on('POST', '/ping/:token/answer', c => pings.answerPing(pings.pingByToken(c.params.token) ?? fail(404, 'This link is not valid.'), c.body.answer))

// ---------- rider ----------
on('GET', '/rider/jobs', c => {
  const u = c.need('rider')
  const r = get<{ id: number; name: string }>('SELECT id, name FROM riders WHERE user_id = ?', u.id) ?? fail(404, 'No rider profile for this login.')
  return { rider: r.name, jobs: orders.riderJobs(r.id) }
})
on('GET', '/job/:token', c => orders.jobDto(orders.jobByToken(c.params.token)))
on('POST', '/job/:token/pickup', c => orders.pickup(orders.jobByToken(c.params.token), c.body))
on('POST', '/job/:token/fail', c => orders.pickupFailed(orders.jobByToken(c.params.token), c.body.reason))
on('POST', '/job/:token/drop', c => orders.drop(orders.jobByToken(c.params.token), c.body))
on('POST', '/job/:token/manual', c => admin.setOrderAutopilot(orders.jobByToken(c.params.token).order_id, false))

// ---------- admin and garage ----------
const staff = (c: Ctx) => c.need('admin')
const cityId = () => get<{ id: number }>('SELECT id FROM cities ORDER BY id LIMIT 1')!.id
on('GET', '/admin/overview', c => (staff(c), admin.overview()))
on('GET', '/admin/orders', c => (staff(c), { orders: admin.orderBoard(), riders: admin.ridersList() }))
on('POST', '/admin/orders/:id/assign', c => (staff(c), orders.assignRider(id(c.params.id), c.body.riderId ? id(String(c.body.riderId)) : undefined)))
on('POST', '/admin/orders/:id/cancel', c => {
  staff(c)
  return orders.cancelOrder(orders.orderById(id(c.params.id)) ?? fail(404, 'Order not found.'), str(c.body.reason, 120) || 'Cancelled by operations')
})
on('POST', '/admin/orders/:id/autopilot', c => (staff(c), admin.setOrderAutopilot(id(c.params.id), c.body.on)))
on('POST', '/admin/orders/:id/sourced', c => (staff(c), orders.deskSourced(id(c.params.id))))
on('POST', '/admin/orders/:id/installed', c => (staff(c), orders.markInstalled(id(c.params.id))))
on('GET', '/admin/requests', c => (staff(c), { requests: admin.liveRequests() }))
on('GET', '/admin/stores', c => (staff(c), { stores: partner.adminStores() }))
on('POST', '/admin/stores/:id', c => (staff(c), partner.adminUpdateStore(id(c.params.id), c.body)))
on('GET', '/admin/catalog', c => (staff(c), { parts: catalog.adminParts({ q: c.query.get('q'), category: c.query.get('category') }), categories: catalog.categories(), vehicles: catalog.vehicles() }))
on('GET', '/admin/parts/:id', c => (staff(c), catalog.adminPart(id(c.params.id))))
on('POST', '/admin/parts', c => (staff(c), catalog.savePart(null, c.body)))
on('POST', '/admin/parts/:id', c => (staff(c), catalog.savePart(id(c.params.id), c.body)))
on('GET', '/admin/matches', c => (staff(c), { rows: inventory.reviewQueue() }))
on('POST', '/admin/matches/:id', c => (staff(c), inventory.resolveMatch(id(c.params.id), c.body)))
on('GET', '/admin/desk', c => (staff(c), { requests: admin.deskList() }))
on('POST', '/admin/desk/:id', c => (staff(c), admin.deskUpdate(id(c.params.id), c.body)))
on('GET', '/admin/hub', c => (staff(c), { stock: inventory.hubStock(cityId()) }))
on('POST', '/admin/hub', c => (staff(c), inventory.setHubStock(cityId(), c.body)))
on('GET', '/admin/zones', c => (staff(c), catalog.adminZones()))
on('POST', '/admin/zones/:id', c => (staff(c), catalog.saveZone(id(c.params.id), c.body), { ok: true }))
on('POST', '/admin/pincodes', c => (staff(c), catalog.savePincode(c.body), { ok: true }))
on('POST', '/admin/pincodes/:pin/remove', c => (staff(c), catalog.removePincode(c.params.pin), { ok: true }))
on('GET', '/admin/payouts', c => (staff(c), admin.payoutReport()))
on('POST', '/admin/payouts/settle', c => (staff(c), orders.settle(c.body.day)))
on('GET', '/admin/reports/no-answers', c => (staff(c), { parts: admin.noAnswerReport() }))
on('GET', '/admin/garage', c => (staff(c), { orders: admin.garageBoard() }))
on('GET', '/admin/settings', c => (staff(c), allSettings()))
on('POST', '/admin/settings', c => (staff(c), saveSettings(c.body), allSettings()))
on('GET', '/admin/outbox', c => (staff(c), { messages: outbox(100) }))

// ---------- files ----------
on('GET', '/files/:token', c => {
  const f = get<{ mime: string; data: Uint8Array }>('SELECT mime, data FROM files WHERE token = ?', c.params.token) ?? fail(404, 'File not found.')
  return new Response(Buffer.from(f.data), { headers: { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=3600' } })
})

// ---------- local demo ----------
const local = () => (LOCAL ? true : fail(404, 'Not found.'))
on('GET', '/demo', () => (local(), { accounts: accounts(), scenarios: scenarios(), settings: allSettings() }))
on('GET', '/demo/outbox', () => (local(), { messages: outbox(60) }))
on('GET', '/demo/near/:pin', c => (local(), { shops: shopsNear(c.params.pin) }))
on('POST', '/demo/settings', c => (local(), saveSettings(c.body), allSettings()))
on('POST', '/demo/reset', () => (local(), resetDatabase(), { ok: true }))

// ---------- dispatch ----------
function match(method: string, path: string[]): { route: Route; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method || route.parts.length !== path.length) continue
    const params: Record<string, string> = {}
    let ok = true
    for (let i = 0; i < path.length; i++) {
      const want = route.parts[i]
      if (want.startsWith(':')) params[want.slice(1)] = decodeURIComponent(path[i])
      else if (want !== path[i]) { ok = false; break }
    }
    if (ok) return { route, params }
  }
  return null
}

// The app's browser preview (expo start --web) runs on another port, so in the local build the API
// answers cross-origin requests. No credentials are allowed: cookie sessions stay same-origin only.
const CORS: Record<string, string> = LOCAL
  ? { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }
  : {}

export const preflight = () => new Response(null, { status: 204, headers: CORS })

const json = (body: unknown, status: number, cookies: string[]) => {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS })
  for (const c of cookies) headers.append('Set-Cookie', c)
  return new Response(JSON.stringify(body), { status, headers })
}

export async function handle(req: Request, path: string[]): Promise<Response> {
  const cookies: string[] = []
  try {
    const found = match(req.method, path)
    if (!found) return json({ error: 'Not found.' }, 404, cookies)

    let body: Record<string, unknown> = {}
    if (req.method === 'POST') {
      const text = await req.text()
      if (text) {
        try {
          const parsed = JSON.parse(text)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed
        } catch {
          return json({ error: 'The request body is not valid JSON.' }, 400, cookies)
        }
      }
    }

    const jar = new Map<string, string>()
    for (const pair of (req.headers.get('cookie') ?? '').split(';')) {
      const i = pair.indexOf('=')
      if (i > 0) jar.set(pair.slice(0, i).trim(), decodeURIComponent(pair.slice(i + 1).trim()))
    }

    // A session arrives as a cookie (the website) or as a Bearer token (the Android app).
    const bearer = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1]
    const tokenOf = (realm: Realm) => bearer ?? jar.get(cookieName(realm))

    ensureEngine()
    tick()

    const ctx: Ctx = {
      params: found.params,
      query: new URL(req.url).searchParams,
      body,
      user: realm => sessionUser(realm, tokenOf(realm)),
      need: realm => sessionUser(realm, tokenOf(realm)) ?? fail(401, 'Sign in to continue.'),
      setCookie: (realm, value) => {
        if (value === null) endSession(tokenOf(realm))
        cookies.push(`${cookieName(realm)}=${value ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value === null ? 0 : 60 * 60 * 24 * 30}`)
      }
    }
    const out = found.route.handler(ctx)
    if (out instanceof Response) return out
    return json(out ?? { ok: true }, 200, cookies)
  } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message }, e.status, cookies)
    console.error('[parts-kart] api error:', e)
    return json({ error: 'Something went wrong on our side. Try again.' }, 500, cookies)
  }
}
