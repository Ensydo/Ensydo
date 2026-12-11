import { CapacitorHttp } from '@capacitor/core';
import { feedback } from '../feedback.svelte';
import { m } from '../i18n';
import { reloadPage, serverUrl } from './platform';

/**
 * A newer APK for an Android app Google Play didn't install (play-update.ts covers the rest).
 * The app runs only the web code its APK brings: every change reaches it as a new APK, never as a
 * download of web code (docs/decisions/the-android-app-runs-only-its-apk-s-web-code.md, v5HB8aXi).
 * Releases are the repo's releases tagged `android-<build>` (.github/workflows/release.yml; build =
 * build number on main, dev/build-number = the APK's versionCode), read through the app's server
 * (`/api/app/releases`, apps/server/src/releases.ts: the repo needn't be reachable from the
 * phone). A newer one is offered in the account menu, which opens its release page. Asked at start
 * and when the app comes back, through native HTTP (an old VITE_RELEASES_URL, a forge's own API,
 * may send no CORS headers).
 */
const releasesUrl = (): string =>
  import.meta.env.VITE_RELEASES_URL ?? `${serverUrl()}/api/app/releases`;

const CHECK_EVERY_MS = 10 * 60_000;

interface Asset {
  name: string;
  browser_download_url: string;
}
export interface Release {
  tag_name: string;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Asset[];
}

let lastCheck = 0;

const buildOf = (tag: string) => Number(/^android-(\d+)$/.exec(tag)?.[1]);

/** The newest `android-<n>` release with n above `installed`, if any. */
export function newerRelease(releases: Release[], installed: number): Release | null {
  let best: { n: number; r: Release } | null = null;
  for (const r of releases) {
    const n = buildOf(r.tag_name);
    if (!Number.isFinite(n) || r.draft || r.prerelease) continue;
    if (n > installed && (!best || n > best.n)) best = { n, r };
  }
  return best?.r ?? null;
}

/**
 * `build` is the installed versionCode (App.getInfo()); 'dev' builds never ask. `force` (Settings
 * → Developer) asks even if it just did. `apk: false` (an app Google Play installed: Play brings
 * its new versions, play-update.ts) offers nothing. Says what it found: `apk` (offered in the
 * account menu, or would be), `none` (nothing newer, or not asked now).
 */
export async function checkAppUpdate(
  build: string,
  force = false,
  { apk = true }: { apk?: boolean } = {},
): Promise<'apk' | 'none'> {
  const installed = Number(build);
  // Debug builds have versionCode 1.
  if (!Number.isFinite(installed) || installed <= 1) return 'none';
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return 'none';
  lastCheck = Date.now();

  const res = await CapacitorHttp.get({
    url: releasesUrl(),
    headers: { accept: 'application/json' },
  });
  if (res.status !== 200 || !Array.isArray(res.data)) return 'none';
  const release = newerRelease(res.data as Release[], installed);
  if (!release) return 'none';
  if (!apk) return 'apk';
  feedback.update = {
    label: m.update_app(),
    short: m.update_app_short(),
    run: () =>
      import('@capacitor/browser').then(({ Browser }) => Browser.open({ url: release.html_url })),
  };
  return 'apk';
}

/**
 * Settings → Developer: the newest code now. A newer APK opens its release page; otherwise the app
 * reloads its own code.
 */
export async function forceAppUpdate() {
  const { App } = await import('@capacitor/app');
  const found = await checkAppUpdate((await App.getInfo()).build, true);
  if (found === 'none') await reloadPage();
  else await feedback.update?.run();
}
