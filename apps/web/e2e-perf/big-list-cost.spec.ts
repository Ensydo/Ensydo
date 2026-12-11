import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { NOT_WARM, settled, setUp, test } from '../e2e/helpers';
import type { SeededList } from '../e2e/seed';

// Big lists feel as fast as small ones (jdiErjNs): an interaction with one row (opening it,
// switching to another, closing it, checking it off, picking it) costs about the same in a list or
// board of 300 as in one of 20. Before, each touched every row: rules that restyled all of them
// (`:has()` over the focus or a row's menu, inherited custom properties written on the list's
// container, `<html>` attributes over every row's text), a SvelteSet read per row that woke every
// row on any change, every row's sortable made on the first press.
//
// Two measures, each interaction in the 20 and the 300 in turn:
// - how many elements the browser restyled for it (Chrome's trace, UpdateLayoutTree): nearly the
//   same on any machine (idle-time work can fall in or out of the window). The 300 may restyle
//   no more than the 20 and the rows the browser keeps drawn (a screen and a half each way, ~55
//   rows here, all 20 of the small list's): they fade back while a card is open, restyled on
//   each frame of the fade (at most ~23 frames). Before jdiErjNs it was 2,600 to 4,200 more.
// Every night with the other budgets (playwright.perf.config.ts), never in a landing.
// - how long it took from the input to the next paint (Event Timing, what INP measures) at 4x
//   CPU. Noisy on a busy runner: summed over the interactions, with room.

test.use({ reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } });
// A benchmark: a retry only measures again.
test.describe.configure({ retries: 0 });

/** The CPU slowed down while an interaction runs (as on a laptop on battery) */
const CPU = Number(process.env.BENCH_CPU ?? 4);
/** Rounds of each interaction (the median counts) */
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 3);
/**
 * Where a list's task opens: in a card over its row, as the app has it (`inline`; the other rows
 * step back), or BENCH_DETAILS=panel: the side panel (the e2e tests' default). Boards: their
 * floating card, as the app has it.
 */
const DETAILS = process.env.BENCH_DETAILS ?? 'inline';
/** BENCH_ONLY=small,big,…: only these (trying the bench out) */
const ONLY = process.env.BENCH_ONLY?.split(',');
/**
 * BENCH_INVALIDATIONS=<dir>: also why the browser restyled (Chrome's invalidation tracking), the
 * top causes printed and the trace's style events written to `<dir>/<time>.json`
 */
const INVALIDATIONS = process.env.BENCH_INVALIDATIONS;
/**
 * BENCH_PROFILE=<dir>: a CPU profile of each interaction (`<list>-<interaction>-<n>.cpuprofile`;
 * build with SOURCEMAP=1 to map it back to the sources)
 */
const PROFILE = process.env.BENCH_PROFILE;

type Probe = {
  events: { start: number; duration: number }[];
  frames: { start: number; duration: number }[];
};

type TraceEvent = {
  name: string;
  ph: string;
  dur?: number;
  ts: number;
  tid: number;
  pid: number;
  args?: { name?: string; elementCount?: number; data?: Record<string, unknown> };
};

/**
 * What an interaction cost, from when it was done until the page was still again: the longest
 * event from it to its next paint (below 16 ms none is reported), the long animation frames' time
 * in all (the follow-ups: the data's answer, measuring), the elements restyled, and the main
 * thread's style and script time from the trace.
 */
