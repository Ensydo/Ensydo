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
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const UPDATE_CONFIG = 'app-update.yml';
/** How often a running app looks for an update. */
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** Whether this build looks for updates: packaged for Windows with an update URL built in. */
export function updatesEnabled(
  platform: NodeJS.Platform,
  packaged: boolean,
  resourcesPath: string,
  exists: (path: string) => boolean = existsSync,
): boolean {
  return platform === 'win32' && packaged && exists(join(resourcesPath, UPDATE_CONFIG));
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
