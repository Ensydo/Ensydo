/**
 * Part of `pnpm motion:check`: what the phone bar's cards (Browse, Search, View) cost while they
 * come and go (deAv4cVW: the animation of Places was laggy).
 *
 * - The tap that opens a card builds nothing: built in the tap, Places took 60–120 ms on a phone
 *   (every list row and its icon) before the card could start to grow, which then showed up
 *   already mostly open. The cards are now built once (Places and Go to when the app is idle) and
 *   kept (MobileNavMenu's `built`). Counted, not timed: the elements added from the tap to the
 *   frame after it (~170 for the stage's Places before).
 * - Nothing of the card's motion is left to the main thread but the shadow's shape (`.pill-shadow`
 *   is laid out as the shape: `top`/`left`/… no compositor plays). The rim's clip, which the islands
 *   hide, was played there on every frame for nothing. From a Chrome trace: the animations Chrome
 *   couldn't hand to the compositor (`compositeFailed`). The one other: the clip of the layer that
 *   blurs (`pill-blur-clip`), stepped frame by frame on purpose, since Chrome doesn't clip a blur
 *   by a clip-path the compositor plays (lib/mobile-nav/pill's `stepped`).
 */
import { expect, test } from './fixtures';
import type { MotionAction } from '../src/lib/motion-lab/scenarios';
import { openStage, PHONE } from './stage';

test.use({ ...PHONE, channel: 'chromium' });

/** Elements a tap that opens a card may add (the lit button's parts; ~170 when Places was built) */
const ADDED = 10;

const OPENS: { action: MotionAction; card: string }[] = [
  { action: 'menu-places', card: 'places' },
  { action: 'menu-go', card: 'go' },
];

test('a tap that opens a bar card builds nothing', async ({ page }) => {
  const stage = await openStage(page, 'phone-menus');
  // (Places and Go to are built when the app is idle: give it that, as a user's tap would have.
  // Not a check of its own: the counts below say whether they were.)
  await page
    .waitForFunction(() => document.querySelector('[data-nav-card=go]'), null, { timeout: 8000 })
    .catch(() => {});
  for (const round of [1, 2])
    for (const { action, card } of OPENS) {
      await page.evaluate(() => {
        const w = window as { added?: number | null };
        w.added = null;
        let n = 0;
        const seen = new MutationObserver((records) => {
          for (const r of records)
            for (const node of r.addedNodes)
              if (node instanceof Element) n += 1 + node.querySelectorAll('*').length;
        });
        addEventListener(
          'pointerdown',
          () => {
            seen.observe(document.body, { childList: true, subtree: true });
            requestAnimationFrame(() =>
              setTimeout(() => {
                seen.takeRecords();
                seen.disconnect();
                w.added = n;
              }),
            );
          },
          { capture: true, once: true },
        );
      });
      await stage.act(action);
      // (Wrapped: none added, 0, is what a tap should do, and waitForFunction waits for truthy.)
      const { added } = await (
        await page.waitForFunction(() => {
          const added = (window as { added?: number | null }).added;
          return added === null || added === undefined ? null : { added };
        })
      ).jsonValue();
      await expect(page.getByTestId(`nav-menu-${card}`)).toBeVisible();
      console.log(`round ${round}, ${card}: ${added} elements added in the tap`);
      // (View is built the first time it opens. A slot's card and the sections come on a hold,
      // not in a tap: not counted here.)
      if (round === 2 || card === 'places' || card === 'go')
        expect(added, `${card} (round ${round}): elements added in the tap`).toBeLessThanOrEqual(
          ADDED,
        );
      await stage.act('menu-outside');
      await stage.settled();
      await expect(page.locator('[data-testid^=nav-menu-]')).toHaveCount(0);
    }
});

