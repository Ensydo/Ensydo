import { expect, type Page } from '@playwright/test';
import { setUp, test } from './helpers';

// The first letter typed into search shows at once in a big account (X5I8Y5Dw): the search runs
// a frame after the field, on text folded ahead in idle moments. Before, the letter waited for
// every task's text to be folded and fifty rows to be built in the keystroke's own task.

/** Words for the tasks, some not ASCII (folding those is the dear part) */
const VOCAB = ['meeting', 'Straße', 'Müll', 'release', 'deploy', 'café', 'Größe', 'notes'];

/** `keys`: when each key pressed began and how long until its next paint */
type Probe = { keys: [began: number, took: number][]; loaf: number[]; down: number; rows: number };
const probe = (page: Page) =>
  page.evaluate(() => (window as unknown as { __probe: Probe }).__probe);

/**
 * A key pressed in search: keydown until the next paint (Event Timing; below 16 ms it isn't
 * reported: 16), until the first found row was painted (-1: none), and the longest frame.
 */
async function press(page: Page, key: string) {
  await page.evaluate(() => {
    const p = (window as unknown as { __probe: Probe }).__probe;
    Object.assign(p, { keys: [], loaf: [], down: 0, rows: -1 });
  });
  await page.keyboard.press(key);
  // Entries come once the frames after the key have been painted.
  await page.waitForTimeout(100);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r))));
  const p = await probe(page);
  return {
    // This key's own: the entry of one pressed before it (clearing the field) can come after it.
    paint: Math.max(16, ...p.keys.flatMap(([began, took]) => (began === p.down ? [took] : []))),
    rows: p.rows < 0 ? -1 : Math.round(p.rows - p.down),
    frame: Math.round(Math.max(0, ...p.loaf)),
  };
}

test(
  'the first letter typed into search paints before its results',
  { tag: '@visual' },
  async ({ browser }) => {
    test.slow();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => {
      const p: Probe = { keys: [], loaf: [], down: 0, rows: -1 };
      (window as unknown as { __probe: Probe }).__probe = p;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          if (e.name === 'keydown') p.keys.push([e.startTime, e.duration]);
      }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) p.loaf.push(e.duration);
      }).observe({ type: 'long-animation-frame' });
      // When the first found row (a word marked in it) is on screen after a key: checked every
      // frame until it is.
      addEventListener(
        'keydown',
        (e) => {
          p.down = e.timeStamp;
          const look = (now: number) => {
            if (document.querySelector('[data-testid=search-mark]')) p.rows = now;
            else if (now - p.down < 10_000) requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        },
        true,
      );
    });
    const a = await ctx.newPage();
    let seed = 11;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const words = (n: number) =>
      Array.from({ length: n }, () => VOCAB[rand(VOCAB.length)]).join(' ');
    await setUp(a, `e2e-search-lag-${Date.now()}`, async (s) => {
      await s.tasks(
        s.inbox,
        Array.from({ length: 1500 }, (_, i) => ({ title: `${words(4)} ${i}`, body: words(300) })),
      );
    });
    const popup = a.getByTestId('search-dialog');
    const field = popup.getByTestId('search-input');
    const cdp = await ctx.newCDPSession(a);

    // The same keystrokes, timed in the same run: a letter that finds nothing (the field alone),
    // and a first letter that finds every task.
    const baseline: Awaited<ReturnType<typeof press>>[] = [];
    const first: Awaited<ReturnType<typeof press>>[] = [];
    // The palette stays open between rounds, cleared at once (a whole text gone isn't deferred):
    // on a busy machine its closing fade sometimes stalls, on main's code as well.
    const clear = async () => {
      await a.keyboard.press('Control+a');
      await a.keyboard.press('Backspace');
      await expect(field).toHaveValue('');
      await expect(popup.getByTestId('search-recent-change').first()).toBeVisible();
    };
    await a.keyboard.press('Control+k');
    await expect(field).toBeFocused();
    for (let round = 0; round < 9; round++) {
      await a.keyboard.type('zq');
      await expect(popup.getByTestId('search-task')).toHaveCount(0);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      baseline.push(await press(a, 'x'));
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await clear();

      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      first.push(await press(a, 'm'));
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      // The results do come: one letter finds the words starting with it.
      await expect(popup.getByTestId('search-task')).toHaveCount(50);
      await expect(popup.getByTestId('search-mark').first()).toHaveText(/^m$/i);
      await clear();
    }
    console.log('search-lag', JSON.stringify({ baseline, first }));
    // The letter paints about as soon as a keystroke that finds nothing (1x on the runners), and
    // the rows follow within a few of those. Before X5I8Y5Dw it waited 5-6x as long, for the
    // search and fifty rows in the keystroke's own task, and the rows came with it.
    // The quickest round of each: a busy runner only ever adds time, in steps of the screen's
    // frames, and the median of three went over the limit in 16 of 54 runs with nothing slower. A
    // letter that waits for the search waits in every round, the quickest too (3-4x here).
    const base = Math.min(...baseline.map((x) => x.paint));
    expect(Math.min(...first.map((x) => x.paint))).toBeLessThan(base * 2.5);
    // (The rows by their third quickest: now and then a frame says it began before the key.)
    const third = (xs: number[]) => [...xs].sort((x, y) => x - y)[2]!;
    expect(third(first.map((x) => x.rows))).toBeLessThan(third(baseline.map((x) => x.paint)) * 3);
  },
);

test('Enter right after a keystroke chooses from the results for what is typed', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-enter-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, (s) =>
    s.tasks(s.inbox, ['Water the plants']),
  );
  const popup = a.getByTestId('search-dialog');
  const cdp = await ctx.newCDPSession(a);
  for (const [typed, key, heading] of [
    ['>go to upcomin', 'g', 'Upcoming'],
    ['>go to toda', 'y', 'Today'],
  ] as const) {
    await a.keyboard.press('Control+k');
    await a.keyboard.type(typed);
    // The rows for what's typed so far are there; the last letter's come a frame later.
    await expect(popup.getByTestId('search-command').first()).toBeVisible();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // Typing on right after (search again): the Enter has chosen by then.
    await a.keyboard.press(key);
    await a.keyboard.press('Enter');
    await a.keyboard.press('Control+k');
    await a.keyboard.type('Water');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await expect(a.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(popup.getByTestId('search-input')).toHaveValue('Water');
    await a.keyboard.press('Escape');
    await expect(popup).toBeHidden({ timeout: 15_000 });
  }
  await ctx.close();
});
