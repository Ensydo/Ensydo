/**
 * What a desktop click that switches views costs: logs a seeded account in (1280×800, motion
 * on, CPU 4× slower), then clicks through the tools, the sidebar's lists and a board's filter
 * reset, ROUNDS times each, and prints per click the Event Timing (input to the frame that
 * showed it, handlers) and the Long Animation Frames from the click on (their duration, forced
 * style and layout, the slowest scripts).
 *
 *   BOARD=1 SECTIONS=4 LISTS=4 DONE=0.2 pnpm --filter @ensydo/cli exec tsx dev/seed.ts http://127.0.0.1:8880 board@example.test 800
 *   pnpm --filter @ensydo/web exec tsx dev/click-check.ts http://127.0.0.1:8880 board@example.test "Load 800"
 *
 * CPU=n (default 4), ROUNDS=n (default 5), ONLY=<substring of a click's name>.
 * TRACE=<prefix>: a Chrome trace of each click (its forced layouts with their stacks).
 * PROFILE=<prefix>: a CPU profile of each click (build with `vite build --minify false` first).
 * ROOTMUT=1: what each click changed on the root element and in the head (what makes the root
 * style's numbers be read again, lib/root-style.ts).
 */
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

/** What the page keeps for this script (set up below) */
type Kept = { __loaf: unknown[]; __events: unknown[]; __rootMuts: string[] };

const [base = 'http://127.0.0.1:8880', email = 'board@example.test', board = 'Load'] =
  process.argv.slice(2);
