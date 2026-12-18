/**
 * Large fonts in the real WebView (sxMMh4jY): the app under Android's own Font size and Display
 * size, set with adb, judged on what the page draws. Android hands Font size to the WebView as text
 * zoom (every font size f times larger, boxes and icons not); Display size makes everything larger
 * and the page narrower (412 → 320 px on a Pixel 7 at its largest).
 *
 *   ANDROID_SERIAL=emulator-5600 pnpm -C apps/android exec tsx test/large-fonts.ts \
 *     [--apk out.apk] [--shots dir]
 *
 * The APK: `test/build-debug.sh http://localhost:9060` (TEST_INSTANCE 27's e2e server, which this
 * starts; its port is the APK's). Signs up a user with lists through the CLI, logs in, then for
 * each setting (default; Font 1.3×; Font 2× with Display size largest) checks:
 * - app.html's measured font scale is the phone's;
 * - the bar's names and the header's title show at most 1.3× their size, a task's title f×;
 * - the bar's names don't run into each other (icons only, the open tab's name, when they don't
 *   fit), the header's title and section aren't cut (only the section, when both don't fit);
 * - a settings value isn't cut off (it goes under its label) and a task's When chip stays inside
 *   its card.
 * `--shots` keeps a screenshot of each screen. Restores the phone's settings at the end.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { _android, type AndroidDevice, type Page } from '@playwright/test';
import { signup } from './signup';

const { values: args } = parseArgs({
  options: {
    apk: { type: 'string', default: join(import.meta.dirname, 'out/ensydo-debug.apk') },
    shots: { type: 'string' },
  },
});
const SERIAL = process.env.ANDROID_SERIAL;
if (!SERIAL) throw new Error('Set ANDROID_SERIAL to the emulator to use (adb devices)');
const INSTANCE = 27;
const PORT = 8790 + INSTANCE * 10;
const PKG = 'com.ensydo.app';
const REPO = resolve(import.meta.dirname, '../../..');
const PASSWORD = 'correct horse battery staple';
const ME = `fonts-${Date.now()}@test.example`;
const HOME = join(import.meta.dirname, 'out/large-fonts-cli');
/** At most this much larger than at 1×, a control's label (apps/web kit.css, "Large fonts") */
const CAP = 1.3;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const adb = (...a: string[]) =>
  execFileSync('adb', ['-s', SERIAL!, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const sh = (cmd: string) => adb('shell', cmd);
const cli = (...a: string[]) =>
  execFileSync(
    'pnpm',
    ['--silent', '-C', join(REPO, 'apps/cli'), 'exec', 'tsx', 'src/main.ts', ...a],
    {
      encoding: 'utf8',
      env: { ...process.env, ENSYDO_HOME: HOME, ENSYDO_PASSWORD: PASSWORD },
    },
  ).trim();

const failures: string[] = [];
function check(what: string, ok: boolean, detail: unknown = '') {
  log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures.push(what);
}

let server: ChildProcess | null = null;
async function startServer() {
  server = spawn(join(REPO, 'dev/e2e-server.sh'), [], {
    cwd: REPO,
    env: { ...process.env, TEST_INSTANCE: String(INSTANCE) },
    stdio: ['ignore', 'ignore', 'inherit'],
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

async function device(): Promise<AndroidDevice> {
  const [d] = (await _android.devices()).filter((x) => x.serial() === SERIAL);
  if (!d) throw new Error(`Playwright doesn't see ${SERIAL}`);
  return d;
}

/** A user with lists, sections and dated tasks; the app installed and logged in as them */
async function setUp() {
  mkdirSync(HOME, { recursive: true });
  await signup({ repo: REPO, port: PORT, home: HOME, password: PASSWORD, email: ME });
  for (const l of ['Work', 'Home', 'Groceries']) cli('list', 'add', l);
  const add = (...a: string[]) => cli('add', ...a);
  add('Prepare the roadmap', '--list', 'Work', '--section', 'This week', '--start', 'today');
  add('Book a room for the offsite', '--list', 'Work', '--section', 'This week');
  add('Review the hiring plan with Anna', '--list', 'Work', '--section', 'This week');
  add('Send invoices', '--list', 'Work', '--section', 'This week', '--repeat', 'monthly');
  for (let n = 1; n <= 14; n++) add(`Later task ${n}`, '--list', 'Work', '--section', 'Later');
  add('Call the plumber', '--list', 'Home', '--start', 'today');
  add('Pay the electricity bill', '--start', 'today', '--deadline', 'today 18:00');
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
  sh(`pm uninstall ${PKG} >/dev/null 2>&1 || true`);
  adb('install', '-r', '-g', args.apk!);
  await launch();
  const d = await device();
  const page = await (await d.webView({ pkg: PKG }, { timeout: 60_000 })).page();
  const start = page.getByRole('button', { name: /^Log in( or sign up)?$/ });
  await page.locator('#email').or(start).first().waitFor({ timeout: 60_000 });
  if (await start.isVisible()) await start.click();
  await page.locator('#email').fill(ME);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#password').press('Enter');
  await page.getByText('Pay the electricity bill').first().waitFor({ timeout: 120_000 });
  await sleep(3000);
  await d.close();
}

async function launch() {
  sh(`am force-stop ${PKG}`);
  await sleep(1000);
  sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard');
  sh(`am start -W -n ${PKG}/.MainActivity >/dev/null`);
}

/** What a selector's first visible element computes as its font size, in px */
const fontPx = (page: Page, selector: string) =>
  page
    .locator(selector)
    .filter({ visible: true })
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

type Sizes = { bar: number; title: number; task: number };

async function run(tag: string, font: number, density: string, base?: Sizes): Promise<Sizes> {
  log(`--- ${tag}: Font size ${font}×, Display size ${density}`);
  sh(`settings put system font_scale ${font}`);
  sh(density === 'reset' ? 'wm density reset' : `wm density ${density}`);
  await launch();
  const d = await device();
  const page = await (await d.webView({ pkg: PKG }, { timeout: 60_000 })).page();
  const dir = args.shots ? join(args.shots, tag) : null;
  if (dir) mkdirSync(dir, { recursive: true });
  const shot = async (name: string) => {
    if (!dir) return;
    await sleep(600);
    writeFileSync(
      join(dir, `${name}.png`),
      execFileSync('adb', ['-s', SERIAL!, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }),
    );
  };
  const back = async () => {
    sh('input keyevent KEYCODE_BACK');
    await sleep(900);
  };
  const bar = (name: RegExp) => page.locator('.pill-row').getByRole('button', { name }).first();
  try {
    await page.locator('.pill-row').waitFor({ timeout: 60_000 });
    await bar(/^Inbox/).click();
    await page.getByText('Pay the electricity bill').filter({ visible: true }).first().waitFor();
    await sleep(1500);
    for (
      const skip = page.getByRole('button', { name: 'Skip', exact: true });
      await skip.first().isVisible();
    )
      await skip.first().click();

    const measured = await page.evaluate(() =>
      Number(document.documentElement.dataset.fontScale || 1),
    );
    check(`${tag}: the page measures the phone's font size`, Math.abs(measured - font) < 0.03, {
      measured,
    });

    const sizes = {
      bar: await fontPx(page, '.pill-row .pill-label'),
      title: await fontPx(page, 'main header h1[data-page-title]'),
      task: await fontPx(page, '[data-testid=task] [data-testid=task-title]'),
    };
    if (base) {
      const grew = (k: keyof Sizes) => Math.round((sizes[k] / base[k]) * 100) / 100;
      const label = Math.min(font, CAP);
      // (Not below the WebView's least font size, 8 px before its zoom: 11 px names at 2× show
      // 1.45×, and the bar shows only its icons then.)
      const least = (8 * font) / base.bar;
      check(
        `${tag}: the bar's names grow ${label}×`,
        Math.abs(grew('bar') - Math.max(label, least)) < 0.04,
        grew('bar'),
      );
      // (fitTitle may make a long title smaller: at most.)
      check(
        `${tag}: the page title grows at most ${label}×`,
        grew('title') <= label + 0.04,
        grew('title'),
      );
      check(
        `${tag}: a task's title grows ${font}×`,
        Math.abs(grew('task') - font) < 0.04,
        grew('task'),
      );
    }

    // The bar: names whole and apart, or icons only with the open tab's name.
    const names = async () =>
      page.locator('.pill-row .pill-label').evaluateAll((els) =>
        els
          .filter((el) => (el.parentElement as HTMLElement).offsetParent)
          .map((el) => {
            const r = el.getBoundingClientRect();
            const shown = getComputedStyle(el).visibility !== 'hidden';
            const centre = r.left + r.width / 2;
            return {
              text: el.textContent!.trim(),
              here: el.parentElement!.classList.contains('pill-here'),
              shown,
              cut:
                el.scrollWidth > el.clientWidth + 0.5 &&
                getComputedStyle(el).overflow !== 'visible',
              left: centre - el.scrollWidth / 2,
              right: centre + el.scrollWidth / 2,
            };
          }),
      );
    const barOk = (ls: Awaited<ReturnType<typeof names>>) => {
      const shown = ls.filter((l) => l.shown);
      const apart = shown.every((l, i) => i === 0 || l.left >= shown[i - 1]!.right - 0.5);
      // (The open tab's name always shows; a place that isn't in the bar has none.)
      const here = ls.every((l) => !l.here || l.shown);
      return { ok: here && apart && !shown.some((l) => l.cut), shown: shown.map((l) => l.text) };
    };
    const inbox = barOk(await names());
    check(`${tag}: the bar's names whole and apart`, inbox.ok, inbox.shown);
    await shot('inbox');

    // A task's When chip inside its card.
    await page
      .getByTestId('task-title')
      .filter({ hasText: 'Pay the electricity bill' })
      .first()
      .click();
    const chip = page
      .locator('[data-testid=detail-chips] [data-kind=start]')
      .filter({ visible: true })
      .first();
    await chip.waitFor({ timeout: 10_000 });
    const inCard = await chip.evaluate((el) => {
      const card = el.closest('[data-testid=detail-chips]')!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return r.left >= card.left - 0.5 && r.right <= card.right + 0.5;
    });
    check(`${tag}: the When chip stays inside the card`, inCard);
    await shot('task');
    // (The first Back may only put the keyboard away.)
    for (let i = 0; i < 3 && !(await bar(/^Browse/).isVisible()); i++) await back();

    // A list scrolled past its first section: the header's pill keeps the list's title, whole,
    // and names no section (gJnCcgLc).
    await bar(/^Browse/).click();
    await page.getByText('Work', { exact: true }).filter({ visible: true }).first().click();
    await page.getByText('Book a room for the offsite').first().waitFor();
    await sleep(800);
    const listBar = barOk(await names());
    check(`${tag}: in a list, the bar's names whole and apart`, listBar.ok, listBar.shown);
    await page
      .locator('main .overflow-y-auto')
      .filter({ has: page.getByTestId('task').first() })
      .first()
      .evaluate((el) => el.scrollBy(0, 2000));
    await sleep(800);
    const pill = await page
      .locator('main header')
      .first()
      .evaluate((h) => {
        const h1 = h.querySelector<HTMLElement>('h1[data-page-title]')!;
        // (No functions in here: tsx names them with a helper the page doesn't have.)
        const titleShown = h1.getBoundingClientRect().width > 1;
        return {
          titleShown,
          titleCut: h1.scrollWidth > h1.clientWidth,
          section: !!h.querySelector('[data-testid=header-section]'),
        };
      });
    check(
      `${tag}: the header's title shown whole, no section`,
      pill.titleShown && !pill.titleCut && !pill.section,
      pill,
    );
    await shot('list-scrolled');

    // Settings › Language & region: no value cut off.
    await bar(/^Browse/).click();
    await page.getByTestId('sidebar-account').filter({ visible: true }).first().click();
    await page.getByTestId('open-settings').click();
    await page.getByRole('tab', { name: 'Language & region' }).click();
    await page.getByLabel('Time format').waitFor();
    await sleep(600);
    const cutValues = await page
      .locator('[data-row-target] > span')
      .filter({ visible: true })
      .evaluateAll((els) =>
        els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
      );
    check(`${tag}: no settings value cut off`, cutValues.length === 0, cutValues);
    await shot('settings-general');
    return sizes;
  } finally {
    await d.close();
  }
}

try {
  await startServer();
  await setUp();
  const base = await run('default', 1, 'reset');
  await run('font-1.3', 1.3, 'reset', base);
  await run('font-2-display-largest', 2, '540', base);
} finally {
  sh('settings put system font_scale 1.0');
  sh('wm density reset');
  if (server?.pid) process.kill(-server.pid);
}
log(failures.length ? `RED: ${failures.length} failed` : 'GREEN');
process.exit(failures.length ? 1 : 0);
