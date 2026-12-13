import { feedback } from './feedback.svelte';
import { reportError } from './report';
import { isDesktop, isExtension, isNative, reloadPage } from './native/platform';
import { openSite, SITE_DOWNLOADS } from './site-links';

/** How long the web app waits for its service worker to fetch the new version before reloading */
export const FETCH_WAIT_MS = 5000;

/** The download page's part for this app: the desktop app's system, the extension, Android */
export function downloadFor(
  on = { desktop: isDesktop, extension: isExtension },
  ua = globalThis.navigator?.userAgent ?? '',
): string {
  if (on.extension) return `${SITE_DOWNLOADS}#extension`;
  if (on.desktop) return `${SITE_DOWNLOADS}#${/Windows/.test(ua) ? 'windows' : 'linux'}`;
  return `${SITE_DOWNLOADS}#android`;
}

/**
 * Update on the banner for a sync the server refused because this version is too old
 * (sync-limit.ts, BEDaDKMt: it offered only Send feedback). What gets this app the newest version
 * now: a new version that already waits (the account menu's offer: reload, Play's screen, the APK)
 * is taken. Else the web app has its service worker fetch the new
 * version and reloads into it; the Android app asks Play, then its releases (native/update.ts); the
 * desktop app (its updates aren't hosted yet: apps/desktop/src/updates.ts) and the extension can't
 * update themselves, so their download opens.
 */
export async function updateNow(): Promise<void> {
  try {
    if (feedback.update) return void (await feedback.update.run());
    if (isNative) return await updateAndroid();
    if (isDesktop || isExtension) return openSite(downloadFor());
    await fetchNewVersion();
    await reloadPage();
  } catch (err) {
    // The tap still gets somewhere: the download (the web app: its own reload went wrong).
    reportError('update now', err);
    if (isNative || isDesktop || isExtension) openSite(downloadFor());
    else await reloadPage().catch(() => {});
  }
}

/**
 * The web app: its service worker fetches the new version, which takes over the page once it's
 * installed (all its files: service-worker/index.ts). Waits for that, at most FETCH_WAIT_MS: a
 * reload while the old worker still answers would open the old version again.
 */
async function fetchNewVersion() {
  const sw = navigator.serviceWorker;
  const reg = await sw?.getRegistration().catch(() => undefined);
  if (!sw || !reg) return;
  const taken = new Promise((r) => sw.addEventListener('controllerchange', r, { once: true }));
  const timeout = new Promise((r) => setTimeout(r, FETCH_WAIT_MS));
  await Promise.race([reg.update().catch(() => {}), timeout]);
  if (reg.installing || reg.waiting) await Promise.race([taken, timeout]);
}

async function updateAndroid() {
  const play = await import('./native/play-update')
    .then((p) => p.checkPlayUpdate({ alwaysImmediate: false }))
    .catch(() => 'failed' as const);
  if (play === 'started') return;
  // Play's update offered, else the APK outside Play: only for an app Play didn't install (as
  // checkForUpdate in native/update.ts; `failed` is a Play install whose Play didn't answer).
  if (!feedback.update && play === 'unavailable') {
    const { App } = await import('@capacitor/app');
    const { checkAppUpdate } = await import('./native/update');
    await checkAppUpdate((await App.getInfo()).build, true).catch(() => 'none' as const);
  }
  if (feedback.update) return void (await feedback.update.run());
  // Nothing found here (offline, Play not answering, a release not out yet): the download page.
  openSite(downloadFor());
}
