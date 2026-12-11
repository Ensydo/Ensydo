import { expect } from '@playwright/test';
import { test, setUp, tasks, TASK_ROWS, withMotion, settled } from './helpers';

// A list shows its first screen of rows first, then the rest. The rest came all in one frame
// after the first paint (and again after opening another list): long frames of up to half a
// second on lists of about a hundred rows, the second biggest source of long frames in the field
// (pqniCfLf). Now the rest come in batches, a frame each, as many as ~40 ms of script builds
// (data.firstRows, restBatch). Counted, not timed: how many times the rows grew per opening.

/** Rows in each list: fewer than WindowedRows windows (2 × CHUNK), more than two screens */
const N = 90;

test('desktop: a long list gets the rows past its first screen in batches, at start and when opened', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  // The rows in the page, sampled each frame from the start.
  await a.addInitScript((rows) => {
    const w = window as unknown as { __rows: number[] };
    w.__rows = [];
    const sample = () => {
      w.__rows.push(document.querySelectorAll(rows).length);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, `main ${TASK_ROWS}`);
  /** The distinct row counts sampled since `from`, in order */
  const counts = async (from: number) => {
    const all = await a.evaluate(() => (window as unknown as { __rows: number[] }).__rows);
    return all.slice(from).filter((n, i, s) => n > 0 && n !== s[i - 1]);
  };
  await setUp(
    a,
    `e2e-rest-rows-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      const list = await s.list('Long', {
        tasks: Array.from({ length: N }, (_, i) => `Task ${i + 1}`),
      });
      await s.list('Other', {
        tasks: Array.from({ length: N }, (_, i) => `Other ${i + 1}`),
      });
      s.open(list);
    },
  );
  await expect(tasks(a)).toHaveCount(N);
  // (The sampler sees the last rows a frame after they came.)
  await expect.poll(async () => (await counts(0)).at(-1)).toBe(N);
  // First screen, then at least two batches (not first screen, then all).
  const start = await counts(0);
  expect(start.at(-1)).toBe(N);
  expect(start.length, `row counts per frame: ${start.join(' ')}`).toBeGreaterThanOrEqual(3);

  const from = await a.evaluate(() => (window as unknown as { __rows: number[] }).__rows.length);
  await a.getByRole('link', { name: 'Other', exact: true }).click();
  await expect(tasks(a).filter({ hasText: 'Other 1' }).first()).toBeVisible();
  await expect(tasks(a)).toHaveCount(N);
  await expect.poll(async () => (await counts(from)).at(-1)).toBe(N);
  const opened = await counts(from);
  // Leaving the first list may sample a frame of its rows; the new list's counts start below N.
  const fresh = opened.slice(opened.findIndex((n) => n < N));
  expect(fresh.at(-1)).toBe(N);
  expect(fresh.length, `row counts per frame: ${opened.join(' ')}`).toBeGreaterThanOrEqual(3);
  await ctx.close();
});

// The batches came a frame each right while the new list faded in (list-switch.ts, 300 ms):
// each batch's build took that motion's frames (desktop lists dropped 36–43 % of their frames in
// telemetry, vfiGcwN6). Now the rows past the first screen wait for it.
test('desktop: the rows past the first screen wait for the list switch to fade in', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  // Each frame's row count, and the list switch's fades (the runtime names its plays).
  await a.addInitScript((rows) => {
    const w = window as unknown as { __frames: [number, number][]; __fades: [number, number][] };
    w.__frames = [];
    w.__fades = [];
    const sample = (t: number) => {
      w.__frames.push([t, document.querySelectorAll(rows).length]);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
      const a = animate.apply(this, args);
      if ((args[1] as { motion?: string } | undefined)?.motion === 'list-switch') {
        const fade: [number, number] = [performance.now(), Infinity];
        w.__fades.push(fade);
        void a.finished.then(
          () => (fade[1] = performance.now()),
          () => (fade[1] = performance.now()),
        );
      }
      return a;
    };
  }, `main ${TASK_ROWS}`);
  await setUp(
    a,
    `e2e-rest-rows-fade-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      const list = await s.list('Long', {
        tasks: Array.from({ length: N }, (_, i) => `Task ${i + 1}`),
      });
      await s.list('Other', {
        tasks: Array.from({ length: N }, (_, i) => `Other ${i + 1}`),
      });
      s.open(list);
    },
  );
  await expect(tasks(a)).toHaveCount(N);
  await settled(a);
  const from = await a.evaluate(
    () => (window as unknown as { __frames: unknown[] }).__frames.length,
  );
  const clicked = await a.evaluate(() => performance.now());
  await a.getByRole('link', { name: 'Other', exact: true }).click();
  await expect(tasks(a).filter({ hasText: 'Other 1' }).first()).toBeVisible();
  await expect(tasks(a)).toHaveCount(N);
  // (Read once the fade has ended.)
  await expect
    .poll(() =>
      a.evaluate(() =>
        Number.isFinite(
          (window as unknown as { __fades: [number, number][] }).__fades.at(-1)?.[1] ?? Infinity,
        ),
      ),
    )
    .toBe(true);
  const { frames, fades } = await a.evaluate((from) => {
    const w = window as unknown as { __frames: [number, number][]; __fades: [number, number][] };
    return { frames: w.__frames.slice(from), fades: w.__fades };
  }, from);
  const fade = fades.at(-1);
  expect(fade, 'the new list fades in').toBeTruthy();
  const [began, ended] = fade!;
  expect(Number.isFinite(ended)).toBe(true);
  // Frames drawn while it faded (the first one is the new list's first screen, built before it
  // began), and whether the rows grew in any of them.
  // (The rows wait HOLD_MAX_MS at most, 600 ms from the opening: a fade a loaded runner drew
  // slower may outlast that, and then they come.)
  const until = Math.min(ended, clicked + 600) - 20;
  const during = frames.filter(([t]) => t > began && t < until);
  const first = during.findIndex(([, n]) => n > 0 && n < N);
  const grew = during.filter(([, n], i) => first >= 0 && i > first && n > during[i - 1]![1]);
  expect(
    grew,
    `row counts while it faded (${Math.round(ended - began)} ms): ${during.map(([, n]) => n).join(' ')}`,
  ).toEqual([]);
  // And they all come after it.
  await expect.poll(() => tasks(a).count()).toBe(N);
  await ctx.close();
});
