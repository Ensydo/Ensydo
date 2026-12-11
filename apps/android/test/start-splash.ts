/**
 * The app's start is one picture (Hb6HzjIT): from the tap until the app shows, the screen shows
 * the cube at one size and place. Android's own splash (res/values/styles.xml, the icon
 * res/drawable-*\/splash_ensydo.png) hands over to the page's (app.html #boot-shell) without a
 * jump, and without an empty page in between (MainActivity keeps Android's splash up until the
 * page has drawn). Before: a big blurry cube (the launcher icon's layer stretched to the splash's
 * 288 dp), an empty white page, then the page's small one. On an emulator with the debug APK; no
 * server (the app runs without an account), the phone light.
 *
 *   ANDROID_SERIAL=emulator-5602 pnpm -C apps/android test:start-splash [--skip-build]
 *
 * ENSYDO_TEST_APK picks the APK (default test/out/ensydo-debug.apk, built when missing);
 * SPLASH_KEEP=<dir> keeps every filmed frame there (raw: width, height, then RGBA rows). A cold
 * start is filmed as a burst of raw screencaps on the phone; each frame of the app's window (its
 * edges in the splash's background) is judged in the middle of the screen: the splash (the cube,
 * maybe the slow start's spinner under it, nothing else), empty (the background only) or
 * something else (the app). Between the first and the last splash frame no frame may be empty
 * (judged on WebView 140 and newer, below), every splash frame's cube has the first one's width, and the first and the last are in the
 * middle (the screen's or the page's, below). Run it on a quiet box: under heavy load the page
 * can take longer than MainActivity's SPLASH_MAX_MS, and then Android's splash goes first.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { _android } from '@playwright/test';

const { values: args } = parseArgs({
  options: { 'skip-build': { type: 'boolean', default: false } },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
const PKG = 'com.ensydo.app';
const APK = process.env.ENSYDO_TEST_APK ?? join(import.meta.dirname, 'out/ensydo-debug.apk');
const TMP = '/data/local/tmp';
/** Frames in a burst (a screencap takes ~100 ms on the emulator: a few seconds of start) */
const FRAMES = 45;
/** Cold starts filmed */
const STARTS = 2;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const results: { step: string; ok: boolean; detail: string }[] = [];
function check(step: string, ok: boolean, detail = '') {
  results.push({ step, ok, detail });
  log(`${ok ? 'PASS' : 'FAIL'} ${step}${detail ? `: ${detail}` : ''}`);
}

const adb = (...a: string[]) =>
  execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const sh = (cmd: string) => adb('shell', cmd);

// --- The phone's pixels -----------------------------------------------------------------------

type Shot = { w: number; h: number; px: Buffer };
/** A raw screencap: RGBA rows after a small header */
function rawShot(d: Buffer): Shot {
  const w = d.readUInt32LE(0);
  const h = d.readUInt32LE(4);
  return { w, h, px: d.subarray(d.length - w * h * 4) };
}
const at = (s: Shot, x: number, y: number) => {
  const i = (y * s.w + x) * 4;
  return [s.px[i]!, s.px[i + 1]!, s.px[i + 2]!] as const;
};
/** The splash's light background (#FFFFFF, the page's #ffffff) */
const light = (c: readonly number[]) => c.every((v) => v >= 235);
/** The cube's colours (its faces' rose-to-coral, lib/brand.ts), not their soft edges */
const brand = (c: readonly number[]) => c[0]! > 180 && c[1]! < 170 && c[2]! < 170;

/** Where the cube's middle is, from its top, in its widths (mark.svg: as tall as wide, near enough) */
const CUBE_MIDDLE = 0.5;

/** The app's WebView on the screen, and the screen's height (device px) */
async function webViewBounds() {
  for (let i = 0; i < 5; i++) {
    let ui = '';
    try {
      sh('uiautomator dump /sdcard/start-splash.xml >/dev/null');
      ui = sh('cat /sdcard/start-splash.xml');
    } catch {
      // another dump at the same time (Playwright's driver letting go), or the phone busy: again
    }
    const m = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(
      ui,
    );
    if (m) {
      const size = /(\d+)x(\d+)/.exec(sh('wm size').split('\n').at(-1)!)!;
      return { top: Number(m[2]), bottom: Number(m[4]), h: Number(size[2]) };
    }
    await sleep(1000);
  }
  throw new Error('no WebView on screen');
}

type Frame =
  | { kind: 'away' | 'empty' | 'other'; t: number }
  | { kind: 'splash'; t: number; width: number; top: number };

/** What a frame shows; `t` ms since the burst's start */
function judge(s: Shot, t: number): Frame {
  // The app's window: its edges in the background (not the launcher, not the splash fading in).
  const edges = [0.05, 0.95].flatMap((fx) =>
    [0.3, 0.7].map((fy) => at(s, Math.round(s.w * fx), Math.round(s.h * fy))),
  );
  if (!edges.every(light)) return { kind: 'away', t };
  // The middle of the screen, every other pixel
  let n = 0,
    other = 0,
    left = s.w,
    right = -1,
    top = s.h;
  for (let y = Math.round(s.h * 0.25); y < s.h * 0.75; y += 2)
    for (let x = Math.round(s.w * 0.15); x < s.w * 0.85; x += 2) {
      const c = at(s, x, y);
      if (brand(c)) {
        n++;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
      } else if (!light(c)) other++;
    }
  if (n + other < 20) return { kind: 'empty', t };
  // The cube's soft edges aren't brand nor background: a few; the app's text, many.
  if (n >= 50 && other < n * 0.3) return { kind: 'splash', t, width: right - left, top };
  return { kind: 'other', t };
}

