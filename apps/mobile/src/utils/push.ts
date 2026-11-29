/**
 * Push notifications that reach the phone with the app closed: the phone gets an Expo push token and
 * registers it with the server (POST /push/register). The server then sends pings and order updates
 * through Expo, which hands them to Firebase Cloud Messaging.
 *
 * This only works in an installed build (development, preview or release) made with an EAS project
 * and Firebase credentials; Expo Go cannot receive remote pushes. Anywhere it cannot work, this fails
 * quietly and the app keeps alerting while it is open. README.md has the setup.
 *
 * The server keeps one sign-in per phone token, so the phone registers for the sign-in that matters
 * most: the shop (pings), else the rider (pickups), else the customer (order tracking).
 */

import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { setupAlerts } from '@/utils/alerts';
import { api, type Realm } from '@/utils/api';
import { getConfig, setConfig } from '@/utils/config';

export type PushStatus =
  /** Nobody is signed in, or not tried yet. */
  | 'off'
  /** The server has this phone's token for `realm`. */
  | 'registered'
  /** Running in Expo Go, which cannot receive remote pushes. */
  | 'expo-go'
  /** The build has no EAS project id, so there is no push token to get. */
  | 'no-project'
  /** Notifications are turned off for the app. */
  | 'denied'
  /** Getting the token or registering it failed (for example, no Firebase credentials in the build). */
  | 'failed'
  /** The browser preview (push.web.ts). */
  | 'web';

export type PushState = { status: PushStatus; realm: Realm | null };

let state: PushState = { status: 'off', realm: null };
const listeners = new Set<() => void>();
function set(next: PushState) {
  state = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => state;

export const getPushState = () => state;
export const usePushState = () => useSyncExternalStore(subscribe, snapshot, snapshot);

/** The sign-in this phone's push token should belong to. */
function topRealm(): Realm | null {
  const cfg = getConfig();
  return cfg.shopToken ? 'shop' : cfg.riderToken ? 'rider' : cfg.customerToken ? 'customer' : null;
}

async function unregister() {
  const token = getConfig().pushToken;
  if (!token) return;
  await api('/push/unregister', { token }).catch(() => {});
  setConfig({ pushToken: null });
}

async function sync(): Promise<void> {
  const realm = topRealm();
  if (!realm) {
    await unregister();
    set({ status: 'off', realm: null });
    return;
  }
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    set({ status: 'expo-go', realm: null });
    return;
  }
  if (!(await setupAlerts())) {
    set({ status: 'denied', realm: null });
    return;
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api(`/push/register?realm=${realm}`, { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' }, realm);
    setConfig({ pushToken: token });
    set({ status: 'registered', realm });
  } catch {
    set({ status: projectId ? 'failed' : 'no-project', realm: null });
  }
}

let queue: Promise<void> = Promise.resolve();

/**
 * Bring the server in line with who is signed in on this phone: register after a sign-in, move the
 * token when one sign-in ends and another remains, unregister when the last one ends. Calls run one
 * after another, never two at once.
 */
export function syncPush(): Promise<void> {
  queue = queue.then(sync, sync);
  return queue;
}

/** Take this phone's token off the current server, for example before switching servers. */
export function forgetPush(): Promise<void> {
  queue = queue.then(unregister, unregister);
  return queue;
}
