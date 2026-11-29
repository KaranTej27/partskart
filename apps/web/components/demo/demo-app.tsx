'use client'

/** Local build only: where everything is, who to sign in as, and a request for each path. */

import { useState } from 'react'
import Link from 'next/link'
import { api, useAction, usePoll } from '@/lib/client/api'
import { Brand, Btn, Chip, ErrorNote, Loading, Switch, type PartDto } from '@/components/pk/ui'
import { MessageList, type Message } from '@/components/admin/admin-app'

type Account = { name: string; phone?: string; email?: string; role?: string; area?: string; type?: string; status?: string }
type Demo = {
  accounts: { team: Account[]; customers: Account[]; shops: Account[]; riders: Account[] }
  scenarios: { key: string; title: string; what: string; pincode: string; area: string; vehicle: string; link: string; part: PartDto }[]
  settings: Record<string, number>
}

const STAND_INS: [string, string, string][] = [
  ['Razorpay', 'Payments and payouts', 'A payment window with “succeeds” and “fails” buttons. Payouts are recorded, no money moves.'],
  ['MSG91', 'Login codes and SMS', 'The code is shown on the login screen. Every SMS lands in the outbox below.'],
  ['Firebase Cloud Messaging', 'Ping notifications', 'The Partner page checks for pings every second and can ring out loud.'],
  ['Google Maps', 'Routes for riders', 'Plain Google Maps links, which need no key. No live rider location.'],
  ['PostgreSQL with PostGIS', 'Main database', 'One SQLite file, same tables. Distance is worked out in code.'],
  ['Redis with BullMQ', 'Timers and jobs', 'One function that runs every second inside the web server.'],
  ['Socket.IO', 'Live updates', 'Each screen asks the server again every second or two.']
]

