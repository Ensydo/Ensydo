/**
 * How long a task link (`/t/<code>`) or a share from another app takes to show its task, warm (the
 * app in the background) and cold (its process gone), on an emulator with a debug APK
 * (WDYeGRm7). Prints each run's steps in ms since the intent was sent, then the medians. `--rtt 300` puts a phone
 * network's round trip between the app and the server.
 *
 *   ANDROID_SERIAL=emulator-5584 TEST_INSTANCE=14 tsx apps/android/test/link-share-bench.ts \
 *     --apk before.apk --apk after.apk [--runs 5] [--records 2000]
 *
 * `picture` shares a JPEG from the MediaStore (test/out/share-picture.jpg, any picture; `adb root`
 * first) and also notes when its placeholder, the picture and the title's focus showed.
 *
 * Against a fresh e2e server reached through `adb reverse` (the APKs' default server must be
 * http://localhost:<its port>: test/build-debug.sh). The times come from the page's own marks
 * (performance.timeOrigin + startTime, the emulator's clock is the host's): `nav` is when the
 * WebView started loading the page (cold only), `link`/`shared` when the web code got the intent,
 * `sheet` when the task showed (a sheet or the inline detail). The page's `ensydo:probe:*` marks
 * come from a probe build; without them only the host's own polling (`seen`) is there.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer, type Socket } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _android, type AndroidDevice, type Page } from '@playwright/test';
import { leaseTestInstance } from '../../../dev/test-lease';
import { signup as signup_ } from './signup';

const { values: args } = parseArgs({
  options: {
    apk: { type: 'string', multiple: true },
    runs: { type: 'string', default: '5' },
    records: { type: 'string', default: '2000' },
    only: { type: 'string' },
    /** A phone network's round trip (ms) between the app and the server (a delaying proxy) */
    rtt: { type: 'string', default: '0' },
  },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
const APKS = args.apk ?? [];
if (!APKS.length) throw new Error('--apk <file> (one or more)');
const RUNS = Number(args.runs);
process.env.TEST_INSTANCE ??= '14';
const INSTANCE = leaseTestInstance();
const PORT = 8790 + INSTANCE * 10;
const SERVER = `http://localhost:${PORT}`;
const PKG = 'com.ensydo.app';
const REPO = resolve(import.meta.dirname, '../../..');
const PASSWORD = 'correct horse battery staple';
const ME = `link-share-${Date.now()}@test.example`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const adb = (...a: string[]) =>
  execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd: string) => adb('shell', cmd);

const home = mkdtempSync(join(tmpdir(), 'ensydo-linkshare-cli-'));
const cliEnv = { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD };
const cli = (...a: string[]) =>
  execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    { encoding: 'utf8', env: cliEnv },
  ).trim();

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

/**
 * Forwards `from` to `to`, each chunk half the round trip later in either direction (in order), as
 * a phone's network would be: the app's connection only, the CLI goes straight to the server.
 */
function slowProxy(from: number, to: number, rtt: number) {
  const later = (src: Socket, dst: Socket) => {
    let last = 0;
    src.on('data', (chunk) => {
      const at = Math.max(Date.now() + rtt / 2, last);
      last = at;
      setTimeout(() => dst.write(chunk), at - Date.now());
    });
    src.on('end', () => setTimeout(() => dst.end(), Math.max(0, last - Date.now())));
    src.on('error', () => dst.destroy());
  };
  createServer((client) => {
    const server = connect(to, '127.0.0.1');
    later(client, server);
    later(server, client);
  })
    .listen(from, '127.0.0.1')
    .unref();
}

async function appPage(device: AndroidDevice): Promise<Page> {
  const web = await device.webView({ pkg: PKG }, { timeout: 60_000 });
  return web.page();
}

/** The page's marks as epoch ms, and whether a task shows now */
const read = (page: Page) =>
  page.evaluate(() => ({
    origin: performance.timeOrigin,
    marks: performance
      .getEntriesByType('mark')
      .filter((m) => m.name.startsWith('ensydo:'))
      .map((m) => ({ name: m.name.slice(7), at: performance.timeOrigin + m.startTime })),
    open: document.querySelectorAll(
      '[data-testid=task-sheet]:not(.warm-card *), [data-testid=inline-detail]:not(.warm-card *), [data-testid=card-detail]:not(.warm-card *)',
    ).length,
    path: location.pathname,
    // A shared picture: its placeholder, and the picture itself drawn in the open task
    uploading: document.querySelectorAll('[data-testid=attachment-uploading]:not(.warm-card *)')
      .length,
    picture: [
      ...document.querySelectorAll<HTMLImageElement>(
        '[data-testid=card-detail]:not(.warm-card *) img, [data-testid=task-sheet]:not(.warm-card *) img, [data-testid=inline-detail]:not(.warm-card *) img',
      ),
    ].some((i) => i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().width > 20),
    focused: !!document.activeElement?.closest('[data-detail-title], [contenteditable]'),
  }));

