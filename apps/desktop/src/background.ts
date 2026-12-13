import { execFile } from 'node:child_process';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { APP_ID } from './origin';

/**
 * The app in the background (docs/architecture.md, "The desktop app"): how it was started, the
 * global quick-add shortcut and the start at login, per OS. Linux is Wayland only (GNOME, KDE):
 * the shortcut goes through the GlobalShortcuts portal and the autostart through the Background
 * portal, never through X11.
 */

/** The quick-add window's shortcut: Windows' own, the portal's suggestion (the user can change it there). */
export const SHORTCUT = 'Alt+Shift+A';

/** Modifiers a shortcut may have (Electron's accelerator names; Command only on macOS). */
const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Super', 'Command'];
/** Keys it may end with: letters, digits, F-keys, the arrows and the like, punctuation. */
const KEY =
  /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete|[,./;'[\]\\`=-])$/;

/**
 * Keys the quick-add shortcut can be (Settings records them, apps/web/src/lib/native/
 * desktop-keys.ts): modifiers in Electron's order, then one key, and at least one of Ctrl, Alt,
 * Super or Command, so it never takes a key that's typed (Shift + A is a capital A).
 */
export function isShortcut(keys: unknown): keys is string {
  if (typeof keys !== 'string' || keys.length > 64) return false;
  const parts = keys.split('+');
  // A '+' key would split into two empty parts: not one of the keys anyway.
  const key = parts.pop()!;
  if (!KEY.test(key)) return false;
  const order = parts.map((p) => MODIFIERS.indexOf(p));
  if (order.some((i, n) => i < 0 || (n > 0 && i <= order[n - 1]!))) return false;
  return parts.some((p) => p !== 'Shift');
}

/** The quick-add shortcut as saved: its keys (the default until changed), off when turned off. */
export function quickAddKeys(prefs: DesktopPrefs): string | null {
  if (prefs.quickAddOff) return null;
  return isShortcut(prefs.quickAddKeys) ? prefs.quickAddKeys : SHORTCUT;
}

/** globalShortcut's calls the quick-add shortcut needs (main.ts passes Electron's). */
export interface ShortcutApi {
  /** False (or an error) when another app has the keys, or the portal refused */
  register(keys: string): boolean;
  unregister(keys: string): void;
}

const tryRegister = (api: ShortcutApi, keys: string) => {
  try {
    return api.register(keys);
  } catch {
    return false;
  }
};

/**
 * Moves the quick-add shortcut from `current` (null: off) to `next` (null: turn it off), right
 * away. Keys another app has aren't taken: the old ones stay, if there were any (`taken`), so a
 * change never leaves the user without the shortcut. Returns what to save and show.
 */
export function moveShortcut(
  api: ShortcutApi,
  current: { keys: string | null; registered: boolean },
  next: string | null,
): { keys: string | null; registered: boolean; taken: boolean } {
  if (current.keys && current.registered) api.unregister(current.keys);
  if (next === null) return { keys: null, registered: false, taken: false };
  if (tryRegister(api, next)) return { keys: next, registered: true, taken: false };
  if (current.keys && current.keys !== next)
    return { keys: current.keys, registered: tryRegister(api, current.keys), taken: true };
  return { keys: next, registered: false, taken: true };
}

/** Arguments the app is started with: from the shortcut command, or at login. */
export const QUICK_ADD_ARG = '--quick-add';
export const HIDDEN_ARG = '--hidden';

export interface StartFlags {
  /** Open the quick-add window (the command the user binds to a key, the launcher's action) */
  quickAdd: boolean;
  /** Don't show the main window (started at login) */
  hidden: boolean;
}

export function startFlags(argv: readonly string[]): StartFlags {
  return { quickAdd: argv.includes(QUICK_ADD_ARG), hidden: argv.includes(HIDDEN_ARG) };
}

/** How the shortcut works here, for Settings (apps/web/src/lib/native/desktop.ts mirrors it). */
export type ShortcutKind =
  /** Electron's globalShortcut (Windows) */
  | 'global'
  /** The XDG GlobalShortcuts portal (KDE Plasma 6, GNOME 48+): the desktop asks the user once */
  | 'portal'
  /** Neither: the user binds the command in the desktop's keyboard settings */
  | 'command';

export interface Env {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** process.execPath */
  execPath: string;
  /** The app's folder when run unpackaged (`electron dist/main.cjs`), else null */
  appPath: string | null;
}

/** Inside a Flatpak (Desktop 4): its ID, which `flatpak run` takes. */
const flatpakId = (e: Env) => e.env.FLATPAK_ID || null;

const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The command line that starts the app (or reaches the running one) with these arguments. */
export function commandLine(e: Env, args: string[]): string {
  const id = flatpakId(e);
  if (id) return ['flatpak', 'run', id, ...args].join(' ');
  if (e.platform === 'win32')
    return [e.execPath, ...(e.appPath ? [e.appPath] : []), ...args]
      .map((s) => (/[\s"]/.test(s) ? `"${s}"` : s))
      .join(' ');
  return [e.execPath, ...(e.appPath ? [e.appPath] : []), ...args].map(quote).join(' ');
}

/**
 * Which shortcut to use: Windows' own; on Linux the portal when it's there (`portalVersion`, 0
 * when not), else only the command. GNOME before 48 (Ubuntu 24.04 LTS has 46) has no
 * GlobalShortcuts in xdg-desktop-portal-gnome.
 */
export function shortcutKind(platform: NodeJS.Platform, portalVersion: number): ShortcutKind {
  if (platform === 'win32' || platform === 'darwin') return 'global';
  return portalVersion > 0 ? 'portal' : 'command';
}

const PORTAL = [
  '--session',
  '--dest',
  'org.freedesktop.portal.Desktop',
  '--object-path',
  '/org/freedesktop/portal/desktop',
];

/** `gdbus` arguments that read a portal interface's version (0 or an error: not there). */
export function portalVersionArgs(iface: string): string[] {
  return ['call', ...PORTAL, '--method', 'org.freedesktop.DBus.Properties.Get', iface, 'version'];
}

/** gdbus prints `(<uint32 1>,)`. */
export function parsePortalVersion(out: string): number {
  return Number(/uint32 (\d+)/.exec(out)?.[1] ?? 0);
}

const gvariantString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * `gdbus` arguments asking the Background portal to start the app at login (or not). The portal
 * writes the autostart entry itself (a Flatpak can't); `commandline` runs inside the Flatpak.
 */
export function backgroundRequestArgs(on: boolean, reason: string, command: string[]): string[] {
  const options = [
    `'reason': <${gvariantString(reason)}>`,
    `'autostart': <${on}>`,
    `'commandline': <[${command.map(gvariantString).join(', ')}]>`,
    `'dbus-activatable': <false>`,
  ];
  return [
    'call',
    ...PORTAL,
    '--method',
    'org.freedesktop.portal.Background.RequestBackground',
    '',
    `{${options.join(', ')}}`,
  ];
}

/** The autostart entry outside a Flatpak (a development build on Linux), XDG's way. */
export function autostartEntry(command: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Ensydo',
    `Exec=${command}`,
    'X-GNOME-Autostart-enabled=true',
    'NoDisplay=true',
    '',
  ].join('\n');
}

export function autostartPath(env: NodeJS.ProcessEnv): string {
  const config = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(config, 'autostart', `${APP_ID}.desktop`);
}

function gdbus(args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile('gdbus', args, { timeout: 3000 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    ),
  );
}

/** The portal interface's version, 0 when there's none (no portal, no gdbus, not Linux). */
export async function portalVersion(e: Env, iface: string): Promise<number> {
  if (e.platform !== 'linux') return 0;
  try {
    return parsePortalVersion(await gdbus(portalVersionArgs(iface)));
  } catch {
    return 0;
  }
}

/**
 * Starts the app at login, hidden, or stops that. Windows: a login item; a Flatpak: the
 * Background portal; another Linux build: an XDG autostart entry. Returns whether it was done.
 */
export async function setAutostart(
  e: Env,
  on: boolean,
  loginItem: (on: boolean) => void,
  reason: string,
): Promise<boolean> {
  if (e.platform === 'win32' || e.platform === 'darwin') {
    loginItem(on);
    return true;
  }
  if (flatpakId(e)) {
    try {
      // The Flatpak's command (Desktop 4 names it like the launcher's Exec).
      await gdbus(backgroundRequestArgs(on, reason, ['ensydo-desktop', HIDDEN_ARG]));
      return true;
    } catch {
      return false;
    }
  }
  const path = autostartPath(e.env);
  if (!on) rmSync(path, { force: true });
  else {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, autostartEntry(commandLine(e, [HIDDEN_ARG])));
  }
  return true;
}

/** The desktop app's own settings (not the web app's: they're about this computer). */
export interface DesktopPrefs {
  /** The quick-add shortcut's keys (Electron's accelerator), when changed from SHORTCUT */
  quickAddKeys?: string;
  /** The quick-add shortcut is turned off */
  quickAddOff?: boolean;
  /** Start at login. Unset: not decided yet, so on (the first start turns it on). */
  autostart?: boolean;
  /** The daily backups' folder (src/backups.ts): unset the default one, null none (turned off). */
  backupDir?: string | null;
  /** The web build's database version the app last started with (the copy before an update) */
  dbVersion?: number;
  /** The next start stays in the background (set right before an update installs, src/updates.ts) */
  hiddenOnce?: boolean;
  /** The page's theme colour when it last changed: the windows' background at the next start */
  background?: string;
  /** The page's colour under the window buttons when it last changed (src/titlebar.ts) */
  titlebar?: string;
}

/** The web app's page colours (apps/web/src/app.html, theme-color). */
export const PAGE_COLORS = { light: '#ffffff', dark: '#252528' };

/** `#rgb`/`#rrggbb`, what the web app's theme-color holds; anything else isn't taken as is. */
export const isHexColor = (v: unknown): v is string =>
  typeof v === 'string' && /^#(?:[0-9a-f]{3}){1,2}$/i.test(v);

/**
 * The colour a window shows wherever the page hasn't painted yet: on its first frames, right after
 * it's shown or restored, in the part a resize just added. Chromium's default is white, which
 * flashes in the dark theme (aFmHElwN). The page's colour from the last start (the app's own
 * theme can differ from the system's), else the system's.
 */
export function windowBackground(saved: unknown, systemDark: boolean): string {
  if (isHexColor(saved)) return saved;
  return systemDark ? PAGE_COLORS.dark : PAGE_COLORS.light;
}

/**
 * The settings as saved; {} before the first save. A file that doesn't read (torn by a crash or a
 * full disk, before writePrefs went through a temporary file) isn't "nothing decided yet": that
 * would turn the start at login and the backups back on. It's kept as `<file>.corrupt`, and both
 * stay off until the user turns them on again.
 */
export function readPrefs(file: string): DesktopPrefs {
  try {
    const prefs = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) return prefs as DesktopPrefs;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
  }
  const off: DesktopPrefs = { autostart: false, backupDir: null };
  try {
    renameSync(file, `${file}.corrupt`);
    writePrefs(file, off);
  } catch {
    // Off again on the next read
  }
  return off;
}

/** Whole or not at all: written to a temporary file, then put in its place. */
export function writePrefs(file: string, prefs: DesktopPrefs) {
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, JSON.stringify(prefs));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}

/**
 * Saves `change` over the saved settings, if it changes anything. False when the file can't be
 * written (a full disk, a folder that can't be written): for writes at the start and the like,
 * which must not keep the window from opening.
 */
export function updatePrefs(file: string, change: DesktopPrefs): boolean {
  const prefs = readPrefs(file);
  const changes = Object.entries(change).some(
    ([key, value]) => prefs[key as keyof DesktopPrefs] !== value,
  );
  if (!changes) return true;
  return savePrefs(file, { ...prefs, ...change });
}

/** writePrefs, but false instead of an error when the file can't be written. */
export function savePrefs(file: string, prefs: DesktopPrefs): boolean {
  try {
    writePrefs(file, prefs);
    return true;
  } catch (err) {
    console.warn(`desktop.json not saved: ${String(err)}`);
    return false;
  }
}
