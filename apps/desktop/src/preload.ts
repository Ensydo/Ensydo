import { contextBridge, ipcRenderer, webFrame } from 'electron';
import titlebarCss from '../../web/src/lib/native/desktop-titlebar.css';
import { watchPageColour } from './titlebar-page';

// The page leaves the window buttons' band free (src/titlebar.ts): its styles, before it paints,
// only here (none of it in the web app's start). Without the band (the quick-add window, full
// screen) they change nothing. Then the buttons in the colour of the page under them.
webFrame.insertCSS(titlebarCss);
watchPageColour(document, window, (colour) => ipcRenderer.send('titlebar-color', colour));

/**
 * What the web app sees of the desktop app (`window.ensydoDesktop`, apps/web/src/lib/native/
 * desktop.ts). Its presence makes the web app take itself for the desktop app (platform.ts).
 */
contextBridge.exposeInMainWorld('ensydoDesktop', {
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('open-external', url),
  vaultSeal: (plain: string): Promise<string | null> => ipcRenderer.invoke('vault-seal', plain),
  vaultOpen: (sealed: string): Promise<unknown> => ipcRenderer.invoke('vault-open', sealed),
  /** The `ensydo://` link the app was started with, once. */
  takeLaunchLink: (): Promise<string | null> => ipcRenderer.invoke('take-launch-link'),
  /**
   * The port a login in the system browser comes back to (http://127.0.0.1:<port>/auth): the
   * app listens there until a request carries this login's `state`; the URL arrives through onLink.
   */
  loginPort: (state: string): Promise<number | null> => ipcRenderer.invoke('login-port', state),
  /** `ensydo://` links and login redirects that reach the running app. */
  onLink: (cb: (url: string) => void) => {
    ipcRenderer.on('link', (_event, url: string) => cb(url));
  },
  /**
   * Fetches an external calendar in the main process (src/calendar.ts): no CORS there, so it
   * doesn't go through the server.
   */
  fetchCalendar: (url: string, cached?: object): Promise<unknown> =>
    ipcRenderer.invoke('calendar-fetch', url, cached),
  /** The shortcut, the start at login and the like, for Settings. */
  info: (): Promise<unknown> => ipcRenderer.invoke('desktop-info'),
  setAutostart: (on: boolean): Promise<boolean> => ipcRenderer.invoke('set-autostart', on),
  /** Other keys for quick add, or null to turn it off: taken right away and saved. */
  setQuickAdd: (keys: string | null): Promise<unknown> => ipcRenderer.invoke('set-quick-add', keys),
  showApp: (): Promise<void> => ipcRenderer.invoke('show-app'),
  quit: (): Promise<void> => ipcRenderer.invoke('quit'),
  /** The quick-add window: out of the way (hidden, ready for the next time). */
  closeQuickAdd: (): Promise<void> => ipcRenderer.invoke('close-quick-add'),
  /** The quick-add window was opened again. */
  onQuickAddOpen: (cb: () => void) => {
    ipcRenderer.on('quick-add-open', () => cb());
  },
  /** The quick-add window saved a task (it tells the main window, which syncs). */
  quickAdded: (): Promise<void> => ipcRenderer.invoke('quick-added'),
  onQuickAdded: (cb: () => void) => {
    ipcRenderer.on('quick-added', () => cb());
  },
  /** The daily backups' folder (src/backups.ts): the Android app's BackupFolder plugin calls. */
  backupFolder: Object.fromEntries(
    [
      'folder',
      'choose',
      'forget',
      'create',
      'write',
      'progress',
      'close',
      'abort',
      'openLatest',
      'read',
      'closeRead',
    ].map((name) => [name, (o?: unknown) => ipcRenderer.invoke(`backup-${name}`, o)]),
  ),
  /** A daily backup failed: a desktop notification. */
  backupFailed: (): Promise<void> => ipcRenderer.invoke('backup-failed'),
  /** The main window's state (src/window-state.ts), null in the quick-add window. */
  windowState: (): Promise<unknown> => ipcRenderer.invoke('window-state'),
  /** Its changes, and the CPU used while it was out of sight. Returns how to stop listening. */
  onWindowState: (cb: (message: unknown) => void) => {
    const listener = (_event: unknown, message: unknown) => cb(message);
    ipcRenderer.on('window-state', listener);
    return () => void ipcRenderer.off('window-state', listener);
  },
  /** The account logged out: the copies made before updates are deleted. */
  loggedOut: (): Promise<void> => ipcRenderer.invoke('logged-out'),
});
