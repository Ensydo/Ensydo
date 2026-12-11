/**
 * How long the phone drawer and the Archive's tabs hang: logs a seeded account in on a phone
 * (CPU 4× slower), opens and closes the drawer and switches the Archive's tabs a few times, and
 * prints per action the frames it took (longest gap between frames, frames over 50 ms) and the
 * Long Animation Frames meanwhile (script, style and layout, the rest = paint and what waits for
 * the compositor).
 *
 *   pnpm --filter @ensydo/web build
 *   TEST_INSTANCE=9 TEST_KEEP_DB=1 pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts
 *   LISTS=25 pnpm --filter @ensydo/cli exec tsx dev/seed.ts http://127.0.0.1:8880 hang@example.test 700
 *   pnpm --filter @ensydo/web exec tsx dev/hang-check.ts http://127.0.0.1:8880 hang@example.test
 *
 * RUNS=n (default 5).
 * HANG_TRACE=<file>: a Chrome trace (with the compositor and raster) of the first drawer opening.
 * ONLY=drawer|tabs. START=<path>: the drawer over another page. PROFILE=<action>: a CPU profile.
 */
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://127.0.0.1:8880';
const email = process.argv[3] ?? 'hang@example.test';
const cpu = Number(process.env.CPU ?? 4);
const runs = Number(process.env.RUNS ?? 5);
const only = process.env.ONLY ?? '';

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 412, height: 860 },
  deviceScaleFactor: 2.625,
  hasTouch: true,
  isMobile: true,
});
const page = await ctx.newPage();

// Logged in on a desktop-sized window (the phone login looks the same, but the list is quicker to find).
await page.setViewportSize({ width: 1280, height: 800 });
await page.goto(`${base}/`);
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
await page.getByRole('button', { name: 'Log in', exact: true }).click();
const firstList = page
  .locator('[data-sidebar] [data-testid=list]')
  .filter({ hasText: process.env.LIST ?? 'Load' })
  .first();
await firstList.waitFor({ timeout: 300_000 });
await page.waitForTimeout(5000);
await firstList.click();
await page.setViewportSize({ width: 412, height: 860 });
await page.reload();
await page
  .getByTestId('task')
  .first()
  .waitFor({ timeout: 20_000 })
  .catch(async (e) => {
    await page.screenshot({ path: '/tmp/hang-fail.png' });
    console.log(page.url());
    throw e;
  });
await page.waitForTimeout(4000);

const cdp = await ctx.newCDPSession(page);

/** Frames and Long Animation Frames, collected in the page (a string: tsx's helpers aren't there) */
const INSTALL = `(() => {
  window.__frames = [];
  window.__loaf = [];
  const loop = () => { window.__frames.push(performance.now()); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  new PerformanceObserver((l) => window.__loaf.push(...l.getEntries())).observe({ type: 'long-animation-frame' });
})()`;
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });

await page.evaluate(INSTALL);

type Loaf = {
  startTime: number;
  duration: number;
  renderStart: number;
  styleAndLayoutStart: number;
  blockingDuration: number;
  scripts: {
    duration: number;
    invoker: string;
    sourceFunctionName: string;
    forcedStyleAndLayoutDuration: number;
  }[];
};
const results: Record<
  string,
  { worst: number[]; over50: number[]; script: number[]; layout: number[]; rest: number[] }
> = {};