type Run = Record<string, number>;

/** The emulator's clock minus the host's, in ms (its clock isn't the host's to the second) */
let skew = 0;
function measureSkew() {
  const d: number[] = [];
  for (let i = 0; i < 7; i++) {
    const a = Date.now();
    const dev = Number(sh('echo $EPOCHREALTIME').trim()) * 1000;
    d.push(dev - (a + Date.now()) / 2);
  }
  skew = median(d);
  log(`the emulator's clock is ${Math.round(skew)} ms off the host's`);
}

/** Waits until a task shows (after t0), then the steps in ms since t0 */
async function measure(page: Page, t0: number, cold: boolean, picture = false): Promise<Run> {
  let seen = 0;
  const at: Run = {};
  let last: Awaited<ReturnType<typeof read>> | null = null;
  for (let i = 0; i < 1500; i++) {
    last = await read(page).catch(() => null);
    const now = Date.now() - t0;
    if (last?.open && !seen) seen = Date.now();
    if (last?.uploading) at.placeholder ??= now;
    if (last?.picture) at.picture ??= now;
    if (last?.focused) at.focused ??= now;
    if (picture) {
      if (at.picture !== undefined && Date.now() - t0 - at.picture > 500) break;
      if (seen && Date.now() - seen > 20_000) break;
    } else {
      if (seen && last?.marks.some((m) => m.name === 'probe:sheet' && m.at - skew > t0)) break;
      if (seen && Date.now() - seen > 3000) break;
    }
    await sleep(20);
  }
  if (!last || !seen) throw new Error(`no task showed: ${JSON.stringify(last)}`);
  const run: Run = { seen: seen - t0, ...at };
  if (cold) run.nav = Math.round(last.origin - skew - t0);
  for (const m of last.marks) {
    const at = m.at - skew;
    if (at < t0) continue;
    const k = m.name.replace(/^probe:/, '');
    run[k] ??= Math.round(at - t0);
  }
  return run;
}

/** The app back on the Inbox with nothing open, then in the background */
async function reset(page: Page) {
  for (let i = 0; i < 4; i++) {
    const s = await read(page).catch(() => null);
    if (s && !s.open && !s.path.includes('/t/')) break;
    sh('input keyevent KEYCODE_BACK');
    await sleep(1200);
  }
  sh('input keyevent KEYCODE_HOME');
  await sleep(1500);
}

const linkIntent = (link: string) =>
  `am start -a android.intent.action.VIEW -d '${link}' -n ${PKG}/.MainActivity >/dev/null`;
let shares = 0;
const shareIntent = () =>
  `am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'Shared note ${++shares}' -n ${PKG}/.MainActivity >/dev/null`;

/** A picture in the emulator's MediaStore (as a gallery or screenshot app would share it) */
let pictureUri = '';
function pushPicture() {
  const file = join(REPO, 'apps/android/test/out/share-picture.jpg');
  adb('push', file, '/sdcard/Pictures/ensydo-share-bench.jpg');
  sh(
    'am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/ensydo-share-bench.jpg >/dev/null',
  );
  for (let i = 0; i < 20 && !pictureUri; i++) {
    const rows = sh(
      'content query --uri content://media/external/images/media --projection _id:_display_name --where "_display_name=\'ensydo-share-bench.jpg\'"',
    );
    const id = rows.match(/_id=(\d+)/)?.[1];
    if (id) pictureUri = `content://media/external/images/media/${id}`;
    else execFileSync('sleep', ['1']);
  }
  if (!pictureUri) throw new Error('the picture is not in the MediaStore');
}
/**
 * The app may read the picture: the shell can't grant another app MediaStore access, so the app is
 * made its owner (needs `adb root`), as a share sheet's grant would let it read.
 */
const ownPicture = () =>
  sh(`content update --uri ${pictureUri} --bind owner_package_name:s:${PKG}`);
const pictureIntent = () =>
  `am start -a android.intent.action.SEND -t image/jpeg --eu android.intent.extra.STREAM ${pictureUri} --grant-read-uri-permission -n ${PKG}/.MainActivity >/dev/null`;

