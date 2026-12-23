/**
 * Android's predictive Back with its developer flag on (hYNd0mag), on an emulator with gesture
 * navigation and the debug APK: the gesture peeks the task's card, a sheet and the list before, a
 * cancelled gesture puts things back, a committed one closes or goes back, and with nothing to
 * close Android takes the gesture (its home peek). Records each gesture (screenrecord) and the
 * page's frame times while it runs, into test/out/predictive-back/.
 *
 *   ANDROID_SERIAL=emulator-5600 pnpm -C apps/android test:predictive-back [--skip-build] [--app-port <port the APK was built for>]
 *
 * Against a fresh e2e server (TEST_INSTANCE) reached through `adb reverse`; two lists with tasks
 * made with the CLI. Gestures are injected touches from the screen's left edge (`input
 * motionevent`), which SystemUI's back gesture takes as a finger's.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _android, type AndroidDevice, type Page } from '@playwright/test';
import { leaseTestInstance } from '../../../dev/test-lease';
import { signup as signup_ } from './signup';

const { values: args } = parseArgs({
  options: {
    'skip-build': { type: 'boolean', default: false },
    'no-record': { type: 'boolean', default: false },
    'app-port': { type: 'string' },
  },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
process.env.TEST_INSTANCE ??= 'auto';
const INSTANCE = leaseTestInstance();
const PORT = 8790 + INSTANCE * 10;
const SERVER = `http://localhost:${PORT}`;
/** The port the APK's default server has on the phone (`--app-port`, when built for another) */
const APP_PORT = Number(args['app-port'] ?? PORT);
const APP_SERVER = `http://localhost:${APP_PORT}`;
const PKG = 'com.ensydo.app';
const REPO = resolve(import.meta.dirname, '../../..');
const APK = process.env.ENSYDO_TEST_APK ?? join(import.meta.dirname, 'out/ensydo-debug.apk');
const OUT = join(import.meta.dirname, 'out/predictive-back');
const PASSWORD = 'correct horse battery staple';
const ME = `pback-${Date.now()}@test.example`;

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

const home = mkdtempSync(join(tmpdir(), 'ensydo-pback-cli-'));
const cli = (...a: string[]) =>
  execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    {
      encoding: 'utf8',
      env: { ...process.env, ENSYDO_HOME: home, ENSYDO_PASSWORD: PASSWORD },
    },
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

/** The app's page, a live one (after a restart the last one's WebView may still be listed) */
async function appPage(device: AndroidDevice): Promise<Page> {
  for (let i = 0; i < 60; i++) {
    try {
      const web = await device.webView({ pkg: PKG }, { timeout: 10_000 });
      const page = await web.page();
      await page.evaluate(() => 1);
      return page;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error('no live WebView of the app');
}

const size = () => {
  const m = sh('wm size').match(/(\d+)x(\d+)/)!;
  return { w: Number(m[1]), h: Number(m[2]) };
};

const Y = () => Math.round(size().h * 0.55);

/** A finger in from the left edge to `x` px, held there (one shell: the moves come quickly) */
function press(x: number) {
  const y = Y();
  const xs = [0.2, 0.5, 0.8, 1].map((f) => Math.round(x * f));
  sh(
    [`input motionevent DOWN 2 ${y}`, ...xs.map((v) => `input motionevent MOVE ${v} ${y}`)].join(
      '; ',
    ),
  );
}

/** The held finger lifted: out at `x` (Back) or after going back to the edge (cancelled) */
function lift(end: 'commit' | 'cancel', x = 700) {
  const y = Y();
  sh(
    end === 'commit'
      ? `input motionevent MOVE ${x} ${y}; input motionevent UP ${x} ${y}`
      : `input motionevent MOVE ${Math.round(x / 2)} ${y}; input motionevent MOVE 2 ${y}; input motionevent UP 2 ${y}`,
  );
}

/** A whole back gesture, held `hold` ms at `to` */
async function gesture(o: { to: number; end: 'commit' | 'cancel'; hold?: number }) {
  press(o.to);
  if (o.hold) await sleep(o.hold);
  lift(o.end, o.end === 'commit' ? Math.max(o.to, 700) : o.to);
}

/** Starts a screen recording; returns what stops it and pulls the file */
function record(name: string): () => Promise<void> {
  if (args['no-record']) return async () => {};
  const remote = `/sdcard/pback-${name}.mp4`;
  const child = spawn(
    'adb',
    ['-s', SERIAL!, 'shell', `screenrecord --bit-rate 6000000 ${remote}`],
    {
      stdio: 'ignore',
    },
  );
  return async () => {
    await sleep(600);
    sh('pkill -INT screenrecord || true');
    await new Promise((r) => child.on('exit', r));
    await sleep(800);
    adb('pull', remote, join(OUT, `${name}.mp4`));
    sh(`rm -f ${remote}`);
  };
}

/** The screen's pixels now (screencap's raw RGBA, its header skipped) */
function screen() {
  const raw = execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'screencap'], {
    maxBuffer: 64 << 20,
  });
  const w = raw.readUInt32LE(0);
  const h = raw.readUInt32LE(4);
  return { w, h, px: raw.subarray(raw.length - w * h * 4) };
}

