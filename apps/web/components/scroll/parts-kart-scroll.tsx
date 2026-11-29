'use client'

/**
 * Parts Kart, as a scroll page built on scroll-craft (Gallery / catalog grammar).
 *
 * 1. The engine (pin): a real engine, centred, comes apart as you scroll while the page explains
 *    how Parts Kart works, one beat at a time.
 * 2. Who it's for (pan): owners, mechanics and shops, sideways.
 * 3. The network (flow + reveal): one city zone, drawn in.
 * 4. Close (pin): one plate, typeset like a part label.
 *
 * The scroll-craft engine (public/scrollcraft/scrollcraft.js) is mounted unchanged; everything
 * bespoke reads the --sc-p it publishes.
 */

import { useEffect, useRef } from 'react'
import EngineExplode from './engine-explode'

type ScrollCraftApi = { destroy: () => void }
declare global {
  interface Window {
    ScrollCraft?: { mount: (root: Element) => ScrollCraftApi }
  }
}

// What Parts Kart does, told one beat at a time while the engine comes apart. Windows are in act
// progress; sides alternate around the engine in the middle.
const BEATS = [
  {
    title: 'Tell us the vehicle and the part.',
    body: 'Make, model, year and fuel, then the part by name or OEM number. Add your pin code.',
    side: 'right',
    cue: '0.12 0.31'
  },
  {
    title: 'We ask the shops near you.',
    body: 'The five nearest shops that carry it get a Yes or No at once. The first to say yes holds the part for you.',
    side: 'left',
    cue: '0.28 0.47'
  },
  {
    title: 'Nobody has it? Our garage does.',
    body: 'Every city has a Parts Kart flagship garage with buffer stock and a desk that sources parts by hand.',
    side: 'right',
    cue: '0.44 0.63'
  },
  {
    title: 'A rider brings it over.',
    body: 'Checked by photo and OTP at pickup, then to your door, your mechanic, or our garage to fit.',
    side: 'left',
    cue: '0.60 0.79'
  },
  {
    title: 'One price, whichever shop has it.',
    body: 'The catalogue price, at or below MRP. Pay by UPI, card, netbanking or cash on delivery.',
    side: 'right',
    cue: '0.76 1 0.06 0.02'
  }
] as const

const AUDIENCE = [
  {
    name: 'Car owners',
    fact: 'The exact part for your make, model, year and fuel, at your door or fitted at our garage.',
    setting: 'Door or garage fit'
  },
  {
    name: 'Bike owners',
    fact: 'Two-wheeler parts from the same neighbourhood shops, on the same one-hour target.',
    setting: 'Same catalogue'
  },
  {
    name: 'Mechanics',
    fact: 'Order by OEM number for the car on your ramp. A rider brings it to your workshop.',
    setting: 'No leaving the bay'
  },
  {
    name: 'Parts shops',
    fact: 'Tap Yes or No on a ping. Get the catalogue price minus our commission, paid every day.',
    setting: 'Daily payout'
  }
]

const NETWORK = [
  {
    name: 'Partner shops',
    fact: 'Neighbourhood spare parts shops, onboarded to fill orders inside their own radius.',
    role: 'Supply'
  },
  {
    name: 'Flagship garage',
    fact: 'Our own workshop in each city. It fits parts, checks fitment and keeps buffer stock.',
    role: 'Hub'
  },
  {
    name: 'Riders',
    fact: 'Two-wheeler riders near the parts clusters, from the counter to your door or to our garage.',
    role: 'Last mile'
  }
]

