/**
 * Part of `pnpm motion:check`: + on a phone too busy to open the new task's card until the tap is
 * stale (`takePlusTap`, 1.5 s: a slow phone just after its start, the emulator on a busy runner).
 * The card then doesn't grow out of the + but fades in on the keyboard, and that way too no layer
 * inside it goes as its motion ends: a phone can show a blank frame there (card-frames.spec.ts,
 * card-layers.ts). The fade kept none (5Pc6Ajlu).
 */
import { expect, test } from './fixtures';
import { KEYBOARD_TOP, VIEWPORTS } from '../src/lib/motion-lab/scenarios';
import { layersGone, layersStory, type LayerTree } from './card-layers';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

const CARD = '[data-float-card]:not([data-leaving], [data-closing])';
/** Longer than a tap waits for its card (plus-tap.ts, STALE_MS) */
const BUSY = 1700;

test('a new card that opens late on the keyboard keeps its layers', async ({ page }) => {
  const stage = await openStage(page, 'phone-new', { init: touchOnlyPhone });
  const cdp = await stage.cdp();
  await cdp.send('DOM.enable');
  await cdp.send('LayerTree.enable');
  // The first + floats its card (the list's end is out of sight); once that task is added, the
  // next one opens in the list, over its place there. The keyboard comes and goes with the
  // first, so where it ends is known (`keyboardTopGuess`) as the next one opens.
  const { width, height } = VIEWPORTS.phone;
  await stage.act('new');
  await page.setViewportSize({ width, height: KEYBOARD_TOP });
  await stage.settled();
  await stage.act('close-back');
  await page.setViewportSize({ width, height });
  await stage.settled();
  const g = await stage.gesture('new');
  if (g?.type !== 'tap') throw new Error('no + to tap');
  // Busy as the finger lifts: the + has its tap (add-drag's addUp), the card isn't built yet.
  await page.evaluate(
    (ms) =>
      addEventListener(
        'pointerup',
        () => {
          const until = performance.now() + ms;
          while (performance.now() < until);
        },
        { once: true },
      ),
    BUSY,
  );
  const trees: LayerTree[] = [];
  const times: number[] = [];
  const t0 = performance.now();
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: LayerTree }) => {
    trees.push(e.layers ?? []);
    times.push(Math.round(performance.now() - t0));
  });
  await page.touchscreen.tap(g.x, g.y);
  await expect(page.locator(CARD)).toBeVisible();
  await page.waitForTimeout(1500);
  times.push(Math.round(performance.now() - t0));
  const gone = await layersGone(cdp, trees, CARD);
  const story = await layersStory(cdp, trees, times, CARD);
  expect(gone, story).toEqual([]);
  // Desktop Chromium keeps the scroller's layer by itself, a phone's doesn't (all of the card's
  // went on the emulator): so its ✓ is looked for too, which has one only when it's kept.
  expect(story.split('\n').at(-2), story).toContain('button.detail-save');
});
