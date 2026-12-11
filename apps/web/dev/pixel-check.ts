/**
 * Where a task's title is drawn, pixel for pixel, on every frame of a card in place opening,
 * closing, switching to it, or a new task's card going into its row (docs/motion.md, "Rest on
 * whole pixels"): the motion probe sees boxes, this sees the letters. A title that should stand
 * still but lands a pixel off for a frame is the jitter a 1x screen shows and a phone hides.
 *
 *   pnpm --filter @ensydo/web exec vite dev     (or any dev server; WEB_PORT moves it from 5173)
 *   pnpm --filter @ensydo/server exec tsx ../web/dev/pixel-check.ts http://127.0.0.1:5173
 *
 * Runs the motion lab's stage (no server, demo data) with its animations slowed down (SPEED,
 * 0.2: the app's own animation speed, so its timers wait along; the browser's clock can't be
 * faked for them, Svelte's transitions are Web Animations), and on as many frames as
 * screenshots can be taken it finds the title where it's shown (the card's, else the row's: the one not hidden),
 * screenshots a crop around it and reads which device-pixel rows of the screen its letters cover.
 * It fails (exit 1) on frames where the letters are neither where they were nor where they end
 * (when they move, e.g. a list scrolling at its end: on frames outside that path or going back).
 * Where the title moves with what it's in (a list scrolling at its end, a board, a phone's low
 * task: FOLLOW, by default for those scenarios), each frame's letters are read against the
 * title's own box instead: off is a frame where they sit more than a device pixel away from
 * where they sit in it at rest (before or after), so a title that moves is judged too.
 *
 * (Moves on timers that don't wait along (not `slowed()`) show here as jumps that aren't there at
 * full speed.)
 *
 * SCENARIO=list,sections (motion lab scenarios; `all`: every one with a card in place),
 * SCALES=1,1.25,1.5 (device pixel ratios), ACTIONS=open,close,switch,add (each where the scenario
 * has it), VARIANT=<html[data-title-morph], /dev/title>, VERBOSE=1 (every frame), DUMP=<dir> (a
 * screenshot of the band around the title on every frame).
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { scenarioById, VIEWPORTS, type Scenario } from '../src/lib/motion-lab/scenarios';

type Action = 'open' | 'close' | 'switch' | 'add';

const base = process.argv[2] ?? 'http://127.0.0.1:5173';
const CARD_SCENARIOS = [
  'list',
  'list-end',
  'sections',
  'subtask',
  'board',
  'new',
  'phone-list',
  'phone-sections',
  'phone-low',
  'phone-board',
  'phone-new',
];
const scenarios = (process.env.SCENARIO ?? 'list')
  .split(',')
  .flatMap((id) => (id === 'all' ? CARD_SCENARIOS : [id]))
  .map(scenarioById);
const scales = (process.env.SCALES ?? '1,1.25,1.5').split(',').map(Number);
const wanted = (process.env.ACTIONS ?? 'open,close,switch,add').split(',') as Action[];
const variant = process.env.VARIANT;
const verbose = process.env.VERBOSE === '1';
/** The app's animation speed (the motion lab's): slowed, so the screenshots see most frames */
const speed = Number(process.env.SPEED ?? 0.2);

/** Scenarios whose title moves with what it's in (FOLLOW=1/0 for all) */
const MOVING = ['list-end', 'board', 'phone-low', 'phone-board'];
const follow = (s: Scenario) =>
  process.env.FOLLOW ? process.env.FOLLOW === '1' : MOVING.includes(s.id);

function actionsOf(s: Scenario): Action[] {
  const has = (a: string) => (s.sequence as string[]).includes(a);
  return wanted.filter((a) =>
    a === 'add' ? has('add-enter') : a === 'switch' ? has('switch') : has('open'),
  );
}

/** The device-pixel rows of the screen the letters cover in a crop (dark pixels, light theme) */
async function ink(analyzer: Page, png: Buffer, top: number) {
  const rows = await analyzer.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(img.width, img.height);
    const g = canvas.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    // Ink: darker than halfway between the crop's darkest pixel and its background (letters dimmed
    // or fading are still read; a crop without letters has nothing that dark).
    let min = 255;
    let max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    if (max - min < 60) return null;
    const cut = (min + max) / 2;
    let first = -1;
    let last = -1;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        if ((d[i]! + d[i + 1]! + d[i + 2]!) / 3 < cut) {
          if (first < 0) first = y;
          last = y;
        }
      }
    return first < 0 ? null : [first, last];
  }, png.toString('base64'));
  return rows ? ([top + rows[0]!, top + rows[1]!] as const) : null;
}

/** Where the title with this text is shown now (CSS px, whole): the card's, else the row's */
function where(page: Page, text: string) {
  // (No named functions in here: tsx wraps them in a helper the page doesn't have.)
  return page.evaluate((text) => {
    let el: Element | undefined;
    for (const sel of [
      'main [data-place-card] [data-detail-title]',
      'main [data-testid=task-title]',
    ])
      for (const t of document.querySelectorAll(sel)) {
        const value = (t as HTMLTextAreaElement).value ?? t.textContent;
        const r = t.getBoundingClientRect();
        if (
          !el &&
          value?.trim() === text &&
          r.width > 0 &&
          r.height > 0 &&
          t.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        )
          el = t;
      }
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const top = Math.max(0, Math.floor(r.top) - 6);
    const bottom = Math.min(innerHeight, Math.ceil(r.bottom) + 6);
    const x = Math.max(0, Math.floor(r.left));
    if (bottom - top < 4 || x > innerWidth - 100) return null;
    return { x, y: top, height: bottom - top, box: r.top };
  }, text);
}

