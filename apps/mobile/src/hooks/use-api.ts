/** Hooks over the API: keep a resource fresh, tick a clock, run an action with busy and error state. */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { api, ApiFail, checkHealth, type Health, type Realm } from '@/utils/api';

/**
 * Ask the server again every second or two. This is what keeps "Checking shops", tracking and the
 * shop's pings live. The result remembers its path, so a new path never shows the old one's data.
 */
export function usePoll<T>(path: string | null, everyMs = 1500, realm?: Realm) {
  const [res, setRes] = useState<{ path: string; data: T | null; error: ApiFail | null; skew: number } | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!path) return;
    try {
      const data = await api<T>(path, undefined, realm);
      if (!alive.current) return;
      const serverNow = (data as { now?: string }).now;
      setRes((prev) => ({ path, data, error: null, skew: serverNow ? Date.parse(serverNow) - Date.now() : (prev?.skew ?? 0) }));
    } catch (e) {
      if (alive.current) setRes((prev) => ({ path, data: prev?.path === path ? prev.data : null, error: e as ApiFail, skew: prev?.skew ?? 0 }));
    }
  }, [path, realm]);

  useEffect(() => {
    alive.current = true;
    if (!path) return;
    load();
    const t = setInterval(load, everyMs);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [path, everyMs, load]);

  const mine = res && res.path === path ? res : null;
  return { data: mine?.data ?? null, error: mine?.error ?? null, reload: load, skew: mine?.skew ?? 0 };
}

/** Ask the server's /health every few seconds. Null until the first answer for this address. */
export function useHealth(base: string, everyMs = 5000): Health | null {
  const [res, setRes] = useState<{ base: string; health: Health } | null>(null);
  useEffect(() => {
    if (!base) return;
    let live = true;
    const check = () => checkHealth(base).then((health) => live && setRes({ base, health }));
    check();
    const t = setInterval(check, everyMs);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [base, everyMs]);
  return res?.base === base ? res.health : null;
}

// One shared clock for every countdown.
let clockNow = 0;
let clockTimer: ReturnType<typeof setInterval> | null = null;
const clockListeners = new Set<() => void>();
function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (!clockTimer) {
    clockNow = Date.now();
    clockTimer = setInterval(() => {
      clockNow = Date.now();
      clockListeners.forEach((l) => l());
    }, 250);
  }
  return () => {
    clockListeners.delete(listener);
    if (!clockListeners.size && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}
const clockSnapshot = () => clockNow;
const clockServerSnapshot = () => 0;

/** The current time, ticking four times a second. `skew` lines it up with the server's clock. */
export function useNow(skew = 0) {
  const now = useSyncExternalStore(subscribeClock, clockSnapshot, clockServerSnapshot);
  return now ? now + skew : 0;
}

export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      return false;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, error, run, clearError: () => setError(null) };
}
