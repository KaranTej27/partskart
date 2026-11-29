/**
 * What the app remembers between launches: which server it talks to, who is signed in on each
 * side (customer, shop and rider are separate sign-ins), whether pings ring out loud, and the
 * push token this phone last registered, so signing out can take it off the server again.
 */

import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { storage } from '@/utils/storage';

export type Config = {
  /** Set by hand on the Server screen. Empty means "work it out". */
  server: string;
  customerToken: string | null;
  shopToken: string | null;
  riderToken: string | null;
  ring: boolean;
  /** The Expo push token registered with the server, if any. */
  pushToken: string | null;
};

const KEY = 'pk.config.v1';
const DEFAULTS: Config = { server: '', customerToken: null, shopToken: null, riderToken: null, ring: true, pushToken: null };

function load(): Config {
  try {
    return { ...DEFAULTS, ...JSON.parse(storage.get(KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

let config: Config | null = null;
const listeners = new Set<() => void>();

export function getConfig(): Config {
  return (config ??= load());
}

export function setConfig(patch: Partial<Config>) {
  config = { ...getConfig(), ...patch };
  storage.set(KEY, JSON.stringify(config));
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const serverSnapshot = () => DEFAULTS;

export function useConfig(): Config {
  return useSyncExternalStore(subscribe, getConfig, serverSnapshot);
}

/**
 * The Parts Kart server runs on the computer, on port 3010. While developing, Expo tells the app
 * which computer it was loaded from, so the same machine is the sensible first guess.
 */
export function guessServer(): string {
  const fromBuild = process.env.EXPO_PUBLIC_API_URL;
  if (fromBuild) return fromBuild.replace(/\/$/, '');
  if (Platform.OS === 'web') return typeof window === 'undefined' ? '' : `http://${window.location.hostname}:3010`;
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:3010` : '';
}

export function serverUrl(): string {
  return getConfig().server || guessServer();
}

export function cleanServer(input: string): string {
  let s = input.trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  if (!/:\d+$/.test(s) && !/^https:/i.test(s)) s = `${s}:3010`;
  return s;
}
