import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} from 'electron';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  commandLine,
  isHexColor,
  isShortcut,
  moveShortcut,
  portalVersion,
  quickAddKeys,
  QUICK_ADD_ARG,
  readPrefs,
  savePrefs,
  setAutostart,
  SHORTCUT,
  shortcutKind,
  startFlags,
  updatePrefs,
  writePrefs,
  windowBackground,
  type Env,
  type ShortcutKind,
} from './background';
import {
  BackupFolder,
  bundledDbVersion,
  copyBeforeUpdate,
  dropBeforeUpdate,
  dropPlainCopies,
  defaultFolder,
  displayPath,
} from './backups';
import { fetchCalendar } from './calendar';
import { findLink, isAppUrl, isWebUrl } from './links';
import { listenForLogin, type LoginListener } from './loopback';
import { APP_ID, APP_ORIGIN, DATA_DIR, HOST, LINK_SCHEME, SCHEME } from './origin';
import { contentSecurityPolicy, resolveAsset, serveFile } from './serve';
import { startUpdates, updatesEnabled } from './updates';
import { open, seal } from './vault';
import { hasOverlay, overlayColors, titleBarOptions } from './titlebar';
import { stateOf, watchWindow } from './window-state';

/**
 * The desktop app (docs/architecture.md, "The desktop app"): one window with the web app's build,
 * bundled like in the Android app and the extension, at the fixed origin app://local. Logging in
 * goes through the system browser and comes back to 127.0.0.1 (loopback.ts). It keeps running
 * when the window is closed (the tray, the quick-add shortcut, the start at login:
 * src/background.ts), and a small window adds a task to the Inbox from anywhere (/quick-add).
 */

/** The web build (scripts/build.ts copies it next to this file). */
const WEB = join(__dirname, 'web');

/**
 * V8's code cache for the bundle's scripts from their first run, not their second (Chromium's
 * default waits to see a script twice): every update renames the files, so the start after one
 * compiles them all, and the next start already gets them compiled (nVNkpaYA). Needs the
 * scheme's `codeCache` privilege (below); e2e/desktop.spec.ts checks the cache gets written.
 */
const V8_CACHE = 'bypassHeatCheck';

// Tests start every run with a fresh folder; the app itself always uses DATA_DIR.
app.setPath(
  'userData',
  process.env.ENSYDO_DESKTOP_USER_DATA ?? join(app.getPath('appData'), DATA_DIR),
);

// The Wayland app_id and the ID the portals know the app by: the installed .desktop file's.
if (process.platform === 'linux') {
  app.setDesktopName(`${APP_ID}.desktop`);
  // globalShortcut through the XDG GlobalShortcuts portal (Wayland has no global key grabs), and
  // a title bar of the window's own where the compositor draws none (GNOME; KDE draws its own).
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal,WaylandWindowDecorations');
}
// Windows goes by the Start menu entry's AppUserModelID (the installer's appId, scripts/windows.ts)
// for notifications and the taskbar.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      allowServiceWorkers: true,
      stream: true,
      codeCache: true,
    },
  },
]);

/** The main window keeps only the system's window buttons, over the page (src/titlebar.ts) */
const overlay = hasOverlay(process.platform, app.commandLine.getSwitchValue('ozone-platform'));

/** The link the app was started with (a login redirect while it was closed). */
let launchLink = findLink(process.argv) ?? null;
const flags = startFlags(process.argv);
let window: BrowserWindow | null = null;
let quick: BrowserWindow | null = null;
let tray: Tray | null = null;
/** Closing a window only hides it, until the app really quits (the tray's Quit, Ctrl+Q). */
let quitting = false;

const env: Env = {
  platform: process.platform,
  env: process.env,
  execPath: process.execPath,
  // Unpackaged (`electron dist/main.cjs`): this file, which getAppPath's folder isn't.
  appPath: app.isPackaged ? null : __filename,
};
const prefsFile = () => join(app.getPath('userData'), 'desktop.json');
/** The quick-add shortcut: how it works here, its keys (null: turned off), whether it's taken. */
let shortcut: { kind: ShortcutKind; keys: string | null; registered: boolean } = {
  kind: 'command',
  keys: null,
  registered: false,
};
let shortcutReady: Promise<void> = Promise.resolve();
let updates: { outOfSight: () => void } | null = null;
/** The login in the system browser that the app waits for (loopback.ts): one at a time. */
let login: LoginListener | null = null;

