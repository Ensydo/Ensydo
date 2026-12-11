import { tabNotificationsOff } from './tab-notify';

/**
 * Activity notifications without a service worker (the desktop app, a dev server): the window's
 * own, kept by tag. A newer one with the same tag replaces it (the system does that for the same
 * `tag`), and the caller reads what the old one told from its `data` first.
 */
const windowNotices = new Map<string, Notification>();

/** The notifications on screen, with their data: the service worker's, else this window's */
export async function shownNotices(
  reg: ServiceWorkerRegistration | undefined,
  tag?: string,
): Promise<Pick<Notification, 'tag' | 'data' | 'close'>[]> {
  if (reg) return reg.getNotifications(tag ? { tag } : undefined);
  return [...windowNotices.values()].filter((n) => !tag || n.tag === tag);
}

/** Shows one; a tap on a window's own calls `open` */
export async function showNotice(
  reg: ServiceWorkerRegistration | undefined,
  title: string,
  options: NotificationOptions & { tag: string; badge?: string },
  open: () => void,
) {
  if (reg) return reg.showNotification(title, options);
  if (tabNotificationsOff()) return;
  const tag = options.tag;
  // The newer one takes its place on every platform, and a leftover whose close never came goes.
  const old = windowNotices.get(tag);
  windowNotices.delete(tag);
  old?.close();
  const n = new Notification(title, options);
  windowNotices.set(tag, n);
  n.onclose = () => {
    if (windowNotices.get(tag) === n) windowNotices.delete(tag);
  };
  n.onclick = () => {
    window.focus();
    n.close();
    open();
  };
}
