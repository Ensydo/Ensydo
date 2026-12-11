import { version } from '$app/env';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { reloadPage } from './native/platform';

/** How often an open page asks whether there's a new version */
const CHECK_EVERY_MS = 30 * 60_000;
/** Back in the foreground: ask again if the last check is older than this */
const CHECK_AFTER_MS = 5 * 60_000;
/**
 * A lab build (`pnpm lab`, dev/lab.ts) asks this often while it's on screen, and reloads as soon
 * as a new publish takes over: the user shouldn't wonder whether he sees the latest one.
 */
export const LAB_CHECK_MS = 5000;

/** Reloads for the new version once what's still being stored is (reloadPage). */
const reload = () => reloadPage();

/**
 * Back after at least this long in the background, a page left on an older version reloads into
 * the new one.
 */
export const AWAY_MS = 30 * 60_000;

/** Set by `reloadOnUpdate`: what `serverRefused` does on this page (nothing before it ran) */
let refusedHere: (() => void) | null = null;

/**
 * Brings the open page to the service worker's version when that costs the user nothing. After
 * a deploy the new worker takes over the open pages at once, so the next start opens the new
 * version, but it keeps the files the old version's pages may still load (service-worker/
 * index.ts `tidy`): such a page goes on working as it is. It reloads only when it comes back
 * after `AWAY_MS` or more in the background (or once it has been hidden that long: a background
 * tab), or when the server no longer syncs with it (`serverRefused`); until then the account menu
 * offers to reload now. It doesn't reload right away when hidden or not touched yet (the page
 * opens from the cached version, and a new one usually arrives within seconds of opening it):
 * that made a second start right after most starts following a release (4xV0Ca4a), unseen ones too.
 *
 * Browsers look for a new worker only on navigation (and not every time), so the page asks the
 * server itself: once it has opened, every half hour, and when it comes back to the foreground.
 * A lab build asks every few seconds while visible and reloads at once (`LAB_CHECK_MS`).
 */
export function reloadOnUpdate() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const lab = !!import.meta.env.VITE_LAB;
  // Which version this page runs: the worker keeps that version's files while it's open.
  const tell = () => sw.controller?.postMessage({ type: 'page', version });
  tell();
  let controlled = !!sw.controller;
  /** A newer version controls the page */
  let outdated = false;
  let refused = false;
  let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : 0;
  let away: ReturnType<typeof setTimeout> | undefined;
  /** Hidden long enough by now: reloads (unseen in a background tab, else as it comes back) */
  const ifAway = () => {
    if (outdated && hiddenAt && Date.now() - hiddenAt >= AWAY_MS) void reload();
  };
  const waitAway = () => {
    clearTimeout(away);
    if (outdated && hiddenAt) away = setTimeout(ifAway, AWAY_MS - (Date.now() - hiddenAt));
  };
  sw.addEventListener('controllerchange', () => {
    // The first worker taking over a page it just loaded is the same version.
    if (!controlled) {
      controlled = true;
      tell();
      return;
    }
    outdated = true;
    // Every take-over is a real new publish: no once-a-minute guard (the next comes soon).
    if (lab) {
      void reload();
      return;
    }
    if (refused) {
      reloadOnce();
      return;
    }
    feedback.update = { label: m.update_reload(), short: m.update_reload_short(), run: reload };
    waitAway();
  });

  let lastCheck = Date.now();
  const check = () => {
    lastCheck = Date.now();
    void sw.getRegistration().then((reg) => reg?.update().catch(() => {}));
  };
  refusedHere = () => {
    if (refused) return;
    refused = true;
    if (outdated) reloadOnce();
    // A newer version reloads it as it takes over.
    else check();
  };
  if (lab)
    setInterval(() => {
      if (document.visibilityState === 'visible') check();
    }, LAB_CHECK_MS);
  else setInterval(check, CHECK_EVERY_MS);
  // After the start's own requests.
  setTimeout(check, 2000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      ifAway();
      hiddenAt = 0;
      clearTimeout(away);
      if (lab || Date.now() - lastCheck > CHECK_AFTER_MS) check();
    } else {
      hiddenAt = Date.now();
      waitAway();
      // The address the tab may be reopened at: the next version answers it from the cache.
      sw.controller?.postMessage({ type: 'address', pathname: location.pathname });
    }
  });
  // A file of this version is gone anyway (Vite's event for a failed dynamic import): reload,
  // at most once a minute so a broken deploy can't loop.
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    if (reloadedRecently()) return;
    void reloadPage();
  });
}

/**
 * The server no longer syncs with this version (HTTP 426, `update`): a page left on an older
 * version reloads into the newer one now, else it asks for one, which reloads it as it takes
 * over. At most once a minute, so a server ahead of every version can't loop.
 */
export function serverRefused() {
  refusedHere?.();
}

function reloadOnce() {
  if (!reloadedRecently()) void reload();
}

const RELOAD_KEY = 'ensydo:reloaded';
function reloadedRecently(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    return Date.now() - last < 60_000;
  } catch {
    return true;
  }
}

/**
 * For an app stuck while starting: drops the service worker and the cached app files, then
 * reloads from the server. Local data (IndexedDB) and the login stay.
 */
export async function resetApp() {
  try {
    for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister();
    for (const key of await caches.keys()) await caches.delete(key);
  } finally {
    void reloadPage();
  }
}
