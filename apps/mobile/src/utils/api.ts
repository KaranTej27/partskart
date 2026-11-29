/**
 * The app talks only to the Parts Kart API, the same one the website uses. A session is a token
 * sent as a Bearer header; customer, shop and rider each have their own.
 */

import { getConfig, serverUrl, setConfig, type Config } from '@/utils/config';

export type Realm = 'customer' | 'shop' | 'rider';

/** Where each sign-in keeps its token. */
export const TOKEN_KEY = { customer: 'customerToken', shop: 'shopToken', rider: 'riderToken' } as const satisfies Record<Realm, keyof Config>;

export class ApiFail extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const realmOf = (path: string): Realm => (path.startsWith('/partner') ? 'shop' : path.startsWith('/rider') ? 'rider' : 'customer');

export async function api<T = Record<string, unknown>>(path: string, body?: unknown, realm: Realm = realmOf(path)): Promise<T> {
  const base = serverUrl();
  if (!base) throw new ApiFail(0, 'Set the server address first.');
  const cfg = getConfig();
  const token = cfg[TOKEN_KEY[realm]];
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  let res: Response;
  try {
    res = await fetch(`${base}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
  } catch {
    throw new ApiFail(0, `Could not reach the Parts Kart server at ${base}. Check that it is running and that this phone is on the same Wi-Fi.`);
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The server forgot this sign-in (for example after the demo data was reset).
    if (res.status === 401 && token) setConfig({ [TOKEN_KEY[realm]]: null });
    throw new ApiFail(res.status, (data as { error?: string }).error ?? 'Something went wrong. Try again.');
  }
  return data as T;
}

export type Health = {
  /**
   * ok: server and database are up. db-down: the server answered but its database did not.
   * api-down: the website answered but the API behind it is not running. other: something answered
   * that is not a Parts Kart server. unreachable: nothing answered.
   */
  state: 'ok' | 'db-down' | 'api-down' | 'other' | 'unreachable';
  message: string;
};

/** Is there a working Parts Kart server at this address? Used by the home screen and the Server screen. */
export async function checkHealth(base: string): Promise<Health> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5000);
  try {
    const res = await fetch(`${base}/api/health`, { signal: abort.signal });
    const data = (await res.json().catch(() => null)) as { db?: string; error?: string; apiDown?: boolean } | null;
    if (res.ok && data?.db === 'up') return { state: 'ok', message: 'Connected' };
    if (data?.apiDown) return { state: 'api-down', message: data.error ?? 'The website answered, but the Parts Kart API behind it is not running.' };
    // The health check does nothing but ask the database, so a server error there means the database.
    if (data && (data.db !== undefined || res.status >= 500)) {
      return { state: 'db-down', message: 'The server is up, but its database is down. Start PostgreSQL on the computer; the app reconnects by itself.' };
    }
    return { state: 'other', message: `Something answered at ${base}, but it is not a Parts Kart server, or it is an older version without /api/health.` };
  } catch {
    return { state: 'unreachable', message: `Could not reach the Parts Kart server at ${base}. Check that it is running and that this phone is on the same Wi-Fi.` };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- query strings ----------
// Written by hand so they behave the same on every phone, whatever its JavaScript engine ships.
export const toQuery = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

export function parseQuery(link: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (link.split('?')[1] ?? '').split('&')) {
    const i = pair.indexOf('=');
    if (i > 0) out[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
  }
  return out;
}

// ---------- formatters ----------
export const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function clock(msLeft: number) {
  const s = Math.max(0, Math.ceil(msLeft / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** India time, worked out by hand so it reads the same on every phone. */
const ist = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600_000);

export function timeOf(iso: string) {
  const d = ist(iso);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${pad(d.getUTCMinutes())} ${h < 12 ? 'am' : 'pm'}`;
}
export function dayOf(iso: string) {
  const d = ist(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
export const dateTime = (iso: string) => `${dayOf(iso)}, ${timeOf(iso)}`;
export function slotLabel(iso: string) {
  const d = ist(iso);
  return `${DAYS[d.getUTCDay()]} ${dayOf(iso)}, ${timeOf(iso)}`;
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
  REFUNDED: 'Refunded',
};
