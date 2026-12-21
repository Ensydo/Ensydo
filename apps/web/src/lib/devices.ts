import { deviceOf, mobileDevice } from '@ensydo/kernel';
import { intlLocale, m } from './i18n';

/**
 * "Firefox on Android" from the server's coarse device name ("Firefox · Android", "Android
 * app", "CLI", "Chrome extension"), or a full user agent string of a session made before those.
 */
export function deviceLabel(ua: string | null): string {
  if (!ua) return m.device_unknown();
  const d = deviceOf(ua);
  if (d.kind === 'app') return m.device_app();
  if (d.kind === 'cli') return m.device_cli();
  if (d.kind === 'extension')
    return m.device_extension({
      browser: d.browser === 'Browser' ? m.device_browser() : d.browser,
    });
  const browser = d.browser === 'Browser' ? m.device_browser() : d.browser;
  return d.os ? m.device_on({ browser, os: d.os }) : browser;
}

/** A phone or tablet, for the device's icon */
export const isMobileDevice = (ua: string | null) => !!ua && mobileDevice(deviceOf(ua));

/** "just now", "5 minutes ago", "3 days ago". */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  const units: [number, Intl.RelativeTimeFormatUnit][] = [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  const format = new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'always' });
  for (const [secs, unit] of units) {
    const n = Math.floor(s / secs);
    if (n >= 1) return format.format(-n, unit);
  }
  return m.time_just_now();
}
