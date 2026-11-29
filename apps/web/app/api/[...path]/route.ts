import { connection, type NextRequest } from 'next/server'

/**
 * Every /api/* request is forwarded to the Parts Kart API (FastAPI + PostgreSQL, apps/api).
 * Going through this site keeps session cookies first-party, and the Android app keeps using
 * <computer>:3010/api exactly as before. PK_API_URL points at the API (default http://127.0.0.1:8000).
 *
 * The previous in-process TypeScript backend (lib/server/*, SQLite) is no longer called. It stays in
 * the repository, unused, until the Python backend is signed off; see apps/api/README.md.
 */

const API = (process.env.PK_API_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, '')
const PASS_REQUEST = ['content-type', 'cookie', 'authorization', 'user-agent', 'accept']
const PASS_RESPONSE = ['content-type', 'cache-control', 'content-disposition', 'access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods', 'x-content-type-options']

type Context = { params: Promise<{ path: string[] }> }

async function forward(req: NextRequest, ctx: Context): Promise<Response> {
  await connection()
  const { path } = await ctx.params
  const url = `${API}/api/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`
  const headers = new Headers()
  for (const h of PASS_REQUEST) {
    const v = req.headers.get(h)
    if (v) headers.set(h, v)
  }
  const forwardedFor = req.headers.get('x-forwarded-for')
  headers.set('x-forwarded-for', forwardedFor ?? '127.0.0.1')

  let upstream: Response
  try {
    upstream = await fetch(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000)
    })
  } catch {
    // The website is up but the API is not: say so plainly, so a missing ping or a failed order is
    // not mistaken for a network problem on the phone.
    return Response.json(
      { error: 'The Parts Kart API is not running. Start it (see HOW-TO-USE.md) and try again.', apiDown: true },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  const out = new Headers()
  for (const h of PASS_RESPONSE) {
    const v = upstream.headers.get(h)
    if (v) out.set(h, v)
  }
  for (const c of upstream.headers.getSetCookie()) out.append('set-cookie', c)
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

export const GET = forward
export const POST = forward
export const OPTIONS = forward
