/** Small shared pieces: time, distance, tokens, errors and the tunable settings. */

import crypto from 'node:crypto'
import { all, get, run } from './db'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const fail = (status: number, message: string): never => {
  throw new ApiError(status, message)
}

// ---------- time ----------
export const nowMs = () => Date.now()
export const iso = (ms: number = Date.now()) => new Date(ms).toISOString()
export const ms = (isoText: string | null | undefined) => (isoText ? Date.parse(isoText) : 0)
/** YYYY-MM-DD in India time, the day a payout belongs to. */
export const dayOf = (msTime: number = Date.now()) => new Date(msTime + 5.5 * 3600_000).toISOString().slice(0, 10)

// ---------- ids ----------
export const token = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url')
export const digits = (n: number) => String(crypto.randomInt(0, 10 ** n)).padStart(n, '0')
export const rand = () => crypto.randomInt(0, 1_000_000) / 1_000_000

// ---------- distance ----------
export function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}
export const round1 = (n: number) => Math.round(n * 10) / 10

// ---------- settings ----------
// The plan's starting values. All of them can be tuned from the admin dashboard during the pilot.
export const SETTING_DEFAULTS = {
  wave_size: 5, // shops per ping wave
  wave_window_s: 120, // seconds a wave stays open
  max_waves: 2, // then the hub
  hold_minutes: 10, // a Yes holds the part this long
  sms_backup_s: 30, // missed push, then SMS
  confirm_window_s: 120, // a Type A shop's one-tap confirm
  pings_per_hour: 12, // per shop, so the app does not turn into noise
  stale_days: 3, // older stock rows read "likely available"
  commission_pct: 12, // placeholder: the real rate is still undecided
  delivery_target_min: 60,
  autopilot: 1, // local demo: shops and riders act by themselves
  auto_step_s: 8 // local demo: seconds between autopilot steps
} as const

export type SettingKey = keyof typeof SETTING_DEFAULTS

export function setting(key: SettingKey): number {
  const row = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)
  const n = row ? Number(row.value) : NaN
  return Number.isFinite(n) ? n : SETTING_DEFAULTS[key]
}

export function allSettings(): Record<SettingKey, number> {
  const out = { ...SETTING_DEFAULTS } as Record<SettingKey, number>
  for (const r of all<{ key: string; value: string }>('SELECT key, value FROM settings')) {
    if (r.key in out && Number.isFinite(Number(r.value))) out[r.key as SettingKey] = Number(r.value)
  }
  return out
}

const LIMITS: Record<SettingKey, [number, number]> = {
  wave_size: [1, 10],
  wave_window_s: [10, 600],
  max_waves: [1, 4],
  hold_minutes: [1, 60],
  sms_backup_s: [5, 300],
  confirm_window_s: [10, 600],
  pings_per_hour: [1, 200],
  stale_days: [1, 30],
  commission_pct: [0, 40],
  delivery_target_min: [15, 240],
  autopilot: [0, 1],
  auto_step_s: [2, 120]
}

export function saveSettings(input: Record<string, unknown>) {
  for (const key of Object.keys(SETTING_DEFAULTS) as SettingKey[]) {
    if (!(key in input)) continue
    const n = Number(input[key])
    if (!Number.isFinite(n)) fail(422, `${key} must be a number.`)
    const [lo, hi] = LIMITS[key]
    if (n < lo || n > hi) fail(422, `${key} must be between ${lo} and ${hi}.`)
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(n))
  }
}

// ---------- input helpers ----------
export const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isInteger(n) ? n : NaN
}
export const cleanPhone = (v: unknown) => {
  const d = String(v ?? '').replace(/\D/g, '')
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d
  return /^[6-9]\d{9}$/.test(ten) ? ten : ''
}
/** Phone numbers are never shown across parties. This is the only form that leaves the server. */
export const maskPhone = (p: string) => (p ? `${p.slice(0, 2)}••••••${p.slice(-2)}` : '')