// One app at a time: a second start (an ensydo:// link, the quick-add command, the launcher) goes to
// the running one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const link = findLink(argv);
    if (link) deliver(link);
    if (argv.includes(QUICK_ADD_ARG) && !link) openQuickAdd();
    else show();
  });
  // macOS hands links over as an event instead of arguments.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliver(url);
  });
  void app.whenReady().then(start);
  app.on('before-quit', () => (quitting = true));
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
}

function deliver(link: string) {
  if (window && !window.webContents.isLoading()) window.webContents.send('link', link);
  else launchLink = link;
}

function show() {
  if (!window) return createWindow(true);
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function start() {
  if (!backupBeforeUpdate()) return;
  // Windows and macOS learn the link scheme here; on Linux the .desktop file declares it
  // (com.ensydo.app.desktop), and a development build would point it at the bare Electron binary.
  if (app.isPackaged && process.platform !== 'linux') app.setAsDefaultProtocolClient(LINK_SCHEME);

  const index = readFileSync(join(WEB, 'index.html'), 'utf8');
  const csp = contentSecurityPolicy(inlineScriptHashes(index));
  const headers = { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' };
  protocol.handle(SCHEME, (request) => {
    const file = new URL(request.url).host === HOST ? resolveAsset(WEB, request.url) : null;
    if (!file) return new Response('Not found', { status: 404 });
    return serveFile(file, headers);
  });

  // Only what the app asks for: notifications (reminders), the clipboard and full screen.
  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) =>
    done(isAppUrl(contents.getURL()) && allowed.has(permission)),
  );

  ipcMain.handle('open-external', (event, url: unknown) => {
    if (!isAppUrl(event.senderFrame?.url) || typeof url !== 'string' || !isWebUrl(url)) return;
    return shell.openExternal(url);
  });
  ipcMain.handle('vault-seal', (event, plain: unknown) =>
    isAppUrl(event.senderFrame?.url) && typeof plain === 'string' ? seal(safeStorage, plain) : null,
  );
  ipcMain.handle('vault-open', (event, sealed: unknown) =>
    isAppUrl(event.senderFrame?.url) && typeof sealed === 'string'
      ? open(safeStorage, sealed)
      : { error: 'refused' },
  );
  // External calendars, fetched here instead of through the server (src/calendar.ts)
  ipcMain.handle('calendar-fetch', (event, url: unknown, cached: unknown) =>
    isAppUrl(event.senderFrame?.url)
      ? fetchCalendar(url, cached)
      : { error: 'invalid_url', upstreamStatus: null },
  );
  ipcMain.handle('desktop-info', async (event) => {
    if (!isAppUrl(event.senderFrame?.url)) return null;
    await shortcutReady;
    return desktopInfo();
  });
  // Settings › Desktop app: other keys for quick add, or none (off). Taken at once and saved.
  ipcMain.handle('set-quick-add', async (event, keys: unknown) => {
    if (!isAppUrl(event.senderFrame?.url) || (keys !== null && !isShortcut(keys))) return null;
    await shortcutReady;
    // The command works without a shortcut, and the portal's keys are the desktop's to change.
    if (
      shortcut.kind === 'command' ||
      (shortcut.kind === 'portal' && keys !== null && keys !== SHORTCUT)
    )
      return null;
    const moved = moveShortcut(shortcuts, shortcut, keys);
    shortcut = { kind: shortcut.kind, keys: moved.keys, registered: moved.registered };
    updatePrefs(prefsFile(), {
      quickAddOff: moved.keys === null,
      quickAddKeys: moved.keys ?? readPrefs(prefsFile()).quickAddKeys,
    });
    return { ...desktopInfo(), taken: moved.taken };
  });
  ipcMain.handle('set-autostart', async (event, on: unknown) => {
    if (!isAppUrl(event.senderFrame?.url) || typeof on !== 'boolean') return false;
    return autostart(on);
  });
  ipcMain.handle('show-app', (event) => {
    if (isAppUrl(event.senderFrame?.url)) show();
  });
  ipcMain.handle('quit', (event) => {
    if (isAppUrl(event.senderFrame?.url)) app.quit();
  });
  ipcMain.handle('close-quick-add', (event) => {
    if (isAppUrl(event.senderFrame?.url)) quick?.hide();
  });
  // The quick-add window saved a task: the main window syncs it (it sees it in the database).
  ipcMain.handle('quick-added', (event) => {
    if (isAppUrl(event.senderFrame?.url)) window?.webContents.send('quick-added');
  });
  // A login in the system browser comes back to 127.0.0.1 at this port (loopback.ts), to the
  // window like a link, once a request carries this login's state. A new login replaces one
  // still waiting.
  ipcMain.handle('login-port', async (event, state: unknown) => {
    if (!isAppUrl(event.senderFrame?.url) || typeof state !== 'string' || !state) return null;
    login?.close();
    login = await listenForLogin(state, (url) => {
      login = null;
      deliver(url);
      show();
    });
    return login.port;
  });
  // The account logged out (the web app's native.loggedOut): the copies before updates hold its
  // data, so they go too.
  ipcMain.handle('logged-out', (event) => {
    if (isAppUrl(event.senderFrame?.url)) dropBeforeUpdate(app.getPath('userData'));
  });
  // The main window's state, for the page's telemetry (window-state.ts); changes come as
  // 'window-state' messages. Null for the quick-add window.
  ipcMain.handle('window-state', (event) =>
    isAppUrl(event.senderFrame?.url) && window && event.sender === window.webContents
      ? stateOf(window)
      : null,
  );
  // The page's colour under the window buttons (src/titlebar.ts): they take it on, and the next
  // start begins with it.
  ipcMain.on('titlebar-color', (event, color: unknown) => {
    if (!isAppUrl(event.senderFrame?.url) || !window || event.sender !== window.webContents) return;
    if (!overlay || !isHexColor(color)) return;
    window.setTitleBarOverlay(overlayColors(color));
    updatePrefs(prefsFile(), { titlebar: color });
  });
  ipcMain.handle('take-launch-link', (event) => {
    if (!isAppUrl(event.senderFrame?.url)) return null;
    const link = launchLink;
    launchLink = null;
    return link;
  });

  registerBackups();

  // Started at login or after an update: in the background; from the quick-add command: only that
  // window.
  const { hiddenOnce, ...prefs } = readPrefs(prefsFile());
  // Not saved (a full disk): the next start stays in the background too, but this one opens.
  if (hiddenOnce) savePrefs(prefsFile(), prefs);
  createWindow(!flags.hidden && !flags.quickAdd && !hiddenOnce);
  if (flags.quickAdd) openQuickAdd();
  createTray();
  shortcutReady = registerShortcut();
  // Not decided yet: on, so the shortcut works after the next login too (Settings turns it off).
  if (readPrefs(prefsFile()).autostart === undefined) void autostart(true);
  void checkForUpdates();
}

