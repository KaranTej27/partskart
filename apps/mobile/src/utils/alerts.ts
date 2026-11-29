/**
 * How the phone gets a shop's attention: a notification on screen, a ring that repeats until the
 * ping is answered, and vibration. The plan sends these through Firebase Cloud Messaging; here the
 * app asks the server every second and raises the alert itself, which works while the app is open
 * or was open recently. HOW-TO-USE.md says what a fully closed app would need.
 */

import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationPriority, AndroidNotificationVisibility } from 'expo-notifications';
import { Platform, Vibration } from 'react-native';

const CHANNEL = 'pings';
const RING = require('@/assets/sounds/ping.wav');

// Show the banner even while the app is on screen.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let ready: Promise<boolean> | null = null;

/** Create the Android channel and ask for permission. Safe to call more than once. */
export function setupAlerts(): Promise<boolean> {
  ready ??= (async () => {
    try {
      if (Platform.OS === 'android') {
        // The channel has to exist before Android 13 will show the permission prompt.
        await Notifications.setNotificationChannelAsync(CHANNEL, {
          name: 'Pings and orders',
          description: 'A customer near you needs a part, or an order is confirmed.',
          importance: AndroidImportance.MAX,
          vibrationPattern: [0, 300, 200, 300],
          lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
        });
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

/** Put a notification on the phone now. `url` is the screen to open when it is tapped. */
export async function notify(title: string, body: string, url: string) {
  try {
    await setupAlerts();
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { url }, sound: true, priority: AndroidNotificationPriority.MAX },
      trigger: { channelId: CHANNEL },
    });
  } catch {}
}

/** Call `open` with the screen a tapped notification points to. */
export function onNotificationTap(open: (url: string) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const url = response.notification.request.content.data?.url;
    if (typeof url === 'string') open(url);
  });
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
