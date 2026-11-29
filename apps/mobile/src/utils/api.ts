/**
 * The app talks only to the Parts Kart API, the same one the website uses. A session is a token
 * sent as a Bearer header; customer and shop each have their own.
 */

import { getConfig, serverUrl, setConfig } from '@/utils/config';

export type Realm = 'customer' | 'shop';

export class ApiFail extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const realmOf = (path: string): Realm => (path.startsWith('/partner') ? 'shop' : 'customer');

export async function api<T = Record<string, unknown>>(path: string, body?: unknown, realm: Realm = realmOf(path)): Promise<T> {
  const base = serverUrl();
  if (!base) throw new ApiFail(0, 'Set the server address first.');
  const cfg = getConfig();
  const token = realm === 'shop' ? cfg.shopToken : cfg.customerToken;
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
    if (res.status === 401 && token) setConfig(realm === 'shop' ? { shopToken: null } : { customerToken: null });
    throw new ApiFail(res.status, (data as { error?: string }).error ?? 'Something went wrong. Try again.');
  }
  return data as T;
}

/** Is there a Parts Kart server at this address? Used by the Server screen. */
export async function probe(base: string): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5000);
  try {
    const res = await fetch(`${base}/api/pincode/411001`, { signal: abort.signal });
    const data = (await res.json()) as { pincode?: string };
    return res.ok && data.pincode === '411001';
  } catch {
    return false;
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