/** Windows: updates from the URL built in, if any (src/updates.ts). */
async function checkForUpdates() {
  if (!updatesEnabled(process.platform, app.isPackaged, process.resourcesPath)) return;
  const { autoUpdater } = await import('electron-updater');
  updates = startUpdates(autoUpdater, {
    inSight: () => Boolean(window?.isVisible() || quick?.isVisible()),
    beforeInstall: () => writePrefs(prefsFile(), { ...readPrefs(prefsFile()), hiddenOnce: true }),
    log: (message) => console.log(`updates: ${message}`),
  });
}

/**
 * The copy of the data before an update that changes the database format (src/backups.ts), made
 * before any window opens the database. If it fails the user decides: quit (the default, the data
 * stays as it is for the old version) or go on without it. False: quitting.
 */
function backupBeforeUpdate(): boolean {
  const current = bundledDbVersion(WEB);
  if (current === null) return true;
  const prefs = readPrefs(prefsFile());
  // Copies of a database from before encryption at rest hold its records in plain text.
  // Before this start's copy, so an update from such a version keeps its own until
  // the next start.
  try {
    dropPlainCopies(app.getPath('userData'));
  } catch (err) {
    console.warn('deleting old copies before updates failed', err);
  }
  try {
    copyBeforeUpdate(app.getPath('userData'), prefs.dbVersion, current);
  } catch (err) {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      buttons: [t('Quit', 'Beenden'), t('Continue without', 'Ohne fortfahren')],
      defaultId: 0,
      cancelId: 0,
      message: t(
        'Couldn’t back up your data before this update',
        'Deine Daten konnten vor diesem Update nicht gesichert werden',
      ),
      detail: `${String(err)}\n\n${t(
        'The update changes how your data is stored. Free some disk space and start the app again, or continue without the backup.',
        'Das Update ändert, wie deine Daten gespeichert werden. Mach etwas Platz auf der Festplatte und starte die App neu, oder fahre ohne die Sicherung fort.',
      )}`,
    });
    if (choice === 0) {
      app.quit();
      return false;
    }
  }
  // Not saved (a full disk, a folder that can't be written): the copy is made again next time,
  // and the window still opens.
  updatePrefs(prefsFile(), { dbVersion: current });
  return true;
}

