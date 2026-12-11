/**
 * + held (FFDjCKKn): its card grows out of + (motion runs here, not in
 * e2e). While it grows its rows are drawn lower, Task right over + itself: a finger still on + that
 * jitters a few px and lets go must leave the card open for a tap, not pick Task.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

test('phone, hold menu: a finger that jitters on + and lets go while the card grows picks nothing', async ({
  page,
}) => {
  // (A quarter speed: the grow takes over a second, so the lift lands in it.)
  await openStage(page, 'phone-fab-drag', { speed: 0.25 });
  const fab = page.getByTestId('fab-add');
  // The menu's code is a lazy part: + says it has a menu once it has loaded.
  await expect(fab).toHaveAttribute('aria-haspopup', 'menu');
  const box = (await fab.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  const menu = page.getByTestId('hold-menu');
  await menu.waitFor({ state: 'attached' });
  // Still growing: its card is drawn lower than where it rests.
  expect(await menu.evaluate((el) => el.getAnimations().length)).toBeGreaterThan(0);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: at.x - 3, y: at.y - 3 }],
  });
  await expect(menu.getByTestId('hold-task')).not.toHaveAttribute('data-on');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(1500);
  await expect(menu).toBeVisible();
  await expect(page.getByTestId('new-task-card')).toHaveCount(0);
});
