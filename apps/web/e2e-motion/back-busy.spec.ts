/**
 * A phone's Back while the page is busy: the card closes in the Back itself, the URL follows once
 * SvelteKit's navigation has landed, however long that takes.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';
import { perform, touchOnlyPhone } from './perform';

test.use(PHONE);

test('a Back that lands late closes the task and stays in the list', async ({ page }) => {
  // (title-glide path-long-low on a busy runner: the navigation took 1.7 s to land, the app took it
  // for one that never would after 1.5 s, saw the closed task's entry and went Back again: out of
  // the page.)
  const stage = await openStage(page, 'path-long-low', { init: touchOnlyPhone });
  const list = page.url();
  await stage.act('open');
  await stage.settled();
  expect(page.url()).not.toBe(list);
  await page.evaluate(() => {
    const w = window as unknown as { backs_: number };
    w.backs_ = 0;
    const back = history.back.bind(history);
    history.back = () => {
      w.backs_++;
      back();
    };
    // A landing later than any wait set in the Back: those waits (a second and more) end at once
    // instead, before SvelteKit's navigation, which takes a task at least, has landed.
    const real = window.setTimeout;
    window.setTimeout = ((f: () => void, ms = 0) => {
      if (ms < 1000) return real(f, ms);
      queueMicrotask(f);
      return 0;
    }) as typeof setTimeout;
    addEventListener('popstate', () => real(() => (window.setTimeout = real)), { once: true });
  });
  const g = await stage.gesture('close-back');
  if (g?.type !== 'back') throw new Error('no entry to go Back from');
  await perform(page, g, true);
  await page.waitForTimeout(1000);
  expect(page.url(), 'still in the list').toBe(list);
  expect(await page.evaluate(() => (window as unknown as { backs_: number }).backs_)).toBe(0);
  await expect(page.locator('[data-float-card]')).toHaveCount(0);
});
