/**
 * A link to a task opened from outside the app (an App Link, `/t/<code>`), then the phone's Back:
 * the task closes in its list, it doesn't go back to the view shown before or out of the app
 * (Q5GtYPRk). On an emulator with the debug APK, the real Back key (the gesture sends the same).
 *
 *   ANDROID_SERIAL=emulator-5584 TEST_INSTANCE=8 pnpm -C apps/android test:link-back [--skip-build]
 *
 * Against a fresh e2e server (TEST_INSTANCE, default 8) reached through `adb reverse`: a user made
 * with the CLI, a list "Errands" with "Buy stamps" in it. The app logs in and shows the Inbox; the
 * link comes in while it runs (warm), then once more with the app's process gone (cold). Each time
 * Back must leave the task's list showing with nothing open, and the app in front. Then Back again
 * until there's nothing left to go back to: the app is left, the phone's drawer (the sidebar, full
 * screen) never opens on the way (j1GfkxSY).
 *
 * The App Link's intent goes to the app's activity by name: the debug server is
 * http://localhost:<port>, which no intent filter (only app.ensydo.com) matches.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _android, type AndroidDevice, type Page } from '@playwright/test';
import { leaseTestInstance } from '../../../dev/test-lease';
import { signup as signup_ } from './signup';

const { values: args } = parseArgs({
  options: { 'skip-build': { type: 'boolean', default: false } },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
// Leased for this run (auto picks one), so the e2e server it starts and restarts inherits it.
process.env.TEST_INSTANCE ??= '8';
const INSTANCE = leaseTestInstance();
const PORT = 8790 + INSTANCE * 10;
const SERVER = `http://localhost:${PORT}`;
const PKG = 'com.ensydo.app';
const REPO = resolve(import.meta.dirname, '../../..');
const APK = process.env.ENSYDO_TEST_APK ?? join(import.meta.dirname, 'out/ensydo-debug.apk');
const PASSWORD = 'correct horse battery staple';
const ME = `link-back-${Date.now()}@test.example`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const results: { step: string; ok: boolean; detail: string }[] = [];
function check(step: string, ok: boolean, detail = '') {
  results.push({ step, ok, detail });
  log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail ? `: ${detail}` : ''}`);
}

const adb = (...a: string[]) =>
  execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd: string) => adb('shell', cmd);

const home = mkdtempSync(join(tmpdir(), 'ensydo-linkback-cli-'));
const cli = (...a: string[]) =>
  execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    {
      encoding: 'utf8',
      env: { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD },
    },
  ).trim();

const signup = (email: string) =>
  signup_({ repo: REPO, port: PORT, home, password: PASSWORD, email });

let server: ChildProcess | null = null;
async function startServer() {
  server = spawn(join(REPO, 'dev/e2e-server.sh'), [], {
    cwd: REPO,
    env: { ...process.env, TEST_INSTANCE: String(INSTANCE) },
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
  });
  // It builds the Rust server first (cargo, release): minutes on a cold build.
  for (let i = 0; i < 900; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return;
    } catch {
      // not yet
    }
    await sleep(1000);
  }
  throw new Error('the e2e server did not start');
}

/** The app's page (its WebView), once it's there again after a cold start */
async function appPage(device: AndroidDevice): Promise<Page> {
  const web = await device.webView({ pkg: PKG }, { timeout: 60_000 });
  return web.page();
}

/** The App Link, as Android hands it over: a VIEW intent to the running (or starting) activity. */
const openLink = (link: string) =>
  sh(`am start -a android.intent.action.VIEW -d '${link}' -n ${PKG}/.MainActivity >/dev/null`);

const shown = (page: Page) =>
  page.evaluate(() => ({
    path: location.pathname,
    heading: document.querySelector('h1')?.textContent?.trim() ?? '',
    open: document.querySelectorAll('[data-testid=task-sheet], [data-testid=inline-detail]').length,
    drawer: !!document.querySelector('[data-sidebar=sidebar][data-drawer=open]'),
  }));

async function waitShown(page: Page, ok: (s: Awaited<ReturnType<typeof shown>>) => boolean) {
  let last = await shown(page).catch(() => null);
  for (let i = 0; i < 60 && !(last && ok(last)); i++) {
    await sleep(500);
    last = await shown(page).catch(() => null);
  }
  return last;
}

