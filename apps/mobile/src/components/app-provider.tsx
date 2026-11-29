/**
 * Runs for the whole app, whichever screen is open.
 *
 * While a shop is signed in it asks the server for that shop's state every second and a half, and:
 *   - rings and vibrates for as long as a ping is waiting for an answer;
 *   - raises a phone notification for every new push the server records for the shop: a new ping,
 *     "Order confirmed, pack it", a released hold, a cancelled order, a payout.
 * While a rider is signed in it asks for the rider's jobs every three seconds, notifies on a new
 * pickup, and shares the rider's position while on duty with the app open.
 * While a customer is signed in it notifies on every change of an order's status.
 *
 * After any sign-in it registers the phone for push (see utils/push.ts), so pings also arrive with the
 * app closed in an installed build. Coming back to the app reloads the shop and rider state at once.
 */

import { router } from 'expo-router';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { usePoll } from '@/hooks/use-api';
import { chime, notify, onNotificationTap, setupAlerts, startRing, stopRing } from '@/utils/alerts';
import { api, STATUS_LABEL, type ApiFail, type Realm } from '@/utils/api';
import { serverUrl, useConfig } from '@/utils/config';
import { useLocationReporter } from '@/utils/location';
import { getPushState, syncPush } from '@/utils/push';
import type { DemoInfo, OrderRow, PartnerState, RiderJobs, ServerConfig } from '@/utils/types';

type AppCtx = {
  partner: PartnerState | null;
  partnerError: ApiFail | null;
  reloadPartner: () => Promise<void>;
  partnerSkew: number;
  rider: RiderJobs | null;
  riderError: ApiFail | null;
  reloadRider: () => Promise<void>;
  /** Seeded accounts and ready-made requests. Null when the server has its local helpers off. */
  demo: DemoInfo | null;
  /** The pilot city, its pin codes and whether maps work. Null until loaded or if the server is older. */
  area: ServerConfig | null;
};

const Ctx = createContext<AppCtx>({
  partner: null, partnerError: null, reloadPartner: async () => {}, partnerSkew: 0,
  rider: null, riderError: null, reloadRider: async () => {}, demo: null, area: null,
});
export const useApp = () => useContext(Ctx);

/** The city to fall back on when the server does not say. */
export const EXAMPLE_PINCODE = '572101';

/** Only screens the app has; anything else in a notification is ignored. */
function screenFor(url: string): string | null {
  const job = /^\/job\/([\w-]+)/.exec(url);
  if (job) return `/job/${job[1]}`;
  const order = /^\/order\/([\w-]+)/.exec(url);
  if (order) return `/order/${order[1]}`;
  if (url.startsWith('/partner')) return '/partner';
  if (url.startsWith('/rider')) return '/rider';
  return null;
}

const PING_TITLE = /^(do you have this part|confirm order)/i;