async function login(device: AndroidDevice) {
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  let page = await appPage(device);
  // A fresh install's first page can go away once (the updater's reset after an APK change):
  // the next one then.
  for (let tries = 0; ; tries++) {
    try {
      await page
        .locator('#email')
        .or(page.getByTestId('start-login'))
        .first()
        .waitFor({ timeout: 60_000 });
      break;
    } catch (err) {
      if (tries > 1) throw err;
      await sleep(2000);
      page = await appPage(device);
    }
  }
  const start = page.getByTestId('start-login');
  if (await start.isVisible()) await start.click();
  if (await page.locator('#server').isVisible()) await page.locator('#server').fill(SERVER);
  await page.locator('#email').fill(ME);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#password').press('Enter');
  await page.waitForFunction(() => !!localStorage.getItem('ensydo:me'), null, { timeout: 60_000 });
  // The first sync's pull of every record, then quiet
  await page.waitForFunction(() => !document.querySelector('[data-testid=first-sync]'), null, {
    timeout: 300_000,
  });
  await sleep(10_000);
  return page;
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)]! : NaN;
}

async function main() {
  measureSkew();
  await startServer();
  const rtt = Number(args.rtt);
  if (rtt > 0) slowProxy(PORT + 9, PORT, rtt);
  adb('reverse', `tcp:${PORT}`, `tcp:${rtt > 0 ? PORT + 9 : PORT}`);
  await signup_({ repo: REPO, port: PORT, home, password: PASSWORD, email: ME });
  const listId = (JSON.parse(cli('list', 'add', 'Errands', '--json')) as { id: string }).id;
  const taskId = (
    JSON.parse(cli('add', 'Buy stamps', '--list', listId, '--json')) as { id: string }
  ).id;
  const link = cli('show', taskId)
    .match(/^link:\s+(\S+)/m)![1]!
    .replace(/^https?:\/\/[^/]+/, SERVER);
  if (Number(args.records) > 0)
    execFileSync(
      'pnpm',
      ['--silent', 'exec', 'tsx', 'test/seed-many.ts', String(Number(args.records))],
      { cwd: join(REPO, 'apps/android'), env: cliEnv, stdio: 'inherit' },
    );

  pushPicture();
  const all = new Map<string, Run[]>();
  for (const apk of APKS) {
    log(`installing ${basename(apk)}`);
    sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
    adb('install', '-r', '-g', apk);
    ownPicture();
    const [device] = (await _android.devices()).filter((d) => d.serial() === SERIAL);
    if (!device) throw new Error(`Playwright doesn't see ${SERIAL}`);
    let page = await login(device);
    const scenarios: [string, boolean, () => string][] = [
      ['link warm', false, () => linkIntent(link)],
      ['share warm', false, shareIntent],
      ['picture warm', false, pictureIntent],
      ['link cold', true, () => linkIntent(link)],
      ['share cold', true, shareIntent],
      ['picture cold', true, pictureIntent],
    ];
    for (let r = 0; r < RUNS; r++) {
      for (const [name, cold, intent] of scenarios) {
        if (args.only && !name.includes(args.only)) continue;
        await reset(page);
        if (cold) {
          sh(`am force-stop ${PKG}`);
          await sleep(1500);
        }
        const t0 = Date.now();
        sh(intent());
        if (cold) page = await appPage(device);
        const run = await measure(page, t0, cold, name.startsWith('picture'));
        const key = `${basename(apk)} · ${name}`;
        all.set(key, [...(all.get(key) ?? []), run]);
        log(
          `${key}: ${Object.entries(run)
            .sort((a, b) => a[1] - b[1])
            .map(([k, v]) => `${k} ${Math.round(v)}`)
            .join(' · ')}`,
        );
      }
    }
    sh(`am force-stop ${PKG}`);
  }
  console.log('\nmedians (ms since the intent):');
  for (const [key, runs] of all) {
    const steps = [...new Set(runs.flatMap((r) => Object.keys(r)))];
    const med = steps
      .map((s) => [s, median(runs.map((r) => r[s]!).filter((v) => v !== undefined))] as const)
      .sort((a, b) => a[1] - b[1]);
    console.log(
      `${key} (${runs.length}): ${med.map(([s, v]) => `${s} ${Math.round(v)}`).join(' · ')}`,
    );
  }
}

try {
  await main();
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
// (Playwright's connection to the device keeps Node running.)
process.exit(0);
