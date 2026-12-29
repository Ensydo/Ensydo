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

// A new device's first sync stands in for the view until it's through. The batches ended with the
// first paint, before any list was there, so the list shown after it came with all its rows in one
// frame, as did one opened by a link meanwhile (xDzlhfj8).
test('desktop: the first list a new device shows, once its first sync is through, comes in batches too', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((rows) => {
    const w = window as unknown as { __rows: number[] };
    w.__rows = [];
    const sample = () => {
      const n = document.querySelectorAll(rows).length;
      if (n > 0 && n !== w.__rows.at(-1)) w.__rows.push(n);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, `main ${TASK_ROWS}`);
  await setUp(
    page,
    `e2e-rest-first-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      await s.tasks(
        s.inbox,
        Array.from({ length: N }, (_, i) => `Task ${i + 1}`),
      );
    },
  );
  await expect(tasks(page)).toHaveCount(N);
  const counts = () => page.evaluate(() => (window as unknown as { __rows: number[] }).__rows);
  await expect.poll(async () => (await counts()).at(-1)).toBe(N);
  const seen = await counts();
  expect(seen.length, `row counts per frame: ${seen.join(' ')}`).toBeGreaterThanOrEqual(3);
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

// A list's sections stay mounted as another list takes their place, and the chunks of rows near the
// screen in the one before (WindowedRows) were all built in the tap that opened the next: 90 rows
// for a screen of 21, in every switch between two long lists.
test('desktop: opening a long list from another long one builds only its first screen at first', async ({
  page: a,
}) => {
  test.setTimeout(120_000);
  await a.setViewportSize({ width: 1280, height: 800 });
  await setUp(a, `e2e-switch-rows-${Date.now()}`, async (s) => {
    const titles = (name: string) => Array.from({ length: 200 }, (_, i) => `${name} ${i + 1}`);
    const list = await s.list('Long', { tasks: titles('Task') });
    await s.list('Other', { tasks: titles('Other') });
    s.open(list);
  });
  const chunks = a.locator('main [data-rows-chunk]');
  for (const [name, title] of [
    ['Other', 'Other 1'],
    ['Long', 'Task 1'],
  ] as const) {
    // The list before has the chunks around its first screen.
    await expect.poll(() => chunks.count()).toBeGreaterThanOrEqual(2);
    await settled(a);
    // Its rows in the first frame that has any
    await a.evaluate(
      ([rows, title]) => {
        const w = window as unknown as { __firstRows: number };
        w.__firstRows = 0;
        const sample = () => {
          const all = [...document.querySelectorAll(rows)];
          if (all[0]?.querySelector('[data-testid=task-title]')?.textContent?.trim() === title)
            w.__firstRows = all.length;
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      [`main ${TASK_ROWS}`, title] as const,
    );
    await a.getByRole('link', { name, exact: true }).click();
    const first = () =>
      a.evaluate(() => (window as unknown as { __firstRows: number }).__firstRows);
    await expect.poll(first).toBeGreaterThan(0);
    // (The screen's rows and a few more, first-rows.ts; three chunks of them before.)
    expect(await first(), `${name}'s first rows`).toBeLessThan(45);
    // The rest near the screen follow.
    await expect.poll(() => tasks(a).count()).toBeGreaterThan(45);
  }
});

// Scrolled down, the list keeps its place as another takes it: the rows there come with the first
// frame, not boxes that stay empty until an observer has reported them.
test('desktop: opening a long list from another scrolled down shows its rows there at once', async ({
  page: a,
}) => {
  test.setTimeout(120_000);
  await a.setViewportSize({ width: 1280, height: 800 });
  await setUp(a, `e2e-switch-scrolled-${Date.now()}`, async (s) => {
    const titles = (name: string) => Array.from({ length: 200 }, (_, i) => `${name} ${i + 1}`);
    const list = await s.list('Long', { tasks: titles('Task') });
    await s.list('Other', { tasks: titles('Other') });
    s.open(list);
  });
  await expect(tasks(a).first()).toBeVisible();
  await a.mouse.move(700, 500);
  await expect(async () => {
    await a.mouse.wheel(0, 400);
    await expect(tasks(a).filter({ hasText: 'Task 80' })).toBeInViewport({ timeout: 100 });
  }).toPass();
  await settled(a);
  // The new list's rows on the screen in the first frame that has any of its rows
  await a.evaluate((rows) => {
    const w = window as unknown as { __inSight: number | null };
    w.__inSight = null;
    const sample = () => {
      const all = [...document.querySelectorAll(rows)];
      if (!all[0]?.textContent?.includes('Other 1')) return void requestAnimationFrame(sample);
      w.__inSight = all.filter((row) => {
        const r = row.getBoundingClientRect();
        return r.height > 0 && r.bottom > 100 && r.top < innerHeight;
      }).length;
    };
    requestAnimationFrame(sample);
  }, `main ${TASK_ROWS}`);
  await a.getByRole('link', { name: 'Other', exact: true }).click();
  const inSight = () =>
    a.evaluate(() => (window as unknown as { __inSight: number | null }).__inSight);
  await expect.poll(inSight).not.toBeNull();
  expect(await inSight()).toBeGreaterThan(10);
});
