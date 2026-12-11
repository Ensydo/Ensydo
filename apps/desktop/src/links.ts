import { APP_ORIGIN, LINK_SCHEME } from './origin';

/**
 * A URL of the app's own pages. Not by `new URL(url).origin`: Node's URL parser doesn't know the
 * scheme is standard (only Chromium was told) and gives it the origin "null".
 */
export function isAppUrl(url: string | undefined): boolean {
  return !!url && (url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`));
}

/**
 * The `ensydo://` link the app was started or called with: the OS passes it as an argument (Linux,
 * Windows), to the first instance and, through the single instance lock, to the running one.
 */
export function findLink(argv: readonly string[]): string | undefined {
  return argv.find((arg) => arg.startsWith(`${LINK_SCHEME}://`));
}

/** Only web pages leave for the system browser; anything else (file:, javascript:, …) doesn't. */
export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:';
  } catch {
    return false;
  }
}