export function AppProvider({ children }: { children: ReactNode }) {
  const cfg = useConfig();
  const server = cfg.server || serverUrl();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const activeRef = useRef(active);

  /**
   * In front, the app raises its own notifications. Behind, it leaves that to the server's push when
   * this phone is registered for that sign-in, so the same ping does not show twice.
   */
  const mayNotify = (realm: Realm) => {
    const push = getPushState();
    return activeRef.current || push.status !== 'registered' || push.realm !== realm;
  };

  // ---------- shop ----------
  const { data: partner, error: partnerError, reload: reloadPartner, skew: partnerSkew } = usePoll<PartnerState>(cfg.shopToken ? '/partner/state' : null, 1500, 'shop');

  const seenNotice = useRef<{ token: string | null; last: number }>({ token: null, last: 0 });
  useEffect(() => {
    if (!partner || !cfg.shopToken) return;
    const newest = Math.max(0, ...partner.notices.map((n) => n.id));
    if (seenNotice.current.token !== cfg.shopToken) {
      // First look after signing in: start from here, do not replay old messages.
      seenNotice.current = { token: cfg.shopToken, last: newest };
      return;
    }
    const fresh = partner.notices.filter((n) => n.id > seenNotice.current.last && n.channel === 'push').reverse();
    if (!fresh.length) return;
    seenNotice.current.last = newest;
    if (mayNotify('shop')) for (const n of fresh.slice(-3)) notify(n.title, n.body, '/partner', PING_TITLE.test(n.title) ? 'ring' : 'update');
    // An order is a different sound from a ping: one short ring, not a ring that repeats.
    if (fresh.some((n) => /pack it/i.test(n.title))) chime();
  }, [partner, cfg.shopToken]);

  const waiting = cfg.shopToken ? (partner?.pings.length ?? 0) : 0;
  useEffect(() => {
    if (cfg.ring && waiting > 0) startRing();
    else stopRing();
  }, [cfg.ring, waiting]);
  useEffect(() => () => stopRing(), []);

  // ---------- rider ----------
  const { data: rider, error: riderError, reload: reloadRider } = usePoll<RiderJobs>(cfg.riderToken ? '/rider/jobs' : null, 3000, 'rider');
  const seenJobs = useRef<{ token: string | null; jobs: Set<string> }>({ token: null, jobs: new Set() });
  useEffect(() => {
    if (!rider || !cfg.riderToken) return;
    if (seenJobs.current.token === cfg.riderToken && mayNotify('rider')) {
      const fresh = rider.jobs.filter((j) => j.status === 'ASSIGNED' && !seenJobs.current.jobs.has(j.token));
      for (const j of fresh.slice(0, 3)) notify(`New pickup ${j.code}`, `${j.part.title}. Collect from ${j.pickup.name}, ${j.pickup.area}.`, `/job/${j.token}`, 'ring');
    }
    seenJobs.current = { token: cfg.riderToken, jobs: new Set(rider.jobs.map((j) => j.token)) };
  }, [rider, cfg.riderToken]);

  // Position goes to the server only while on duty, signed in and on screen.
  useLocationReporter(Boolean(cfg.riderToken && rider?.onDuty && rider.active && active));

  // ---------- customer ----------
  const { data: mine } = usePoll<{ orders: OrderRow[] }>(cfg.customerToken ? '/orders' : null, 4000, 'customer');
  const seenOrders = useRef<{ token: string | null; status: Map<string, string> }>({ token: null, status: new Map() });
  useEffect(() => {
    if (!mine || !cfg.customerToken) return;
    const next = new Map(mine.orders.map((o) => [o.code, o.status]));
    if (seenOrders.current.token === cfg.customerToken && mayNotify('customer')) {
      for (const o of mine.orders) {
        const before = seenOrders.current.status.get(o.code);
        if (before && before !== o.status) notify(`Order ${o.code}: ${STATUS_LABEL[o.status] ?? o.status}`, o.title, `/order/${o.code}`);
      }
    }
    seenOrders.current = { token: cfg.customerToken, status: next };
  }, [mine, cfg.customerToken]);

  // ---------- alerts and push ----------
  useEffect(() => {
    if (cfg.shopToken || cfg.customerToken || cfg.riderToken) setupAlerts();
  }, [cfg.shopToken, cfg.customerToken, cfg.riderToken]);

  // Register after any sign-in, move or drop the registration after a sign-out.
  useEffect(() => {
    syncPush();
  }, [cfg.shopToken, cfg.customerToken, cfg.riderToken, server]);

  // Back in front: show a waiting ping or a new pickup now, not at the next tick.
  const reloads = useRef({ reloadPartner, reloadRider });
  useEffect(() => {
    reloads.current = { reloadPartner, reloadRider };
  });
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const on = next === 'active';
      activeRef.current = on;
      setActive(on);
      if (on) {
        reloads.current.reloadPartner();
        reloads.current.reloadRider();
      }
    });
    return () => sub.remove();
  }, []);

  // A tapped notification opens the screen it is about.
  useEffect(
    () =>
      onNotificationTap((url) => {
        const to = screenFor(url);
        if (to) router.push(to as never);
      }),
    [],
  );

  // ---------- what the server says about itself ----------
  const [about, setAbout] = useState<{ server: string; demo: DemoInfo | null; area: ServerConfig | null } | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = (tries: number) =>
      Promise.all([api<DemoInfo>('/demo').catch(() => null), api<ServerConfig>('/config').catch(() => null)]).then(([demo, area]) => {
        if (!live) return;
        setAbout({ server, demo, area });
        // The server may still be starting: try again for a minute or so.
        if (!area && tries < 8) timer = setTimeout(() => load(tries + 1), 8000);
      });
    load(0);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [server]);
  const mineAbout = about?.server === server ? about : null;

  return (
    <Ctx.Provider
      value={{
        partner: cfg.shopToken ? partner : null, partnerError, reloadPartner, partnerSkew,
        rider: cfg.riderToken ? rider : null, riderError, reloadRider,
        demo: mineAbout?.demo ?? null, area: mineAbout?.area ?? null,
      }}>
      {children}
    </Ctx.Provider>
  );
}
