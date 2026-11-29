'use client'

/** Shared pieces of the product screens. Styles live in app/app.css. */

import type { ButtonHTMLAttributes, ReactNode } from 'react'
import Link from 'next/link'
import { clock } from '@/lib/client/api'

export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox='-27 -27 54 54' aria-hidden='true' className={className}>
    <path
      fillRule='evenodd'
      fill='currentColor'
      d='M24 0A24 24 0 1 0 -24 0A24 24 0 1 0 24 0ZM8 0A8 8 0 1 0 -8 0A8 8 0 1 0 8 0ZM14.16 10.96A3.2 3.2 0 1 0 7.76 10.96A3.2 3.2 0 1 0 14.16 10.96ZM-7.76 10.96A3.2 3.2 0 1 0 -14.16 10.96A3.2 3.2 0 1 0 -7.76 10.96ZM-7.76 -10.96A3.2 3.2 0 1 0 -14.16 -10.96A3.2 3.2 0 1 0 -7.76 -10.96ZM14.16 -10.96A3.2 3.2 0 1 0 7.76 -10.96A3.2 3.2 0 1 0 14.16 -10.96Z'
    />
  </svg>
)

export const Brand = ({ href = '/', sub }: { href?: string; sub?: string }) => (
  <Link href={href} className='k-brand'>
    <Mark />
    <span>Parts Kart</span>
    {sub ? <small>{sub}</small> : null}
  </Link>
)

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'solid' | 'line' | 'ghost'; size?: 'md' | 'sm' | 'huge'; full?: boolean; busy?: boolean }
export function Btn({ tone = 'solid', size = 'md', full, busy, className = '', children, disabled, ...rest }: BtnProps) {
  const cls = ['k-btn', tone !== 'solid' && `k-btn--${tone}`, size !== 'md' && `k-btn--${size}`, full && 'k-btn--full', className].filter(Boolean).join(' ')
  return (
    <button type='button' className={cls} disabled={disabled || busy} {...rest}>
      {busy ? <span className='k-spinner' aria-hidden='true' /> : null}
      {children}
    </button>
  )
}

export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <label className='k-field'>
    <span>{label}</span>
    {children}
    {hint ? <small>{hint}</small> : null}
  </label>
)

export const Chip = ({ tone = 'line', children }: { tone?: 'line' | 'solid' | 'dash' | 'soft'; children: ReactNode }) => (
  <span className={`k-chip${tone === 'line' ? '' : ` k-chip--${tone}`}`}>{children}</span>
)

export const ErrorNote = ({ children }: { children?: ReactNode }) => (children ? <p className='k-error' role='alert'>{children}</p> : null)

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <div className='k-row' style={{ justifyContent: 'center', padding: '48px 0', color: 'var(--k-soft)' }}>
    <span className='k-spinner' aria-hidden='true' />
    <span>{label}</span>
  </div>
)

/** A note about something that only exists in this local build. */
export const LocalNote = ({ children }: { children: ReactNode }) => <div className='k-local'>{children}</div>

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (next: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <button type='button' role='switch' aria-checked={on} className='k-switch' onClick={() => onChange(!on)} disabled={disabled}>
      <i aria-hidden='true' />
      <span>{label}</span>
    </button>
  )
}

/** Time left until a deadline, as m:ss, with an optional bar. */
export function Countdown({ until, now, totalMs, big = true }: { until: string | null; now: number; totalMs?: number; big?: boolean }) {
  const left = until && now ? Math.max(0, Date.parse(until) - now) : 0
  return (
    <div className='k-stack' style={{ gap: 8 }}>
      <span className={big ? 'k-count' : 'k-num'} aria-live='off'>
        {now ? clock(left) : '-:--'}
      </span>
      {totalMs ? (
        <div className='k-bar' aria-hidden='true'>
          <i style={{ width: `${now ? Math.min(100, (left / totalMs) * 100) : 100}%` }} />
        </div>
      ) : null}
    </div>
  )
}

// Line drawings of the five launch categories. They stand in for part photos until real ones exist.
const ICONS: Record<string, ReactNode> = {
  filters: (
    <>
      <rect x='9' y='7' width='22' height='26' rx='3' />
      <path d='M13 7v26M17 7v26M21 7v26M25 7v26M29 7v26' strokeWidth='1' />
      <path d='M15 7V4h10v3' />
    </>
  ),
  'brake-pads': (
    <>
      <path d='M8 28c0-9 5-16 12-16s12 7 12 16H8Z' />
      <path d='M12 28c1-6 4-10 8-10s7 4 8 10' strokeWidth='1' />
      <circle cx='11' cy='31' r='1.4' />
      <circle cx='29' cy='31' r='1.4' />
    </>
  ),
  oils: (
    <>
      <path d='M12 14h12l5 6v13H12V14Z' />
      <path d='M15 14v-4h7v4M24 10h4l3 4' />
      <path d='M20 21c-2 3-3 4.5-3 6a3 3 0 0 0 6 0c0-1.5-1-3-3-6Z' strokeWidth='1.2' />
    </>
  ),
  batteries: (
    <>
      <rect x='6' y='12' width='28' height='20' rx='2' />
      <path d='M11 12V9h5v3M24 12V9h5v3' />
      <path d='M11 21h5M24 21h5M26.5 18.5v5' strokeWidth='1.4' />
    </>
  ),
  'spark-plugs': (
    <>
      <path d='M17 4h6v6h-6zM16 10h8v6h-8zM18 16h4v10h-4z' />
      <path d='M17 26h6l-1 5h-4l-1-5ZM19 31v3h4v2' />
      <path d='M16 12h8M16 14h8' strokeWidth='1' />
    </>
  )
}

export const PartIcon = ({ category, large }: { category: string; large?: boolean }) => (
  <span className={`k-part__icon${large ? ' k-part__icon--lg' : ''}`} aria-hidden='true'>
    <svg viewBox='0 0 40 40' fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' strokeLinejoin='round'>
      {ICONS[category] ?? <circle cx='20' cy='20' r='11' />}
    </svg>
  </span>
)

export type PartDto = {
  id: number; name: string; brand: string; title: string; partNumber: string; oemNumber: string | null; spec: string | null
  mrp: number; price: number; category: string; categoryName: string
}

/** With the customer's vehicle shown, the spec drops its own "For <model>" so the line is not said twice. */
const specFor = (spec: string | null, vehicle?: string | null) => (vehicle && spec ? spec.replace(/\.?\s*For [^.]+$/, '') : spec)

export const PartLine = ({ part, vehicle, large }: { part: PartDto; vehicle?: string | null; large?: boolean }) => (
  <div className='k-part'>
    <PartIcon category={part.category} large={large} />
    <div className='k-grow'>
      <p className={large ? 'k-h2' : 'k-part__name'}>{part.title}</p>
      <p className='k-part__meta'>
        <span className='k-mono'>{part.partNumber}</span>
        {part.oemNumber ? <span className='k-mono'> · OEM {part.oemNumber}</span> : null}
      </p>
      {specFor(part.spec, vehicle) ? <p className='k-part__meta'>{specFor(part.spec, vehicle)}</p> : null}
      {vehicle ? <p className='k-part__meta'>For {vehicle}</p> : null}
    </div>
  </div>
)