const backups = new BackupFolder(join(app.getPath('userData'), 'backups-made.json'));

/** The daily backups' folder: the one picked, else the default; null when they're turned off. */
function backupDir(): string | null {
  const dir = readPrefs(prefsFile()).backupDir;
  if (dir === null) return null;
  return dir ?? process.env.ENSYDO_DESKTOP_BACKUPS ?? defaultFolder(app.getPath('documents'));
}

const describeDir = (dir: string | null) => (dir ? { uri: dir, name: displayPath(dir) } : {});

/**
 * The web app's backup folder calls (backup.ts' FolderPlugin, the Android app's BackupFolderPlugin
 * there), for the app's own pages only.
 */
function registerBackups() {
  const prefs = (change: { backupDir?: string | null }) =>
    writePrefs(prefsFile(), { ...readPrefs(prefsFile()), ...change });
  const handle = <A extends unknown[], R>(name: string, run: (...args: A) => Promise<R> | R) =>
    ipcMain.handle(`backup-${name}`, (event, ...args: unknown[]) => {
      if (!isAppUrl(event.senderFrame?.url)) throw new Error('refused');
      return run(...(args as A));
    });
  const str = (v: unknown) => {
    if (typeof v !== 'string') throw new Error('Bad argument');
    return v;
  };

  handle('folder', () => describeDir(backupDir()));
  handle('choose', async () => {
    const start = backupDir() ?? defaultFolder(app.getPath('documents'));
    // Opens in the folder used so far (made first, so the chooser can show it).
    await mkdir(start, { recursive: true }).catch(() => undefined);
    const parent = BrowserWindow.getFocusedWindow() ?? window;
    const options: Electron.OpenDialogOptions = {
      title: t('Folder for backups', 'Ordner für Sicherungen'),
      defaultPath: start,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    const picked = res.canceled ? undefined : res.filePaths[0];
    if (picked) prefs({ backupDir: picked });
    return describeDir(backupDir());
  });
  handle('forget', () => prefs({ backupDir: null }));
  handle('create', (o: { name?: unknown; owner?: unknown }) => {
    const dir = backupDir();
    if (!dir) throw new Error('No backup folder');
    return backups.create(dir, str(o?.name), str(o?.owner));
  });
  handle('write', (o: { handle?: unknown; data?: unknown }) =>
    backups.write(str(o?.handle), str(o?.data)),
  );
  handle('progress', () => undefined);
  handle('close', (o: { handle?: unknown }) => backups.close(str(o?.handle)));
  handle('abort', (o: { handle?: unknown }) => backups.abort(str(o?.handle)));
  handle('openLatest', async () => {
    const dir = backupDir();
    const h = dir ? await backups.openLatest(dir) : null;
    return h ? { handle: h } : {};
  });
  handle('read', async (o: { handle?: unknown; length?: unknown }) => ({
    data: await backups.read(str(o?.handle), typeof o?.length === 'number' ? o.length : 0),
  }));
  handle('closeRead', (o: { handle?: unknown }) => backups.closeRead(str(o?.handle)));
  // A daily backup failed (Settings shows its own failures): said where it's seen, once a day
  // (the app tries again every hour).
  let notified = 0;
  handle('failed', () => {
    if (!Notification.isSupported() || Date.now() - notified < 24 * 60 * 60 * 1000) return;
    notified = Date.now();
    const n = new Notification({
      title: t('Backup failed', 'Sicherung fehlgeschlagen'),
      body: t(
        'Today’s backup couldn’t be made. Open Settings › Backup & export to try again.',
        'Die heutige Sicherung konnte nicht erstellt werden. Unter Einstellungen › Sicherung & Export kannst du es noch einmal versuchen.',
      ),
    });
    n.on('click', show);
    n.show();
  });
}

const german = () => app.getLocale().startsWith('de');
const t = (en: string, de: string) => (german() ? de : en);

async function autostart(on: boolean): Promise<boolean> {
  const done = await setAutostart(
    env,
    on,
    (openAtLogin) => app.setLoginItemSettings({ openAtLogin, args: ['--hidden'] }),
    t('Opens the quick-add window from anywhere', 'Öffnet „Schnell hinzufügen“ von überall'),
  );
  if (done) writePrefs(prefsFile(), { ...readPrefs(prefsFile()), autostart: on });
  return done;
}

/**
 * The quick-add shortcut: Windows' globalShortcut; on Linux the same call goes through the
 * GlobalShortcuts portal (the switch above), if the desktop has it, and the desktop asks the user
 * to confirm or pick another key. Without it Settings shows the command to bind instead.
 */
async function registerShortcut() {
  const kind =
    // Tests, on a desktop without the portal: Windows' way, with a stand-in for globalShortcut.
    process.env.ENSYDO_DESKTOP_SHORTCUT === 'global'
      ? 'global'
      : shortcutKind(
          process.platform,
          await portalVersion(env, 'org.freedesktop.portal.GlobalShortcuts'),
        );
  const keys = kind === 'command' ? null : quickAddKeys(readPrefs(prefsFile()));
  // Taken, or the portal refused: Settings says so, and the command still works.
  const { registered } = moveShortcut(shortcuts, { keys: null, registered: false }, keys);
  shortcut = { kind, keys, registered };
}

/** Electron's globalShortcut, every key opening quick add. */
const shortcuts = {
  register: (keys: string) => globalShortcut.register(keys, openQuickAdd),
  unregister: (keys: string) => globalShortcut.unregister(keys),
};

/** The shortcut, the start at login and the like, for Settings (apps/web native/desktop.ts). */
function desktopInfo() {
  const prefs = readPrefs(prefsFile());
  return {
    shortcut: shortcut.kind,
    registered: shortcut.registered,
    // What's in use, even if saving it failed; the saved keys while it's off.
    on: shortcut.kind === 'command' ? !prefs.quickAddOff : shortcut.keys !== null,
    accelerator: shortcut.keys ?? quickAddKeys({ ...prefs, quickAddOff: false })!,
    defaultAccelerator: SHORTCUT,
    command: commandLine(env, [QUICK_ADD_ARG]),
    autostart: prefs.autostart !== false,
    platform: process.platform,
  };
}

/** The app's mark without its tile (the tile leaves it tiny at tray size), from the web build. */
const icon = () =>
  nativeImage
    .createFromPath(join(WEB, 'icons/mark-64.png'))
    .resize({ width: process.platform === 'win32' ? 16 : 32 });

/**
 * Windows' notification area, KDE's StatusNotifierItem. GNOME shows none without the
 * AppIndicator extension, so nothing may depend on it: the launcher (single instance) and the
 * shortcut reach the app there.
 */
function createTray() {
  // No display (the tests, off screen): GTK would abort the app.
  if (process.platform === 'linux' && !process.env.WAYLAND_DISPLAY && !process.env.DISPLAY) return;
  try {
    tray = new Tray(icon());
  } catch {
    return;
  }
  tray.setToolTip('Ensydo');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t('New task', 'Neue Aufgabe'), click: openQuickAdd },
      { label: t('Open Ensydo', 'Ensydo öffnen'), click: show },
      { type: 'separator' },
      { label: t('Quit', 'Beenden'), click: () => app.quit() },
    ]),
  );
  tray.on('click', show);
}