/** Mean difference of two screens' RGB in a box, 0–255 */
function meanDiff(
  a: ReturnType<typeof screen>,
  b: ReturnType<typeof screen>,
  box: { x: number; y: number; w: number; h: number },
) {
  let sum = 0;
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y += 2)
    for (let x = box.x; x < box.x + box.w; x += 2) {
      const i = (y * a.w + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(a.px[i + c]! - b.px[i + c]!);
      n += 3;
    }
  return n ? sum / n : 255;
}

const shot = (name: string) => {
  const png = execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'screencap', '-p'], {
    maxBuffer: 64 << 20,
  });
  writeFileSync(join(OUT, `${name}.png`), png);
};

/** The page's frame times of the last `n` gestures (lib/native/predictive-back.svelte.ts) */
const frames = (page: Page) =>
  page.evaluate(() =>
    (
      (globalThis as { __predictiveBack?: { list: number[]; events: number }[] })
        .__predictiveBack ?? []
    ).map((f) => ({ ...f })),
  );

const shown = (page: Page) =>
  page.evaluate(() => ({
    path: location.pathname,
    heading: document.querySelector('h1')?.textContent?.trim() ?? '',
    card: [...document.querySelectorAll<HTMLElement>('[data-testid=inline-detail]')].filter((e) =>
      e.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    ).length,
    dialogs: [
      ...document.querySelectorAll<HTMLElement>('[role=dialog]:not([data-state=closed])'),
    ].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).length,
    peeked: [...document.querySelectorAll<HTMLElement>('[style*="scale"]')]
      .map((e) => `${e.tagName}.${e.dataset.testid ?? ''} ${e.style.scale}`)
      .slice(0, 3),
  }));

async function waitShown(page: Page, ok: (s: Awaited<ReturnType<typeof shown>>) => boolean) {
  let last = await shown(page).catch(() => null);
  for (let i = 0; i < 40 && !(last && ok(last)); i++) {
    await sleep(250);
    last = await shown(page).catch(() => null);
  }
  return last;
}

const front = () =>
  sh('dumpsys activity activities | grep topResumedActivity || true').split('\n')[0]!;

/** Goes to a list by its link (the drawer's, a new history entry as from the drawer) */
async function openList(page: Page, name: string) {
  await page.evaluate((n) => {
    const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="/l/"]')];
    links.find((a) => a.textContent?.trim() === n)!.click();
  }, name);
  await waitShown(page, (s) => s.heading === name && s.dialogs === 0);
  // Still a while, so its snapshot is taken
  await sleep(1500);
}

/**
 * The card open, its title's focus taken away: the emulator's keyboard never shows (a hardware
 * keyboard), but Android's keyboard Back handler is still on top while the field has focus and takes
 * the next Back, as on a phone with the keyboard up.
 */
async function openedCard(page: Page) {
  await waitShown(page, (s) => s.card > 0);
  await sleep(600);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await sleep(400);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};
const p95 = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]! : 0;
};

let baseline: number[] = [];