/** A cold start, filmed: the frames, judged */
async function filmStart(): Promise<Frame[]> {
  sh(`am force-stop ${PKG}`);
  sh('input keyevent KEYCODE_HOME');
  await sleep(1500);
  const burst = spawn('adb', [
    '-s',
    SERIAL!,
    'shell',
    `for i in $(seq ${FRAMES}); do date +%s%N; screencap ${TMP}/ss$i.raw; done`,
  ]);
  let stamps = '';
  burst.stdout.on('data', (d: Buffer) => (stamps += String(d)));
  const done = new Promise((r) => burst.on('exit', r));
  await sleep(300);
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  await done;
  const times = stamps
    .trim()
    .split(/\s+/)
    .map((t) => Number(BigInt(t) / 1_000_000n));
  const keep = process.env.SPLASH_KEEP;
  if (keep) mkdirSync(keep, { recursive: true });
  const frames = times.map((t, i) => {
    const raw = execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'cat', `${TMP}/ss${i + 1}.raw`], {
      maxBuffer: 64 << 20,
    });
    if (keep) writeFileSync(join(keep, `${Date.now()}-${t - times[0]!}.raw`), raw);
    return judge(rawShot(raw), t - times[0]!);
  });
  sh(`rm -f ${TMP}/ss*.raw`);
  return frames;
}

const describe = (f: Frame) =>
  f.kind === 'splash' ? `${f.t}ms cube ${f.width}w@${f.top}` : `${f.t}ms ${f.kind}`;

async function main() {
  if (!args['skip-build'] || !existsSync(APK)) {
    log('building the debug APK (a few minutes)');
    execFileSync(
      join(import.meta.dirname, '../../../dev/heavy'),
      [join(import.meta.dirname, 'build-debug.sh'), 'http://localhost:1', APK],
      {
        stdio: 'inherit',
      },
    );
  }
  sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
  adb('install', '-r', '-g', APK);
  sh('cmd uimode night no');
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
  // Once, so the next starts open the app (no account: the start screen's Get started).
  const [device] = (await _android.devices()).filter((d) => d.serial() === SERIAL);
  if (!device) throw new Error(`Playwright doesn't see ${SERIAL}`);
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null`);
  const web = await (await device.webView({ pkg: PKG }, { timeout: 60_000 })).page();
  await web.getByTestId('start-go').click({ timeout: 60_000 });
  await web.getByRole('heading', { level: 1 }).waitFor({ timeout: 60_000 });
  await sleep(2000);
  await device.close();
  // Below 140, Capacitor's SystemBars pads the WebView for the system bars (the page isn't under
  // them) and lays it out again as Android's splash goes: the WebView shows one empty frame then,
  // whatever the page has drawn (the emulator's 133). From 140 (phones) it isn't padded.
  const webView = Number(
    /Current WebView package \(name, version\): \([^,]+, (\d+)\./.exec(
      sh('dumpsys webviewupdate'),
    )?.[1] ?? 0,
  );
  log(`WebView ${webView}`);
  // The page's middle on the screen (device px)
  const { top, bottom, h } = await webViewBounds();
  const page = (top + bottom) / 2;

  for (let i = 1; i <= STARTS; i++) {
    const frames = await filmStart();
    const trace = frames.map(describe).join(', ');
    log(`start ${i}: ${trace}`);
    const first = frames.findIndex((f) => f.kind === 'splash');
    const last = frames.findLastIndex((f) => f.kind === 'splash');
    const splash = frames.filter((f) => f.kind === 'splash');
    if (splash.length < 2) {
      check(`start ${i}: the splash was filmed`, false, trace);
      continue;
    }
    const empty = frames.slice(first, last).filter((f) => f.kind === 'empty');
    if (webView >= 140)
      check(
        `start ${i}: no empty page between the splashes`,
        !empty.length,
        empty.map(describe).join(', '),
      );
    else if (empty.length)
      log(
        `start ${i}: empty (not judged on WebView ${webView}): ${empty.map(describe).join(', ')}`,
      );
    const s0 = splash[0]!;
    const resized = splash.filter((f) => Math.abs(f.width - s0.width) > s0.width * 0.08);
    check(
      `start ${i}: the cube keeps its size`,
      !resized.length,
      resized.length ? `first ${describe(s0)}; then ${resized.map(describe).join(', ')}` : '',
    );
    // Its middle: the screen's (Android's splash) or the page's. They're one on phones, whose
    // WebView (≥ 140) draws the page under the system bars; the emulator's (133) is below the
    // status bar, its middle lower. Android's splash and the page's last frame must be there. In
    // between, the emulator's WebView loses its padding for the bars for a frame or two now and
    // then (on main too, more under load): those frames are printed, not judged. (A real
    // phone showed the page's first frame laid out above the navigation bar, then under it:
    // SystemBars' initialViewportFitValueHint.)
    const placed = (f: Frame) =>
      f.kind === 'splash' &&
      [h / 2, page].some((y) => Math.abs(f.top + f.width * CUBE_MIDDLE - y) <= 12);
    const ends = [splash[0]!, splash.at(-1)!].filter((f) => !placed(f));
    const blips = splash.slice(1, -1).filter((f) => !placed(f));
    check(
      `start ${i}: the cube stays in the middle`,
      !ends.length,
      `screen ${h / 2}, page ${page}` +
        (ends.length ? `; off: ${ends.map(describe).join(', ')}` : '') +
        (blips.length ? `; blips (not judged): ${blips.map(describe).join(', ')}` : ''),
    );
    check(`start ${i}: the app shows`, frames.at(-1)!.kind === 'other', describe(frames.at(-1)!));
  }
}

try {
  await main();
} catch (err) {
  check(
    'test ran to the end',
    false,
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
for (const f of failed) console.log(`FAILED: ${f.step} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
