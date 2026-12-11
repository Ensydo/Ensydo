/**
 * The window under the app's page has the page's colour (YHRwKuaI, 4Q9pJpcs): what shows below
 * the page while the keyboard rises (the page is already shorter, the keyboard not up yet) and,
 * on WebViews that don't draw the page under the system bars (the emulator's 133), behind the
 * status and navigation bars. On an emulator with the debug APK; no server (the app runs without
 * an account).
 *
 *   ANDROID_SERIAL=emulator-5610 pnpm -C apps/android test:window-color \
 *     [--skip-build] [--no-install]
 *
 * ENSYDO_TEST_APK picks the APK (default test/out/ensydo-debug.apk, built when missing);
 * WINDOW_COLOR_KEEP=<dir> keeps failing frames there (raw: width, height, then RGBA rows).
 *
 * The page sends its background on every theme change (`native/index.ts` followTheme →
 * NativePlugin.windowColor). Capacitor's SystemBars sets the window's background to the theme's
 * `windowBackground` (AppCompat's #303030 / #fafafa) on its start, on every setStyle (followTheme
 * calls it right after) and on configuration changes (the phone's dark mode): it must not win.
 *
 * Cases, each judged on the phone's pixels against the page's colour as the page reports it:
 * the phone light with the theme on System; Dark picked in the app while it runs; the phone
 * switched to dark while it runs with Light picked; a cold start with Dark picked on a light
 * phone. Each: the strips behind the bars, and every frame (raw screencaps in a burst, the
 * phone's animations slowed 20×) between the page's resize and the keyboard being up while +
 * makes it rise: the rows from the page's bottom down to the keyboard, which must come right
 * where the page's colour ends. A try with no such frame goes again (3 at most). Last, a control:
 * the window made magenta on purpose must be caught.
 *
 * The page is driven over raw CDP: Playwright's `webView().page()` emulates
 * `prefers-color-scheme: light` while attached, so the page it shows isn't the phone's.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    'skip-build': { type: 'boolean', default: false },
    // The app installed already: its data wiped instead (each install grows the emulator's memory).
    'no-install': { type: 'boolean', default: false },
  },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
const PKG = 'com.ensydo.app';
const APK = process.env.ENSYDO_TEST_APK ?? join(import.meta.dirname, 'out/ensydo-debug.apk');
/** Animations this many times slower (WINDOW_COLOR_SLOW): a burst of screencaps sees the keyboard rise */
const SLOW = Number(process.env.WINDOW_COLOR_SLOW ?? 20);
/** The keyboard's flat top edge (its toolbar's background above the icons) is shorter (px) */
const FLAT_EDGE = 40;
/** Frames in a burst, where the phone keeps them meanwhile */
const FRAMES = 14;
const TMP = '/data/local/tmp';
/** How far a pixel may be from the page's colour (per channel) */
const NEAR = 3;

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

// --- The page, over raw CDP -------------------------------------------------------------------

let ws: WebSocket | null = null;
let nextId = 1;
const port = 9300 + (Number(SERIAL.replace(/\D/g, '')) % 100);

/** Connects to the app's page (its process started afresh or not) */
async function connect() {
  ws?.close();
  ws = null;
  for (let i = 0; i < 60; i++) {
    try {
      const pid = sh(`pidof ${PKG}`).split(/\s+/)[0];
      if (pid) {
        adb('forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
        const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
          type: string;
          url: string;
          webSocketDebuggerUrl: string;
        }[];
        const page = targets.find(
          (t) => t.type === 'page' && t.url.startsWith('https://localhost'),
        );
        if (page) {
          const socket = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((ok, fail) => {
            socket.addEventListener('open', ok);
            socket.addEventListener('error', fail);
          });
          ws = socket;
          return;
        }
      }
    } catch {
      // not there yet
    }
    await sleep(1000);
  }
  throw new Error("the app's page didn't show up for CDP");
}

