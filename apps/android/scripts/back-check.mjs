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
const until = async (f, ms = 15000) => {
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
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 860 } });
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
  version += `, WebView ${await page.evaluate(() => navigator.userAgent.match(/Chrome\/(\d+)/)?.[1])}`;
}
page.setDefaultTimeout(30000);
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
      await page.getByTestId('fab-places').tap();
    await sleep(700);
    return (await count(places)) > 0;
  });
}
async function view(name) {
  await openPlaces();
  await places.getByTestId('all-lists-box').getByRole('link', { name: new RegExp(`^${name}`) }).first().tap();
  await until(async () => (await today()) === name && !(await count(places)));
}

/** Opens a layer, goes Back once, and expects only that layer gone and the app still in front. */
async function layer(name, how, open, isOpen, path) {
  await open();
  if (!(await until(isOpen))) return check(`${how}: ${name}`, false, 'did not open');
  await sleep(800);
  const url = path ?? (await at());
  moved = null;
  await back(how);
  const gone = await until(async () => !(await isOpen()));
  await sleep(600);
  const still = await at();
  check(
    `${how}: Back closes ${name}`,
    !!gone && (DRY || front()) && (path === undefined || still === url),
    `at ${still}${moved === null ? '' : `, ${(moved * 100).toFixed(1)}% of the screen changed while the finger was held`}`,
  );
  if (moved !== null) check(`${how}: no preview while the finger is on ${name}`, moved < 0.02);
}

try {
  await page.getByTestId('start-go').tap();
  await until(async () => (await today()) === 'Inbox');
  await sleep(2500);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.first().tap();
  await sleep(800);
  await page.getByTestId('fab-add').tap();
  await until(() => page.evaluate(() => !!document.activeElement?.closest('input, textarea, [contenteditable]')));
  await page.keyboard.insertText('Buy stamps');
  await page.keyboard.press('Enter');
  await until(async () => (await page.getByText('Buy stamps').filter({ visible: true }).count()) > 0);
  await sleep(1000);
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 3 && (await page.getByTestId('new-task-card').filter({ visible: true }).count()); i++) {
    await back('key');
    await sleep(1200);
  }
  await view('Today');
  await view('Inbox');
  for (const how of DRY ? ['key'] : ['key', 'gesture']) {
    const inbox = await at();
    await layer('the open task card', how, async () => {
      await page.getByText('Buy stamps').filter({ visible: true }).first().tap();
      await until(async () => (await count(card)) > 0);
      await sleep(600);
      await page.evaluate(() => document.activeElement?.blur());
    }, async () => (await count(card)) > 0, inbox);
    await layer('Browse', how, openPlaces, async () => (await count(places)) > 0, inbox);
    const openSheet = async () => {
      await openPlaces();
      await places.getByTestId('sidebar-account').tap();
    };
    await layer('the account sheet', how, openSheet, async () => (await count(sheet)) > 0);
    for (let i = 0; i < 2 && (await count(places)); i++) { await back('key'); await sleep(900); }
    // Settings, a page in it, then Back twice.
    await openSheet();
    await sheet.getByText('Settings', { exact: true }).first().tap();
    await until(async () => (await count(settings)) > 0);
    await layer('a page of Settings', how, () => page.getByRole('tab', { name: 'About' }).tap(),
      async () => (await settings.first().textContent())?.trim() === 'About');
    await layer('Settings', how, async () => {}, async () => (await count(settings)) > 0);
    for (let i = 0; i < 2 && ((await count(sheet)) || (await count(places))); i++) { await back('key'); await sleep(900); }
    check(`${how}: the list is there again`, (await today()) === 'Inbox', `${await today()}, ${await at()}`);
    await view('Today');
    await back(how);
    check(`${how}: Back goes to the page before`, !!(await until(async () => (await today()) === 'Inbox')), `${await today()}`);
  }
  if (!DRY) {
    for (const how of ['key', 'gesture']) {
      let steps = 0;
      while (front() && steps < 15) { await back(how); await sleep(1500); steps++; }
      check(`${how}: at the root Back leaves the app`, !front(), `after ${steps}`);
      const pid = sh(`pidof ${PKG} || true`);
      start();
      await sleep(3000);
      check(`${how}: it comes back warm`, front() && !!pid && sh(`pidof ${PKG} || true`) === pid && !!(await until(async () => (await today()) !== undefined)), `${await today()}`);
      // Something to go back from, for the next round.
      if (how === 'key') { await view('Today'); await view('Inbox'); }
    }
    const crash = sh('logcat -d -b crash | tail -20');
    check('no crash', !crash.includes(PKG), crash.slice(0, 600));
  }
} catch (e) {
  check('the script ran to its end', false, String(e).slice(0, 700));
  console.log(await page.evaluate(() => `${location.pathname}\n${document.body.innerText.slice(0, 1200)}`).catch(String));
}
if (process.env.SUMMARY) appendFileSync(process.env.SUMMARY.startsWith('/repo') ? process.env.SUMMARY : process.env.SUMMARY, `### Back, ${version}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\n`);
console.log(`--- ${version}: ${lines.length - bad} passed, ${bad} failed`);
await browser?.close();
process.exit(bad ? 1 : 0);
