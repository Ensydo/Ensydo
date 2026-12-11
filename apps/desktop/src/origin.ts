/**
 * Where the bundled web app runs: a privileged custom scheme (standard + secure), so it's a
 * secure context with WebCrypto, IndexedDB and localStorage of its own. **Never change it:** the
 * app's data (IndexedDB, localStorage) belongs to this origin, and another one starts empty
 * (docs/decisions.md "Desktop app"). e2e/desktop.spec.ts pins it.
 */
export const SCHEME = 'app';
export const HOST = 'local';
export const APP_ORIGIN = `${SCHEME}://${HOST}`;

/**
 * The folder the app's data lives in, under the OS's app data folder (`~/.config` on Linux,
 * `~/.var/app/<id>/config` in a Flatpak, `%APPDATA%` on Windows). Pinned rather than taken from
 * package.json's name, so a rename can't move it by accident (moving it loses the local data). Not
 * `ensydo`: that's the CLI's `~/.config/ensydo`.
 */
export const DATA_DIR = 'com.ensydo.app';

/**
 * Links into the app (`ensydo://…`), which the OS hands to it. Not the login redirect: that comes
 * back to 127.0.0.1 (loopback.ts), which no other program can claim.
 */
export const LINK_SCHEME = 'ensydo';

/**
 * The app's ID on Linux: the `.desktop` file's name (com.ensydo.app.desktop) and the Wayland
 * `app_id`, which the portals (GlobalShortcuts, Background) go by: a portal refuses an app whose ID
 * has no installed `.desktop` file. Also the Flatpak's ID. The same name as DATA_DIR, but only the
 * data folder holds data.
 */
export const APP_ID = 'com.ensydo.app';
