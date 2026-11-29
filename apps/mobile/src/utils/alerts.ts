/**
 * How the phone gets a shop's (or rider's) attention: a notification on screen, a ring that repeats
 * until the ping is answered, and vibration.
 *
 * Two Android channels:
 *   - 'pings-ring': pings and new pickups. Loudest importance, vibration, and the Parts Kart ping
 *     sound (bundled through the expo-notifications plugin in app.json).
 *   - 'updates': everything else, such as "Order confirmed, pack it", payouts and order tracking.
 * The server sends its pushes on the same two channel ids, so a closed app rings the same way.
 */

import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationPriority, AndroidNotificationVisibility } from 'expo-notifications';
import { AppState, Platform, Vibration } from 'react-native';

export type AlertKind = 'ring' | 'update';

const RING_CHANNEL = 'pings-ring';
const UPDATE_CHANNEL = 'updates';
const RING_SOUND = 'ping.wav';
const RING = require('@/assets/sounds/ping.wav');

/**
 * While the app is on screen it raises its own notification for every new ping, pickup and order
 * change it sees, within a second or two. A push from the server about the same thing would show a
 * second banner, so those pushes stay quiet while the app is in front. Pushes the app does not mirror
 * (for example "this pickup moved to another rider") still show.
 */
const MIRRORED = /^\/(partner|order\/|job\/)/;

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const url = n.request.content.data?.url;
    const trigger = n.request.trigger;
    const remote = trigger !== null && typeof trigger === 'object' && 'type' in trigger && trigger.type === 'push';
    const quiet = remote && AppState.currentState === 'active' && typeof url === 'string' && MIRRORED.test(url);
    return { shouldShowBanner: !quiet, shouldShowList: !quiet, shouldPlaySound: !quiet, shouldSetBadge: false };
  },
});

let ready: Promise<boolean> | null = null;

/** Create the Android channels and ask for permission. Safe to call more than once. */
export function setupAlerts(): Promise<boolean> {
  ready ??= (async () => {
    try {
      if (Platform.OS === 'android') {
        // A channel has to exist before Android 13 will show the permission prompt. A channel's sound
        // cannot change once created, which is why the ringing channel has a new id.
        await Notifications.setNotificationChannelAsync(RING_CHANNEL, {
          name: 'Pings and new pickups',
          description: 'A customer near you needs a part, or a pickup is waiting for you. Rings with the Parts Kart sound.',
          importance: AndroidImportance.MAX,
          sound: RING_SOUND,
          enableVibrate: true,
          vibrationPattern: [0, 350, 250, 350, 250, 350],
          lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
          bypassDnd: false,
        });
        await Notifications.setNotificationChannelAsync(UPDATE_CHANNEL, {
          name: 'Order updates',
          description: 'Orders to pack, payouts, and where your order is.',
          importance: AndroidImportance.HIGH,
          enableVibrate: true,
          vibrationPattern: [0, 250, 150, 250],
          lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
        });
        // The first version of the app used one silent-sound channel for everything.
        await Notifications.deleteNotificationChannelAsync('pings').catch(() => {});
      }
      await setAudioModeAsync({ playsInSilentMode: true });
      const current = await Notifications.getPermissionsAsync();
      if (current.granted) return true;
      if (!current.canAskAgain) return false;
      return (await Notifications.requestPermissionsAsync()).granted;
    } catch {
      return false;
    }
  })();
  return ready;
}

/** Are notifications allowed right now? Does not ask. */
export async function alertsAllowed(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** Put a notification on the phone now. `url` is the screen to open when it is tapped. */
export async function notify(title: string, body: string, url: string, kind: AlertKind = 'update') {
  try {
    await setupAlerts();
    const ring = kind === 'ring';
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { url }, sound: ring ? RING_SOUND : true, priority: ring ? AndroidNotificationPriority.MAX : AndroidNotificationPriority.HIGH },
      trigger: { channelId: ring ? RING_CHANNEL : UPDATE_CHANNEL },
    });
  } catch {}
}

let handled: string | null = null;

/**
 * Call `open` with the screen a tapped notification points to. Also covers the tap that launched a
 * closed app, which arrives before any listener exists.
 */
export function onNotificationTap(open: (url: string) => void): () => void {
  const go = (response: Notifications.NotificationResponse | null) => {
    if (!response) return;
    const id = response.notification.request.identifier;
    if (id === handled) return;
    handled = id;
    const url = response.notification.request.content.data?.url;
    if (typeof url === 'string') open(url);
  };
  try {
    go(Notifications.getLastNotificationResponse());
  } catch {}
  const sub = Notifications.addNotificationResponseReceivedListener(go);
  return () => sub.remove();
}

let player: AudioPlayer | null = null;
let ringing = false;

function ringer(): AudioPlayer | null {
  try {
    player ??= createAudioPlayer(RING);
    return player;
  } catch {
    return null;
  }
}

/** Ring and vibrate until stopRing(). The phone rings until the shop answers. */
export function startRing() {
  if (ringing) return;
  ringing = true;
  const p = ringer();
  if (p) {
    p.loop = true;
    p.seekTo(0).catch(() => {});
    p.play();
  }
  Vibration.vibrate([0, 350, 250, 350, 900], true);
}

export function stopRing() {
  if (!ringing) return;
  ringing = false;
  player?.pause();
  Vibration.cancel();
}

/** One short ring, for an order that has just been confirmed. */
export function chime() {
  if (ringing) return;
  const p = ringer();
  if (p) {
    p.loop = false;
    p.seekTo(0).catch(() => {});
    p.play();
  }
  Vibration.vibrate([0, 250, 150, 250]);
}
