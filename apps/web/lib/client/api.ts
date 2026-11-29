'use client'

/** The browser side of the API: fetch helpers, a polling hook and formatters. */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

export class ApiFail extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store'
    })
  } catch {
    throw new ApiFail(0, 'Could not reach Parts Kart. Check your connection and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiFail(res.status, (data as { error?: string }).error ?? 'Something went wrong. Try again.')
  return data as T
}

/**
 * Keep one resource fresh. Stands in for the Socket.IO channel in the plan: the "Checking shops"
 * screen, the Partner app and the order board all update without a refresh.
 */
export function usePoll<T>(path: string | null, everyMs = 1500, opts: { background?: boolean } = {}) {
  // The result remembers which path it belongs to, so a new path never shows the old one's data.
  const [res, setRes] = useState<{ path: string; data: T | null; error: ApiFail | null; skew: number } | null>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    if (!path) return
    try {
      const data = await api<T>(path)
      if (!alive.current) return
      const serverNow = (data as { now?: string }).now
      setRes(prev => ({ path, data, error: null, skew: serverNow ? Date.parse(serverNow) - Date.now() : (prev?.skew ?? 0) }))
    } catch (e) {
      if (alive.current) setRes(prev => ({ path, data: prev?.path === path ? prev.data : null, error: e as ApiFail, skew: prev?.skew ?? 0 }))
    }
  }, [path])

  useEffect(() => {
    alive.current = true
    if (!path) return
    load()
    // Screens that must not miss anything (the Partner app's pings) keep asking while the tab is in
    // the background; the rest pause to save battery. Coming back to the tab always refreshes at once.
    const t = setInterval(() => {
      if (opts.background || document.visibilityState === 'visible') load()
    }, everyMs)
    const onVisible = () => {
      if (document.visibilityState === 'visible') load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive.current = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [path, everyMs, load, opts.background])

  const mine = res && res.path === path ? res : null
  return { data: mine?.data ?? null, error: mine?.error ?? null, reload: load, skew: mine?.skew ?? 0, loading: Boolean(path) && !mine }
}

// One shared clock for every countdown on the page.
let clockNow = 0
let clockTimer: ReturnType<typeof setInterval> | null = null
const clockListeners = new Set<() => void>()
function subscribeClock(listener: () => void) {
  clockListeners.add(listener)
  if (!clockTimer) {
    clockNow = Date.now()
    clockTimer = setInterval(() => {
      clockNow = Date.now()
      clockListeners.forEach(l => l())
    }, 250)
  }
  return () => {
    clockListeners.delete(listener)
    if (!clockListeners.size && clockTimer) {
      clearInterval(clockTimer)
      clockTimer = null
    }
  }
}

/** The current time, ticking. 0 until mounted, so server and first client render agree. */
export function useNow(skew = 0) {
  const now = useSyncExternalStore(subscribeClock, () => clockNow, () => 0)
  return now ? now + skew : 0
}

/** Run an action with busy and error state. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.')
      return false
    } finally {
      setBusy(null)
    }
  }, [])
  return { busy, error, run, clearError: () => setError(null) }
}

// ---------- formatters ----------
export const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`

export function clock(msLeft: number) {
  const s = Math.max(0, Math.ceil(msLeft / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const IST: Intl.DateTimeFormatOptions = { timeZone: 'Asia/Kolkata' }
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { ...IST, hour: 'numeric', minute: '2-digit' })
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { ...IST, day: 'numeric', month: 'short' })
export const dateTime = (iso: string) => `${dayOf(iso)}, ${timeOf(iso)}`
export const slotLabel = (iso: string) => new Date(iso).toLocaleString('en-IN', { ...IST, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Read a file as a data URL. Photos are scaled down first so uploads stay small. */
export function readFile(file: File, maxSide = 1400): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('That file could not be read.'))
    reader.onload = () => {
      const url = String(reader.result)
      if (!file.type.startsWith('image/')) return resolve(url)
      const img = new Image()
      img.onerror = () => resolve(url)
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.8))
      }
      img.src = url
    }
    reader.readAsDataURL(file)
  })
}

export const STATUS_LABEL: Record<string, string> = {
  REQUESTED: 'Requested',
  OFFERED: 'Offer made',
  PLACED: 'Order placed',
  SHOP_CONFIRMED: 'Shop confirmed',
  RIDER_ASSIGNED: 'Rider assigned',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
  AT_GARAGE: 'At the garage',
  SLOT_BOOKED: 'Fitting booked',
  INSTALLED: 'Fitted',
  NO_SHOP_FOUND: 'No shop found',
  HUB_FALLBACK: 'With the garage desk',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded'
}
