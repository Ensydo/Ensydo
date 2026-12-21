import type { PushSubscriptionJson } from '@ensydo/kernel';
import * as api from './api';
import { native } from './native/bridge';
import { isDesktop, isNative } from './native/platform';
import { disableLocal, enableLocal, localState } from './native/reminders';
import { m } from './i18n';
import {
  localOnly,
  setTabNotificationsOff,
  showNotification,
  tabNotificationsOff,
} from './tab-notify';

export type NotificationState = 'on' | 'off' | 'blocked' | 'unsupported';

/** Web Push needs a service worker (production build) and a secure context. */
export function notificationsSupported(): boolean {
  // The desktop app shows them from its window, no worker or push service involved.
  if (isDesktop) return 'Notification' in window && window.isSecureContext;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext
  );
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!notificationsSupported() || isDesktop) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg) return reg;
  // The app registers its worker once its start is through (+layout.svelte): asked here
  // before that (Settings opened right away), it registers now.
  const wanted = new CustomEvent<{ reg?: Promise<ServiceWorkerRegistration> }>(
    'ensydo:worker-wanted',
    { detail: {} },
  );
  dispatchEvent(wanted);
  return (await wanted.detail.reg?.catch(() => undefined)) ?? null;
}

/**
 * Notifications are allowed for this site (the browser's permission), whether or not this device
 * is subscribed: what Get started's reminders step asks for (uoHugVOz)
 */
export function notificationsAllowed(): boolean {
  return !isNative && 'Notification' in globalThis && Notification.permission === 'granted';
}

/** The browser refused the push subscription itself (Brave without Google's push service) */
export function pushFailed(e: unknown): boolean {
  return e instanceof DOMException;
}

export async function notificationState(): Promise<NotificationState> {
  if (isNative) return localState();
  const reg = await registration();
  if (!reg && !isDesktop) return 'unsupported';
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  if (localOnly()) return tabNotificationsOff() ? 'off' : 'on';
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}

function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Asks for permission and subscribes this device. Returns the resulting state. */
export async function enableNotifications(): Promise<NotificationState> {
  if (isNative) return enableLocal();
  const reg = await registration();
  if (!reg && !isDesktop) return 'unsupported';
  if (!notificationsSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'off';
  if (localOnly()) {
    setTabNotificationsOff(false);
    return 'on';
  }
  const key = await api.getPushKey();
  if (!reg) return 'unsupported';
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(key),
  });
  await api.putPushSubscription(sub.toJSON() as PushSubscriptionJson);
  return 'on';
}

export async function disableNotifications(): Promise<NotificationState> {
  if (isNative) return disableLocal();
  if (localOnly()) {
    setTabNotificationsOff(true);
    return notificationState();
  }
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  await sub?.unsubscribe();
  await api.deletePushSubscription();
  return notificationState();
}

function sameKey(sub: PushSubscription, key: string): boolean {
  const current = sub.options.applicationServerKey;
  if (!current) return false;
  const a = new Uint8Array(current);
  const b = base64UrlToBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Makes sure the server has this device's subscription, e.g. after logging in again (a new
 * session starts without one). Quiet: does nothing unless notifications are on.
 */
export async function refreshSubscription(): Promise<void> {
  if (isNative || localOnly()) return;
  // Notifications on means a worker registered before: none (a first start), nothing to refresh,
  // and the start's housekeeping doesn't register it ahead of its time (+layout.svelte).
  if (!isDesktop && notificationsSupported() && !(await navigator.serviceWorker.getRegistration()))
    return;
  if ((await notificationState()) !== 'on') return;
  if (!(await api.hasPushSubscription())) await enableNotifications();
}

/**
 * Shows a notification that looks like a reminder (Settings' test button): through the Android
 * app's own notifications there, else the page's, like a reminder's from an open tab. False if
 * the device couldn't show one.
 */
export async function sendTestNotification(): Promise<boolean> {
  const title = m.notif_test_title();
  const body = m.notif_test_body();
  if (isNative) {
    await native.notifyActivity({ key: 'test', title, body, quiet: false });
    return true;
  }
  return showNotification(title, {
    tag: 'test',
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
  } as NotificationOptions);
}
