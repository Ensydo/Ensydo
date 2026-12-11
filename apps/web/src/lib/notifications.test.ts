import { afterEach, describe, expect, it, vi } from 'vitest';

/** Notifications in the desktop app (fkoE4XMa): no service worker or push there */
vi.mock('./native/platform', async (orig) => ({
  ...(await orig<typeof import('./native/platform')>()),
  isDesktop: true,
  isNative: false,
}));

const shown: { title: string; options: NotificationOptions }[] = [];
class FakeNotification {
  static permission = 'granted';
  static requestPermission = () => Promise.resolve(FakeNotification.permission);
  onclick: (() => void) | null = null;
  constructor(title: string, options: NotificationOptions) {
    shown.push({ title, options });
  }
}

const { firesReminders } = await import('./tab-notify');
const { notificationState, enableNotifications, disableNotifications, sendTestNotification } =
  await import('./notifications');

function desktopWindow(permission: string) {
  FakeNotification.permission = permission;
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('window', { Notification: FakeNotification, isSecureContext: true, focus() {} });
  vi.stubGlobal('navigator', {});
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  shown.length = 0;
});

describe('notifications in the desktop app', () => {
  it('are supported without a service worker, on and off by the permission and the switch', async () => {
    desktopWindow('default');
    expect(await notificationState()).toBe('off');
    expect(await enableNotifications()).toBe('off'); // permission still not granted
    desktopWindow('granted');
    expect(await notificationState()).toBe('on');
    expect(await disableNotifications()).toBe('off');
    expect(await enableNotifications()).toBe('on');
  });

  it('are blocked when the permission is denied', async () => {
    desktopWindow('denied');
    expect(await notificationState()).toBe('blocked');
  });

  it('the test notification shows a reminder-like notification, none when switched off', async () => {
    desktopWindow('granted');
    expect(await sendTestNotification()).toBe(true);
    expect(shown.map((s) => s.title)).toEqual(['Test reminder']);
    expect(shown[0]!.options.body).toMatch(/reminder looks/);
    await disableNotifications();
    expect(await sendTestNotification()).toBe(false);
    expect(shown).toHaveLength(1);
  });
});

describe('reminders from the window', () => {
  it('run in the desktop app, not in the demo', () => {
    expect(firesReminders(false)).toBe(true);
    expect(firesReminders(true)).toBe(false);
  });
});
