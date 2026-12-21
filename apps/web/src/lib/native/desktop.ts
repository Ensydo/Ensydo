import type { CalendarFetch, CalendarValidators } from '@ensydo/kernel/calendar-fetch';

/**
 * The desktop app (apps/desktop): Electron with the web app bundled, at app://local. Its preload
 * script (apps/desktop/src/preload.ts) puts this bridge on `window` before the app's scripts run.
 */
export interface DesktopBridge {
  /** Opens an http(s) or mailto link in the system browser. */
  openExternal(url: string): Promise<void>;
  /** Wraps a value with the OS keyring's key (apps/desktop/src/vault.ts); null when it can't. */
  vaultSeal(plain: string): Promise<string | null>;
  vaultOpen(sealed: string): Promise<{ plain?: string; gone?: boolean; error?: string }>;
  /** The `ensydo://` link the app was started with, once. */
  takeLaunchLink(): Promise<string | null>;
  /**
   * The port a login in the system browser comes back to (`http://127.0.0.1:<port>/auth`,
   * apps/desktop/src/loopback.ts): the app listens there until a request carries `state` (this
   * login's), and the redirect arrives through onLink. Null when refused.
   */
  loginPort(state: string): Promise<number | null>;
  /** `ensydo://` links and login redirects that reach the running app. */
  onLink(cb: (url: string) => void): void;
  info(): Promise<DesktopInfo | null>;
  /**
   * Fetches an external calendar in the main process (apps/desktop/src/calendar.ts; T4DvURTL), not
   * through the server. Older builds of the app lack it.
   */
  fetchCalendar?(url: string, cached?: CalendarValidators): Promise<CalendarFetch>;
  /**
   * Other keys for quick add (Electron's accelerator, native/desktop-keys.ts), or null to turn it
   * off: registered and saved right away. Null when refused (the command or the portal decides
   * here); `taken` when another app has the keys (the old ones stay). Older builds lack it.
   */
  setQuickAdd?(keys: string | null): Promise<(DesktopInfo & { taken: boolean }) | null>;
  /** Starts the app at login (hidden) or not; false when the OS refused. */
  setAutostart(on: boolean): Promise<boolean>;
  /** Shows the main window. */
  showApp(): Promise<void>;
  /** Quits: closing the window only hides it. */
  quit(): Promise<void>;
  /** Hides the quick-add window (/quick-add). */
  closeQuickAdd(): Promise<void>;
  /** The quick-add window was opened again (it was only hidden). */
  onQuickAddOpen(cb: () => void): void;
  /** Tells the main window that the quick-add window saved a task. */
  quickAdded(): Promise<void>;
  onQuickAdded(cb: () => void): void;
  /**
   * The daily backups' folder, written by the main process (apps/desktop/src/backups.ts): the
   * Android app's BackupFolder plugin calls (backup.ts' FolderPlugin). Older
   * builds of the app lack it.
   */
  backupFolder?: object;
  /** A daily backup failed: a desktop notification. */
  backupFailed?(): Promise<void>;
  /**
   * The account logged out: the main process deletes the copies it made before updates
   * (apps/desktop/src/backups.ts). Older builds of the app lack it.
   */
  loggedOut?(): Promise<void>;
  /**
   * The main window's state (apps/desktop/src/window-state.ts), for telemetry; null in the
   * quick-add window. Older builds of the app lack it.
   */
  windowState?(): Promise<DesktopWindowState | null>;
  /** Its changes, with the CPU used while it was out of sight; returns how to stop listening. */
  onWindowState?(cb: (message: DesktopWindowMessage) => void): () => void;
}

/** apps/desktop/src/window-state.ts */
export interface DesktopWindowState {
  shown: boolean;
  focused: boolean;
  minimized: boolean;
}

/** apps/desktop/src/window-state.ts */
export interface DesktopWindowMessage {
  state: DesktopWindowState;
  /** A time out of sight that this change ended: how long, and the app's CPU meanwhile (ms) */
  hidden?: { ms: number; cpuMs: number; cpu: Record<string, number> };
}

/** apps/desktop/src/background.ts */
export interface DesktopInfo {
  /**
   * global: Windows' own shortcut; portal: the XDG GlobalShortcuts portal (KDE, GNOME 48+);
   * command: only the command, for the desktop's keyboard settings.
   */
  shortcut: 'global' | 'portal' | 'command';
  /** The shortcut was taken (false: another app has it, the portal refused, or it's off) */
  registered: boolean;
  /** The shortcut is on (Settings › Desktop app turns it off). Older builds lack it. */
  on?: boolean;
  /** Electron's accelerator, like "Alt+Shift+A": the saved keys, also while it's off */
  accelerator: string;
  /** The keys it has until changed. Older builds lack it. */
  defaultAccelerator?: string;
  /** The command that opens the quick-add window */
  command: string;
  autostart: boolean;
  platform: string;
}

export const desktop: DesktopBridge | null =
  (globalThis as { ensydoDesktop?: DesktopBridge }).ensydoDesktop ?? null;