/** PROFILE=<action name>: a CPU profile of its first run, to /tmp/hang-<name>.cpuprofile */
const profiled = new Set<string>();
async function measure(name: string, act: () => Promise<unknown>, settle = 1200) {
  const profile = process.env.PROFILE === name && !profiled.has(name);
  if (profile) {
    profiled.add(name);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const t0 = await page.evaluate(() => performance.now());
  await act();
  await page.waitForTimeout(settle);
  if (profile) {
    const { profile: p } = await cdp.send('Profiler.stop');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`/tmp/hang-${name.replace(/ /g, '-')}.cpuprofile`, JSON.stringify(p));
  }
  const { frames, loaf } = await page.evaluate((t0) => {
    const w = window as unknown as { __frames: number[]; __loaf: PerformanceEntry[] };
    return {
      frames: w.__frames.filter((t) => t >= t0),
      loaf: (w.__loaf as unknown as Loaf[])
        .filter((l) => l.startTime + l.duration >= t0)
        .map((l) => ({
          startTime: l.startTime,
          duration: l.duration,
          renderStart: l.renderStart,
          styleAndLayoutStart: l.styleAndLayoutStart,
          blockingDuration: l.blockingDuration,
          scripts: l.scripts.map((s) => ({
            duration: s.duration,
            invoker: s.invoker,
            sourceFunctionName: s.sourceFunctionName,
            forcedStyleAndLayoutDuration: s.forcedStyleAndLayoutDuration,
          })),
        })),
    };
  }, t0);
  const gaps = frames.slice(1).map((t, i) => t - frames[i]!);
  // The first frame after the tap counts too (input to first frame).
  if (frames.length) gaps.push(frames[0]! - t0);
  const worst = Math.max(0, ...gaps);
  const over50 = gaps.filter((g) => g > 50).length;
  let script = 0;
  let layout = 0;
  let rest = 0;
  for (const l of loaf) {
    const s = l.scripts.reduce((a, x) => a + x.duration, 0);
    const sl = l.styleAndLayoutStart ? l.startTime + l.duration - l.styleAndLayoutStart : 0;
    script += s;
    layout += sl;
    rest += Math.max(0, l.duration - s - sl);
  }
  const r = (results[name] ??= { worst: [], over50: [], script: [], layout: [], rest: [] });
  r.worst.push(worst);
  r.over50.push(over50);
  r.script.push(script);
  r.layout.push(layout);
  r.rest.push(rest);
  if (process.env.VERBOSE)
    console.log(
      name,
      Math.round(worst),
      loaf.map((l) => ({
        d: Math.round(l.duration),
        s: l.scripts.map(
          (x) =>
            `${x.invoker} ${Math.round(x.duration)} (forced ${Math.round(x.forcedStyleAndLayoutDuration)})`,
        ),
        r: l.styleAndLayoutStart ? Math.round(l.startTime + l.duration - l.styleAndLayoutStart) : 0,
      })),
    );
}

const trigger = page.locator('[data-sidebar=trigger]:visible').first();

// START=<path>: the drawer opened over another page (e.g. /completed)
if (process.env.START) {
  await page.goto(`${base}${process.env.START}`);
  await page.waitForTimeout(4000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.evaluate(INSTALL);
}
if (!only || only === 'drawer') {
  if (process.env.HANG_TRACE) {
    await browser.startTracing(page, {
      path: process.env.HANG_TRACE,
      categories: [
        'devtools.timeline',
        'disabled-by-default-devtools.timeline',
        'disabled-by-default-devtools.timeline.frame',
        'cc',
        'gpu',
        'viz',
        'blink',
        'benchmark',
      ],
    });
    await trigger.tap();
    await page.waitForTimeout(1500);
    await browser.stopTracing();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1500);
  }
  for (let i = 0; i < runs; i++) {
    await measure('drawer open', () => trigger.tap());
    await measure('drawer close', () => page.keyboard.press('Escape'));
  }
}

if (!only || only === 'tabs') {
  await page.goto(`${base}/activity`);
  await page.getByTestId('history-tabs').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.evaluate(INSTALL);
  for (let i = 0; i < runs; i++) {
    for (const tab of ['completed', 'archive', 'trash', 'activity'])
      await measure(`tab ${tab}`, () => page.getByTestId(`history-tab-${tab}`).tap(), 1500);
  }
}

await browser.close();

const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
console.log(`\nCPU ${cpu}× slower, ${runs} runs (medians; worst frame: all runs)`);
console.log('action           worst-frame  all-worst  >50ms  script  style+layout  other');
for (const [name, r] of Object.entries(results))
  console.log(
    `${name.padEnd(16)} ${String(Math.round(med(r.worst))).padStart(8)} ms ${r.worst
      .map((x) => Math.round(x))
      .join('/')
      .padStart(
        10,
      )} ${String(med(r.over50)).padStart(6)} ${String(Math.round(med(r.script))).padStart(7)} ${String(Math.round(med(r.layout))).padStart(13)} ${String(Math.round(med(r.rest))).padStart(6)}`,
  );
