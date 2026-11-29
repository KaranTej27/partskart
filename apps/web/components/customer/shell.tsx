'use client'

/** The storefront frame: top bar, and who is signed in. */

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { api } from '@/lib/client/api'
import { Brand } from '@/components/pk/ui'

export type Me = { name: string; role: string; phone: string } | null
type Session = { me: Me; ready: boolean; refresh: () => Promise<void>; signOut: () => Promise<void> }

const Ctx = createContext<Session>({ me: null, ready: false, refresh: async () => {}, signOut: async () => {} })
export const useCustomer = () => useContext(Ctx)

export const VEHICLE_KEY = 'pk.vehicle'
export type SavedVehicle = { v: number; y: number; f: string; pin: string; label?: string }
export function savedVehicle(): SavedVehicle | null {
  try {
    return JSON.parse(localStorage.getItem(VEHICLE_KEY) ?? 'null')
  } catch {
    return null
  }
}

export function CustomerShell({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  const [me, setMe] = useState<Me>(null)
  const [ready, setReady] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const out = await api<{ user: Me }>('/auth/me?realm=customer')
      setMe(out.user)
    } catch {
      setMe(null)
    }
    setReady(true)
  }, [])

  useEffect(() => {
    let live = true
    api<{ user: Me }>('/auth/me?realm=customer')
      .then(out => live && setMe(out.user))
      .catch(() => {})
      .finally(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [])

  const signOut = useCallback(async () => {
    await api('/auth/logout', { realm: 'customer' }).catch(() => {})
    setMe(null)
  }, [])

  return (
    <Ctx.Provider value={{ me, ready, refresh, signOut }}>
      <div className='k-app'>
        <header className='k-top'>
          <Brand />
          <nav className='k-top__nav' aria-label='Parts Kart'>
            <Link href='/search'>Find a part</Link>
            <Link href='/orders'>Orders</Link>
            {ready && me ? (
              <>
                <Link href='/account' title='Your profile'>{me.name || `+91 ${me.phone}`}</Link>
                <button type='button' onClick={signOut}>Sign out</button>
              </>
            ) : ready ? (
              <Link href='/login'>Sign in</Link>
            ) : null}
          </nav>
        </header>
        <main className={`k-page${narrow ? ' k-page--narrow' : ''}`}>{children}</main>
      </div>
    </Ctx.Provider>
  )
}