function send<T = unknown>(method: string, params: object = {}): Promise<T> {
  const id = nextId++;
  const socket = ws!;
  return new Promise((done, fail) => {
    const on = (e: MessageEvent) => {
      const m = JSON.parse(String(e.data)) as {
        id?: number;
        result?: T;
        error?: { message: string };
      };
      if (m.id !== id) return;
      socket.removeEventListener('message', on);
      if (m.error) fail(new Error(`${method}: ${m.error.message}`));
      else done(m.result!);
    };
    socket.addEventListener('message', on);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

/** Evaluates `expr` in the page (promises awaited), its value back as JSON */
async function js<T>(expr: string): Promise<T> {
  const r = await send<{
    result: { value?: T };
    exceptionDetails?: { exception?: { description?: string } };
  }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails)
    throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description}`);
  return r.result.value as T;
}

async function until(what: string, test: () => Promise<boolean>, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300))
    if (await test().catch(() => false)) return;
  throw new Error(`timed out waiting for ${what}`);
}

const click = (sel: string) =>
  js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.click(); return 1 })()`);
const shown = (sel: string) =>
  js<boolean>(`!!document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`);

/** What the page says it looks like: its background as drawn ([r, g, b]), height, theme */
const pageState = () =>
  js<{ rgb: number[]; h: number; dpr: number; dark: boolean }>(`(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return {
      rgb: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3),
      h: innerHeight,
      dpr: devicePixelRatio,
      dark: document.documentElement.classList.contains('dark'),
    };
  })()`);

/** The app started (afresh), on its Inbox */
async function launch() {
  sh(`am force-stop ${PKG}`);
  sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
  await connect();
  await until('the app to start', async () => {
    if (await shown('[data-testid=fab-add]')) return true;
    const start = await js<boolean>(
      `(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Get started'); b?.click(); return !!b })()`,
    );
    if (start) log('Get started');
    return false;
  });
  // (Its first theme sent, the start's motion done.)
  await sleep(1500);
}

/** Light, Dark or System picked where a person picks it: Tools › This device › Theme */
async function pickTheme(label: 'Light' | 'Dark' | 'System') {
  await click('[data-testid=fab-tools]');
  await until('the tools', () => shown('[data-testid=nav-account]'));
  await click('[data-testid=nav-account]');
  const radio = `[data-testid=account-theme] [role=radio][aria-label=${label}]`;
  await until('the account sheet', () => shown(radio));
  await click(radio);
  await sleep(500);
  sh('input keyevent KEYCODE_BACK');
  await until('the sheet to close', async () => !(await shown(radio)));
  await sleep(1000);
}

// --- The phone's pixels -----------------------------------------------------------------------

type Shot = { w: number; h: number; px: Buffer };
/** A raw screencap: RGBA rows after a small header */
function screencap(): Shot {
  return rawShot(
    execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'screencap'], { maxBuffer: 64 << 20 }),
  );
}
function rawShot(d: Buffer): Shot {
  const w = d.readUInt32LE(0);
  const h = d.readUInt32LE(4);
  return { w, h, px: d.subarray(d.length - w * h * 4) };
}
const at = (s: Shot, x: number, y: number) => {
  const i = (y * s.w + x) * 4;
  return [s.px[i]!, s.px[i + 1]!, s.px[i + 2]!];
};
const near = (a: number[], b: number[], d = NEAR) => a.every((v, i) => Math.abs(v - b[i]!) <= d);
const hex = (c: number[]) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
/** Columns a row is judged at */
const xs = (s: Shot) =>
  [8, 0.1, 0.25, 0.5, 0.75, 0.9].map((f) => (f < 1 ? Math.round(s.w * f) : f)).concat(s.w - 9);

/** The first pixel of rows [from, to) at the judged columns that isn't `rgb`, or null */
function offRow(s: Shot, from: number, to: number, rgb: number[]) {
  for (let y = from; y < to; y++)
    for (const x of xs(s)) if (!near(at(s, x, y), rgb)) return { x, y, got: hex(at(s, x, y)) };
  return null;
}

/** The first row in [from, to) with a judged pixel that isn't `rgb` (`to` if none) */
function firstOff(s: Shot, from: number, to: number, rgb: number[]) {
  for (let y = from; y < to; y++) if (xs(s).some((x) => !near(at(s, x, y), rgb))) return y;
  return to;
}

/** How many rows from `from` on are flat (every judged pixel alike) and not `rgb` */
function flatRun(s: Shot, from: number, to: number, rgb: number[]) {
  let y = from;
  for (; y < to; y++) {
    const first = at(s, xs(s)[0]!, y);
    if (near(first, rgb) || !xs(s).every((x) => near(at(s, x, y), first))) break;
  }
  return y - from;
}

/**
 * The WebView's place on the screen (device px), as Android lays it out. An emulator on a busy
 * box can put "System UI isn't responding" over it: waited for.
 */
