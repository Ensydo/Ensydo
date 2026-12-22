import { CapacitorHttp } from '@capacitor/core';
import { feedback } from '../feedback.svelte';
import { m } from '../i18n';
import { reportError } from '../report';
import { DEFAULT_SERVER, reloadPage, serverUrl } from './platform';

/**
 * A newer APK for an Android app Google Play didn't install (play-update.ts covers the rest). The
 * app runs only the web code its APK brings: every change reaches it as a new APK, never as a
 * download of web code (docs/decisions/the-android-app-runs-only-its-apk-s-web-code.md, v5HB8aXi).
 * Releases are the repo's releases tagged `android-<build>` (.github/workflows/release.yml; build =
 * build number on main, dev/build-number = the APK's versionCode), read through the app's server
 * (`/api/app/releases`, crates/ensydo-server/src/releases.rs: the repo needn't be reachable from
 * the phone). A newer one is offered in the account menu, which opens its release page. Asked at
 * start and when the app comes back, through native HTTP (an old VITE_RELEASES_URL, a forge's own
 * API, may send no CORS headers). In local mode no server was chosen: the APK's own server
 * (DEFAULT_SERVER) answers, so those users get new versions too (0nT4NuT4). It learns no more than
 * any download would: the phone's address and the installed build, no account.
 */
const releasesUrl = (): string | null => {
  if (import.meta.env.VITE_RELEASES_URL) return import.meta.env.VITE_RELEASES_URL;
  const server = serverUrl() || DEFAULT_SERVER;
  return server ? `${server}/api/app/releases` : null;
};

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
 * → Developer) asks even if it just did. Only for apps Google Play didn't install (Play said
 * `unavailable`): Play brings the others' new versions (play-update.ts), so they never ask the
 * server. Says what it found: `apk` (offered in the account menu), `none` (nothing newer, or not
 * asked now).
 */
export async function checkAppUpdate(build: string, force = false): Promise<'apk' | 'none'> {
  const installed = Number(build);
  // Debug builds have versionCode 1.
  if (!Number.isFinite(installed) || installed <= 1) return 'none';
  // No server chosen and none built in: nowhere to ask (a relative URL fails in native HTTP).
  const url = releasesUrl();
  if (!url) return 'none';
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return 'none';
  lastCheck = Date.now();

  const res = await CapacitorHttp.get({
    url,
    headers: { accept: 'application/json' },
  });
  if (res.status !== 200 || !Array.isArray(res.data)) return 'none';
  const release = newerRelease(res.data as Release[], installed);
  if (!release) return 'none';
  feedback.update = {
    label: m.update_app(),
    short: m.update_app_short(),
    run: () =>
      import('@capacitor/browser').then(({ Browser }) => Browser.open({ url: release.html_url })),
  };
  return 'apk';
}

/** What Play said (play-update.ts); a check that threw counts as `failed`, reported. */
function askPlay(o: { away?: number; alwaysImmediate?: boolean }) {
  return import('./play-update')
    .then((p) => p.checkPlayUpdate(o))
    .catch((err: unknown) => {
      reportError('play update check', err);
      return 'failed' as const;
    });
}

/**
 * At start and when the app comes back (index.ts; `away`: ms in the background, a start: none).
 * Installed from Google Play: Play's own update screen or offer (play-update.ts), and nothing
 * else: Play brings its versions, so it never asks the server's releases. `failed` is a Play
 * install whose Play didn't answer (PlayUpdate.kt checks the installer first; a check that threw
 * counts too: the bridge ships in the same APK, so only Play's own path throws): it waits for
 * Play's next try. Only an app Play didn't install (`unavailable`: a sideloaded APK, the F-Droid
 * build) asks its releases.
 */
export async function checkForUpdate(away = Infinity): Promise<void> {
  if ((await askPlay({ away })) !== 'unavailable') return;
  const { App } = await import('@capacitor/app');
  await checkAppUpdate((await App.getInfo()).build);
}

/**
 * Settings → Developer: the newest code now. Play's update where Play installed the app (its screen,
 * or its offer taken), a newer APK's release page where it didn't (as checkForUpdate, asked even
 * if it just did); otherwise the app reloads its own code.
 */
export async function forceAppUpdate() {
  const play = await askPlay({ alwaysImmediate: false });
  if (play === 'started') return;
  if (play === 'unavailable') {
    const { App } = await import('@capacitor/app');
    await checkAppUpdate((await App.getInfo()).build, true);
  }
  if (feedback.update) await feedback.update.run();
  else await reloadPage();
}
