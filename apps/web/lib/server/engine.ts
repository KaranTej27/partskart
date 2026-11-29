/**
 * The worker. In production this is a second process running BullMQ timers on Redis (plan §6).
 * Locally it is one function, called once a second and before every API request, that moves
 * every countdown forward: ping answers and expiry, the SMS backup, waves, holds and the hub fallback.
 */

import { tickOrders } from './orders'
import { tickPings } from './pings'

type Engine = { last: number; running: boolean; timer?: ReturnType<typeof setInterval>; tick: (force?: boolean) => void }
const g = globalThis as unknown as { __pkEngine?: Engine }

export function tick(force = false) {
  const e = g.__pkEngine!
  const now = Date.now()
  if (e.running || (!force && now - e.last < 400)) return
  e.running = true
  e.last = now
  try {
    tickPings()
    tickOrders()
  } catch (err) {
    console.error('[parts-kart] tick failed:', err)
  } finally {
    e.running = false
  }
}

// The timer always calls the newest version of tick, so edits during development take effect.
const engine: Engine = (g.__pkEngine ??= { last: 0, running: false, tick })
engine.tick = tick

export function ensureEngine() {
  if (engine.timer) return
  engine.timer = setInterval(() => g.__pkEngine?.tick(), 1000)
  engine.timer.unref?.()
}
