import { connection, type NextRequest } from 'next/server'
import { handle, preflight } from '@/lib/server/api'

// Every /api/* request goes through one router: lib/server/api.ts.
// connection() keeps these handlers out of prerendering; the database is read per request.
type Context = { params: Promise<{ path: string[] }> }

export async function GET(req: NextRequest, ctx: Context) {
  await connection()
  return handle(req, (await ctx.params).path)
}

export async function POST(req: NextRequest, ctx: Context) {
  await connection()
  return handle(req, (await ctx.params).path)
}

// Browsers ask first before a cross-origin call. Only the app's browser preview needs this.
export async function OPTIONS() {
  await connection()
  return preflight()
}