const cpu = Number(process.env.CPU ?? 4);
const rounds = Number(process.env.ROUNDS ?? 5);
const only = process.env.ONLY;
const profile = process.env.PROFILE;
const trace = process.env.TRACE;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.setDefaultTimeout(120_000);
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(`${base}/`);
await page.getByRole('button', { name: 'Log in or sign up' }).click();
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
await page.getByRole('button', { name: 'Log in', exact: true }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/login'));
await page.waitForTimeout(6000);

await page.evaluate(() => {
  const w = window as unknown as { __loaf: unknown[]; __events: unknown[] };
  w.__loaf = [];
  w.__events = [];
  // (ROOTMUT: the root's attributes each click changes)
  const muts: string[] = ((window as unknown as Kept).__rootMuts = []);
  new MutationObserver((rs) => {
    for (const r of rs)
      muts.push(
        `${r.attributeName}: ${r.oldValue} → ${document.documentElement.getAttribute(r.attributeName!)}`,
      );
  }).observe(document.documentElement, { attributes: true, attributeOldValue: true });
  new MutationObserver((rs) => {
    for (const r of rs)
      muts.push(
        `head ${r.type}: ${[...r.addedNodes, ...r.removedNodes].map((n) => (n as Element).outerHTML?.slice(0, 80) ?? n.textContent?.slice(0, 40)).join(' | ')}`,
      );
  }).observe(document.head, { childList: true, subtree: true, characterData: true });
  document.fonts.addEventListener('loadingdone', () => muts.push('fonts loadingdone'));
  addEventListener('resize', () => muts.push('resize'));
  new PerformanceObserver((l) => w.__loaf.push(...l.getEntries().map((e) => e.toJSON()))).observe({
    type: 'long-animation-frame',
  });
  new PerformanceObserver((l) =>
    w.__events.push(
      ...l
        .getEntries()
        .filter((e) => e.name === 'click')
        .map((e) => e.toJSON()),
    ),
  ).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
});

const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
if (profile) {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
}

type Loaf = {
  startTime: number;
  duration: number;
  blockingDuration: number;
  styleAndLayoutStart: number;
  renderStart: number;
  forcedStyleAndLayoutDuration?: number;
  scripts: {
    invoker: string;
    duration: number;
    forcedStyleAndLayoutDuration: number;
    sourceFunctionName: string;
    sourceURL: string;
    sourceCharPosition: number;
  }[];
};

const results = new Map<
  string,
  { dur: number[]; proc: number[]; loaf: number[]; forced: number[] }
>();

async function quiet() {
  // Until 10 frames in a row came within 40 ms (at the slowed CPU: 100)
  await page.evaluate(
    (gap) =>
      new Promise<void>((res) => {
        let last = performance.now();
        let calm = 0;
        const tick = (t: number) => {
          calm = t - last < gap ? calm + 1 : 0;
          last = t;
          if (calm >= 10) res();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    cpu > 1 ? 100 : 40,
  );
  await page.waitForTimeout(400);
}

async function measure(name: string, click: () => Promise<void>, round: number) {
  if (only && !name.includes(only)) return click();
  await quiet();
  await page.evaluate(() => {
    (window as unknown as Kept).__loaf.length = 0;
    (window as unknown as Kept).__events.length = 0;
    (window as unknown as Kept).__rootMuts.length = 0;
  });
  if (profile) await cdp.send('Profiler.start');
  if (trace)
    await browser.startTracing(page, {
      categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.stack'],
    });
  const t0 = await page.evaluate(() => performance.now());
  await click();
  await quiet();
  if (profile) {
    const { profile: p } = await cdp.send('Profiler.stop');
    writeFileSync(`${profile}-${name}-${round}.cpuprofile`, JSON.stringify(p));
  }
  if (process.env.ROOTMUT)
    console.log(
      name,
      await page.evaluate(() =>
        [...new Set((window as unknown as Kept).__rootMuts as string[])].join('\n  '),
      ),
    );
  if (trace) writeFileSync(`${trace}-${name}-${round}.json`, (await browser.stopTracing()) ?? '');
  const { loaf, events } = await page.evaluate(() => ({
    loaf: (window as unknown as Kept).__loaf as Loaf[],
    events: (window as unknown as Kept).__events as {
      name: string;
      startTime: number;
      duration: number;
      processingStart: number;
      processingEnd: number;
    }[],
  }));
  const ev = events.filter((e) => e.startTime >= t0 && e.name === 'click').at(0);
  const frames = loaf.filter((l) => l.startTime + l.duration >= t0);
  const total = frames.reduce((s, l) => s + l.duration, 0);
  const forced = frames.reduce(
    (s, l) => s + l.scripts.reduce((a, x) => a + x.forcedStyleAndLayoutDuration, 0),
    0,
  );
  const r = results.get(name) ?? { dur: [], proc: [], loaf: [], forced: [] };
  r.dur.push(ev?.duration ?? 0);
  r.proc.push(ev ? ev.processingEnd - ev.processingStart : 0);
  r.loaf.push(total);
  r.forced.push(forced);
  results.set(name, r);
  const lines = frames.map((l) => {
    const layout = l.duration - (l.styleAndLayoutStart - l.startTime);
    const scripts = [...l.scripts]
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 4)
      .map(
        (s) =>
          `${s.invoker} ${Math.round(s.duration)}ms (forced ${Math.round(s.forcedStyleAndLayoutDuration)}) ${s.sourceFunctionName}@${s.sourceURL.split('/').pop()}:${s.sourceCharPosition}`,
      );
    return `    frame ${Math.round(l.duration)}ms (render+layout after scripts ${Math.round(layout)}ms) ${scripts.join(' | ')}`;
  });
  console.log(
    `${name} #${round}: event ${Math.round(ev?.duration ?? -1)}ms, handlers ${Math.round(ev ? ev.processingEnd - ev.processingStart : -1)}ms; long frames ${Math.round(total)}ms, forced layout ${Math.round(forced)}ms`,
  );
  if (process.env.VERBOSE) console.log(lines.join('\n'));
}

const sidebar = page.locator('[data-sidebar]');
const listLink = (name: string) =>
  sidebar.getByTestId('list-name').filter({ hasText: name }).first();
const lists = await sidebar.getByTestId('list-name').allTextContents();
const others = lists.filter((l) => !l.startsWith(board)).slice(0, 2);
console.log('lists', lists.join(', '));

async function toBoard() {
  await listLink(board).click();
  await page.getByTestId('task').first().waitFor();
}

for (let round = 0; round < rounds; round++) {
  // Tools
  await measure('tool-calendar', () => page.getByTestId('tool-calendar').click(), round);
  await measure('tool-habits', () => page.getByTestId('tool-habits').click(), round);
  await measure('tool-tasks', () => page.getByTestId('tool-tasks').click(), round);
  // Lists
  for (const [i, l] of others.entries())
    await measure(`list-${i}`, () => listLink(l).click(), round);
  await measure('sidebar-updates', () => page.getByTestId('sidebar-updates').click(), round);
  // (From Updates: the board opens)
  await measure('list-board', toBoard, round);
  // The board's filter reset (a tag chosen first)
  await quiet();
  await page.getByTestId('tag-filter').getByTestId('tags-filter').click();
  await page
    .getByTestId('tags-filter-option')
    .filter({ hasText: /^\s*work\s*\d*\s*$/ })
    .click();
  await page.keyboard.press('Escape');
  await measure('filter-reset-tag', () => page.getByTestId('filter-reset').click(), round);
  await page.getByTestId('done-filter-chip').click();
  await measure('filter-reset-done', () => page.getByTestId('filter-reset').click(), round);
}

const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.floor(s.length / 2)]!);
};
console.log('\nmedians (ms): click event duration / handlers / long frames / forced layout');
for (const [name, r] of results)
  console.log(
    `${name.padEnd(20)} ${med(r.dur)} / ${med(r.proc)} / ${med(r.loaf)} / ${med(r.forced)}`,
  );
await browser.close();
