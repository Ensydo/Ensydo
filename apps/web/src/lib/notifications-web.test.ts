import { afterEach, describe, expect, it, vi } from 'vitest';

/** The browser (not the desktop app): Web Push needs a service worker */
vi.mock('./native/platform', async (orig) => ({
  ...(await orig<typeof import('./native/platform')>()),
  isDesktop: false,
  isNative: false,
}));

const { notificationState } = await import('./notifications');
const { firesReminders } = await import('./tab-notify');

afterEach(() => vi.unstubAllGlobals());

describe('notifications in a browser', () => {
  it('are unsupported without a service worker', async () => {
    vi.stubGlobal('window', { Notification: {}, isSecureContext: true });
    vi.stubGlobal('navigator', {});
    expect(await notificationState()).toBe('unsupported');
  });
  it('tabs fire reminders themselves', () => {
    expect(firesReminders(false)).toBe(true);
  });
});
