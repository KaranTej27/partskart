/**
 * Notifications. In production a push goes through Firebase Cloud Messaging and an SMS through
 * MSG91. Locally both are written to the notifications table, which the Partner app, the rider
 * page and the outbox screen read.
 */

import { all, run } from './db'
import { iso } from './core'

type Audience = 'shop' | 'rider' | 'customer' | 'admin'

export function notify(
  channel: 'push' | 'sms',
  audience: Audience,
  refId: number | null,
  toLabel: string,
  title: string,
  body: string,
  link?: string | null
) {
  run(
    'INSERT INTO notifications (channel, audience, ref_id, to_label, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    channel,
    audience,
    refId,
    toLabel,
    title,
    body,
    link ?? null,
    iso()
  )
}

export type Notice = {
  id: number
  channel: string
  audience: string
  ref_id: number | null
  to_label: string
  title: string
  body: string
  link: string | null
  created_at: string
}

export const outbox = (limit = 80) => all<Notice>('SELECT * FROM notifications ORDER BY id DESC LIMIT ?', limit)

export const noticesFor = (audience: Audience, refId: number, limit = 12) =>
  all<Notice>('SELECT * FROM notifications WHERE audience = ? AND ref_id = ? ORDER BY id DESC LIMIT ?', audience, refId, limit)
