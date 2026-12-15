/// <reference types="chrome" />
import { storePending } from '../unsaved';
/**
 * The Android app (Capacitor), the desktop app, the extension or the web. In the apps, the web
 * app is bundled (in the APK at https://localhost, on the desktop at app://local), so API calls go
 * to the chosen server with a Bearer token instead of the page's own origin with a cookie (see
 * docs/decisions.md, v0.5).
 */

/** Capacitor injects its global before the app's scripts run. */
const capacitor =
  (
    globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor?.isNativePlatform?.() === true;

/**
 * The app's background page (/background, BackgroundRunner.kt): an off-screen WebView at the
 * app's origin with `window.EnsydoNative` instead of Capacitor.
 */
export const isBackground: boolean = 'EnsydoNative' in globalThis;

/** The Android app, in front or in the background. */
export const isNative: boolean = capacitor || isBackground;

/**
 * The browser extension (apps/extension): the web app bundled in it like in the Android app, at
 * its chrome-extension:// origin. Its popup, its background page and a tab for logging in.
 */
export const isExtension: boolean = /^(chrome|moz)-extension:$/.test(
  globalThis.location?.protocol ?? '',
);

/**
 * Loads the page again, once what's still being stored is (`storePending`: typed text, the edit
 * queue; at most a moment): every reload the app makes on its own goes through here, and an edit
 * shows before it's stored, so a reload right after a tap lost it (9iibZyYQ).
 */
export function reloadPage(): Promise<void> {
  return storePending()
    .catch(() => {})
    .then(reachable)
    .then(() => answers())
    .then(reloadNow);
}

/** Pauses between asks while the server doesn't answer a reload's page */
export const ANSWERS_MS = [1000, 2000, 5000, 10_000] as const;
/** At most this long: then the reload goes ahead (as before: a server that stays away) */
export const ANSWERS_MAX_MS = 60_000;

/**
 * Resolves once the server answers for the page, where a reload loads it from there (no service
 * worker, not an app). Online isn't up: a server restarting refuses the connection, and a page
 * reloaded then was the browser's error page, the app gone until reloaded by hand (rNnIhgCz: a
 * file that failed while the server restarted reloads the page, `vite:preloadError`). A 5xx (a
 * proxy before a server that's starting) waits too, but a redirect (a sign-in proxy's) or a 501
 * (no HEAD) is an answer; and after `ANSWERS_MAX_MS` the reload goes ahead anyway.
 */
export async function answers(
  get: (url: string) => Promise<{ status: number; type?: string }> = (url) =>
    fetch(url, { method: 'HEAD', cache: 'no-store', redirect: 'manual' }),
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  const nav = (globalThis as { navigator?: { serviceWorker?: { controller: unknown } } }).navigator;
  const here = (globalThis as { location?: { href: string } }).location?.href;
  if (isBundled || isExtension || nav?.serviceWorker?.controller || !here) return;
  for (let i = 0, waited = 0; waited < ANSWERS_MAX_MS; i++) {
    const answered = await get(here).then(
      (r) => r.type === 'opaqueredirect' || (r.status > 0 && (r.status < 500 || r.status === 501)),
      () => false,
    );
    if (answered) return;
    const ms = ANSWERS_MS[Math.min(i, ANSWERS_MS.length - 1)] ?? ANSWERS_MAX_MS;
    await sleep(ms);
    waited += ms;
  }
}

/**
 * Resolves once the app's files can be fetched: at once where they're here (the apps) or a
 * service worker answers for them, or online; offline without one, once back online. A failed
 * `import()` stays failed for the page's whole life (the browser keeps it in its module map), and
 * a reload offline left the tab on the browser's "No internet" page, the app gone until reloaded
 * by hand (U3IMpruF: a new device whose worker wasn't there yet). For lazy parts (lazy.svelte.ts)
 * and every reload the app makes (reloadPage).
 */
export function reachable(): Promise<void> {
  // (Not the DOM's Navigator: this file is type-checked for the service worker too.)
  const nav = (
    globalThis as { navigator?: { onLine?: boolean; serviceWorker?: { controller: unknown } } }
  ).navigator;
  if (isBundled || nav?.onLine !== false || nav.serviceWorker?.controller) return Promise.resolve();
  return new Promise((resolve) => addEventListener('online', () => resolve(), { once: true }));
}

/**
 * Loads the page again at once. In the extension a page's route isn't its file (apps/extension's
 * build.ts: app.html runs at `/`, which has no file), so a plain reload ends on the browser's
 * "file not found" (a logout did, JQMouu1R): it opens the page's own file instead.
 */
function reloadNow() {
  // A window's location (this file is type-checked for the service worker too).
  const location = (
    globalThis as unknown as {
      location: { pathname: string; search: string; reload(): void; replace(url: string): void };
    }
  ).location;
  if (!isExtension) return location.reload();
  const page =
    ({ '/popup': 'popup', '/background': 'background' } as Record<string, string>)[
      location.pathname
    ] ?? 'app';
  location.replace(`/${page}.html${location.search}`);
}

/**
 * The desktop app (apps/desktop): Electron, the web app bundled at app://local, with a bridge of
 * its own (desktop.ts) put there by its preload script before anything here runs.
 */
export const isDesktop: boolean = 'ensydoDesktop' in globalThis;
/** Running as one of our apps (Android, desktop): "Get the apps" has nothing to offer there */
export const inAnApp: boolean = isNative || isDesktop;

/**
 * The app's files are bundled (Android, the extension or the desktop app): the server is chosen,
 * with a token.
 */
export const isBundled: boolean = isNative || isExtension || isDesktop;

/**
 * Which app this is, as telemetry names it (`ensydo.platform`): the Android app, the desktop
 * app, the extension or the web app.
 */
export function appPlatform(
  on = { native: isNative, desktop: isDesktop, extension: isExtension },
): 'android' | 'desktop' | 'extension' | 'web' {
  return on.native ? 'android' : on.desktop ? 'desktop' : on.extension ? 'extension' : 'web';
}

const SERVER_KEY = 'ensydo:server';
const TOKEN_KEY = 'ensydo:token';

/** Suggested on the app's login screen; set when building the APK. */
export const DEFAULT_SERVER: string = import.meta.env.VITE_DEFAULT_SERVER ?? '';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}