const Mark = ({ className }: { className?: string }) => (
  <svg viewBox='-27 -27 54 54' aria-hidden='true' className={className}>
    <path
      fillRule='evenodd'
      fill='currentColor'
      d='M24 0A24 24 0 1 0 -24 0A24 24 0 1 0 24 0ZM8 0A8 8 0 1 0 -8 0A8 8 0 1 0 8 0ZM14.16 10.96A3.2 3.2 0 1 0 7.76 10.96A3.2 3.2 0 1 0 14.16 10.96ZM-7.76 10.96A3.2 3.2 0 1 0 -14.16 10.96A3.2 3.2 0 1 0 -7.76 10.96ZM-7.76 -10.96A3.2 3.2 0 1 0 -14.16 -10.96A3.2 3.2 0 1 0 -7.76 -10.96ZM14.16 -10.96A3.2 3.2 0 1 0 7.76 -10.96A3.2 3.2 0 1 0 14.16 -10.96Z'
    />
  </svg>
)

// One city zone in plan: the garage at the centre, shops inside the radius, riders between.
const ZonePlan = () => {
  const shops: [number, number][] = [
    [148, 132], [362, 118], [420, 262], [384, 392], [236, 430], [112, 356], [92, 222], [300, 200], [196, 300]
  ]
  const homes: [number, number][] = [[452, 180], [70, 420], [330, 470]]
  return (
    <svg viewBox='0 0 520 520' className='plan' role='img' aria-labelledby='plan-t'>
      <title id='plan-t'>
        Plan of one city zone: the flagship garage at the centre, partner shops inside the delivery radius, and rider
        routes from shops to customers and to the garage.
      </title>
      <circle cx='260' cy='260' r='232' className='plan__radius' />
      <circle cx='260' cy='260' r='120' className='plan__ring' />
      {/* rider routes */}
      <path d='M362 118 L452 180' className='plan__route' />
      <path d='M112 356 L70 420' className='plan__route' />
      <path d='M236 430 L330 470' className='plan__route' />
      <path d='M148 132 L260 260' className='plan__route' />
      <path d='M384 392 L260 260' className='plan__route' />
      {shops.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x - 7} y={y - 7} width='14' height='14' className='plan__shop' />
      ))}
      {homes.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r='6' className='plan__home' />
      ))}
      <rect x='238' y='238' width='44' height='44' className='plan__hub' />
      <text x='260' y='308' className='plan__label' textAnchor='middle'>Flagship garage</text>
      <text x='362' y='100' className='plan__label' textAnchor='middle'>Partner shop</text>
      <text x='452' y='206' className='plan__label' textAnchor='middle'>You</text>
      <text x='260' y='512' className='plan__label plan__label--soft' textAnchor='middle'>Schematic. Not to scale.</text>
    </svg>
  )
}

