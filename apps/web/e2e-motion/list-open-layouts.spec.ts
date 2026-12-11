/**
 * Part of `pnpm motion:check`: placing the rows' details (lib/details-place.ts) when a list opens
 * lays the rows out once, not once per row (Vdj17aCJ). The new list's first-screen rows are still
 * `content-visibility: auto` and undrawn when they're measured, and each one's size read while
 * skipped brought its own style and layout up to date: 28–42 forced layouts opening a list on a
 * phone, ~100 ms of the opening task at 4× CPU.
 *
 * Counted, not timed (a loaded runner's milliseconds say little): from a Chrome trace of the tap,
 * the layouts details-place.ts forced.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

/** Layouts details-place may force opening a list: its first read, and the cut titles' ends */
const MAX_FORCED = 3;

type TraceEvent = {
  name: string;
  ph: string;
  args?: {
    beginData?: { stackTrace?: { url: string }[] };
    data?: { stackTrace?: { url: string }[] };
  };
};

test('phone: opening another list lays its rows out once to place their details', async ({
  page,
  browser,
}) => {
  // To Launch plan and back to Groceries, whose rows have details (tags, subtasks).
  const stage = await openStage(page, 'phone-list-switch');
  await stage.act('menu-places');
  await stage.settled();
  await stage.act('places-list');
  await stage.settled();
  await stage.act('menu-places');
  await stage.settled();
  await browser.startTracing(page, {
    categories: [
      'devtools.timeline',
      'disabled-by-default-devtools.timeline',
      'disabled-by-default-devtools.timeline.stack',
    ],
  });
  await stage.act('places-list');
  await stage.settled();
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };
  const forced = trace.traceEvents.filter(
    (e) =>
      e.name === 'Layout' &&
      (e.args?.beginData?.stackTrace ?? e.args?.data?.stackTrace ?? []).some((f) =>
        f.url.includes('details-place'),
      ),
  );
  // (And the new list is there: the switch did happen.)
  await expect(page.locator('main [data-testid=task]').first()).toBeVisible();
  console.log(`forced layouts from details-place: ${forced.length}`);
  expect(forced.length).toBeLessThanOrEqual(MAX_FORCED);
});
