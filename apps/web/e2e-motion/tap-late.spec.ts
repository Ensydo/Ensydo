/** The motion tests' own tap (perform.ts) on a machine that stalls between touch and lift. */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';
import { tap, touchOnlyPhone } from './perform';

test.use(PHONE);

test('a tap whose lift is sent late still opens the task', async ({ page }) => {
  // (Longer than a hold: phone-card-bar's step 3 opened nothing on a slow emulator, 5Pc6Ajlu.)
  const stage = await openStage(page, 'phone-card-bar', { init: touchOnlyPhone });
  const g = await stage.gesture('open');
  if (g?.type !== 'tap') throw new Error('no row to tap');
  await page.evaluate(() => {
    const w = window as unknown as { made_: number[] };
    w.made_ = [];
    for (const t of ['pointerdown', 'pointerup'])
      addEventListener(t, (e) => w.made_.push(e.timeStamp, performance.now()), true);
  });
  await tap(page, g, 400);
  await expect(page.locator('[data-float-card]:not([data-closing])')).toHaveCount(1);
  const [down, heardDown, up, heardUp] = await page.evaluate(
    () => (window as unknown as { made_: number[] }).made_,
  );
  expect(heardUp! - heardDown!, 'the lift did come late').toBeGreaterThan(250);
  expect(up! - down!, 'and was made in time').toBeCloseTo(50, -1);
  expect(down!, 'on the page’s own clock').toBeLessThanOrEqual(heardDown!);
});