/** The server's origin in the app ('' on the web: same origin). */
export function serverUrl(): string {
  return isBundled ? (read(SERVER_KEY) ?? '') : '';
}

export function setServerUrl(url: string) {
  const origin = new URL(url).origin;
  write(SERVER_KEY, origin);
  // Another server than the one in the manifest: the extension asks for access to it (on the
  // click that chose it), else the browser blocks its calls (no CORS for extensions).
  if (isExtension) void chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => {});
}

/** Puts back the server serverUrl() said before (none: '') */
export function restoreServerUrl(was: string) {
  write(SERVER_KEY, was || null);
}

/** The token as opened from the Keystore (vault.ts); undefined: the plain one in localStorage. */
let held: string | null | undefined;

export function token(): string | null {
  if (!isBundled) return null;
  return held !== undefined ? held : read(TOKEN_KEY);
}

/** The token in plain localStorage (the extension; the app goes through vault.ts's saveToken). */
export function setToken(value: string | null) {
  held = undefined;
  write(TOKEN_KEY, value);
}

/** vault.ts: the token it opened (or none), so token() needn't wait for the Keystore. */
export function holdToken(value: string | null | undefined) {
  held = value;
}

/** fetch for API paths ("/api/…"): in the app, sent to the server with the token. */
export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!isBundled) return fetch(input, init);
  const url = typeof input === 'string' && input.startsWith('/') ? serverUrl() + input : input;
  const headers = new Headers(init?.headers);
  const t = token();
  if (t) headers.set('authorization', `Bearer ${t}`);
  // The token is the credential: the browser's cookie for the server (the extension, when the
  // user is logged in on the web too) would only make the server take it for a cross-site write.
  return fetch(url, { ...init, headers, credentials: 'omit' });
}

/**
 * Like apiFetch for a request body, reporting how much of it is out (0 to 1): fetch can't, so
 * XMLHttpRequest. A request that doesn't get through fails like fetch (a TypeError).
 */
export function apiUpload(
  url: string,
  init: { method: string; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> },
  onProgress: (fraction: number) => void,
): Promise<{ ok: boolean; status: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(init.method, isBundled && url.startsWith('/') ? serverUrl() + url : url);
    for (const [name, value] of Object.entries(init.headers)) xhr.setRequestHeader(name, value);
    const t = token();
    if (t) xhr.setRequestHeader('authorization', `Bearer ${t}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status });
    xhr.onerror = xhr.onabort = () => reject(new TypeError('Upload failed: network error'));
    xhr.send(init.body);
  });
}
