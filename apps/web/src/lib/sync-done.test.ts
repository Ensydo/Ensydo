import { describe, expect, it } from 'vitest';
import { appOpenIntent, doneKind } from './sync-done';

const CHROME_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

describe('doneKind', () => {
  const env = { native: false, standalone: false };

  it('gives a computer the QR code, the desktop app and installed computer web apps too', () => {
    expect(doneKind({ ...env, userAgent: FIREFOX_LINUX })).toBe('computer');
    expect(doneKind({ ...env, standalone: true, userAgent: FIREFOX_LINUX })).toBe('computer');
  });

  it('opens the app from a phone browser on Android, the home screen on an iPhone', () => {
    expect(doneKind({ ...env, userAgent: CHROME_ANDROID })).toBe('android');
    expect(doneKind({ ...env, userAgent: SAFARI_IPHONE })).toBe('iphone');
    // An iPad's Safari says it's a Mac; its touch screen tells.
    const ipad =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
    expect(doneKind({ ...env, userAgent: ipad, touchPoints: 5 })).toBe('iphone');
    expect(doneKind({ ...env, userAgent: ipad, touchPoints: 0 })).toBe('computer');
  });

  it('only goes back to the tasks in the app or a web app on the home screen', () => {
    expect(doneKind({ ...env, native: true, userAgent: CHROME_ANDROID })).toBe('installed');
    expect(doneKind({ ...env, standalone: true, userAgent: CHROME_ANDROID })).toBe('installed');
    expect(doneKind({ ...env, standalone: true, userAgent: SAFARI_IPHONE })).toBe('installed');
  });
});

describe('appOpenIntent', () => {
  it("starts the app by its package, else the server's download page", () => {
    const url = appOpenIntent('https://app.ensydo.com');
    expect(url).toMatch(/^intent:#Intent;/);
    expect(url).toContain(';package=com.ensydo.app;');
    expect(url).toContain(';action=android.intent.action.MAIN;');
    expect(url).toContain(';category=android.intent.category.LAUNCHER;');
    const fallback = /S\.browser_fallback_url=([^;]+);/.exec(url)?.[1];
    expect(decodeURIComponent(fallback ?? '')).toBe('https://app.ensydo.com/android');
    expect(url.endsWith(';end')).toBe(true);
  });

  it('falls back on a self-hosted server to its own page', () => {
    const fallback = /S\.browser_fallback_url=([^;]+);/.exec(
      appOpenIntent('https://tasks.example.org:8443'),
    )?.[1];
    expect(decodeURIComponent(fallback ?? '')).toBe('https://tasks.example.org:8443/android');
  });
});
