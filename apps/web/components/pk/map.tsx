'use client'

/**
 * Maps on the website, all from Google Maps Platform.
 *
 *  - With a browser key (GOOGLE_MAPS_BROWSER_KEY on the API): an interactive Maps JavaScript map.
 *  - Without one but with the server key: a map image drawn by Google through /api/maps/static.
 *  - With neither: a plain panel with the coordinates and an "Open in Google Maps" link. Never a fake map.
 *
 * AddressSearch suggests addresses through /api/maps/autocomplete (the server holds the key).
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '@/lib/client/api'

export type SiteConfig = {
  local: boolean
  maps: { browserKey: string | null; server: boolean }
  city: string
  center: { lat: number; lng: number } | null
  pincodes: { pincode: string; area: string; lat: number; lng: number }[]
  examplePincode: string
}

let configPromise: Promise<SiteConfig | null> | null = null
let configValue: SiteConfig | null = null
const configListeners = new Set<() => void>()

function loadConfig() {
  configPromise ??= api<SiteConfig>('/config')
    .then(c => {
      configValue = c
      configListeners.forEach(l => l())
      return c
    })
    .catch(() => {
      configPromise = null
      return null
    })
  return configPromise
}

/** The public site settings: city, served pin codes and which map keys exist. Fetched once. */
export function useSiteConfig(): SiteConfig | null {
  return useSyncExternalStore(
    l => {
      configListeners.add(l)
      loadConfig()
      return () => configListeners.delete(l)
    },
    () => configValue,
    () => null
  )
}

export type Marker = { lat: number; lng: number; label: string; title: string; tone?: 'ink' | 'blue' | 'red' | 'grey' }
export type Circle = { lat: number; lng: number; radiusKm: number }