async function webViewBounds() {
  for (let i = 0; i < 5; i++) {
    let ui = '';
    try {
      sh('uiautomator dump /sdcard/window-color.xml >/dev/null');
      ui = sh('cat /sdcard/window-color.xml');
    } catch {
      // another dump at the same time, or the phone too busy: again
    }
    const m = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(
      ui,
    );
    if (m) return { top: Number(m[2]), bottom: Number(m[4]) };
    const wait = /text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(ui);
    if (wait) {
      log("a dialog over the app: 'Wait'");
      sh(
        `input tap ${(Number(wait[1]) + Number(wait[3])) >> 1} ${(Number(wait[2]) + Number(wait[4])) >> 1}`,
      );
    }
    await sleep(1000);
  }
  throw new Error('no WebView on screen');
}

/** The phone's animations SLOW× slower (the keyboard's too), or as they were */
const slow = (on: boolean) => {
  for (const s of [
    'window_animation_scale',
    'transition_animation_scale',
    'animator_duration_scale',
  ])
    sh(`settings put global ${s} ${on ? SLOW : 1}`);
};

const keyboardDrawn = () => /mHasSurface=true/.test(sh('dumpsys window InputMethod'));

/**
 * One case: the page's colour must be what's behind the bars and below the page while the
 * keyboard rises.
 */
async function judge(name: string) {
  const page = await pageState();
  const want = page.rgb;
  const label = `${name} (page ${page.dark ? 'dark' : 'light'} ${hex(want)})`;

  // Behind the bars: on WebViews that pad the page out of them (the emulator's), the window.
  const full = await webViewBounds();
  const still = screencap();
  if (full.top > 4 || full.bottom < still.h - 4) {
    const off =
      (full.top > 4 ? offRow(still, 0, 4, want) : null) ??
      (full.bottom < still.h - 4 ? offRow(still, still.h - 4, still.h, want) : null);
    check(`${label}: behind the bars`, !off, off ? JSON.stringify(off) : '');
  }

  // The keyboard rises fast even slowed down: a try none of whose frames came between the
  // page's resize and the keyboard being up goes again.
  let r!: Awaited<ReturnType<typeof rise>>;
  for (let i = 0; i < 3; i++) {
    r = await rise(want, full);
    if (r.seen || r.bad.length) break;
    log(`no frame showed the band (${r.trace}), once more`);
  }
  check(
    `${label}: below the page while the keyboard rises`,
    r.seen > 0 && !r.bad.length,
    `${r.seen} frames showed the band in the page's colour${r.bad.length ? `; ${r.bad.slice(0, 3).join('; ')}` : ''} (${r.trace})`,
  );
}

/**
 * + tapped, the keyboard rises: a burst of frames meanwhile. Each frame after the page's resize
 * with the keyboard not up yet is judged: the rows between them must be `want`.
 */