async function run(browser: Browser, scenario: Scenario, scale: number, action: Action) {
  const phone = scenario.viewport === 'phone';
  const context = await browser.newContext({
    viewport: VIEWPORTS[scenario.viewport],
    deviceScaleFactor: scale,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await context.newPage();
  await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
  await page.addInitScript(
    ([id, speed]) => {
      window.name = 'motion-stage';
      window.motionLabConfig = { scenario: id, speed, theme: 'light' };
    },
    [scenario.id, speed] as const,
  );
  await page.goto(`${base}/?motion-stage`);
  await page.waitForFunction(() => !!window.motionStage, null, { timeout: 60_000 });
  await page.evaluate(() => window.motionStage!.ready);
  await page.evaluate((v) => {
    if (v) document.documentElement.dataset.titleMorph = v;
  }, variant);
  await page.waitForTimeout(500);
  const act = (a: string) =>
    void page.evaluate((a) => window.motionStage?.act(a as never), a).catch(() => {});
  // What comes before the action, and the title it follows
  let text = scenario.task;
  let go: string;
  if (action === 'open') go = 'open';
  else if (action === 'close') {
    act('open');
    await page.waitForTimeout(1500 / speed);
    go = phone ? 'close-outside' : 'close-escape';
  } else if (action === 'switch') {
    act('open');
    await page.waitForTimeout(1500 / speed);
    text = scenario.other;
    go = 'switch';
  } else {
    act('new');
    await page.waitForTimeout(2500 / speed);
    text = scenario.newTitles![0]!;
    go = 'add-enter';
  }
  const analyzer = await browser.newPage();
  const shot = async () => {
    const at = await where(page, text);
    if (!at) return null;
    const png = await page.screenshot({
      clip: { x: at.x, y: at.y, width: 100, height: at.height },
      animations: 'allow',
      caret: 'hide',
    });
    const rows = await ink(analyzer, png, Math.round(at.y * scale));
    // (FOLLOW: also how far below its box's top they start, in device pixels.)
    return rows ? ([rows[0], rows[1], rows[0] - at.box * scale] as const) : null;
  };
  const dump = process.env.DUMP;
  const tag = `${scenario.id}-${variant ?? 'app'}-${scale}x-${action}`;
  const save = async (i: number) => {
    if (!dump) return;
    const at = await where(page, text);
    const y = Math.max(0, (at?.y ?? 0) - 60);
    await page.screenshot({
      path: `${dump}/${tag}-${String(i).padStart(2, '0')}.png`,
      clip: { x: 0, y, width: VIEWPORTS[scenario.viewport].width, height: 180 },
      animations: 'allow',
      caret: 'hide',
    });
  };
  // (Off the screen, as a phone's board column beside the one shown: into view first.)
  if (!(await where(page, text))) {
    await page.evaluate((text) => {
      for (const t of document.querySelectorAll('main [data-testid=task-title]'))
        if (t.textContent?.trim() === text)
          t.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
    }, text);
    await page.waitForTimeout(500);
  }
  const before = await shot();
  await save(0);
  act(go);
  const frames: (readonly [number, number, number] | null)[] = [];
  // As many as the screenshots allow while it plays (slowed down: SPEED), then a while after.
  const start = Date.now();
  for (let i = 0; i < 120 && Date.now() - start < 600 / speed; i++) {
    frames.push(await shot());
    await save(i + 1);
  }
  await page.waitForTimeout(1500 / speed);
  const after = await shot();
  await context.close();
  await analyzer.close();

  const key = (f: readonly [number, number, number?] | null) => (f ? `${f[0]}-${f[1]}` : 'none');
  const off: number[] = [];
  if (before && after && follow(scenario)) {
    // In its own box: where the letters sit at rest, give or take a device pixel.
    const rest = [before[2], after[2]];
    frames.forEach((f, i) => {
      if (!f || !rest.some((r) => Math.abs(f[2] - r) <= 1)) off.push(i);
    });
  } else if (before && after) {
    const lo = Math.min(before[0], after[0]);
    const hi = Math.max(before[0], after[0]);
    const dir = Math.sign(after[0] - before[0]);
    let last = before[0];
    frames.forEach((f, i) => {
      if (!f) return off.push(i);
      const k = key(f);
      if (k === key(before) || k === key(after)) return (last = f[0]);
      // Standing still: anything else is off. Moving: off its path, or back.
      if (!dir || f[0] < lo || f[0] > hi || Math.sign(f[0] - last) === -dir) off.push(i);
      // (The letters' height must stay what it is, give or take what a move between pixels
      // smears: else something covers them.)
      else if (
        Math.abs(f[1] - f[0] - (before[1] - before[0])) > 2 &&
        Math.abs(f[1] - f[0] - (after[1] - after[0])) > 2
      )
        off.push(i);
      last = f[0];
    });
  }
  const counts = new Map<string, number>();
  for (const f of frames) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  console.log(
    `${scenario.id} ${variant ?? 'app'} ${scale}x ${action}${follow(scenario) ? ' (in its box)' : ''}: before ${key(before)}, after ${key(after)}; ` +
      (verbose
        ? `frames ${frames.map(key).join(' ')}`
        : `frames ${[...counts].map(([k, n]) => `${n}× ${k}`).join(', ')}`) +
      (!before || !after ? ' — title not found' : off.length ? ` — ${off.length} off` : ''),
  );
  return !before || !after ? 1 : off.length;
}

const browser = await chromium.launch();
let failed = 0;
for (const scenario of scenarios)
  for (const scale of scales)
    for (const action of actionsOf(scenario))
      if (await run(browser, scenario, scale, action)) failed++;
await browser.close();
process.exit(failed ? 1 : 0);
