/**
 * What the server keeps about a device's user agent (task uvRTaufb): only
 * what Settings › Devices shows, e.g. "Firefox · Android", "Android app", "CLI", "Chrome
 * extension" (OG8UKvrF: Get started ticks the extension off by it). The full
 * string (versions, device model, the CLI's host name) is dropped when the session is made.
 */

export const DEVICE_BROWSERS = ['Edge', 'Firefox', 'Chrome', 'Safari', 'Browser'] as const;
export const DEVICE_SYSTEMS = ['Android', 'iOS', 'Windows', 'macOS', 'Linux'] as const;

export type Device =
  | { kind: 'app' }
  | { kind: 'cli' }
  | { kind: 'extension'; browser: (typeof DEVICE_BROWSERS)[number] }
  | {
      kind: 'browser';
      browser: (typeof DEVICE_BROWSERS)[number];
      os: (typeof DEVICE_SYSTEMS)[number] | null;
    };

const EXTENSION = new RegExp(`^(${DEVICE_BROWSERS.join('|')}) extension$`);
const COARSE = new RegExp(`^(${DEVICE_BROWSERS.join('|')})(?: · (${DEVICE_SYSTEMS.join('|')}))?$`);

/** The device behind a user agent: a full one from a request, or a stored coarse name. */
export function deviceOf(ua: string): Device {
  if (ua === 'Android app' || /; wv\)/.test(ua)) return { kind: 'app' };
  if (ua === 'CLI' || /^ensydo-cli\b/.test(ua)) return { kind: 'cli' };
  const ext = EXTENSION.exec(ua);
  if (ext) return { kind: 'extension', browser: ext[1] as (typeof DEVICE_BROWSERS)[number] };
  const coarse = COARSE.exec(ua);
  if (coarse)
    return {
      kind: 'browser',
      browser: coarse[1] as (typeof DEVICE_BROWSERS)[number],
      os: (coarse[2] ?? null) as (typeof DEVICE_SYSTEMS)[number] | null,
    };
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return { kind: 'browser', browser, os };
}

/**
 * The coarse name the server stores for a user agent. `extension`: the browser extension (its
 * requests carry the browser's own user agent), "Chrome extension".
 */
export function coarseUserAgent(ua: string | null | undefined, extension = false): string | null {
  if (!ua) return null;
  const d = deviceOf(ua);
  if (d.kind === 'app') return 'Android app';
  if (d.kind === 'cli') return 'CLI';
  if (d.kind === 'extension' || extension) return `${d.browser} extension`;
  return d.os ? `${d.browser} · ${d.os}` : d.browser;
}

/** A phone or tablet (for the device list's icon) */
export function mobileDevice(d: Device): boolean {
  return d.kind === 'app' || (d.kind === 'browser' && (d.os === 'Android' || d.os === 'iOS'));
}