export default function DemoApp() {
  const { data, error, reload } = usePoll<Demo>('/demo', 15000)
  const { data: box } = usePoll<{ messages: Message[] }>('/demo/outbox', 2500)
  const { busy, error: actionError, run } = useAction()
  const [confirmReset, setConfirmReset] = useState(false)
  const set = (key: string, body: Record<string, number>) => run(key, async () => { await api('/demo/settings', body); await reload() })

  return (
    <div className='k-app'>
      <header className='k-top'>
        <Brand sub='Local demo' />
        <nav className='k-top__nav'>
          <Link href='/search'>Storefront</Link>
          <Link href='/partner'>Partner</Link>
          <Link href='/rider'>Rider</Link>
          <Link href='/admin'>Admin</Link>
        </nav>
      </header>
      <main className='k-page k-stack k-stack--lg'>
        <div className='k-stack' style={{ gap: 8 }}>
          <h1 className='k-h1'>Parts Kart, running on this machine</h1>
          <p className='k-lede'>
            The whole flow from the plan works here end to end: search, ping waves, checkout, shop confirmation, rider pickup, garage fitting and daily payouts. Outside services are replaced by local stand-ins, and all data is made up.
          </p>
        </div>

        {error && !data ? <ErrorNote>{error.message}</ErrorNote> : !data ? <Loading /> : (
          <>
            <ErrorNote>{actionError}</ErrorNote>

            <section className='k-stack'>
              <h2 className='k-h2'>The four interfaces</h2>
              <div className='k-grid2 k-grid2--fold'>
                {([
                  ['/search', 'Customer storefront', 'Car, pin code, search, “Checking shops”, checkout with saved addresses, live tracking, profile, “Request a part”.', data.accounts.customers],
                  ['/partner', 'Partner app', 'Pings with Yes and No, orders to pack, payouts, and the stock list upload for Type A shops.', data.accounts.shops.slice(0, 3)],
                  ['/rider', 'Rider page', 'On duty, location sharing, the job map, pickup with a photo and a code, cash collection, drop, profile. The Android app has the same rider mode.', data.accounts.riders.slice(0, 2)],
                  ['/admin', 'Admin and garage', 'Order board, live pings, garage, shops, riders, map, parts catalog, stock list review, shop payouts, delivery areas, team, settings.', data.accounts.team]
                ] as [string, string, string, Account[]][]).map(([href, title, what, who]) => (
                  <div key={href} className='k-panel k-stack' style={{ gap: 10 }}>
                    <div className='k-row k-row--between'>
                      <h3 className='k-h2'>{title}</h3>
                      <Link className='k-btn k-btn--sm' href={href} target='_blank'>Open</Link>
                    </div>
                    <p className='k-small k-soft'>{what}</p>
                    <p className='k-small'>{href === '/admin' ? <>Sign in with {who.map(a => a.email).join(' or ')}. The password is <span className='k-mono'>PK_SEED_ADMIN_PASSWORD</span> in <span className='k-mono'>apps/api/.env</span>.</> : <>Sign in as: {who.map(a => a.name).join(', ')}{href === '/partner' ? ', or any other seeded shop' : ''}. The login screen lists them and shows the code.</>}</p>
                  </div>
                ))}
              </div>
              <p className='k-small k-soft'>Each role keeps its own sign-in, so you can have all four open in tabs of one browser at the same time.</p>
            </section>

            <section className='k-stack'>
              <h2 className='k-h2'>One request for each path</h2>
              <p className='k-small k-soft'>Each link opens the storefront with the vehicle, pin code and part filled in. Press “Check availability”.</p>
              <div className='k-panel'>
                <ul className='k-list' style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {data.scenarios.map(s => (
                    <li key={s.key} className='k-row k-row--between k-row--top' style={{ flexWrap: 'nowrap' }}>
                      <div className='k-grow'>
                        <p style={{ fontWeight: 500 }}>{s.title}</p>
                        <p className='k-small k-soft'>{s.what}</p>
                        <p className='k-mono k-soft' style={{ marginTop: 4 }}>{s.part.title} · {s.part.partNumber} · {s.vehicle} · {s.area} {s.pincode}</p>
                      </div>
                      <Link className='k-btn k-btn--line k-btn--sm' href={s.link} target='_blank'>Try it</Link>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            <section className='k-panel k-stack'>
              <h2 className='k-h2'>Autopilot and timing</h2>
              <Switch
                on={data.settings.autopilot === 1} label='Autopilot: shops, riders and the garage act by themselves'
                onChange={v => set('auto', { autopilot: v ? 1 : 0 })}
              />
              <p className='k-small k-soft'>
                On, you can watch a whole order from the storefront alone. Off, every step waits for a person: answer the ping in the Partner app, assign the rider on the order board, do the pickup on the rider page. To answer for just one shop while the rest stay on autopilot, sign in to the Partner app as that shop and switch on “Answer pings myself”.
              </p>
              <hr className='k-rule' />
              <div className='k-row k-row--between'>
                <p className='k-small'>
                  Wave window <span className='k-num'>{data.settings.wave_window_s}s</span>, hold <span className='k-num'>{data.settings.hold_minutes} min</span>, SMS backup after <span className='k-num'>{data.settings.sms_backup_s}s</span>, autopilot step <span className='k-num'>{data.settings.auto_step_s}s</span>.
                </p>
                <div className='k-row' style={{ gap: 8 }}>
                  <Btn size='sm' tone='line' busy={busy === 'plan'} onClick={() => set('plan', { wave_window_s: 120, confirm_window_s: 120, hold_minutes: 10, sms_backup_s: 30, auto_step_s: 8 })}>Plan values</Btn>
                  <Btn size='sm' tone='line' busy={busy === 'fast'} onClick={() => set('fast', { wave_window_s: 20, confirm_window_s: 20, hold_minutes: 2, sms_backup_s: 8, auto_step_s: 4 })}>Fast, for a quick look</Btn>
                </div>
              </div>
              <p className='k-small k-soft'>At the plan’s values the “Nobody has it” path takes up to four minutes, because two full wave windows have to pass. Every value can also be set in Admin, Settings.</p>
            </section>

            <section className='k-stack'>
              <h2 className='k-h2'>What stands in for what</h2>
              <div className='k-panel'>
                <div className='k-tablewrap'>
                  <table className='k-table'>
                    <thead><tr><th>In the plan</th><th>Job</th><th>In this build</th></tr></thead>
                    <tbody>
                      {STAND_INS.map(([name, job, here]) => (
                        <tr key={name}><td style={{ fontWeight: 500, whiteSpace: 'nowrap' }}>{name}</td><td className='k-soft'>{job}</td><td>{here}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className='k-stack'>
              <div className='k-row k-row--between'>
                <h2 className='k-h2'>Outbox</h2>
                <Chip tone='dash'>SMS is not connected</Chip>
              </div>
              <p className='k-small k-soft'>Every notification and SMS the system sends, newest first. Phone notifications reach the Android app when it is installed and registered; SMS lines are only recorded. Rider job links and backup ping links open the real pages.</p>
              {box ? <MessageList messages={box.messages.slice(0, 25)} /> : <Loading />}
            </section>

            <section className='k-row'>
              {confirmReset ? (
                <>
                  <span>Erase every order, ping and edit, and seed the demo data again?</span>
                  <Btn size='sm' busy={busy === 'reset'} onClick={() => run('reset', async () => { await api('/demo/reset', {}); window.location.reload() })}>Yes, reset</Btn>
                  <Btn size='sm' tone='line' onClick={() => setConfirmReset(false)}>Keep it</Btn>
                </>
              ) : (
                <button type='button' className='k-link' onClick={() => setConfirmReset(true)}>Reset the demo data</button>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