/**
 * The quick-add window: small, frameless, on top, one title field (apps/web, /quick-add). It
 * stays loaded once opened, so it shows at once; closing it only hides it, and what was typed
 * stays until it's saved or Escape drops it.
 */
function openQuickAdd() {
  if (quick) {
    quick.webContents.send('quick-add-open');
    quick.show();
    quick.focus();
    return;
  }
  quick = new BrowserWindow({
    width: 560,
    height: 88,
    useContentSize: true,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: background(),
    title: t('New task', 'Neue Aufgabe'),
    icon: icon(),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
      v8CacheOptions: V8_CACHE,
    },
  });
  guard(quick);
  quick.once('ready-to-show', () => {
    quick?.show();
    quick?.focus();
  });
  // Clicked away: out of the way, the draft kept.
  quick.on('blur', () => quick?.hide());
  quick.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    quick?.hide();
  });
  quick.on('hide', () => updates?.outOfSight());
  // Named "New task" (above), not after the page's title.
  quick.on('page-title-updated', (event) => event.preventDefault());
  quick.on('closed', () => (quick = null));
  void quick.loadURL(`${APP_ORIGIN}/quick-add`);
}

/** sha256 sources of index.html's inline scripts (the theme, SvelteKit's start), as in static.ts. */
function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`,
  );
}

/** Links to the web open in the system browser; a window only ever shows the app. */
/** The windows' colour before the page paints (background.ts windowBackground). */
const background = () =>
  windowBackground(readPrefs(prefsFile()).background, nativeTheme.shouldUseDarkColors);

function guard(win: BrowserWindow) {
  const contents = win.webContents;
  // The window keeps the page's colour (theme-color follows the app's theme, theme.ts), so what
  // shows before the page repaints matches it; kept for the next start.
  contents.on('did-change-theme-color', (_event, color) => {
    if (!isHexColor(color)) return;
    win.setBackgroundColor(color);
    updatePrefs(prefsFile(), { background: color });
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (isWebUrl(url)) void shell.openExternal(url);
  });
}

function createWindow(visible = true) {
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 360,
    minHeight: 480,
    show: false,
    backgroundColor: background(),
    autoHideMenuBar: true,
    title: 'Ensydo',
    // The system's title bar hidden, its buttons over the page's top right (src/titlebar.ts)
    ...titleBarOptions(overlay, readPrefs(prefsFile()).titlebar, nativeTheme.shouldUseDarkColors),
    // Started in the background (at login, after an update): hidden to the page too, so it draws
    // nothing until shown. Chromium's default paints a window created hidden and tells the page
    // it's visible: it animated at ~1 fps all day and showed activity news on a card nobody saw
    // instead of a notification (uATG0TKz). Without the paint 'ready-to-show' never comes:
    // show() shows it, as it does a window closed to the tray.
    paintWhenInitiallyHidden: visible,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
      v8CacheOptions: V8_CACHE,
    },
  });
  guard(window);
  // The window keeps the app's name in the taskbar and the window switcher, not the web tab's
  // "Ensydo - <view>" (Akd5Hdly).
  window.on('page-title-updated', (event) => event.preventDefault());
  if (visible) window.once('ready-to-show', () => window?.show());
  // Closed: hidden, the app keeps running (reminders, sync, the shortcut) until it quits.
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window?.hide();
  });
  window.on('hide', () => updates?.outOfSight());
  const watched = window;
  watchWindow(
    watched,
    (message) => {
      if (!watched.isDestroyed()) watched.webContents.send('window-state', message);
    },
    () => app.getAppMetrics(),
  );
  window.on('closed', () => {
    window = null;
    updates?.outOfSight();
  });
  void window.loadURL(`${APP_ORIGIN}/`);
}