async function cost(page: Page, name: string, act: () => Promise<void>, done: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page);
  if (PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const t0 = await page.evaluate(() => performance.now());
  await cdp.send('Tracing.start', {
    categories: [
      'devtools.timeline',
      ...(INVALIDATIONS ? ['disabled-by-default-devtools.timeline.invalidationTracking'] : []),
    ].join(','),
    transferMode: 'ReturnAsStream',
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await act();
  await done();
  // Entries come once the frames after it have been painted.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
  await settled(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.waitForTimeout(150);
  const p = await page.evaluate(() => (window as unknown as { __probe: Probe }).__probe);
  const trace = await traced(cdp, name);
  if (PROFILE) await saveProfile(cdp, name);
  await cdp.detach();
  const events = p.events.filter((e) => e.start >= t0);
  const frames = p.frames.filter((e) => e.start >= t0);
  return {
    input: Math.round(Math.max(16, ...events.map((e) => e.duration))),
    frames: Math.round(frames.reduce((s, f) => s + f.duration, 0)),
    ...trace,
  };
}

async function saveProfile(cdp: CDPSession, name: string) {
  const { profile } = await cdp.send('Profiler.stop');
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  mkdirSync(PROFILE!, { recursive: true });
  let n = 0;
  while (existsSync(`${PROFILE}/${name}-${n}.cpuprofile`)) n++;
  writeFileSync(`${PROFILE}/${name}-${n}.cpuprofile`, JSON.stringify(profile));
}

/** The trace's restyled elements and main-thread time by kind (ms, at the slowed CPU) */
async function traced(cdp: CDPSession, name: string) {
  const complete = new Promise<string>((r) =>
    cdp.once('Tracing.tracingComplete', (e) => r(e.stream!)),
  );
  await cdp.send('Tracing.end');
  const stream = await complete;
  let text = '';
  for (;;) {
    const r = await cdp.send('IO.read', { handle: stream, size: 1 << 22 });
    text += r.base64Encoded ? Buffer.from(r.data, 'base64').toString() : r.data;
    if (r.eof) break;
  }
  await cdp.send('IO.close', { handle: stream });
  const all = (JSON.parse(text) as { traceEvents: TraceEvent[] }).traceEvents;
  const main = all.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
  const onMain = all.filter((e) => e.tid === main?.tid && e.pid === main?.pid && e.ph === 'X');
  const ms = (...names: string[]) =>
    Math.round(
      onMain.filter((e) => names.includes(e.name)).reduce((s, e) => s + (e.dur ?? 0), 0) / 1000,
    );
  const elements = onMain
    .filter((e) => e.name === 'UpdateLayoutTree')
    .reduce((n, e) => n + (e.args?.elementCount ?? 0), 0);
  if (INVALIDATIONS) await why(all, name, elements);
  return {
    elements,
    style: ms('UpdateLayoutTree'),
    script: ms('FunctionCall', 'EventDispatch', 'TimerFire', 'FireAnimationFrame', 'RunMicrotasks'),
  };
}

/** BENCH_INVALIDATIONS: what made the browser restyle, by cause */
async function why(all: TraceEvent[], name: string, elements: number) {
  const causes = new Map<string, number>();
  for (const e of all) {
    const d = e.args?.data as
      (Record<string, unknown> & { selectors?: { selector: string }[] }) | undefined;
    if (!e.name.endsWith('InvalidationTracking') || !d) continue;
    const what =
      d.changedAttribute ?? d.changedClass ?? d.changedPseudo ?? d.changedId ?? d.extraData ?? '';
    const sel = d.selectors?.map((x) => x.selector).join(' | ') ?? '';
    const k = `${e.name.replace('InvalidationTracking', '')} ${d.reason ?? ''} ${String(what)} ${sel}`;
    causes.set(k, (causes.get(k) ?? 0) + 1);
  }
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(INVALIDATIONS!, { recursive: true });
  const file = `${INVALIDATIONS}/${Date.now()}.json`;
  writeFileSync(
    file,
    JSON.stringify(all.filter((e) => /Invalidat|ScheduleStyle|UpdateLayoutTree/.test(e.name))),
  );
  const top = [...causes]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k, n]) => `${n} × ${k.slice(0, 300)}`);
  console.log(`invalidations ${name} (${file}): ${elements} elements\n  ${top.join('\n  ')}`);
}

type Cost = Awaited<ReturnType<typeof cost>>;
const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[xs.length >> 1]!;

