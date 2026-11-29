/** Browser preview of the app: the same alerts with web notifications and a beep. */

export type AlertKind = 'ring' | 'update';

let audio: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function beep() {
  try {
    audio ??= new AudioContext();
    const a = audio;
    void a.resume();
    for (const [at, hz] of [[0, 880], [0.22, 1175]] as const) {
      const osc = a.createOscillator();
      const gain = a.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, a.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.25, a.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + at + 0.18);
      osc.connect(gain).connect(a.destination);
      osc.start(a.currentTime + at);
      osc.stop(a.currentTime + at + 0.2);
    }
  } catch {}
}

export async function setupAlerts(): Promise<boolean> {
  try {
    if (typeof Notification === 'undefined') return false;
    if (Notification.permission === 'default') await Notification.requestPermission();
    return Notification.permission === 'granted';
  } catch {
    return false;
  }
}

export async function alertsAllowed(): Promise<boolean> {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

export async function notify(title: string, body: string, url: string, _kind: AlertKind = 'update') {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body, tag: url });
  } catch {}
}

export function onNotificationTap(_open: (url: string) => void): () => void {
  return () => {};
}

export function startRing() {
  if (timer) return;
  beep();
  timer = setInterval(beep, 1400);
}

export function stopRing() {
  if (timer) clearInterval(timer);
  timer = null;
}

export function chime() {
  if (!timer) beep();
}