export default function PartsKartScroll() {
  const rootRef = useRef<HTMLDivElement>(null)
  const engineActRef = useRef<HTMLElement>(null)

  // Mount the scroll-craft engine once the markup is in the document; tear it down on unmount.
  useEffect(() => {
    let api: ScrollCraftApi | null = null
    let cancelled = false
    const start = () => {
      if (cancelled || !rootRef.current || !window.ScrollCraft) return
      api = window.ScrollCraft.mount(rootRef.current)
    }
    if (window.ScrollCraft) start()
    else {
      const existing = document.querySelector<HTMLScriptElement>('script[data-scrollcraft]')
      const s = existing ?? document.createElement('script')
      s.addEventListener('load', start, { once: true })
      if (!existing) {
        s.src = '/scrollcraft/scrollcraft.js'
        s.dataset.scrollcraft = ''
        document.body.appendChild(s)
      }
    }
    return () => {
      cancelled = true
      api?.destroy()
    }
  }, [])

  return (
    <div ref={rootRef} className='pk'>
      <a className='skip' href='#main'>Skip to content</a>

      <header className='bar'>
        <a className='bar__brand' href='#engine' aria-label='Parts Kart, back to the top'>
          <Mark className='bar__mark' />
          <span>Parts Kart</span>
        </a>
        <nav className='bar__nav' aria-label='Sections'>
          <a href='#engine'>How it works</a>
          <a href='#for'>Who it’s for</a>
          <a href='#network'>The network</a>
        </nav>
        <a className='bar__cta' href='/search'>Find a part</a>
      </header>

      <main id='main'>
        {/* 1 · The engine. Pinned; a real engine comes apart in the middle while the page explains. */}
        <section id='engine' ref={engineActRef} data-sc-act='pin' data-sc-span='5.6' className='act act--engine'>
          <div data-sc-stage className='stage'>
            <EngineExplode actRef={engineActRef} />
            <div className='hero' data-sc-cue='0 0.1 0'>
              <h1 className='hero__title'>Spare parts from shops near you, in about an hour.</h1>
              <p className='hero__lede'>
                Parts Kart finds the exact part for your car or bike in a shop around the corner, and gets it to you.
              </p>
              <a className='btn' href='/search'>Find a part</a>
            </div>
            {BEATS.map(b => (
              <div key={b.title} className={`beat beat--${b.side}`} data-sc-cue={b.cue}>
                <h2 className='beat__title'>{b.title}</h2>
                <p className='beat__body'>{b.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 2 · Who it's for. Lateral, like a drawer of cards. */}
        <section id='for' data-sc-act='pan' data-sc-span='3.8' className='act act--order'>
          <div data-sc-stage className='stage stage--order'>
            <div className='rail' data-sc-pan='0.04'>
              <div className='rail__lead'>
                <h2 className='h2'>Who it’s for.</h2>
                <p className='lede'>One catalogue and one price for everyone who needs a part today, and a steady stream of orders for the shops that have it.</p>
              </div>
              {AUDIENCE.map((s, i) => (
                <article key={s.name} className='step' style={{ ['--i' as string]: i }}>
                  <h3 className='step__name'>{s.name}</h3>
                  <p className='step__fact'>{s.fact}</p>
                  <p className='step__setting'>{s.setting}</p>
                </article>
              ))}
              <div className='rail__note'>
                <p>Launching in one pilot city first, then city by city.</p>
              </div>
            </div>
          </div>
        </section>

        {/* 3 · The network. A plan of one zone wipes in. */}
        <section id='network' data-sc-act='flow' className='act act--network sc-section'>
          <div className='sc-wrap network'>
            <div className='network__copy' data-sc-stagger='70'>
              <h2 className='h2' data-sc-in>A garage behind every order.</h2>
              <p className='lede' data-sc-in>
                Parts Kart is three things working inside one city zone. Shops supply, the garage backs them up, riders
                close the distance.
              </p>
              <dl className='labels'>
                {NETWORK.map(n => (
                  <div key={n.name} className='label' data-sc-in>
                    <dt className='label__name'>{n.name}</dt>
                    <dd className='label__fact'>{n.fact}</dd>
                    <dd className='label__role'>{n.role}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <figure className='network__plan' data-sc-reveal='iris' data-sc-reveal-at='0.12 0.46'>
              <ZonePlan />
            </figure>
          </div>
        </section>

        {/* 4 · Close. One plate, typeset like a label. Last element on the page. */}
        <section id='find' data-sc-act='pin' data-sc-span='1.3' className='act act--close'>
          <div data-sc-stage className='stage stage--close'>
            <div className='plate' data-sc-cue='0 1 0 0'>
              <p className='plate__kicker'>Your part</p>
              <h2 className='plate__title'>Tell us the vehicle and the part. We’ll ask the shops.</h2>
              <dl className='plate__fields'>
                <div><dt>Vehicle</dt><dd>Make, model, year, fuel</dd></div>
                <div><dt>Part</dt><dd>Name or OEM number</dd></div>
                <div><dt>Where</dt><dd>Your pin code</dd></div>
              </dl>
              <div className='plate__actions'>
                <a className='btn' href='/search'>Find a part</a>
                <a className='link' href='/partner'>For shops</a>
              </div>
            </div>
            <footer className='foot'>
              <span>© 2026 Parts Kart</span>
              <span>Launching in one pilot city first.</span>
              <span>Parts outside the catalogue can be requested with a photo.</span>
              <span>Engine model: 2 Cylinder Engine, Khronos glTF sample models, converted by Okino Computer Graphics.</span>
            </footer>
          </div>
        </section>
      </main>
    </div>
  )
}