async function rise(want: number[], full: { bottom: number }) {
  // + : the keyboard rises, a burst of frames meanwhile (taken on the phone: ~0.4 s each, a
  // third of what pulling each takes), each with the phone's time it started at.
  await js(
    `(window.wcResized_ = null, addEventListener('resize', () => (window.wcResized_ ??= Date.now())), 1)`,
  );
  const plus = await js<{ x: number; y: number }>(
    `(() => { const r = document.querySelector('[data-testid=fab-add]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
  );
  // A tap: down and up at once (a busy emulator's late `touchEnd` made a long press: its menu).
  const now = Date.now() / 1000;
  await send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [plus],
    timestamp: now,
  });
  await send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: now + 0.05,
  });
  const title = '[data-testid=new-task-card] [data-detail-title]';
  await until('the new task', () => shown(title), 10_000);
  // The keyboard comes for the focused title: the burst starts right before.
  slow(true);
  const burst = spawn('adb', [
    '-s',
    SERIAL!,
    'shell',
    `for i in $(seq ${FRAMES}); do date +%s%N; screencap ${TMP}/wc$i.raw; done`,
  ]);
  let stamps = '';
  burst.stdout.on('data', (d: Buffer) => (stamps += String(d)));
  const burstDone = new Promise((r) => burst.on('exit', r));
  await sleep(300);
  await js(`(document.querySelector(${JSON.stringify(title)}).focus(), 1)`);
  await burstDone;
  await until('the keyboard', async () => keyboardDrawn(), 10_000);
  await sleep(3000);
  slow(false);
  const resizedAt = await js<number | null>('window.wcResized_');
  // The page's bottom, now that the keyboard has made it shorter: the band starts there.
  const { bottom: top } = await webViewBounds();
  if (top > full.bottom - 200 || !resizedAt)
    throw new Error(`the keyboard didn't resize the page (${top}, ${resizedAt})`);
  const times = stamps
    .trim()
    .split(/\s+/)
    .map((t) => Number(BigInt(t) / 1_000_000n));
  const frames = times.map((t, i) => ({
    t,
    shot: rawShot(
      execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'cat', `${TMP}/wc${i + 1}.raw`], {
        maxBuffer: 64 << 20,
      }),
    ),
  }));
  sh(`rm -f ${TMP}/wc*.raw`);

  let seen = 0;
  const bad: string[] = [];
  /** Per frame: ms since the page resized, where the band ended (device px) */
  const trace: string[] = [];
  for (const [i, { t, shot: f }] of frames.entries()) {
    // The band: from the page's bottom down to where the page's colour ends (the keyboard's
    // shadow, the keyboard, or a wrong colour). Below it there must be the keyboard.
    const end = firstOff(f, top, full.bottom, want);
    trace.push(`${t - resizedAt}:${end}`);
    // Only once the page has resized (before, it still reaches down there).
    if (t < resizedAt + 50) continue;
    // Below the band, the keyboard: flat only along its top edge (sliding in, it also fades,
    // so it's matched by shape, not colour). A taller flat run in another colour is the window.
    const run = flatRun(f, end, full.bottom, want);
    if (run <= FLAT_EDGE) {
      if (end - top >= 6) seen++;
    } else {
      if (process.env.WINDOW_COLOR_KEEP)
        writeFileSync(
          join(process.env.WINDOW_COLOR_KEEP, `bad-${Date.now()}-${i}.raw`),
          Buffer.concat([Buffer.from(new Uint32Array([f.w, f.h]).buffer), f.px]),
        );
      bad.push(
        `frame ${i}: ${hex(at(f, 8, end))} from ${end} for ${run} rows, below the band from ${top}`,
      );
    }
  }
  // The card dropped, the keyboard gone.
  await js(`(document.activeElement?.blur(), 1)`);
  sh('input keyevent KEYCODE_ESCAPE');
  await until('the keyboard to go', async () => !keyboardDrawn(), 15_000);
  await until('the card to go', async () => !(await shown('[data-testid=new-task-card]')));
  await sleep(1000);
  return {
    seen,
    bad,
    trace: `page's bottom ${top}; frames, ms since its resize:the band's end ${trace.join(' ')}`,
  };
}

async function main() {
  if (!args['skip-build'] || !existsSync(APK)) {
    log('building the debug APK (a few minutes)');
    // No server: the app runs without an account.
    execFileSync(
      join(import.meta.dirname, '../../../dev/heavy'),
      [join(import.meta.dirname, 'build-debug.sh'), 'http://localhost:1', APK],
      {
        stdio: 'inherit',
      },
    );
  }
  sh('cmd uimode night no');
  if (args['no-install']) {
    sh(`pm clear ${PKG}`);
    // (Cleared with the data: install's -g granted it, else Android asks over the app.)
    sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
  } else {
    sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
    adb('install', '-r', '-g', APK);
  }
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
  await launch();
  await judge('phone light, theme System');

  await pickTheme('Dark');
  await judge('Dark picked while it runs');

  await pickTheme('Light');
  sh('cmd uimode night yes');
  await sleep(3000);
  await judge('phone switched to dark while it runs, Light picked');

  await pickTheme('Dark');
  sh('cmd uimode night no');
  await launch();
  await judge('cold start, Dark picked, phone light');

  // Control: the check sees the window. Magenta sent as the page would send its colour.
  await js(`Capacitor.Plugins.Native.windowColor({ color: '#ff00ff' }).then(() => 1)`);
  const page = await pageState();
  const full = await webViewBounds();
  const r = await rise(page.rgb, full);
  check('control: a window in another colour is caught', r.bad.length > 0, r.trace);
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
  (ws as WebSocket | null)?.close();
  try {
    slow(false);
    adb('forward', '--remove', `tcp:${port}`);
  } catch {
    // the device went away
  }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
for (const f of failed) console.log(`FAILED: ${f.step} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
