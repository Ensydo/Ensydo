import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appEnv,
  args,
  getStarted,
  launch,
  launchBare,
  openSettings,
  startAgain,
  TASK,
  windows,
} from './helpers';

let dir: string;
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ensydo-desktop-'));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('starts at its fixed origin, gets started without an account, keeps the tasks across a restart', async () => {
  let app = await launch(dir);
  let page = await app.firstWindow();
  // The data belongs to this origin: it must never change (docs/decisions.md, "Desktop app").
  expect(await page.evaluate(() => location.origin)).toBe('app://local');
  expect(await page.evaluate(() => isSecureContext && !!crypto.subtle)).toBe(true);
  // The desktop app is a bundled app (platform.ts): a start screen, no service worker.
  await expect(page.getByTestId('start-screen')).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations())).toHaveLength(0);

  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  // The headless window is phone-sized (the + at the bottom), a real one has the desktop layout.
  const add = page.getByTestId('fab-add').or(page.getByTestId('add-row'));
  await add.or(page.getByTestId('empty-new-task')).first().click();
  const card = page.getByTestId('new-task-card');
  await expect(card).toBeVisible();
  await card.getByLabel('Title').fill('Kept on the desktop');
  await card.getByLabel('Title').press('Enter');
  await expect(page.locator(TASK).filter({ hasText: 'Kept on the desktop' })).toBeVisible();
  await expect(page.locator('html[data-saving]')).toHaveCount(0);
  await app.close();

  app = await launch(dir);
  page = await app.firstWindow();
  await expect(page.locator(TASK).filter({ hasText: 'Kept on the desktop' })).toBeVisible();
  // In the folder the test gave it (the app's own is DATA_DIR, src/origin.ts).
  expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(dir);
  await app.close();
});

test('serves the app with a Content-Security-Policy and keeps the window on it', async () => {
  const app = await launch(dir);
  const page = await app.firstWindow();
  await expect(page.getByTestId('start-screen')).toBeVisible();
  const res = await page.evaluate(async () => {
    const r = await fetch('/settings');
    return { csp: r.headers.get('content-security-policy'), html: (await r.text()).slice(0, 15) };
  });
  expect(res.csp).toContain("script-src 'self'");
  expect(res.html.toLowerCase()).toContain('<!doctype html');
  // The preload's bridge and nothing of Node.
  expect(
    await page.evaluate(() => typeof (window as { ensydoDesktop?: unknown }).ensydoDesktop),
  ).toBe('object');
  expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe(
    'undefined',
  );
  // Leaving for another site doesn't happen in the window.
  await page.evaluate(() => (location.href = 'https://example.com/'));
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => location.origin)).toBe('app://local');
  await app.close();
});

test('encrypts and opens a big file in the web app’s worker, which its policy allows (ErCyAbIj)', async () => {
  const app = await launch(dir);
  const page = await getStarted(app);
  const add = page.getByTestId('fab-add').or(page.getByTestId('add-row'));
  await add.or(page.getByTestId('empty-new-task')).first().click();
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Survey');
  await card.getByLabel('Title').press('Enter');
  await page.keyboard.press('Escape');
  await page.locator(TASK).filter({ hasText: 'Survey' }).getByTestId('task-title').click();
  // Text, so its page card shows that it was opened again.
  const words = `Measured twice. ${randomBytes(200 * 1024).toString('hex')}`;
  const worker = page.waitForEvent('worker', (w) => /\/files\.worker[.-]/.test(w.url()));
  await page
    .getByTestId('attach-input')
    .first()
    .setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from(words) });
  expect((await worker).url()).toContain('app://local/');
  await expect(page.getByTestId('attachment')).toContainText('Measured twice.');
  await app.close();
});

test('compiles the bundle once: the first start already writes the code cache (nVNkpaYA)', async () => {
  // Every update renames the files, so without it the first two starts after one compile all of
  // the app's scripts (Chromium's default caches a script on its second run).
  const cache = join(dir, 'Code Cache', 'js');
  const bytes = () =>
    existsSync(cache)
      ? readdirSync(cache, { recursive: true, encoding: 'utf8' })
          .map((f) => statSync(join(cache, f)))
          .reduce((sum, s) => sum + (s.isFile() ? s.size : 0), 0)
      : 0;
  const app = await launch(dir);
  await expect((await app.firstWindow()).getByTestId('start-screen')).toBeVisible();
  await app.close();
  // Written by the time it quit. The start's scripts compiled are megabytes; the heat check alone
  // writes a few kB of marks.
  expect(bytes()).toBeGreaterThan(1_000_000);
});

