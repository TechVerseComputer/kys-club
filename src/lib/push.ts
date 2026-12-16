// Phone notifications (web push). The public key is meant to be public; the private one lives only in Supabase secrets.
import { sb } from './supabase';

const KEY = 'BEud4NHAFg2L7Bv89MnkU88wgH2kpzXCuscC3yUEZJLmCmoNOwH4ShdLUt6jRK-_OJRtiIx-F9D3Pfqi8d8NV6Y';
const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
// iPhone only allows notifications for the app added to the Home Screen
export const needsInstall = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;

export async function pushState(): Promise<'on' | 'off' | 'blocked'> {
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}

export async function pushOn() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('blocked');
  const reg = await navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready);
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(KEY) });
  const j = sub.toJSON();
  const { error } = await sb.from('push_subscriptions').upsert({ endpoint: sub.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth });
  if (error) throw error;
}

export async function pushOff() {
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

// Admins only (the function checks): send to some members, or to everyone with notifications on.
export async function notify(to: 'all' | string[], title: string, body: string, url = '/me/') {
  const { data, error } = await sb.functions.invoke('notify', { body: { to, title, body, url } });
  if (error) throw error;
  return data as { sent: number };
}
