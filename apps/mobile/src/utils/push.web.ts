/** Browser preview: there are no Expo push tokens in a browser, so alerts only work while the tab is open. */

import type { Realm } from '@/utils/api';

export type PushStatus = 'off' | 'registered' | 'expo-go' | 'no-project' | 'denied' | 'failed' | 'web';
export type PushState = { status: PushStatus; realm: Realm | null };

const state: PushState = { status: 'web', realm: null };

export const getPushState = () => state;
export const usePushState = () => state;
export async function syncPush(): Promise<void> {}
export async function forgetPush(): Promise<void> {}
