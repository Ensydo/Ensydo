/**
 * The frame telemetry (src/lib/telemetry-frames.ts) end to end: plays the app's main animations on
 * a phone (CPU 4× slower) and prints the `motion …` and `long frame` spans the app would send, and
 * the `interaction …`, `scroll …` and `drag …` ones (telemetry-interactions.ts).
 *
 *   pnpm --filter @ensydo/web build
 *   TEST_INSTANCE=9 pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts
 *   pnpm --filter @ensydo/web exec tsx dev/frames-check.ts http://127.0.0.1:8880
 *
 * The test server collects no telemetry: the page is told it does, and its exports are read here.
 * LOGIN=<email> LIST=<list name>: animates a seeded account's list or board (apps/cli/dev/seed.ts,
 * SECTIONS=5 BOARD=1 for a board) instead of a new account's 25 tasks. SUMMARY=1: a line per span.
 * CPU=1 for the machine's own speed, DESKTOP=1 for a laptop-sized window.
 */
import { chromium, type Page } from '@playwright/test';

const base = process.argv[2] ?? 'http://127.0.0.1:8790';
const cpu = Number(process.env.CPU ?? 4);
const desktop = !!process.env.DESKTOP;
/** LOGIN=<email> LIST=<name>: a seeded account's list instead of a new one */
const login = process.env.LOGIN;
const listName = process.env.LIST ?? '';

type Value = {
  stringValue?: string;
  intValue?: string | number;
  doubleValue?: number;
  boolValue?: boolean;
  arrayValue?: { values?: Value[] };
};
const value = (v: Value): unknown =>
  v.arrayValue
    ? (v.arrayValue.values ?? []).map(value)
    : (v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue);

const spans: { name: string; attrs: Record<string, unknown> }[] = [];

const browser = await chromium.launch();
const ctx = await browser.newContext(
  desktop
    ? { viewport: { width: 1280, height: 800 } }
    : {
        viewport: { width: 412, height: 860 },
        deviceScaleFactor: 2.625,
        hasTouch: true,
        isMobile: true,
      },
);
const page = await ctx.newPage();
await page.route(
  (url) => url.pathname === '/api/me',
  async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const me = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      response: res,
      json: { ...me, telemetry: { available: true, on: true } },
    });
  },
);
await page.route('**/api/telemetry/v1/**', async (route) => {
  const body = route.request().postData();
  if (route.request().url().includes('/traces') && body) {
    const json = JSON.parse(body) as {
      resourceSpans: {
        scopeSpans: { spans: { name: string; attributes: { key: string; value: Value }[] }[] }[];
      }[];
    };
    for (const rs of json.resourceSpans)
      for (const ss of rs.scopeSpans)
        for (const s of ss.spans)
          if (/^(motion|interaction|scroll|drag) |^long frame$/.test(s.name))
            spans.push({
              name: s.name,
              attrs: Object.fromEntries(s.attributes.map((a) => [a.key, value(a.value)])),
            });
  }
  await route.fulfill({ status: 200, body: '{}', contentType: 'application/json' });
});

/** A new password account (a server that mails sign-up codes needs LOGIN= instead). */
async function signUp(p: Page) {
  await p.goto(`${base}/`);
  await p.getByTestId('start-login').click();
  await p.getByTestId('tab-signup').click();
  await p.getByLabel('Email').fill(`frames${Date.now()}@example.test`);
  await p.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
  await p.getByTestId('login-submit').click();
  await p.getByTestId('recovery-key').or(p.getByTestId('signup-code')).waitFor();
  if (await p.getByTestId('signup-code').isVisible())
    throw new Error('This server mails sign-up codes: use a seeded account (LOGIN=)');
  const key = (await p.getByTestId('recovery-key').textContent())!.trim();
  await p.getByLabel(/paste or type it here/).fill(key);
  await p.getByRole('button', { name: 'Finish setup' }).click();
  await p.getByLabel('New task').waitFor();
}

const viewport = page.viewportSize()!;
await page.setViewportSize({ width: 1280, height: 800 });
if (login) {
  // A seeded account (apps/cli/dev/seed.ts): its list, as it's shown (list or board)
  await page.goto(`${base}/`);
  await page.getByTestId('start-login').click();
  await page.getByLabel('Email').fill(login);
  await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
  await page.getByTestId('login-submit').click();
  const list = page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: listName });
  await list.waitFor({ timeout: 300_000 });
  await page.waitForTimeout(5000);
  await list.click();
} else {
  // Signed up, and tasks added, on a desktop-sized window (the phone's quick add is a sheet)
  await signUp(page);
  for (let i = 1; i <= 25; i++) {
    await page.getByLabel('New task').fill(`Task number ${i}`);
    await page.getByLabel('New task').press('Enter');
  }
}
await page.setViewportSize(viewport);
await page.waitForTimeout(1000);
await page.reload();
await page.getByTestId('task').first().waitFor({ timeout: 60_000 });
await page.waitForTimeout(3000);
spans.length = 0;

const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });

/** The n-th task row on screen */
const row = (n: number) =>
  page
    .locator('[data-testid=task]:visible')
    .filter({ has: page.getByTestId('task-title') })
    .nth(n);
const step = async (what: string, act: () => Promise<unknown>) => {
  await act();
  await page.waitForTimeout(2500);
  console.log(`· ${what}`);
};
// TRACE=<file>: a Chrome trace of the first opening (chrome://tracing, ui.perfetto.dev)
if (process.env.TRACE) {
  await browser.startTracing(page, {
    path: process.env.TRACE,
    screenshots: false,
    ...(process.env.TRACE_CATEGORIES
      ? { categories: process.env.TRACE_CATEGORIES.split(',') }
      : {}),
  });
  await row(2).getByTestId('task-title').click();
  await page.waitForTimeout(4000);
  await browser.stopTracing();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(3000);
}
for (let i = 0; i < 3; i++) {
  await step('open a task in place', () =>
    row(2 + i)
      .getByTestId('task-title')
      .click(),
  );
  await step('close it (Escape)', () => page.keyboard.press('Escape'));
}
await step('check off a task', () => row(1).getByRole('checkbox').click());
// A list with sections: the first folded and unfolded
if (
  await page.locator('main [data-section-id] button[aria-expanded]:not([aria-haspopup])').count()
) {
  const fold = page
    .locator('main [data-section-id] button[aria-expanded]:not([aria-haspopup])')
    .first();
  await step('fold a section', () => fold.click());
  await step('unfold it', () => fold.click());
}
// A scroll down the list and back, by the mouse wheel (CDP's touch gestures scroll nothing here)
const box = (await page.locator('main').first().boundingBox())!;
const scrollBy = async (dy: number) => {
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, dy / 10);
};
await step('scroll down', () => scrollBy(600));
await step('scroll up', () => scrollBy(-600));
await page.waitForTimeout(1500);

// Exported every 5 s, or when the page is hidden.
await page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(6000);
await browser.close();

const keys = [
  'ensydo.motion.names',
  'ensydo.motion.frames',
  'ensydo.motion.dropped',
  'ensydo.motion.smooth',
  'ensydo.motion.frame_budget_ms',
  'ensydo.motion.frame_p95_ms',
  'ensydo.motion.frame_max_ms',
  'ensydo.motion.tick_ms',
  'ensydo.motion.tick_max_ms',
  'ensydo.motion.long_frames.count',
  'ensydo.motion.long_frames.forced_layout_ms',
  'ensydo.motion.long_frames.render_layout_ms',
  'ensydo.motion.long_frames.scripts',
  'ensydo.long_frame.max_ms',
  'ensydo.long_frame.forced_layout_ms',
  'ensydo.long_frame.scripts',
  'ensydo.page.rows',
  'ensydo.interaction.action',
  'ensydo.interaction.event',
  'ensydo.interaction.target',
  'ensydo.interaction.duration_ms',
  'ensydo.interaction.input_delay_ms',
  'ensydo.interaction.processing_ms',
  'ensydo.interaction.presentation_ms',
  'ensydo.interaction.long_frames.count',
  'ensydo.interaction.long_frames.forced_layout_ms',
  'ensydo.gesture.input',
  'ensydo.gesture.frames',
  'ensydo.gesture.frames_over_50ms',
  'ensydo.gesture.frames_over_100ms',
  'ensydo.gesture.frame_max_ms',
  'ensydo.gesture.long_frames.count',
  'ensydo.scroll.distance_px',
  'ensydo.scroll.rows_into_view',
  'ensydo.scroll.rows_built',
];
console.log(`\n${spans.length} spans (CPU ${cpu}× slower, ${desktop ? 'desktop' : 'phone'})`);
const num = (s: { attrs: Record<string, unknown> }, k: string) => Number(s.attrs[k] ?? 0);
if (process.env.SUMMARY) {
  for (const s of spans) {
    const a = (k: string) => num(s, `ensydo.motion.${k}`);
    const lf = (k: string) =>
      num(s, `ensydo.motion.long_frames.${k}`) || num(s, `ensydo.long_frame.${k}`);
    const tick = a('tick_frames') ? (a('tick_ms') / a('tick_frames')).toFixed(1) : '-';
    console.log(
      `${s.name.padEnd(36)} frames ${String(a('frames')).padStart(3)} dropped ${String(a('dropped')).padStart(3)} p95 ${String(a('frame_p95_ms')).padStart(5)} max ${String(a('frame_max_ms')).padStart(4)} tick/f ${tick.padStart(4)} long ${lf('count')} (max ${lf('max_ms')} ms, layout ${lf('forced_layout_ms')} ms) rows ${num(s, 'ensydo.page.rows')} elements ${num(s, 'ensydo.page.elements')}`,
    );
  }
  process.exit(0);
}
for (const s of spans) {
  console.log(`\n${s.name}`);
  for (const k of keys)
    if (s.attrs[k] !== undefined)
      console.log(`  ${k.replace(/^ensydo\./, '')}: ${JSON.stringify(s.attrs[k])}`);
}