/**
 * A server that only knows the end of the app's login: trading the code for a token (and says
 * 503 to everything else, like a server that's down, so the app doesn't sign out again).
 */
async function loginServer() {
  const traded: { verifier: string; origin?: string }[] = [];
  const server: Server = createServer((req, res) => {
    res.setHeader('access-control-allow-origin', 'app://local');
    res.setHeader('access-control-allow-headers', 'authorization, content-type');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method === 'POST' && req.url === '/api/auth/app-token') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const { verifier } = JSON.parse(body) as { verifier: string };
        traded.push({ verifier, origin: req.headers.origin });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ token: 'desktop-token' }));
      });
      return;
    }
    res.writeHead(503).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, traded, close: () => server.close() };
}

/** A way to log in (LoginScreen's ways): its own button, or behind More ways to log in. */
async function way(page: Page, testid: string) {
  const button = page.getByTestId(testid);
  const more = page.getByTestId('more-ways-open');
  await expect(button.or(more).first()).toBeVisible();
  if (!(await button.isVisible())) await more.click();
  await button.click();
}

test('signs in through the system browser, which comes back to the app on 127.0.0.1', async () => {
  const server = await loginServer();
  const app = await launch(dir);
  const page = await app.firstWindow();
  // The system browser: what the app asks to open is noted instead.
  type Noted = { opened?: string[] };
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (shell as Noted).opened = opened;
    shell.openExternal = async (url: string) => void opened.push(url);
  });
  const openedUrls = () => app.evaluate(({ shell }) => (shell as Noted).opened ?? []);
  await page.getByTestId('start-login').click();
  // Another server and the browser login: their own buttons, or behind More ways to log in.
  await way(page, 'other-server');
  await page.locator('#server').fill(server.url);
  await way(page, 'browser-login');
  await expect.poll(openedUrls).toHaveLength(1);
  const [opened] = await openedUrls();
  const url = new URL(opened!);
  expect(`${url.origin}${url.pathname}`).toBe(`${server.url}/app-signin`);
  const hash = new URLSearchParams(url.hash.slice(1));
  // The browser sends it back to the port the app listens on (the server's desktopCallback).
  expect(hash.get('t')).toBe('desktop');
  const port = Number(hash.get('p'));
  expect(port).toBeGreaterThan(1023);

  // An ensydo:// link, which any program can claim, no longer signs in: the
  // code there could be anyone's.
  await startAgain(dir, [`ensydo://auth?code=other&state=${hash.get('s')}`]);
  await page.waitForTimeout(1000);
  expect(server.traded).toHaveLength(0);

  // The browser's redirect: the app answers it and signs in.
  const back = await fetch(`http://127.0.0.1:${port}/auth?code=one-time&state=${hash.get('s')}`);
  expect(await back.text()).toContain('Signed in');
  await expect.poll(() => server.traded.length).toBe(1);
  const { verifier, origin } = server.traded[0]!;
  // Only the app that started the login could trade the code: it knows the secret behind it.
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(hash.get('c'));
  expect(origin).toBe('app://local');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('ensydo:token')))
    .toBe('desktop-token');
  await app.close();
  server.close();
});

