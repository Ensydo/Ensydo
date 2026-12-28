import { version } from '$app/env';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { loadedAhead } from './lazy.svelte';
import { reloadPage } from './native/platform';

/** How often an open page asks whether there's a new version */
const CHECK_EVERY_MS = 30 * 60_000;
/** Back in the foreground: ask again if the last check is older than this */
const CHECK_AFTER_MS = 5 * 60_000;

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
 * Whether Vite's `vite:preloadError` is about a file: the browser's own errors for a module it
 * can't load, or Vite's for a stylesheet. Vite counts the `.then(…)` right after an `import()` as
 * part of loading it, so what that threw comes the same way: a request it made when the connection
 * went (NetworkError; the groups after a sync) reloaded the page under the user (wfgdxuBA).
 */
function fileFailed(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  return (
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    error instanceof WebAssembly.CompileError ||
    error.message.startsWith('Unable to preload CSS')
  );
}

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
 */
export function reloadOnUpdate() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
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
    // (Reloaded within the minute, by app.html's script perhaps: offered instead.)
    if (refused && reloadOnce()) return;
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
  setInterval(check, CHECK_EVERY_MS);
  // After the start's own requests.
  setTimeout(check, 2000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      ifAway();
      hiddenAt = 0;
      clearTimeout(away);
      if (Date.now() - lastCheck > CHECK_AFTER_MS) check();
    } else {
      hiddenAt = Date.now();
      waitAway();
      // The address the tab may be reopened at: the next version answers it from the cache.
      sw.controller?.postMessage({ type: 'address', pathname: location.pathname });
    }
  });
  // A file of this version is gone anyway (Vite's event for a failed dynamic import): reload,
  // at most once a minute so a broken deploy can't loop. Not for a script that was only being loaded
  // ahead (one lost request in the background reloaded the page under the user): its error tells,
  // once it has reached the part, so the event isn't prevented (that would swallow the error). Nor
  // for what the code did once it was here (`fileFailed`).
  // While the app is still starting, app.html's own script listens too and tries again sooner:
  // nothing is on screen yet.
  window.addEventListener('vite:preloadError', (event) => {
    setTimeout(() => {
      if (!fileFailed(event.payload) || loadedAhead(event.payload) || reloadedRecently()) return;
      void reloadPage();
    });
  });
  // app.html's script: this page came without its styles, and the server has them again.
  window.addEventListener('ensydo:reload', (event) => {
    event.preventDefault();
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

/** Whether it reloads: not twice within a minute */
function reloadOnce(): boolean {
  if (reloadedRecently()) return false;
  void reload();
  return true;
}

const RELOAD_KEY = 'ensydo:reloaded';
function reloadedRecently(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 60_000) return true;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    return false;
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
