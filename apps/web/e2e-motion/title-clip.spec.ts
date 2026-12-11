/**
 * Part of `pnpm motion:check`: a card opened from a row below another open card (that one closes
 * as this one opens) shows its title all the way. The title moves into place by a transform,
 * which counts in its box's `scrollHeight`: the box took itself for a scroller and its fade's
 * mask cut the title away for most of the opening (https://app.ensydo.com/t/bgw3FSTF). The probe
 * reads where things are, not what a mask or a scroller cuts, so it didn't see it.
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use(DESKTOP);

test('a card opening below an open one keeps its title uncut', async ({ page }) => {
  const stage = await openStage(page, 'switch-down', { rest: 0 });
  await stage.act('open');
  await page.waitForTimeout(1200);
  // Every frame of the opening: is a title's box cutting what moves in it?
  const cuts = await stage.watch(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid=inline-title]')].flatMap((box) => {
      const cs = getComputedStyle(box);
      const title = box.querySelector<HTMLElement>('[data-detail-title]');
      if (!title || getComputedStyle(title).translate === 'none') return [];
      return cs.maskImage !== 'none' || cs.overflowY !== 'visible'
        ? [
            `${title.textContent || (title as HTMLTextAreaElement).value}: ${cs.overflowY}, mask ${cs.maskImage !== 'none'}`,
          ]
        : [];
    }),
  );
  await stage.act('switch');
  await page.waitForTimeout(600);
  expect((await cuts()).flat()).toEqual([]);
});