async function main() {
  mkdirSync(OUT, { recursive: true });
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
  adb('reverse', `tcp:${APP_PORT}`, `tcp:${PORT}`);
  await signup_({ repo: REPO, port: PORT, home, password: PASSWORD, email: ME });
  for (const name of ['Errands', 'Work']) {
    const id = (JSON.parse(cli('list', 'add', name, '--json')) as { id: string }).id;
    for (let i = 1; i <= 14; i++) cli('add', `${name} task ${i}`, '--list', id);
  }

  sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
  adb('install', '-r', '-g', APK);
  const [device] = (await _android.devices()).filter((d) => d.serial() === SERIAL);
  if (!device) throw new Error(`Playwright doesn't see ${SERIAL}`);
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  let page = await appPage(device);
  const start = page.getByTestId('start-login');
  await page.locator('#email').or(start).first().waitFor({ timeout: 60_000 });
  if (await start.isVisible()) await start.click();
  if (await page.locator('#server').isVisible()) await page.locator('#server').fill(APP_SERVER);
  await page.locator('#email').fill(ME);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#password').press('Enter');
  await page.waitForFunction(() => !!localStorage.getItem('ensydo:me'), null, { timeout: 60_000 });
  await waitShown(page, (s) => s.heading === 'Inbox');

  // The flag on, then a fresh start of the app (it's read at the start).
  await page.evaluate(() => localStorage.setItem('ensydo:predictive-back', 'true'));
  // On disk before the process goes (localStorage is written lazily)
  await sleep(3000);
  sh(`am force-stop ${PKG}`);
  await sleep(1500);
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  page = await appPage(device);
  const inbox = await waitShown(page, (s) => s.heading === 'Inbox');
  log(`started again with the flag on: ${JSON.stringify(inbox)}`);
  const inUse = await page
    .waitForFunction(() => 'Capacitor' in globalThis && '__predictiveBack' in globalThis, null, {
      timeout: 20_000,
    })
    .then(() => true)
    .catch(() => false);
  check('the flag is on: predictive Back is in use', inUse);
  if (!inUse) throw new Error('predictive Back not in use');
  await sleep(2000);

  // 1. Nothing to close at the start: Android takes the gesture (no events reach the page) and
  // the app goes to the background, as with its own Back.
  let stop = record('1-home-peek');
  await gesture({ to: 420, end: 'cancel', hold: 700 });
  await sleep(500);
  const afterCancel = (await frames(page)).length;
  check(
    'at the start, the gesture is Android’s (the page hears nothing)',
    afterCancel === 0,
    `${afterCancel} gestures heard`,
  );
  check(
    'at the start, a cancelled gesture leaves the app in front',
    front().includes(PKG),
    front().trim(),
  );
  await stop();

  // 2. The list before: Errands, then Work; Back peeks Errands from its snapshot.
  await openList(page, 'Errands');
  await openList(page, 'Work');
  stop = record('2-list-peek');
  await gesture({ to: 500, end: 'cancel', hold: 1200 });
  await sleep(600);
  const cancelled = await shown(page);
  check(
    'list: a cancelled gesture stays on Work',
    cancelled.heading === 'Work',
    JSON.stringify(cancelled),
  );
  await sleep(1200);
  await gesture({ to: 700, end: 'commit', hold: 300 });
  const back = await waitShown(page, (s) => s.heading === 'Errands');
  check(
    'list: a committed gesture goes back to Errands',
    back?.heading === 'Errands',
    JSON.stringify(back),
  );
  await sleep(1000);
  await stop();
  // A still picture mid-gesture, for the task. The phone's bar (pill and +) isn't part of the
  // list: it stays where it is, as it was (2026-12-05).
  await openList(page, 'Work');
  const pins = await page.evaluate(() => ({
    dpr: devicePixelRatio,
    rects: [
      ...document.querySelectorAll<HTMLElement>('[data-testid=nav-bar], [data-testid=fab-add]'),
    ].map(
      (e) =>
        e.getBoundingClientRect().toJSON() as {
          x: number;
          y: number;
          width: number;
          height: number;
        },
    ),
  }));
  const still = screen();
  press(500);
  await sleep(500);
  const during = screen();
  shot('2-list-peek-mid');
  lift('cancel', 500);
  await sleep(800);
  for (const [i, r] of pins.rects.entries()) {
    const diff = meanDiff(still, during, {
      x: Math.round(r.x * pins.dpr) + 6,
      y: Math.round(r.y * pins.dpr) + 6,
      w: Math.round(r.width * pins.dpr) - 12,
      h: Math.round(r.height * pins.dpr) - 12,
    });
    check(
      `list: mid-gesture the bar stays where it is (${i ? '+' : 'pill'})`,
      diff < 6,
      `mean difference ${diff.toFixed(1)} of 255`,
    );
  }

  // 3. The task's card: peek, cancel, then commit (it closes in its list). Its opening's frame
  // times are the baseline: the app's own motion on this emulator, in the same run.
  await page.getByText('Work task 3', { exact: true }).first().click();
  // (A string: tsx's helpers for named functions don't exist in the page)
  await page.evaluate(`(() => {
    const list = (globalThis.__baseline = []);
    let last = performance.now();
    const end = last + 800;
    requestAnimationFrame(function tick(now) {
      list.push(Math.round((now - last) * 10) / 10);
      last = now;
      if (now < end) requestAnimationFrame(tick);
    });
  })()`);
  await openedCard(page);
  baseline = await page.evaluate(
    () => (globalThis as { __baseline?: number[] }).__baseline?.slice(1) ?? [],
  );
  await sleep(1200);
  stop = record('3-card-peek');
  await gesture({ to: 500, end: 'cancel', hold: 1000 });
  await sleep(600);
  const cardStays = await shown(page);
  check(
    'card: a cancelled gesture keeps it open, unscaled',
    cardStays.card > 0 && cardStays.peeked.length === 0,
    JSON.stringify(cardStays),
  );
  await sleep(800);
  await gesture({ to: 700, end: 'commit', hold: 300 });
  const cardGone = await waitShown(page, (s) => s.card === 0);
  check(
    'card: a committed gesture closes it, in its list',
    cardGone?.card === 0 && cardGone.heading === 'Work',
    JSON.stringify(cardGone),
  );
  await sleep(1000);
  await stop();
  await page.getByText('Work task 3', { exact: true }).first().click();
  await openedCard(page);
  await sleep(1200);
  press(500);
  await sleep(500);
  const mid = await shown(page);
  check('card: mid-gesture it is peeked (scaled)', mid.peeked.length > 0, JSON.stringify(mid));
  shot('3-card-peek-mid');
  lift('cancel', 500);
  await sleep(800);
  await gesture({ to: 700, end: 'commit' });
  await waitShown(page, (s) => s.card === 0);
  await sleep(800);

  // 4. A sheet: the card's ⋯ menu, peeked and closed (the card stays), then the card closed.
  await page.getByText('Work task 3', { exact: true }).first().click();
  await openedCard(page);
  await sleep(1000);
  await page.getByTestId('detail-more').first().click();
  await waitShown(page, (s) => s.dialogs > 0);
  await sleep(800);
  stop = record('4-sheet-peek');
  press(500);
  await sleep(500);
  const sheetMid = await shown(page);
  check(
    'sheet: mid-gesture it is peeked (scaled)',
    sheetMid.peeked.length > 0,
    JSON.stringify(sheetMid),
  );
  shot('4-sheet-peek-mid');
  lift('commit');
  const sheetGone = await waitShown(page, (s) => s.dialogs === 0);
  check(
    'sheet: a committed gesture closes it, the card stays',
    sheetGone?.dialogs === 0 && sheetGone.card > 0,
    JSON.stringify(sheetGone),
  );
  await sleep(800);
  await stop();
  await gesture({ to: 700, end: 'commit' });
  await waitShown(page, (s) => s.card === 0);
  await sleep(800);

  const all = await frames(page).catch(() => []);
  const ft = all.flatMap((f) => f.list.slice(1));
  const report = {
    baselineCardOpenMs: {
      median: median(baseline),
      p95: p95(baseline),
      max: Math.max(0, ...baseline),
      over20: baseline.filter((x) => x > 20).length,
      n: baseline.length,
    },
    gestures: all.length,
    eventsPerGesture: all.map((f) => f.events),
    frameMs: {
      median: median(ft),
      p95: p95(ft),
      max: Math.max(0, ...ft),
      over20: ft.filter((x) => x > 20).length,
      n: ft.length,
    },
    perGesture: all.map((f) => ({
      n: f.list.length,
      median: median(f.list.slice(1)),
      max: Math.max(0, ...f.list.slice(1)),
    })),
  };
  writeFileSync(join(OUT, 'frames.json'), JSON.stringify(report, null, 2));
  log(
    `frame times: ${JSON.stringify(report.frameMs)}, baseline ${JSON.stringify(report.baselineCardOpenMs)}`,
  );
  writeFileSync(join(OUT, 'gfxinfo.txt'), sh(`dumpsys gfxinfo ${PKG}`));

  // 5. Back with nothing left to close: Android's, the app goes to the background.
  for (let i = 0; i < 12 && front().includes(PKG); i++) {
    await gesture({ to: 700, end: 'commit' });
    await sleep(1500);
  }
  check('at the start, Back leaves the app', !front().includes(PKG), front().trim());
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
    adb('reverse', '--remove', `tcp:${APP_PORT}`);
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