// (Kept built, their recent tasks and lists were worked out from the whole account again in every
// tap: zQK6zDIE.)
test('adding a task leaves the hidden bar cards alone until the list’s change is drawn', async ({
  page,
}) => {
  const stage = await openStage(page, 'phone-new');
  await page.waitForFunction(() => document.querySelector('[data-nav-card=go]'));
  await stage.act('new');
  await stage.settled();
  await page.evaluate(() => {
    const w = window as { touched?: { before: number; after: number } };
    const count = { before: 0, after: 0 };
    const under = (r: MutationRecord, selector: string) =>
      !!(r.target instanceof Element ? r.target : r.target.parentElement)?.closest(selector);
    let state: 'waiting' | 'shown' | 'drawn' = 'waiting';
    const read = (records: MutationRecord[]) => {
      const hidden = records.filter((r) => under(r, '[data-nav-card]')).length;
      count[state === 'drawn' ? 'after' : 'before'] += hidden;
      if (state !== 'waiting' || !records.some((r) => under(r, 'main'))) return;
      state = 'shown';
      requestAnimationFrame(() =>
        setTimeout(() => {
          read(seen.takeRecords());
          state = 'drawn';
          w.touched = count;
        }),
      );
    };
    const seen = new MutationObserver(read);
    seen.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await stage.act('add-enter');
  const touched = () => page.evaluate(() => (window as { touched?: { before: number } }).touched);
  await expect.poll(touched).toBeTruthy();
  const before = (await touched())?.before;
  console.log(`${before} changes in the hidden cards until the list’s change was drawn`);
  expect(before, 'changes in the hidden cards until the list’s change was drawn').toBe(0);
  // (They do follow, once the app is idle: else there was nothing to leave alone.)
  await expect
    .poll(() => page.evaluate(() => (window as { touched?: { after: number } }).touched?.after))
    .toBeGreaterThan(0);
});

type TraceEvent = {
  name: string;
  ph: string;
  id2?: unknown;
  id?: string;
  args?: {
    data?: {
      compositeFailed?: number;
      nodeName?: string;
      name?: string;
      unsupportedProperties?: string[];
    };
  };
};

for (const { action, card } of OPENS.slice(0, 2))
  test(`${card}: only the shadow's motion is left to the main thread`, async ({
    page,
    browser,
  }) => {
    const stage = await openStage(page, 'phone-menus');
    for (const step of [action, 'menu-outside'] as MotionAction[]) {
      await browser.startTracing(page, { categories: ['blink.animations', 'devtools.timeline'] });
      await stage.act(step);
      await stage.settled();
      const trace = JSON.parse((await browser.stopTracing()).toString()) as {
        traceEvents: TraceEvent[];
      };
      const events = trace.traceEvents.filter((e) => e.name === 'Animation');
      const key = (e: TraceEvent) => JSON.stringify(e.id2 ?? e.id);
      const begun = new Map(events.filter((e) => e.ph === 'b').map((e) => [key(e), e]));
      expect(begun.size, `${step}: no animations in the trace`).toBeGreaterThan(0);
      const failed = events
        .filter((e) => e.ph === 'n' && e.args?.data?.compositeFailed)
        .map((e) => ({ d: begun.get(key(e))?.args?.data, why: e.args?.data }))
        .filter(({ d }) => d?.name !== 'pill-blur-clip')
        .filter(({ d }) => !/\bpill-shadow\b/.test(d?.nodeName ?? '?'))
        // (With why Chrome couldn't: its reason bits and the properties it can't hand over.)
        .map(
          ({ d, why }) =>
            `${d?.nodeName ?? '?'} ${d?.name ?? ''} (compositeFailed ${why?.compositeFailed}${why?.unsupportedProperties?.length ? `: ${why.unsupportedProperties.join(', ')}` : ''})`,
        );
      expect(failed, `${step}: animations played on the main thread`).toEqual([]);
    }
  });

/**
 * A kept card's rows are styled once (yuIfXSys): hidden with `display: none` the browser kept no
 * styles for them, and the open styled every row anew, three times (the shade's Svelte fade and
 * SvelteKit's `pushState` for its Back entry each read styles in the tap, then the frame); hidden
 * with `visibility` every kept card was restyled at each change to their layer. From a Chrome
 * trace: the style updates (`UpdateLayoutTree`) that reached half the card's elements or more.
 */
for (const { action, card } of OPENS.slice(0, 2))
  test(`${card}: its rows are styled at most once as it opens`, async ({ page, browser }) => {
    const stage = await openStage(page, 'phone-menus');
    await page
      .waitForFunction((c) => document.querySelector(`[data-nav-card=${c}]`), card, {
        timeout: 8000,
      })
      .catch(() => {});
    // (Opened once before: what a first open builds or measures doesn't count here. Settled, or
    // what it measures once its motion ends, the scrollbar's first measure (kV4SOR7S), comes in
    // the open below.)
    await stage.act(action);
    await stage.settled();
    await stage.act('menu-outside');
    await stage.settled();
    await browser.startTracing(page, { categories: ['devtools.timeline'] });
    await stage.act(action);
    await stage.settled();
    const trace = JSON.parse((await browser.stopTracing()).toString()) as {
      traceEvents: { name: string; ph: string; args?: { elementCount?: number } }[];
    };
    const elements = await page.locator(`[data-nav-card=${card}] *`).count();
    const restyles = trace.traceEvents
      .filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X')
      .map((e) => e.args?.elementCount ?? 0);
    const whole = restyles.filter((n) => n >= elements / 2);
    console.log(`${card}: ${elements} elements; style updates ≥ half of them: ${whole.join(', ')}`);
    expect(elements).toBeGreaterThan(20);
    expect(whole.length, `${card}: style updates reaching most of the card`).toBeLessThanOrEqual(1);
    await stage.act('menu-outside');
  });
