import { DEVICE_BROWSERS, DEVICE_SYSTEMS } from '../data/devices';
export { DEVICE_BROWSERS, DEVICE_SYSTEMS };
export type Device =
  | {
      kind: 'app';
    }
  | {
      kind: 'cli';
    }
  | {
      kind: 'extension';
      browser: (typeof DEVICE_BROWSERS)[number];
    }
  | {
      kind: 'browser';
      browser: (typeof DEVICE_BROWSERS)[number];
      os: (typeof DEVICE_SYSTEMS)[number] | null;
    };
/** The device behind a user agent: a full one from a request, or a stored coarse name. */
export declare function deviceOf(ua: string): Device;
/**
 * The coarse name the server stores for a user agent. `extension`: the browser extension (its
 * requests carry the browser's own user agent), "Chrome extension".
 */
export declare function coarseUserAgent(
  ua: string | null | undefined,
  extension?: boolean,
): string | null;
/** A phone or tablet (for the device list's icon) */
export declare function mobileDevice(d: Device): boolean;
