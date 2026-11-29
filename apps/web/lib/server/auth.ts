/**
 * Login by phone number and one-time code, for every role (plan §9, auth).
 * In production MSG91 sends the code. Locally it goes to the outbox and is also returned to the
 * login screen, so nobody needs a real phone.
 */

import { get, run, tx } from './db'
import { ApiError, cleanPhone, digits, fail, iso, ms, nowMs, str, token } from './core'
import { notify } from './notify'

export type Realm = 'customer' | 'shop' | 'rider' | 'admin'
export type User = { id: number; phone: string; name: string; role: string }

export const REALMS: Realm[] = ['customer', 'shop', 'rider', 'admin']
export const cookieName = (realm: Realm) => `pk_${realm}`

const ROLES: Record<Realm, string[]> = {
  customer: ['customer', 'mechanic'],
  shop: ['shop'],
  rider: ['rider'],
  admin: ['admin', 'garage']
}

const NOT_FOUND: Record<Realm, string> = {
  customer: '',
  shop: 'No shop is registered with this number. Join as a partner first.',
  rider: 'No rider is registered with this number.',
  admin: 'This number is not on the Parts Kart team.'
}

export function requestOtp(input: { phone?: unknown; realm?: unknown }) {
  const phone = cleanPhone(input.phone)
  const realm = input.realm as Realm
  if (!REALMS.includes(realm)) fail(400, 'Unknown login type.')
  if (!phone) fail(422, 'Enter a 10 digit mobile number.')
  const user = get<User>('SELECT id, phone, name, role FROM users WHERE phone = ?', phone)
  if (realm !== 'customer' && (!user || !ROLES[realm].includes(user.role))) fail(404, NOT_FOUND[realm])
  if (realm === 'customer' && user && !ROLES.customer.includes(user.role)) {
    fail(409, 'This number belongs to a shop, rider or team account. Use a different number to order.')
  }
  const code = digits(6)
  run(
    'INSERT INTO otp_codes (phone, code, expires_at) VALUES (?, ?, ?) ON CONFLICT(phone) DO UPDATE SET code = excluded.code, expires_at = excluded.expires_at',
    phone,
    code,
    iso(nowMs() + 5 * 60_000)
  )
  notify('sms', realm === 'admin' ? 'admin' : realm, user?.id ?? null, `+91 ${phone}`, 'Login code', `${code} is your Parts Kart login code. It is valid for 5 minutes.`)
  // localCode exists only because this build has no SMS provider attached.
  return { sent: true, known: Boolean(user), localCode: code }
}

export function verifyOtp(input: { phone?: unknown; code?: unknown; realm?: unknown; name?: unknown; mechanic?: unknown }) {
  const phone = cleanPhone(input.phone)
  const realm = input.realm as Realm
  if (!REALMS.includes(realm)) fail(400, 'Unknown login type.')
  const row = get<{ code: string; expires_at: string }>('SELECT code, expires_at FROM otp_codes WHERE phone = ?', phone)
  if (!row || row.code !== str(input.code, 8)) fail(401, 'That code is not right. Check it and try again.')
  if (ms(row!.expires_at) < nowMs()) fail(401, 'That code has expired. Ask for a new one.')

  return tx(() => {
    run('DELETE FROM otp_codes WHERE phone = ?', phone)
    let user = get<User>('SELECT id, phone, name, role FROM users WHERE phone = ?', phone)
    if (!user) {
      if (realm !== 'customer') throw new ApiError(404, NOT_FOUND[realm])
      const id = run(
        'INSERT INTO users (phone, name, role, created_at) VALUES (?, ?, ?, ?)',
        phone,
        str(input.name, 80),
        input.mechanic ? 'mechanic' : 'customer',
        iso()
      )
      user = { id, phone, name: str(input.name, 80), role: input.mechanic ? 'mechanic' : 'customer' }
    } else if (realm === 'customer' && str(input.name, 80) && !user.name) {
      run('UPDATE users SET name = ? WHERE id = ?', str(input.name, 80), user.id)
      user.name = str(input.name, 80)
    }
    const sessionToken = token(24)
    run('INSERT INTO sessions (token, user_id, realm, created_at) VALUES (?, ?, ?, ?)', sessionToken, user.id, realm, iso())
    return { user, sessionToken }
  })
}

export function sessionUser(realm: Realm, sessionToken: string | undefined): User | null {
  if (!sessionToken) return null
  return (
    get<User>(
      `SELECT u.id, u.phone, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.realm = ?`,
      sessionToken,
      realm
    ) ?? null
  )
}

export function endSession(sessionToken: string | undefined) {
  if (sessionToken) run('DELETE FROM sessions WHERE token = ?', sessionToken)
}
