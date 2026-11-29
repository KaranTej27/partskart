/**
 * The rider's position, shared with the server while the rider is on duty and the app is open.
 *
 * Customers see it only for their own order while it is on its way to them; shops never see it. The
 * app asks for location only after the rider screen has said why, only "while using the app", and
 * stops watching when the rider goes off duty, signs out, or puts the app in the background.
 *
 * app-provider.tsx runs useLocationReporter() for the whole app; the rider screens read the state
 * with useRiderLocation() and offer the next step (allow, open settings, turn on GPS).
 */

import * as Location from 'expo-location';
import { useEffect, useSyncExternalStore } from 'react';
import { Linking, Platform } from 'react-native';

import { api } from '@/utils/api';

export type LocationState =
  /** Off duty, signed out, or the app is in the background. */
  | { kind: 'off' }
  | { kind: 'checking' }
  /** Never asked. The screen explains why, then asks. */
  | { kind: 'ask' }
  /** The rider said no; asking again is allowed. */
  | { kind: 'denied' }
  /** The rider said no for good. Only Android settings can change it now. */
  | { kind: 'blocked' }
  /** The phone's location (GPS) is switched off. */
  | { kind: 'gps-off' }
  | { kind: 'sharing'; sentAt: number | null; problem: string | null }
  | { kind: 'error'; message: string };

export type Fix = { lat: number; lng: number; at: number };

type Snapshot = { state: LocationState; fix: Fix | null; attempt: number };

let snap: Snapshot = { state: { kind: 'off' }, fix: null, attempt: 0 };
const listeners = new Set<() => void>();
function update(patch: Partial<Snapshot>) {
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const read = () => snap;

/** The current sharing state and the last position read on this phone. */
export const useRiderLocation = () => useSyncExternalStore(subscribe, read, read);

/** Look again: after a permission answer, after GPS was switched on, or after an error. */
export function retryLocation() {
  update({ attempt: snap.attempt + 1 });
}

/** Ask Android for location "while using the app". Call it only after explaining why. */
export async function askLocation() {
  try {
    await Location.requestForegroundPermissionsAsync();
  } catch {}
  retryLocation();
}

/** Android shows its own "turn on location" dialog; elsewhere, open the settings. */
export async function turnOnGps() {
  try {
    if (Platform.OS === 'android') await Location.enableNetworkProviderAsync();
    else await Linking.openSettings();
  } catch {}
  retryLocation();
}

export const openAppSettings = () => {
  Linking.openSettings().catch(() => {});
};

async function servicesOn() {
  try {
    return await Location.hasServicesEnabledAsync();
  } catch {
    return true;
  }
}

const EVERY_MS = 15_000;
const EVERY_M = 50;
/** The server forgets a position after three minutes; a rider waiting at a shop does not move 50 m. */
const HEARTBEAT_MS = 60_000;

/** Report the rider's position to the server for as long as `active` is true. */
export function useLocationReporter(active: boolean) {
  const { attempt } = useRiderLocation();

  useEffect(() => {
    if (!active) {
      update({ state: { kind: 'off' }, fix: null });
      return;
    }
    let live = true;
    let sub: Location.LocationSubscription | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let lastSent = 0;
    let sentAt: number | null = null;

    const send = async (f: Fix) => {
      lastSent = Date.now();
      try {
        await api('/rider/location', { lat: f.lat, lng: f.lng }, 'rider');
        sentAt = Date.now();
        if (live) update({ state: { kind: 'sharing', sentAt, problem: null } });
      } catch (e) {
        if (live) update({ state: { kind: 'sharing', sentAt, problem: e instanceof Error ? e.message : 'Could not send your location.' } });
      }
    };

    (async () => {
      update({ state: { kind: 'checking' } });
      const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (!live) return;
      if (!perm?.granted) {
        update({ state: perm && !perm.canAskAgain ? { kind: 'blocked' } : !perm || perm.status === 'undetermined' ? { kind: 'ask' } : { kind: 'denied' } });
        return;
      }
      if (!(await servicesOn())) {
        if (!live) return;
        update({ state: { kind: 'gps-off' } });
        // Notice when the rider switches it on, without another tap.
        timer = setInterval(async () => {
          if (await servicesOn()) retryLocation();
        }, 4000);
        return;
      }
      update({ state: { kind: 'sharing', sentAt: null, problem: null } });
      const watch = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: EVERY_MS, distanceInterval: EVERY_M, mayShowUserSettingsDialog: false },
        (pos) => {
          if (!live) return;
          const f = { lat: pos.coords.latitude, lng: pos.coords.longitude, at: pos.timestamp || Date.now() };
          update({ fix: f });
          send(f);
        },
        (reason) => {
          if (live) update({ state: { kind: 'error', message: `Could not read your location: ${reason}` } });
        },
      );
      if (!live) {
        watch.remove();
        return;
      }
      sub = watch;
      timer = setInterval(async () => {
        if (!(await servicesOn())) {
          retryLocation();
          return;
        }
        if (snap.fix && Date.now() - lastSent > HEARTBEAT_MS - 5000) send(snap.fix);
      }, HEARTBEAT_MS);
    })().catch((e: unknown) => {
      if (live) update({ state: { kind: 'error', message: e instanceof Error ? e.message : 'Could not start location sharing.' } });
    });

    return () => {
      live = false;
      sub?.remove();
      if (timer) clearInterval(timer);
    };
  }, [active, attempt]);
}
