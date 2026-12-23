// THROWAWAY (cloud/web-back-emulator): Back in the web-based Android app, by the key and by the
// edge gesture. DRY=<url> runs the same steps in desktop Chromium as a phone (history.back()).
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { _android, chromium } from '@playwright/test';

const DRY = process.env.DRY;
const PKG = 'com.ensydo.app';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 64 << 20 });
const sh = (c) => adb('shell', c).toString().trim();
const lines = [];
let bad = 0;
const check = (what, ok, detail = '') => {
  if (!ok) bad++;
  lines.push(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`);
  console.log(lines.at(-1));
};
const until = async (f, ms = DRY ? 15000 : 40000) => {
  const end = Date.now() + ms;
  let last;
  do {
    last = await f().catch(() => false);
    if (last) return last;
    await sleep(200);
  } while (Date.now() < end);
  return last;
};

let page, browser, W, H, version = 'dry run';
if (DRY) {
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
  page = await ctx.newPage();
  await page.goto(DRY);
} else {
  version = `Android ${sh('getprop ro.build.version.release')}`;
  [W, H] = sh('wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
  sh('input keyevent KEYCODE_WAKEUP');
  sh('wm dismiss-keyguard');
  sh('cmd overlay enable com.android.internal.systemui.navbar.gestural || true');
  sh('settings put system screen_off_timeout 1800000');
  await sleep(4000);
}
const start = () => sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
const front = () => sh('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -1').includes(PKG);
if (!DRY) {
  start();
  const [device] = (await _android.devices()).filter((d) => d.serial() === process.env.ANDROID_SERIAL);
  page = await (await device.webView({ pkg: PKG }, { timeout: 90000 })).page();
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 600)));
  page.on('pageerror', (e) => console.log('pageerror:', String(e.stack ?? e).slice(0, 600)));
  version += `, WebView ${await page.evaluate(() => navigator.userAgent.match(/Chrome\/(\d+)/)?.[1])}`;
}
page.setDefaultTimeout(DRY ? 30000 : 60000);
console.log(`--- ${version}`);

const screen = () => {
  const raw = adb('exec-out', 'screencap');
  const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4);
  return { w, h, px: raw.subarray(raw.length - w * h * 4) };
};
/** How much of the screen right of the gesture's arrow differs, 0–1 */
const differs = (a, b) => {
  let n = 0, d = 0;
  for (let y = Math.round(a.h * 0.08); y < a.h * 0.95; y += 4)
    for (let x = Math.round(a.w * 0.45); x < a.w; x += 4) {
      const i = (y * a.w + x) * 4;
      n++;
      if (Math.abs(a.px[i] - b.px[i]) + Math.abs(a.px[i + 1] - b.px[i + 1]) + Math.abs(a.px[i + 2] - b.px[i + 2]) > 24) d++;
    }
  return d / n;
};
let moved = null;
async function back(how) {
  if (DRY) return void (await page.evaluate(() => history.back()));
  if (how === 'key') return void sh('input keyevent KEYCODE_BACK');
  const y = Math.round(H * 0.45);
  await sleep(900);
  const before = screen();
  const x = Math.round(W * 0.4);
  sh(`input motionevent DOWN 2 ${y}; for i in 1 2 3 4 5 6; do input motionevent MOVE $((${x} * i / 6)) ${y}; done`);
  await sleep(500);
  moved = differs(before, screen());
  sh(`input motionevent UP ${x} ${y}`);
}

const keyboard = () => !DRY && sh('dumpsys input_method').includes('mInputShown=true');
/** Focus out of the text and the keyboard away, so the next Back is the page's, not the keyboard's. */
async function noKeyboard() {
  await page.evaluate(() => document.activeElement?.blur());
  if (!(await until(async () => !keyboard(), 15000))) lines.push('note: the keyboard stayed'), console.log(lines.at(-1));
  await sleep(500);
}
async function shot(name) {
  if (DRY) return;
  const jpg = await page.screenshot({ type: 'jpeg', quality: 35, scale: 'css' }).catch(() => null);
  if (jpg) console.log(`SHOT ${name} ${jpg.toString('base64')}`);
}
const at = () => page.evaluate(() => location.pathname);
const count = (l) => l.filter({ visible: true }).count();
const settings = page.getByTestId('settings-title');
const card = page.getByTestId('inline-detail');
const sheet = page.getByTestId('account-sheet');
const places = page.getByTestId('nav-menu-places');
const today = () => page.evaluate(() => document.querySelector('h1')?.textContent?.trim());

async function openPlaces() {
  await until(async () => {
    if ((await page.getByTestId('fab-places').getAttribute('aria-expanded')) !== 'true')
      await page.getByTestId('fab-places').click();
    await sleep(700);
    return (await count(places)) > 0;
  });
}
async function view(name) {
  await openPlaces();
  await places.getByTestId('all-lists-box').getByRole('link', { name: new RegExp(`^${name}`) }).first().click();
  if (!(await until(async () => (await today()) === name && !(await count(places))))) throw new Error(`${name} did not open`);
}

/** Opens a layer, goes Back once, and expects only that layer gone and the app still in front. */
async function layer(name, how, open, isOpen, path) {
  await open();
  if (!(await until(isOpen))) { await shot(`${how}-${name}-not-open`); return check(`${how}: ${name}`, false, 'did not open'); }
  await sleep(800);
  const typing = keyboard();
  const url = path ?? (await at());
  moved = null;
  await back(how);
  const gone = await until(async () => !(await isOpen()));
  await sleep(600);
  const still = await at();
  check(
    `${how}: Back closes ${name}`,
    !!gone && (DRY || front()) && (path === undefined || still === url),
    `at ${still}${typing ? ', the keyboard was up' : ''}${moved === null ? '' : `, ${(moved * 100).toFixed(1)}% of the screen changed while the finger was held`}`,
  );
  if (!gone) await shot(`${how}-${name}-still-open`);
  if (moved !== null) check(`${how}: no preview while the finger is on ${name}`, moved < 0.02);
}

const dump = (what) => {
  console.log(`note ${what}: ${sh('dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | head -2; true').replace(/\s+/g, ' ')}`);
  console.log(`note ${what}: ${sh('dumpsys window windows | grep -iE "Window #|OnBackInvokedCallbackInfo" | grep -iB1 "OnBackInvoked"; true').replace(/\s+/g, ' ').slice(0, 900)}`);
  console.log(`note ${what}: ${sh('dumpsys input_method | grep -E "mInputShown|mCurFocusedWindow=|mImeWindowVis"; true').replace(/\s+/g, ' ').slice(0, 300)}`);
  console.log(`note ${what}: log ${sh('logcat -d -t 400 -v brief | grep -iE "back(preview|disp|invok)|ImeBack|OnBack" | tail -8; true').replace(/\n/g, ' | ').slice(0, 1500)}`);
};
const browse = async (what, how, times) => {
  for (let i = 1; i <= times; i++) {
    await openPlaces();
    if (!(await until(async () => (await count(places)) > 0))) { check(`${what}: Browse opens ${i}`, false); await shot(`${what}-${i}`); return; }
    await sleep(900);
    sh('logcat -c');
    await back(how);
    const ok = await until(async () => !(await count(places)), 6000);
    check(`${what}, ${how} ${i}: Back closes Browse`, !!ok);
    if (!ok) { dump(what); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); await sleep(1200); }
  }
};
const type = async (text) => {
  await page.getByTestId('fab-add').click();
  await until(() => page.evaluate(() => !!document.activeElement?.closest('input, textarea, [contenteditable]')));
  await until(async () => keyboard(), 12000);
  console.log(`note the keyboard is ${keyboard() ? 'up' : 'not up'}`);
  await sleep(1500);
  await page.keyboard.insertText(text);
  await sleep(500);
};
const attach = async () => {
  start();
  const [device] = (await _android.devices()).filter((d) => d.serial() === process.env.ANDROID_SERIAL);
  page = await (await device.webView({ pkg: PKG }, { timeout: 90000 })).page();
  page.setDefaultTimeout(60000);
  await until(async () => (await today()) === 'Inbox');
  await sleep(4000);
};
try {
  sh('setprop log.tag.CoreBackPreview VERBOSE; setprop log.tag.WindowOnBackDispatcher VERBOSE');
  await page.evaluate(() => {
    localStorage.setItem('ensydo:started', JSON.stringify({ done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: '2026-10-31T00:00:00.000Z' }));
    localStorage.setItem('ensydo:tips', 'false');
  });
  await page.reload();
  await page.getByTestId('start-go').click();
  await until(async () => (await today()) === 'Inbox');
  await sleep(5000);
  dump('at the start');
  await browse('A no keyboard yet', 'key', 3);
  await browse('A no keyboard yet', 'gesture', 1);
  await type('Buy stamps');
  sh('input keyevent KEYCODE_BACK');
  check('B Back hides the keyboard', !!(await until(async () => !keyboard(), 8000)));
  await sleep(1500);
  for (let i = 0; i < 4 && (await count(page.getByTestId('new-task-card'))); i++) { sh('input keyevent KEYCODE_BACK'); await sleep(2500); }
  check('B Back closes the new task card', !(await count(page.getByTestId('new-task-card'))));
  dump('after the keyboard');
  await page.keyboard.press('Escape'); await sleep(1500);
  await browse('B keyboard hidden by Back', 'key', 2);
  await type('Call Mara');
  await page.keyboard.press('Enter'); await sleep(2000);
  await noKeyboard();
  for (let i = 0; i < 3 && (await count(page.getByTestId('new-task-card'))); i++) { await page.keyboard.press('Escape'); await sleep(1500); }
  await browse('C keyboard hidden by the page', 'key', 2);
  await browse('C keyboard hidden by the page', 'gesture', 1);
  sh('input keyevent KEYCODE_HOME'); await sleep(2000); start(); await sleep(3000);
  await browse('D after Home and back', 'key', 2);
  sh(`am force-stop ${PKG}`); await sleep(1500); await attach();
  await browse('E after a restart', 'key', 2);
} catch (e) {
  check('the script ran to its end', false, String(e?.stack ?? e).slice(0, 700));
  await shot('end'); dump('end');
}
console.log(`--- ${version}: ${lines.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
