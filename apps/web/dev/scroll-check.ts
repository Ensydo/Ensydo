/**
 * What scrolling a long list costs as its chunks come in (WindowedRows, 0oEBKe3X): logs a seeded
 * account in, opens its list (a board: scrolls its Completed column; a list: the page), scrolls
 * down in steps and back up, and prints exact counts (layouts, style recalcs, rows built, layout
 * reads in the page's script), the Long Animation Frames that ran WindowedRows' observer and the
 * frames that showed an empty box where rows should be (blankFrames, iUmzdQDR).
 *
 *   pnpm --filter @ensydo/web build
 *   TEST_INSTANCE=9 TEST_KEEP_DB=1 pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts
 *   BOARD=1 SECTIONS=4 pnpm --filter @ensydo/cli exec tsx dev/seed.ts http://127.0.0.1:8880 board@example.test 900
 *   pnpm --filter @ensydo/web exec tsx dev/scroll-check.ts http://127.0.0.1:8880 board@example.test "Load 900"
 *
 * PHONE=1: a phone's viewport. CPU=n (default 4): the CPU n× slower. STEP=px (default 300) and
 * STEP_MS (default 120): how far and how often it scrolls. VERBOSE=1: every observer frame.
 * PROFILE=<file>: a CPU profile of the scrolling (build with `vite build --minify false` first).
 */
import { chromium } from '@playwright/test';

const [base = 'http://127.0.0.1:8880', email = 'board@example.test', listName = 'Load'] =
  process.argv.slice(2);
const phone = !!process.env.PHONE;
const cpu = Number(process.env.CPU ?? 4);
const step = Number(process.env.STEP ?? 300);
const stepMs = Number(process.env.STEP_MS ?? 120);

const browser = await chromium.launch();
const ctx = await browser.newContext(
  phone
    ? {
        viewport: { width: 412, height: 860 },
        deviceScaleFactor: 2.625,
        hasTouch: true,
        isMobile: true,
      }
    : { viewport: { width: 1707, height: 831 } },
);
const page = await ctx.newPage();
page.setDefaultTimeout(300_000);
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(`${base}/`);
await page.getByRole('button', { name: 'Log in or sign up' }).click();
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
await page.getByRole('button', { name: 'Log in', exact: true }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/login'));
await page.waitForTimeout(8000);
// The list, by its link in the sidebar (a phone has none on screen: its address)
const link = page
  .locator('[data-sidebar] [data-testid=list]')
  .filter({ hasText: listName })
  .first();
if (phone) {
  const href = await link.locator('a[href]').first().getAttribute('href');
  await page.goto(`${base}${href}`);
} else await link.click();
await page.getByTestId('task').first().waitFor();
await page.waitForTimeout(3000);

const board = (await page.getByTestId('completed-column').count()) > 0;
if (board) {
  const toggle = page.getByTestId('completed-column').locator('button[aria-expanded]').first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await page.getByTestId('completed-list').locator('[data-testid=task]').first().waitFor();
}
/** What scrolls: the Completed column on a board, else the page's list */
const SCROLLER = board ? '[data-testid=completed-list]' : 'main .overflow-y-auto';
await page.waitForTimeout(2000);

const cdp = await ctx.newCDPSession(page);
await cdp.send('Performance.enable');
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });

// Long Animation Frames, and calls that read layout (counted in the page)
await page.evaluate(`(() => {
  window.__loaf = [];
  new PerformanceObserver((l) => window.__loaf.push(...l.getEntries())).observe({ type: 'long-animation-frame' });
  const reads = (window.__reads = {});
  const count = (proto, name, getter) => {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    if (!d) return;
    const f = getter ? d.get : d.value;
    const wrapped = function (...a) { reads[name] = (reads[name] || 0) + 1; return f.apply(this, a); };
    Object.defineProperty(proto, name, getter ? { ...d, get: wrapped } : { ...d, value: wrapped });
  };
  count(Element.prototype, 'getBoundingClientRect');
  count(Element.prototype, 'getClientRects');
  count(Range.prototype, 'getClientRects');
  count(window, 'getComputedStyle');
  for (const n of ['offsetHeight', 'offsetWidth', 'offsetTop']) count(HTMLElement.prototype, n, true);
  for (const n of ['clientHeight', 'clientWidth', 'scrollHeight']) count(Element.prototype, n, true);
})()`);

