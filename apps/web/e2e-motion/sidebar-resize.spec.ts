/**
 * Part of `pnpm motion:check`: dragging the sidebar's edge over a big board stays in the frame
 * budget (Z4RkW8M7). The obvious way, the wrapper's --sidebar-width changed on every move,
 * restyled every element of the board each frame (the custom property is inherited): on /dev/sidebar
 * 258 of 264 frames went over budget at 4× CPU. SidebarHandle sets plain widths on the sidebar's
 * two boxes while dragging and the variable once it's let go, and scroll fades wait for the end.
 *
 * Counted, not only timed (a loaded runner's milliseconds say little): from a Chrome trace of the
 * drag, the elements restyled per frame stay few. Frame times are checked too, loosely.
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';
import { SIDEBAR_DEFAULT } from '../src/lib/sidebar-width';

test.use({ channel: 'chromium', ...DESKTOP });

/** Elements restyled in one frame of the drag, at most (the board has ~1,800 under the pane). */
const RESTYLED_PER_FRAME = 150;

type TraceEvent = {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  args?: { elementCount?: number; data?: { elementCount?: number } };
};

test('desktop: dragging the sidebar over a big board restyles little, frames on time', async ({
  page,
  browser,
}) => {
  const stage = await openStage(page, 'wide-board', { rest: 600 });
  const handle = page.getByTestId('sidebar-resize');
  await expect(handle).toBeVisible();
  const board = await page.evaluate(() => document.querySelectorAll('main *').length);
  const box = (await handle.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

  await stage.cpu(4);
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Frame times from here on.
  const frames = await stage.watch(() => performance.now());
  await browser.startTracing(page, {
    categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'],
  });
  // Back and forth over the range, a move a frame like a hand.
  const path = [
    ...Array.from({ length: 20 }, (_, i) => x + (i + 1) * 10),
    ...Array.from({ length: 20 }, (_, i) => x + 200 - (i + 1) * 9),
  ];
  for (const at of path) {
    await page.mouse.move(at, y);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };
  const times = await frames();
  await page.mouse.up();
  await stage.cpu(1);

  // It did follow the pointer.
  const width = await page
    .locator('[data-slot=sidebar-container]')
    .evaluate(
      (el) =>
        el.getBoundingClientRect().width - parseFloat(getComputedStyle(el).paddingInlineStart),
    );
  expect(width).toBe(SIDEBAR_DEFAULT + 200 - 20 * 9);

  const restyles = trace.traceEvents
    .filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X')
    .map((e) => e.args?.elementCount ?? e.args?.data?.elementCount ?? 0);
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  const late = gaps.filter((g) => g > 50).length;
  console.log(
    `board ${board} elements; restyles ${restyles.length}, most ${Math.max(...restyles)}, ` +
      `sum ${restyles.reduce((a, b) => a + b, 0)}; frames ${gaps.length}, over 50 ms ${late}, ` +
      `median ${gaps.sort((a, b) => a - b)[gaps.length >> 1]?.toFixed(1)} ms`,
  );
  expect(restyles.length).toBeGreaterThan(10);
  expect(Math.max(...restyles)).toBeLessThan(RESTYLED_PER_FRAME);
  // At 4× CPU: not most frames late (the bug made 258 of 264 late). A loaded runner makes a third
  // late with the restyles as few as on a calm one (36 elements, run 6402): the count above is
  // what tells the bug apart, this only catches a drag that stalls whole (8LcYLEWh).
  expect(late).toBeLessThan(gaps.length / 2);
});