test('adds a task to the Inbox from the quick-add window, read by the quick-add parser', async () => {
  const app = await launch(dir);
  const page = await getStarted(app);

  // The command Settings shows, for a key bound in the desktop's settings, reaches the running app.
  const { command } = await page.evaluate(() =>
    (
      window as unknown as { ensydoDesktop: { info(): Promise<{ command: string }> } }
    ).ensydoDesktop.info(),
  );
  const opened = app.waitForEvent('window', (w) => w.url().endsWith('/quick-add'));
  // Plus this box's switches (no display, no sandbox): Chromium reads them after the app too.
  const switches = args([]).slice(0, -1).join(' ');
  const bound = spawn('sh', ['-c', `${command} ${switches}`], {
    env: appEnv(dir),
    stdio: 'ignore',
  });
  expect(await new Promise((done) => bound.on('exit', done))).toBe(0);
  const quick = await opened;
  const field = quick.getByTestId('desktop-quick-add-field');
  await expect(field).toBeFocused();
  await field.fill('Call Anna tomorrow #phone !high');
  await field.press('Enter');

  // Saved straight into the database the main window shows, as the add bar would make it.
  const task = page.locator(TASK).filter({ hasText: 'Call Anna' });
  await expect(task).toBeVisible();
  // Rows show tags as an icon named by them (row-meta.spec), not as text.
  await expect(task.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: phone');
  await expect(task).not.toContainText('#phone');
  await expect(task).not.toContainText('tomorrow');
  // Out of the way, and the field empty for the next one.
  await expect
    .poll(async () => (await windows(app)).find((w) => w.url.endsWith('/quick-add'))?.visible)
    .toBe(false);
  await expect(field).toHaveValue('');

  // Escape drops a draft: nothing saved.
  await startAgain(dir, ['--quick-add']);
  await expect
    .poll(async () => (await windows(app)).find((w) => w.url.endsWith('/quick-add'))?.visible)
    .toBe(true);
  await expect(field).toBeFocused();
  await field.fill('Never mind');
  await field.press('Escape');
  await expect
    .poll(async () => (await windows(app)).find((w) => w.url.endsWith('/quick-add'))?.visible)
    .toBe(false);
  await page.waitForTimeout(500);
  await expect(page.locator(TASK)).toHaveCount(1);

  // The main window closed to the tray draws no frames meanwhile (as the Flatpak test's headless
  // compositor): shown again, it has the task.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().endsWith('/quick-add'))!
      .close(),
  );
  await expect
    .poll(async () => (await windows(app)).find((w) => w.url === 'app://local/')?.visible)
    .toBe(false);
  await startAgain(dir, ['--quick-add']);
  await expect(field).toBeFocused();
  await field.fill('Buy stamps #post');
  await field.press('Enter');
  await expect(field).toHaveValue('');
  await startAgain(dir, []);
  const later = page.locator(TASK).filter({ hasText: 'Buy stamps' });
  await expect(later).toBeVisible();
  await expect(later.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: post');
  await app.close();
});

test('keeps running when the window is closed, comes back from the launcher, starts at login', async () => {
  const app = await launch(dir);
  const page = await getStarted(app);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  // Hidden, not gone: reminders and sync go on.
  await expect.poll(() => windows(app)).toEqual([{ url: 'app://local/', visible: false }]);
  await startAgain(dir, []);
  await expect.poll(() => windows(app)).toEqual([{ url: 'app://local/', visible: true }]);

  // Without the GlobalShortcuts portal (this box, GNOME before 48): the command to bind.
  const info = await page.evaluate(() =>
    (
      window as unknown as { ensydoDesktop: { info(): Promise<Record<string, unknown>> } }
    ).ensydoDesktop.info(),
  );
  expect(info).toMatchObject({ shortcut: 'command', autostart: true, accelerator: 'Alt+Shift+A' });
  expect(info.command).toMatch(/ --quick-add$/);
  // The first start turned the start at login on: outside a Flatpak, an XDG autostart entry.
  const entry = join(dir, 'xdg/autostart/com.ensydo.app.desktop');
  await expect.poll(() => existsSync(entry)).toBe(true);
  expect(readFileSync(entry, 'utf8')).toMatch(/^Exec=.* --hidden$/m);

  // Settings › Desktop app says so (no keys to change or turn off here), and turns it off.
  await openSettings(page, 'Desktop app');
  const quickAdd = page.getByTestId('desktop-quick-add');
  await expect(quickAdd.getByTestId('settings-desktop-command')).toHaveText(info.command as string);
  await expect(quickAdd.getByRole('switch')).toHaveCount(0);
  await page
    .getByTestId('desktop-background')
    .getByRole('switch', { name: 'Start at login' })
    .click();
  await expect.poll(() => existsSync(entry)).toBe(false);
  await app.close();
});

test('Settings › Desktop app changes the quick-add keys right away, keeps taken ones out, turns them off, and the "?" overview lists them (xBNvsl1f)', async () => {
  // Windows' way (the app records the keys), on a desktop that has no global keys to grab.
  const env = { ENSYDO_DESKTOP_SHORTCUT: 'global' };
  /** globalShortcut's stand-in: another app has Ctrl+Alt+T, other keys go through. */
  const standIn = (app: ElectronApplication) =>
    app.evaluate(({ globalShortcut }) => {
      const held = new Set<string>();
      Object.assign(globalThis, { heldKeys: held });
      globalShortcut.register = (keys: string) => {
        if (keys === 'Ctrl+Alt+T') return false;
        held.add(keys);
        return true;
      };
      globalShortcut.unregister = (keys: string) => void held.delete(keys);
    });
  const held = (app: ElectronApplication) =>
    app.evaluate(() => [...(globalThis as unknown as { heldKeys: Set<string> }).heldKeys]);
  const saved = () => JSON.parse(readFileSync(join(dir, 'desktop.json'), 'utf8')) as object;

  let app = await launch(dir, [], env);
  let page = await getStarted(app);
  await standIn(app);
  await openSettings(page, 'Desktop app');
  let quickAdd = page.getByTestId('desktop-quick-add');
  const keys = quickAdd.getByTestId('desktop-quick-add-keys').locator('kbd');
  const change = quickAdd.getByTestId('desktop-quick-add-change');
  await expect(keys).toHaveText(['Alt', 'Shift', 'A']);

  // Keys another app has: refused, the old ones stay.
  await change.click();
  await page.keyboard.press('Control+Alt+KeyT');
  await expect(quickAdd.getByText('Another app uses these keys')).toBeVisible();
  await expect(keys).toHaveText(['Alt', 'Shift', 'A']);

  // Free ones: taken at once and saved.
  await change.click();
  await page.keyboard.press('Control+Alt+KeyK');
  await expect(keys).toHaveText(['Ctrl', 'Alt', 'K']);
  await expect(quickAdd.getByText('Another app uses these keys')).toHaveCount(0);
  await expect.poll(() => held(app)).toEqual(['Ctrl+Alt+K']);
  expect(saved()).toMatchObject({ quickAddKeys: 'Ctrl+Alt+K', quickAddOff: false });

  // Escape while recording only stops recording: Settings stay open, the keys as they were.
  await change.click();
  await page.keyboard.press('Escape');
  await expect(change).toHaveText('Change');
  await expect(keys).toHaveText(['Ctrl', 'Alt', 'K']);

  // The keyboard overview lists them.
  await page.keyboard.press('Escape');
  await expect(quickAdd).toBeHidden();
  await page.keyboard.press('?');
  const overview = page.getByTestId('shortcuts');
  await expect(overview.getByText('From any app')).toBeVisible();
  await expect(
    overview.getByRole('listitem').filter({ hasText: 'Quick add' }).locator('kbd'),
  ).toHaveText(['Ctrl', 'Alt', 'K']);
  await page.keyboard.press('Escape');

  // Off: the keys are let go, and it stays off after a restart, with the keys kept for later.
  await openSettings(page, 'Desktop app');
  await quickAdd.getByRole('switch', { name: 'Quick add shortcut' }).click();
  await expect(keys).toHaveCount(0);
  await expect.poll(() => held(app)).toEqual([]);
  expect(saved()).toMatchObject({ quickAddKeys: 'Ctrl+Alt+K', quickAddOff: true });
  await app.close();

  app = await launch(dir, [], env);
  page = await app.firstWindow();
  await standIn(app);
  await openSettings(page, 'Desktop app');
  quickAdd = page.getByTestId('desktop-quick-add');
  const toggle = quickAdd.getByRole('switch', { name: 'Quick add shortcut' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(quickAdd.getByTestId('desktop-quick-add-keys').locator('kbd')).toHaveText([
    'Ctrl',
    'Alt',
    'K',
  ]);
  await expect.poll(() => held(app)).toEqual(['Ctrl+Alt+K']);
  await app.close();
});

test('a window started in the background (at login, after an update) draws nothing until it’s shown (uATG0TKz)', async () => {
  const app = await launch(dir);
  const page = await getStarted(app);
  const add = page.getByTestId('fab-add').or(page.getByTestId('add-row'));
  await add.or(page.getByTestId('empty-new-task')).first().click();
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Read while hidden');
  await card.getByLabel('Title').press('Enter');
  await expect(page.locator('html[data-saving]')).toHaveCount(0);
  await app.close();

  // Started at login: in the background. Without Playwright (it keeps pages visible).
  const bare = await launchBare(dir, ['--hidden']);
  // The app still starts and reads its data (reminders, sync), it just doesn't draw.
  const rows = `[...document.querySelectorAll(${JSON.stringify(TASK)})].map((r) => r.textContent)`;
  await expect
    .poll(() => bare.run<string[]>(rows), { timeout: 20_000 })
    .toContainEqual(expect.stringContaining('Read while hidden'));
  // Out of sight is hidden to the page: no frames, so no motion, and activity news goes to a
  // system notification instead of a card nobody sees. It used to say visible and draw on.
  const frames = `new Promise((done) => {
    let frames = 0;
    const tick = () => {
      frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => done({ state: document.visibilityState, frames }), 1500);
  })`;
  expect(await bare.run(frames)).toEqual({ state: 'hidden', frames: 0 });

  // Shown from the launcher: it draws.
  await startAgain(dir, []);
  await expect
    .poll(() => bare.run<{ state: string; frames: number }>(frames))
    .toMatchObject({ state: 'visible', frames: expect.any(Number) });
  expect((await bare.run<{ frames: number }>(frames)).frames).toBeGreaterThan(5);
  await bare.quit();
});

test('the window takes the page’s colour, so a restored or resized window doesn’t flash white (aFmHElwN)', async () => {
  // Chromium shows the window's background wherever the page hasn't painted yet (just restored,
  // shown, grown): white by default, a flash in the dark theme. windows/test/flash.sh shows the
  // pixels in Wine; here: the colour follows the app's theme and is there from the next start.
  const background = (app: ElectronApplication) =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor());
  // The colour the page asks for (its theme-color, apps/web theme.ts), not a copy of the token.
  const themeColor = () =>
    page.evaluate(() =>
      document.querySelector('meta[name=theme-color]')!.getAttribute('content')!.toUpperCase(),
    );
  let app = await launch(dir);
  const page = await getStarted(app);
  await openSettings(page, 'Appearance');
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const dark = await themeColor();
  await expect.poll(() => background(app)).toBe(dark);
  await page.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  const light = await themeColor();
  expect(light).not.toBe(dark);
  await expect.poll(() => background(app)).toBe(light);
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(() => background(app)).toBe(dark);
  await app.close();

  // Dark from the first frame of the next start, before the page has loaded. launch() resolves
  // before the app has made its window, and an evaluate can run in the middle of
  // `new BrowserWindow` (the inspector interrupts running JS): no window yet, or one without its
  // colour yet (#000000), on slow machines (8NpxvUIR, GitHub's 2-CPU runners). So it waits for
  // the window and reads it once the task that made it is over: as made, before any page colour.
  app = await launch(dir);
  const made = await app.evaluate(
    ({ app: electron, BrowserWindow }) =>
      new Promise<string>((done) => {
        const read = () =>
          setImmediate(() => done(BrowserWindow.getAllWindows()[0]!.getBackgroundColor()));
        if (BrowserWindow.getAllWindows().length) read();
        else electron.once('browser-window-created', read);
      }),
  );
  expect(made).toBe(dark);
  await app.close();
});

test('Settings › Notifications works in the desktop app (no push here) and the test button shows a notification (fkoE4XMa)', async () => {
  const app = await launch(dir);
  const page = await getStarted(app);
  await openSettings(page, 'Notifications');
  // Not "This browser can't show reminders here": the app shows them from its window.
  const device = page.getByRole('switch', { name: 'Notifications on this device' });
  await expect(device).toBeVisible();
  await expect(page.getByText("This browser can't show reminders")).toHaveCount(0);
  if ((await device.getAttribute('aria-checked')) !== 'true') await device.click();
  await expect(device).toHaveAttribute('aria-checked', 'true');
  // What the page asks the system to show.
  await page.evaluate(() => {
    const shown: string[] = [];
    const Original = window.Notification;
    class Recording extends Original {
      constructor(title: string, options?: NotificationOptions) {
        super(title, options);
        shown.push(title);
      }
    }
    Object.assign(window, { Notification: Recording, shownNotifications: shown });
  });
  await page.getByTestId('notifications-test').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { shownNotifications: string[] }).shownNotifications,
      ),
    )
    .toEqual(['Test reminder']);
  await app.close();
});
