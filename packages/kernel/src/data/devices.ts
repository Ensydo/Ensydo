/**
 * What the server keeps about a device's user agent (task uvRTaufb): only
 * what Settings › Devices shows, e.g. "Firefox · Android", "Android app", "CLI", "Chrome
 * extension" (OG8UKvrF: Get started ticks the extension off by it). The full
 * string (versions, device model, the CLI's host name) is dropped when the session is made.
 */

export const DEVICE_BROWSERS = ['Edge', 'Firefox', 'Chrome', 'Safari', 'Browser'] as const;
export const DEVICE_SYSTEMS = ['Android', 'iOS', 'Windows', 'macOS', 'Linux'] as const;