type GMaps = {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GMap
  Marker: new (opts: Record<string, unknown>) => { setMap: (m: GMap | null) => void }
  Circle: new (opts: Record<string, unknown>) => { setMap: (m: GMap | null) => void }
  LatLngBounds: new () => { extend: (p: { lat: number; lng: number }) => void }
}
type GMap = {
  fitBounds: (b: unknown, pad?: number) => void
  setCenter: (p: { lat: number; lng: number }) => void
  setZoom: (z: number) => void
  addListener: (ev: string, fn: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => { remove: () => void }
}

let mapsPromise: Promise<GMaps> | null = null
function loadGoogleMaps(key: string): Promise<GMaps> {
  mapsPromise ??= new Promise((resolve, reject) => {
    const w = window as unknown as { google?: { maps: GMaps }; __pkMapsReady?: () => void }
    if (w.google?.maps?.Map) return resolve(w.google.maps)
    w.__pkMapsReady = () => (w.google?.maps ? resolve(w.google.maps) : reject(new Error('Google Maps did not load')))
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__pkMapsReady`
    s.async = true
    s.onerror = () => {
      mapsPromise = null
      reject(new Error('Google Maps did not load'))
    }
    document.head.appendChild(s)
  })
  return mapsPromise
}

const COLORS: Record<NonNullable<Marker['tone']>, string> = { ink: '#111111', blue: '#2353ff', red: '#d92d20', grey: '#8a8a8a' }

export const googleLink = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`

/** A map with labelled markers. `onPick` makes a click (or tap) choose a point. */
export function PkMap({ markers, circles = [], height = 260, onPick, caption }: { markers: Marker[]; circles?: Circle[]; height?: number; onPick?: (p: { lat: number; lng: number }) => void; caption?: string }) {
  const cfg = useSiteConfig()
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<GMap | null>(null)
  const drawn = useRef<{ setMap: (m: GMap | null) => void }[]>([])
  const [failed, setFailed] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)
  const key = cfg?.maps.browserKey ?? null
  const pick = useRef(onPick)
  useEffect(() => {
    pick.current = onPick
  }, [onPick])
  const sig = JSON.stringify([markers, circles])

  useEffect(() => {
    if (!key || !el.current) return
    let cancelled = false
    loadGoogleMaps(key)
      .then(g => {
        if (cancelled || !el.current) return
        if (!map.current) {
          const center = markers[0] ?? cfg?.center ?? { lat: 13.3372, lng: 77.1011 }
          map.current = new g.Map(el.current, { center, zoom: 14, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false })
          map.current.addListener('click', e => {
            if (pick.current && e.latLng) pick.current({ lat: e.latLng.lat(), lng: e.latLng.lng() })
          })
        }
        drawn.current.forEach(d => d.setMap(null))
        drawn.current = []
        const bounds = new g.LatLngBounds()
        for (const m of markers) {
          drawn.current.push(
            new g.Marker({
              map: map.current, position: { lat: m.lat, lng: m.lng }, title: m.title,
              label: { text: m.label, color: '#ffffff', fontSize: '11px', fontWeight: '600' },
              icon: { path: 0, scale: 11, fillColor: COLORS[m.tone ?? 'ink'], fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 2 }
            })
          )
          bounds.extend(m)
        }
        for (const c of circles) {
          drawn.current.push(new g.Circle({ map: map.current, center: { lat: c.lat, lng: c.lng }, radius: c.radiusKm * 1000, strokeColor: '#2353ff', strokeOpacity: 0.5, strokeWeight: 1, fillColor: '#2353ff', fillOpacity: 0.05 }))
        }
        if (markers.length > 1) map.current.fitBounds(bounds, 48)
        else if (markers.length === 1) {
          map.current.setCenter(markers[0])
          map.current.setZoom(16)
        }
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sig])

  const staticSrc = useMemo(
    () => (markers.length ? `/api/maps/static?m=${markers.slice(0, 6).map(m => `${m.label.slice(0, 1).toUpperCase()},${m.lat.toFixed(5)},${m.lng.toFixed(5)}`).join(';')}` : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sig]
  )

  const frame = { height, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--k-line, #ddd)', background: 'var(--k-soft-bg, #f3f3f3)' } as const

  if (!cfg) return <div style={frame} aria-busy='true' />
  if (key && !failed) {
    return (
      <figure style={{ margin: 0 }}>
        <div ref={el} style={frame} role='region' aria-label={caption ?? 'Map'} />
        {caption ? <figcaption className='k-small k-soft' style={{ marginTop: 6 }}>{caption}</figcaption> : null}
      </figure>
    )
  }
  if (cfg.maps.server && staticSrc && !imageFailed) {
    return (
      <figure style={{ margin: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={staticSrc} alt={caption ?? 'Map'} style={{ ...frame, width: '100%', objectFit: 'cover', display: 'block' }} onError={() => setImageFailed(true)} />
        <figcaption className='k-small k-soft' style={{ marginTop: 6 }}>
          {caption ? `${caption} · ` : ''}
          {markers.map((m, i) => (
            <span key={i}>{i ? ', ' : ''}<a className='k-link' href={googleLink(m.lat, m.lng)} target='_blank' rel='noreferrer'>{m.label} {m.title}</a></span>
          ))}
        </figcaption>
      </figure>
    )
  }
  return (
    <div className='k-panel k-panel--tight k-stack' style={{ gap: 6 }} role='note'>
      <p className='k-small'><b style={{ fontWeight: 500 }}>Map preview needs a Google Maps key.</b> <span className='k-soft'>Add one to apps/api/.env to show the map here.</span></p>
      {markers.map((m, i) => (
        <p key={i} className='k-small'>
          <span className='k-mono'>{m.label}</span> {m.title}{' '}
          <a className='k-link' href={googleLink(m.lat, m.lng)} target='_blank' rel='noreferrer'>Open in Google Maps</a>
        </p>
      ))}
    </div>
  )
}

/** A Places session token groups one search and its pick into one billed session. */
const newSession = () => Math.random().toString(36).slice(2) + Date.now().toString(36)

export type PlaceResult = { placeId: string; lat: number; lng: number; formatted: string | null; pincode: string | null; serviceable: boolean }

/** Address suggestions from Google Places. Renders nothing when the server has no Maps key. */
export function AddressSearch({ onPlace, placeholder = 'Search your address' }: { onPlace: (p: PlaceResult) => void; placeholder?: string }) {
  const cfg = useSiteConfig()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<{ placeId: string; main: string; secondary: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const session = useRef('')

  useEffect(() => {
    if (!cfg?.maps.server || q.trim().length < 3) return
    const t = setTimeout(() => {
      session.current ||= newSession()
      api<{ enabled: boolean; results: { placeId: string; main: string; secondary: string }[] }>(`/maps/autocomplete?q=${encodeURIComponent(q)}&session=${session.current}`)
        .then(r => setResults(r.results))
        .catch(() => setResults([]))
    }, 250)
    return () => clearTimeout(t)
  }, [q, cfg?.maps.server])

  if (!cfg?.maps.server) return null
  const choose = async (placeId: string) => {
    setError(null)
    try {
      const p = await api<PlaceResult>(`/maps/place/${encodeURIComponent(placeId)}?session=${session.current}`)
      session.current = ''
      setResults([])
      setQ(p.formatted ?? '')
      onPlace(p)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That place could not be loaded.')
    }
  }
  return (
    <div className='k-stack' style={{ gap: 6 }}>
      <input className='k-input' type='search' value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} autoComplete='off' aria-label='Search address on Google Maps' />
      {results.length && q.trim().length >= 3 ? (
        <ul className='k-panel k-panel--tight' style={{ listStyle: 'none', margin: 0, padding: 6 }} role='listbox'>
          {results.map(r => (
            <li key={r.placeId}>
              <button type='button' className='k-link' style={{ textAlign: 'left', padding: '6px 4px', width: '100%' }} onClick={() => choose(r.placeId)}>
                {r.main} <span className='k-soft k-small'>{r.secondary}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className='k-error'>{error}</p> : null}
    </div>
  )
}
