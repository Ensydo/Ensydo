/**
 * Local mode in a browser: no server sends Web Push, so reminders come from open tabs only
 * (tab-reminders.ts). Notifications are then "on" with the permission, unless turned off here.
 */
import type { ReminderPush } from '@ensydo/kernel';
import { isBundled, isDesktop } from './native/platform';

let local = false;
const OFF_KEY = 'ensydo:notify-off';

/**
 * No Web Push to rely on: local mode, and the desktop app (Electron has no push service), where
 * reminders come from the app's own window (tab-reminders.ts) and the notification needs no
 * service worker.
 */
export const localOnly = () => local || isDesktop;
export function setLocalNotifications(on: boolean) {
  local = on;
}
export function setTabNotificationsOff(off: boolean) {
  if (off) localStorage.setItem(OFF_KEY, '1');
  else localStorage.removeItem(OFF_KEY);
}
/** Whether tab reminders keep quiet (local mode, turned off in Settings) */
export const tabNotificationsOff = () => localOnly() && localStorage.getItem(OFF_KEY) === '1';

/** Whether this page fires reminders itself: web tabs and the desktop app (no push there), not the other bundled apps (Android has native ones) */
export const firesReminders = (demo: boolean) => (!isBundled || isDesktop) && !demo;

/**
 * A system notification from this page, if this device allows them; false if it can't show one.
 * Also the Settings test button's (notifications.ts), so it looks like a real reminder.
 */
export async function showNotification(
  title: string,
  options: NotificationOptions,
  /** A tap on one shown without a service worker */
  open?: (msg: ReminderPush) => void,
): Promise<boolean> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  if (tabNotificationsOff()) return false;
  try {
    // Through the service worker: its buttons (Done, Snooze) and taps work like a push's.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(title, options);
      return true;
    }
    // No service worker (dev server, the desktop app): a plain one, without buttons.
    const { actions: _a, ...plain } = options as NotificationOptions & { actions?: unknown };
    const n = new Notification(title, plain);
    const msg = options.data as ReminderPush;
    n.onclick = () => {
      window.focus();
      open?.(msg);
    };
    return true;
  } catch {
    return false;
  }
}
