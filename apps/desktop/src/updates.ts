/**
 * Updates of the Windows app (electron-updater, NSIS). A Flatpak updates through its remote
 * instead, so this is Windows only.
 *
 * Where updates come from is a build setting (ENSYDO_DESKTOP_UPDATE_URL, scripts/windows.ts): with
 * it, electron-builder puts `app-update.yml` next to the app; without it (the default until the
 * hosting is decided) there's no such file and the app never checks.
 *
 * An update downloads in the background and installs once the app is out of sight: when no window
 * is showing, or when the app quits. Installing restarts it; the start after an update stays in
 * the background like the start at login (`hiddenOnce` in desktop.json). The data stays where it
 * is (the installer never touches %APPDATA%), and a new database format is copied first at the
 * next start (src/backups.ts, copyBeforeUpdate).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const UPDATE_CONFIG = 'app-update.yml';
/** How often a running app looks for an update. */
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

const readText = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

/**
 * Whether this build looks for updates: packaged for Windows with an update URL built in that
 * `updateFeedProblem` accepts (a build made around scripts/windows.ts's check stays without).
 */
export function updatesEnabled(
  platform: NodeJS.Platform,
  packaged: boolean,
  resourcesPath: string,
  read: (path: string) => string | undefined = readText,
): boolean {
  if (platform !== 'win32' || !packaged) return false;
  const yml = read(join(resourcesPath, UPDATE_CONFIG));
  if (yml === undefined) return false;
  const url = /^url:[ \t]*['"]?([^'"\s]+)/m.exec(yml)?.[1] ?? '';
  return updateFeedProblem(url, hasPublisher(yml)) === null;
}

/** Whether app-update.yml names a publisher: `publisherName: X`, `[X]` or a `- X` list. */
function hasPublisher(yml: string): boolean {
  const m = /^publisherName:[ \t]*(.*)\n?((?:[ \t]+-.*\n?)*)/m.exec(yml);
  if (!m) return false;
  const inline = m[1]!.trim().replace(/^\[(.*)\]$/, '$1');
  return [inline, ...m[2]!.split('\n').map((l) => l.replace(/^\s*-/, ''))]
    .map((v) => v.trim().replace(/^['"]|['"]$/g, ''))
    .some((v) => v && v !== 'null' && v !== '~');
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Why an update feed mustn't be used, or null when it may: an installer from it runs as the user
 * on every install. So https, and installers signed by a publisher the app knows (electron-updater
 * checks each download's Authenticode signature against `publisherName` in app-update.yml; without
 * it only the sha512 from the same host's latest.yml, which whoever controls the host writes). A
 * feed on this machine (windows/test/test.sh) is the one exception.
 */
export function updateFeedProblem(url: string, signed: boolean): string | null {
  let feed: URL;
  try {
    feed = new URL(url);
  } catch {
    return `not a URL: ${url || '(empty)'}`;
  }
  if (LOOPBACK.has(feed.hostname)) return null;
  if (feed.protocol !== 'https:') return `not https: ${url}`;
  if (!signed) return `no signed installers (no publisher name) for updates from ${url}`;
  return null;
}

/** The part of electron-updater's autoUpdater this uses. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'update-downloaded', listener: () => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateHooks {
  /** Whether a window of the app is showing (installing would close it under the user). */
  inSight: () => boolean;
  /** Called right before installing: the next start stays in the background. */
  beforeInstall: () => void;
  log: (message: string) => void;
}

/**
 * Looks for updates now and every CHECK_EVERY_MS, downloads them, and installs a downloaded one
 * as soon as `inSight` is false (now, or at the next `outOfSight()`).
 */
export function startUpdates(updater: Updater, hooks: UpdateHooks) {
  let ready = false;
  let installing = false;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  const install = () => {
    if (!ready || installing || hooks.inSight()) return;
    installing = true;
    hooks.log('installing the update');
    hooks.beforeInstall();
    // Silent (no installer window), and the app starts again afterwards.
    updater.quitAndInstall(true, true);
  };
  updater.on('update-downloaded', () => {
    ready = true;
    hooks.log('update downloaded');
    install();
  });
  updater.on('error', (err) => hooks.log(`update failed: ${err.message}`));
  const check = () => void updater.checkForUpdates().catch(() => {});
  check();
  const timer = setInterval(check, CHECK_EVERY_MS);
  timer.unref?.();
  return { outOfSight: install, stop: () => clearInterval(timer) };
}
