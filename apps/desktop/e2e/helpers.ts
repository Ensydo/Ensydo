import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The built desktop app (`pnpm build` first) in a fresh data folder per test. Without a display
 * (CI, a dev box) Chromium draws off screen.
 */
export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const headless = !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

export const args = (more: string[], main = join(root, 'dist/main.cjs'), offScreen = headless) => [
  ...(offScreen ? ['--ozone-platform=headless', '--ozone-override-screen-size=1920,1080'] : []),
  // The container has no user namespaces for Chromium's sandbox.
  ...(process.env.CI || headless ? ['--no-sandbox'] : []),
  main,
  ...more,
];

/** The test's own data folder, and its own XDG config (the start at login writes there). */
export const appEnv = (userData: string) => ({
  ...process.env,
  // Not ~/Documents/Ensydo backups (src/backups.ts).
  ENSYDO_DESKTOP_BACKUPS: join(userData, 'backups'),
  ENSYDO_DESKTOP_USER_DATA: userData,
  XDG_CONFIG_HOME: join(userData, 'xdg'),
});

export function launch(
  userData: string,
  more: string[] = [],
  env: Record<string, string> = {},
): Promise<ElectronApplication> {
  return electron.launch({ args: args(more), env: { ...appEnv(userData), ...env } });
}

/**
 * An X display for what only shows on one (the window buttons over the page: Electron draws none
 * off screen, src/titlebar.ts): the one there is, else an Xvfb of the test's own (Playwright's
 * system packages bring it, CI's image too).
 */
export async function xDisplay(): Promise<{ display: string; stop: () => void }> {
  if (process.env.DISPLAY) return { display: process.env.DISPLAY, stop: () => undefined };
  const x = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1600x1000x24', '-nolisten', 'tcp'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  const n = await new Promise<string>((done, fail) => {
    x.on('error', fail);
    x.on('exit', (code) => fail(new Error(`Xvfb ended (${code})`)));
    x.stdio[3]!.on('data', (chunk: Buffer) => done(String(chunk).trim()));
  });
  return { display: `:${n}`, stop: () => x.kill() };
}

/** The app on an X display (xDisplay), its window on screen */
export function launchOn(display: string, userData: string): Promise<ElectronApplication> {
  const { WAYLAND_DISPLAY: _, ...env } = { ...appEnv(userData), DISPLAY: display } as Record<
    string,
    string
  >;
  return electron.launch({ args: args(['--ozone-platform=x11'], undefined, false), env });
}

/** The app started again, as the OS does for a link, the launcher or the quick-add command. */
export async function startAgain(userData: string, more: string[]) {
  const second = spawn(electronPath(), args(more), { env: appEnv(userData), stdio: 'ignore' });
  // The running app takes it (single instance) and this one ends.
  expect(await new Promise((done) => second.on('exit', done))).toBe(0);
}

/** The app's windows: what they show and whether they're on screen. */
export const windows = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({
      url: w.webContents.getURL(),
      visible: w.isVisible(),
    })),
  );

export const TASK = '[data-testid=task]:not([data-dnd-overlay] *):not([data-leaving-row])';

export async function getStarted(app: ElectronApplication) {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  return page;
}

export function electronPath(): string {
  // The electron package's main export is the binary's path.
  return createRequire(import.meta.url)('electron') as string;
}

/**
 * A page of Settings, opened as the user does (the sidebar's account menu, then its tab). Not by
 * loading /settings/<section>: on a fresh load Settings can close again at the start (Backlog).
 */
export async function openSettings(page: Page, tab: string) {
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: tab }).click();
}

/**
 * The app started without Playwright, its page read over plain CDP. Playwright's Electron
 * support keeps every page `visible` (its emulation), so whether the page sees the window hidden
 * is only seen this way (uATG0TKz). `run` evaluates an expression in the main window's page
 * (promises awaited); `quit` ends the app.
 */
export async function launchBare(userData: string, more: string[] = []) {
  const proc = spawn(electronPath(), args(['--remote-debugging-port=0', ...more]), {
    env: appEnv(userData),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const port = await new Promise<string>((done, fail) => {
    let err = '';
    proc.stderr!.on('data', (chunk: Buffer) => {
      err += String(chunk);
      const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(err);
      if (m) done(m[1]!);
    });
    proc.on('exit', () => fail(new Error(`the app ended: ${err}`)));
  });
  type Target = { type: string; url: string; webSocketDebuggerUrl: string };
  const find = async () =>
    ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[]).find(
      (t) => t.type === 'page' && t.url === 'app://local/',
    );
  await expect.poll(find).toBeTruthy();
  const target = (await find())!;
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done) => ws.addEventListener('open', done, { once: true }));
  let id = 0;
  const run = <T>(expression: string): Promise<T> =>
    new Promise((done, fail) => {
      const me = ++id;
      const on = (e: MessageEvent) => {
        const msg = JSON.parse(String(e.data)) as {
          id?: number;
          result?: { result: { value: T }; exceptionDetails?: unknown };
        };
        if (msg.id !== me) return;
        ws.removeEventListener('message', on);
        if (!msg.result || msg.result.exceptionDetails) fail(new Error(String(e.data)));
        else done(msg.result.result.value);
      };
      ws.addEventListener('message', on);
      ws.send(
        JSON.stringify({
          id: me,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
  const quit = async () => {
    const ended = new Promise((done) => proc.on('exit', done));
    void run('window.ensydoDesktop.quit()').catch(() => {});
    await ended;
    ws.close();
  };
  return { run, quit };
}