const front = () =>
  sh('dumpsys activity activities | grep topResumedActivity || true').split('\n')[0]!;

async function linkThenBack(page: Page, name: string, link: string, code: string) {
  const opened = await waitShown(page, (s) => s.path.endsWith(`/t/${code}`) && s.open > 0);
  check(
    `${name}: the link opens the task`,
    !!opened?.path.endsWith(`/t/${code}`),
    JSON.stringify(opened),
  );
  // Its opening motion done, as a person's Back would come.
  await sleep(1500);
  sh('input keyevent KEYCODE_BACK');
  const after = await waitShown(page, (s) => s.open === 0 && !s.path.includes('/t/'));
  check(
    `${name}: Back closes it in its list`,
    !!after &&
      after.open === 0 &&
      /^\/l\/[0-9A-Za-z]+$/.test(after.path) &&
      after.heading === 'Errands',
    `${JSON.stringify(after)} (link ${link})`,
  );
  check(`${name}: the app stays in front`, front().includes(PKG), front().trim());
}

async function main() {
  // (Also the web build the e2e server serves.)
  if (!args['skip-build'] || !existsSync(APK)) {
    log('building the debug APK (a few minutes)');
    execFileSync(
      join(import.meta.dirname, '../../../dev/heavy'),
      [join(import.meta.dirname, 'build-debug.sh'), SERVER, APK],
      {
        stdio: 'inherit',
      },
    );
  }
  await startServer();
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  await signup(ME);
  const listId = (JSON.parse(cli('list', 'add', 'Errands', '--json')) as { id: string }).id;
  const taskId = (
    JSON.parse(cli('add', 'Buy stamps', '--list', listId, '--json')) as { id: string }
  ).id;
  const link = cli('show', taskId)
    .match(/^link:\s+(\S+)/m)![1]!
    .replace(/^https?:\/\/[^/]+/, SERVER);
  const code = link.replace(/^.*\/t\//, '');

  sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
  adb('install', '-r', '-g', APK);
  const [device] = (await _android.devices()).filter((d) => d.serial() === SERIAL);
  if (!device) throw new Error(`Playwright doesn't see ${SERIAL}`);
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  let page = await appPage(device);
  // The start screen (Get started · Log in), unless the app opens on the login already.
  const start = page.getByTestId('start-login');
  await page.locator('#email').or(start).first().waitFor({ timeout: 60_000 });
  if (await start.isVisible()) await start.click();
  if (await page.locator('#server').isVisible()) await page.locator('#server').fill(SERVER);
  await page.locator('#email').fill(ME);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#password').press('Enter');
  await page.waitForFunction(() => !!localStorage.getItem('ensydo:me'), null, { timeout: 60_000 });
  const inbox = await waitShown(page, (s) => s.heading === 'Inbox');
  log(`the app is logged in, showing ${JSON.stringify(inbox)}`);

  // Warm: the app runs, on the Inbox.
  openLink(link);
  await linkThenBack(page, 'warm', link, code);

  // Cold: the app's process gone, the link starts it.
  sh('input keyevent KEYCODE_HOME');
  sh(`am force-stop ${PKG}`);
  await sleep(1000);
  openLink(link);
  page = await appPage(device);
  await linkThenBack(page, 'cold', link, code);

  // Back on, with nothing left to go back to: the app goes, no drawer opens (j1GfkxSY).
  let drawer = false;
  for (let i = 0; i < 4 && front().includes(PKG); i++) {
    sh('input keyevent KEYCODE_BACK');
    await sleep(1500);
    if (!front().includes(PKG)) break;
    drawer ||= (await shown(page).catch(() => null))?.drawer ?? false;
  }
  check('Back at the start: the drawer never opens', !drawer);
  check('Back at the start: the app is left', !front().includes(PKG), front().trim());
}

try {
  await main();
} catch (err) {
  check(
    'test ran to the end',
    false,
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
} finally {
  try {
    adb('reverse', '--remove', `tcp:${PORT}`);
  } catch {
    // the device went away
  }
  try {
    if (server?.pid) process.kill(-server.pid, 'SIGTERM');
  } catch {
    // gone already
  }
  rmSync(home, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
for (const f of failed) console.log(`FAILED: ${f.step} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