const titles = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix} task ${String(i + 1).padStart(3, '0')}`);

const listLink = (page: Page, name: string) =>
  page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: name });
const rows = (page: Page) => page.locator(`main [data-testid=task]${NOT_WARM}`);

/** Task IDs by title, once seeded */
const ids = new Map<string, string>();
/** A task's row, by its ID (by its text, Playwright's matching ran over every row in the page) */
const row = (page: Page, title: string): Locator =>
  page.locator(`main [data-testid=task][data-task-id="${ids.get(title)}"]${NOT_WARM}`);
/** The open task's details (the side panel, or a card over a board), not the warm copies */
const card = (page: Page) =>
  page.locator(`[data-testid=task-detail]${NOT_WARM}`).filter({ visible: true });
/** The task is open: its row selected, its details shown */
async function opened(page: Page, title: string) {
  await expect(row(page, title)).toHaveAttribute('data-selected');
  await expect(card(page)).toHaveCount(1);
}

/** The interactions on one list or board, each `ROUNDS` times on other rows near its top */
async function bench(page: Page, list: SeededList, n: number, board: boolean) {
  const t = titles(list.name, n);
  const out: Record<string, Cost[]> = {};
  const measure = async (k: string, act: () => Promise<void>, done: () => Promise<void>) =>
    (out[k] ??= []).push(await cost(page, `${list.name}-${k}`.replace(/ /g, '-'), act, done));
  // (A board: the first column's cards.)
  const at = (round: number, i: number) => {
    const title = t[board ? round * 5 + i : round * 6 + i];
    if (!title) throw new Error(`${list.name} has no row for round ${round + 1}: fewer rounds`);
    return title;
  };
  const picked = page.locator(`main [data-testid=task][data-selected]${NOT_WARM}`);
  for (let round = 0; round < ROUNDS; round++) {
    // Away and back: the list's rows are made anew, their sortables not yet.
    await listLink(page, 'Elsewhere').click();
    await expect(rows(page)).toHaveCount(1);
    await listLink(page, list.name).click();
    await expect(rows(page).first()).toBeVisible();
    const [a, b, c, d, e] = [0, 1, 2, 3, 4].map((i) => at(round, i));
    await measure(
      'first click',
      () => row(page, a!).click(),
      () => opened(page, a!),
    );
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await settled(page);
    await page.waitForTimeout(1500);

    // (Down the list, the next one above it: a card over its row covers the rows below it.)
    await measure(
      'open',
      () => row(page, e!).click(),
      () => opened(page, e!),
    );
    await measure(
      'switch',
      () => row(page, b!).click(),
      () => opened(page, b!),
    );
    await measure(
      'close',
      () => page.keyboard.press('Escape'),
      () => expect(card(page)).toHaveCount(0),
    );
    await measure(
      'check off',
      () => row(page, d!).getByRole('checkbox').click(),
      () => expect(row(page, d!)).toHaveCount(0, { timeout: 10_000 }),
    );
    if (board) continue;
    await measure(
      'ctrl pick',
      () => row(page, c!).click({ modifiers: ['ControlOrMeta'] }),
      () => expect(picked).toHaveCount(1),
    );
    await measure(
      'shift pick',
      () => row(page, b!).click({ modifiers: ['Shift'] }),
      () => expect(picked).toHaveCount(2),
    );
    await page.keyboard.press('Escape');
    await expect(picked).toHaveCount(0);
    await settled(page);
  }
  return out;
}

test('interactions in a 300-row list or board cost about what they cost in a 20-row one', async ({
  browser,
}) => {
  test.setTimeout(20 * 60_000);
  const ctx = await browser.newContext();
  // (After the tests' defaults: the app's own.)
  await ctx.addInitScript((details) => {
    localStorage.setItem('ensydo:task-details', JSON.stringify(details));
  }, DETAILS);
  await ctx.addInitScript(() => {
    const p: Probe = { events: [], frames: [] };
    (window as unknown as { __probe: Probe }).__probe = p;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        p.events.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        p.frames.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: 'long-animation-frame' });
  });
  const page = await ctx.newPage();
  const lists: Record<string, SeededList> = {};
  await setUp(page, `e2e-big-list-${Date.now()}`, async (s) => {
    const board = (name: string, n: number, columns: number) => ({
      layout: 'board' as const,
      sections: Array.from({ length: columns }, (_, i) => `Column ${i + 1}`),
      // Column 1 gets the first 16 (the cards the bench clicks), the rest spread over all.
      tasks: titles(name, n).map((title, i) => ({
        title,
        section: `Column ${i < 16 ? 1 : (i % columns) + 1}`,
      })),
    });
    lists.small = await s.list('Small', { tasks: titles('Small', 20) });
    lists.big = await s.list('Big', { tasks: titles('Big', 300) });
    lists.smallBoard = await s.list('Tiny board', board('Tiny board', 16, 1));
    lists.bigBoard = await s.list('Huge board', board('Huge board', 300, 6));
    await s.list('Elsewhere', { tasks: ['Elsewhere task'] });
  });
  for (const l of Object.values(lists))
    for (const [title, id] of Object.entries(l.tasks)) ids.set(title, id);

  const runs = [
    ['small', 20, false],
    ['big', 300, false],
    ['smallBoard', 16, true],
    ['bigBoard', 300, true],
  ] as const;
  const results: Record<string, Record<string, Cost[]>> = {};
  for (const [name, n, board] of runs)
    if (!ONLY || ONLY.includes(name)) results[name] = await bench(page, lists[name]!, n, board);

  const med = (name: string, k: string, part: keyof Cost) =>
    median(results[name]![k]!.map((c) => c[part]));
  const table: Record<string, Record<string, string>> = {};
  for (const [name, r] of Object.entries(results))
    for (const k of Object.keys(r))
      (table[k] ??= {})[name] =
        `${med(name, k, 'input')} ms · ${med(name, k, 'elements')} el · ${med(name, k, 'style')}/${med(name, k, 'script')}`;
  console.log(
    `big-list-cost (${DETAILS}, CPU ${CPU}x, medians: input to paint · elements restyled · style/script ms):`,
  );
  console.table(table);
  await test.info().attach('big-list-cost.json', {
    body: JSON.stringify({ cpu: CPU, results }, null, 1),
    contentType: 'application/json',
  });
  if (ONLY) return;

  for (const [small, big] of [
    ['small', 'big'],
    ['smallBoard', 'bigBoard'],
  ] as const) {
    // (Not the first click: it also waits for what the list does as it comes.)
    const kinds = Object.keys(results[big]!).filter((k) => k !== 'first click');
    for (const k of kinds)
      expect
        .soft(med(big, k, 'elements'), `${big} ${k}: elements restyled, beside ${small}'s`)
        .toBeLessThan(med(small, k, 'elements') + 1500);
    const time = (name: string) =>
      Object.keys(results[name]!).reduce((s, k) => s + med(name, k, 'input'), 0);
    expect
      .soft(time(big), `${big}: input to paint, all interactions, beside ${small}'s`)
      .toBeLessThan(time(small) * 1.6 + 100);
  }
});