const metrics = async () => {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map((m) => [m.name, m.value])) as Record<string, number>;
};
if (process.env.PROFILE) {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  await cdp.send('Profiler.start');
}
const before = await metrics();
const t0 = await page.evaluate(() => performance.now());
await page.evaluate((sel) => {
  const w = window as unknown as { __built: number };
  w.__built = 0;
  new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes)
        if (n instanceof Element)
          w.__built += n.matches('[data-testid=task]')
            ? 1
            : n.querySelectorAll('[data-testid=task]').length;
  }).observe(document.querySelector(sel)!, { childList: true, subtree: true });
  // Frames that show an empty box (a chunk not built) in the scroller's visible part (iUmzdQDR)
  const v = window as unknown as { __frames: number; __blank: number; __blankRun: number[] };
  v.__frames = 0;
  v.__blank = 0;
  v.__blankRun = [0];
  const scroller = document.querySelector<HTMLElement>(sel)!;
  const tick = () => {
    const view = scroller.getBoundingClientRect();
    const blank = [...scroller.querySelectorAll<HTMLElement>('[data-rows-hidden]')].some((box) => {
      const r = box.getBoundingClientRect();
      return r.height > 0 && r.bottom > view.top && r.top < view.bottom;
    });
    v.__frames++;
    if (blank) {
      v.__blank++;
      v.__blankRun[v.__blankRun.length - 1]!++;
    } else if (v.__blankRun.at(-1)) v.__blankRun.push(0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, SCROLLER);

/** Scrolls by `by` px every stepMs until the end (or the top) */
async function scrollThrough(by: number) {
  for (let i = 0; i < 400; i++) {
    const moved = await page.evaluate(
      ({ sel, by }) => {
        const s = document.querySelector<HTMLElement>(sel)!;
        const top = s.scrollTop;
        s.scrollTop += by;
        return s.scrollTop !== top;
      },
      { sel: SCROLLER, by },
    );
    if (!moved) break;
    await page.waitForTimeout(stepMs);
  }
}
await scrollThrough(step);
await page.waitForTimeout(1000);
await scrollThrough(-step);
await page.waitForTimeout(1500);

const after = await metrics();
if (process.env.PROFILE) {
  const { profile } = await cdp.send('Profiler.stop');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(process.env.PROFILE, JSON.stringify(profile));
}
const page_ = await page.evaluate(
  ({ t0 }) => {
    type Script = {
      duration: number;
      invoker: string;
      sourceCharPosition: number;
      forcedStyleAndLayoutDuration: number;
    };
    type Loaf = { startTime: number; duration: number; renderStart: number; scripts: Script[] };
    const w = window as unknown as {
      __loaf: Loaf[];
      __reads: Record<string, number>;
      __built: number;
      __frames: number;
      __blank: number;
      __blankRun: number[];
    };
    return {
      frames: w.__frames,
      blankFrames: w.__blank,
      longestBlankRun: Math.max(...w.__blankRun),
      reads: w.__reads,
      built: w.__built,
      loaf: w.__loaf
        .filter((l) => l.startTime >= t0)
        .map((l) => ({
          duration: Math.round(l.duration),
          render: l.renderStart ? Math.round(l.startTime + l.duration - l.renderStart) : 0,
          scripts: l.scripts.map((s) => ({
            invoker: s.invoker,
            duration: Math.round(s.duration),
            forced: Math.round(s.forcedStyleAndLayoutDuration),
          })),
        })),
      rows: document.querySelectorAll('[data-testid=task]').length,
      elements: document.getElementsByTagName('*').length,
    };
  },
  { t0 },
);
const io = page_.loaf.filter((l) =>
  l.scripts.some((s) => s.invoker.includes('IntersectionObserver')),
);
const sorted = io.map((l) => l.duration).sort((a, b) => a - b);
const d = (k: string) => Math.round((after[k] ?? 0) - (before[k] ?? 0));
const ms = (k: string) => Math.round(((after[k] ?? 0) - (before[k] ?? 0)) * 1000);
console.log(
  JSON.stringify(
    {
      what: board ? 'board Completed column' : 'list',
      phone,
      cpu,
      frames: page_.frames,
      blankFrames: page_.blankFrames,
      longestBlankRun: page_.longestBlankRun,
      rowsBuilt: page_.built,
      rowsNow: page_.rows,
      elementsNow: page_.elements,
      layouts: d('LayoutCount'),
      styleRecalcs: d('RecalcStyleCount'),
      layoutMs: ms('LayoutDuration'),
      styleMs: ms('RecalcStyleDuration'),
      scriptMs: ms('ScriptDuration'),
      layoutReads: page_.reads,
      observerFrames: io.length,
      observerFrameMs: {
        p50: sorted[Math.floor(sorted.length / 2)] ?? 0,
        max: sorted.at(-1) ?? 0,
        total: sorted.reduce((a, b) => a + b, 0),
      },
      observerForcedMs: io.reduce((a, l) => a + l.scripts.reduce((b, s) => b + s.forced, 0), 0),
    },
    null,
    2,
  ),
);
if (process.env.VERBOSE) for (const l of io) console.log(JSON.stringify(l));
await browser.close();
