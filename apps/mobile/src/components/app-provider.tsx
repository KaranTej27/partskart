/**
 * Runs for the whole app, whichever screen is open.
 *
 * While a shop is signed in it asks the server for that shop's state every second and a half, and:
 *   - rings and vibrates for as long as a ping is waiting for an answer;
 *   - raises a phone notification for every new push the server records for the shop: a new ping,
 *     "Order confirmed, pack it", a released hold, a cancelled order, a payout.
 * While a customer is signed in it notifies on every change of an order's status.
 */

import { router } from 'expo-router';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { usePoll } from '@/hooks/use-api';
import { chime, notify, onNotificationTap, setupAlerts, startRing, stopRing } from '@/utils/alerts';
import { api, STATUS_LABEL, type ApiFail } from '@/utils/api';
import { serverUrl, useConfig } from '@/utils/config';
import type { DemoInfo, OrderRow, PartnerState } from '@/utils/types';

type AppState = {
  partner: PartnerState | null;
  partnerError: ApiFail | null;
  reloadPartner: () => Promise<void>;
  partnerSkew: number;
  /** Seeded accounts and ready-made requests. Null when the server has its local helpers off. */
  demo: DemoInfo | null;
};

const Ctx = createContext<AppState>({ partner: null, partnerError: null, reloadPartner: async () => {}, partnerSkew: 0, demo: null });
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }: { children: ReactNode }) {
  const cfg = useConfig();
  const server = cfg.server || serverUrl();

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
    for (const n of fresh.slice(-3)) notify(n.title, n.body, '/partner');
    // An order is a different sound from a ping: one short ring, not a ring that repeats.
    if (fresh.some((n) => /pack it/i.test(n.title))) chime();
  }, [partner, cfg.shopToken]);

  const waiting = cfg.shopToken ? (partner?.pings.length ?? 0) : 0;
  useEffect(() => {
    if (cfg.ring && waiting > 0) startRing();
    else stopRing();
  }, [cfg.ring, waiting]);
  useEffect(() => () => stopRing(), []);

  useEffect(() => {
    if (cfg.shopToken || cfg.customerToken) setupAlerts();
  }, [cfg.shopToken, cfg.customerToken]);

  // ---------- customer ----------
  const { data: mine } = usePoll<{ orders: OrderRow[] }>(cfg.customerToken ? '/orders' : null, 4000, 'customer');
  const seenOrders = useRef<{ token: string | null; status: Map<string, string> }>({ token: null, status: new Map() });
  useEffect(() => {
    if (!mine || !cfg.customerToken) return;
    const next = new Map(mine.orders.map((o) => [o.code, o.status]));
    if (seenOrders.current.token === cfg.customerToken) {
      for (const o of mine.orders) {
        const before = seenOrders.current.status.get(o.code);
        if (before && before !== o.status) notify(`Order ${o.code}: ${STATUS_LABEL[o.status] ?? o.status}`, o.title, `/order/${o.code}`);
      }
    }
    seenOrders.current = { token: cfg.customerToken, status: next };
  }, [mine, cfg.customerToken]);

  // A tapped notification opens the screen it is about.
  useEffect(() => onNotificationTap((url) => router.push(url as never)), []);

  // ---------- local demo helpers ----------
  const [demo, setDemo] = useState<{ server: string; info: DemoInfo | null } | null>(null);
  useEffect(() => {
    let live = true;
    api<DemoInfo>('/demo')
      .then((info) => live && setDemo({ server, info }))
      .catch(() => live && setDemo({ server, info: null }));
    return () => {
      live = false;
    };
  }, [server]);

  return (
    <Ctx.Provider value={{ partner: cfg.shopToken ? partner : null, partnerError, reloadPartner, partnerSkew, demo: demo?.server === server ? demo.info : null }}>
      {children}
    </Ctx.Provider>
  );
}
