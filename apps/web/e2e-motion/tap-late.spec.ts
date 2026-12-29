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

/**
 * On Upcoming the hold's drag shows the empty days, and they fold away again as it's dropped: the
 * page stands lower for that moment, and the tap's click landed on the day's heading, which folded
 * the day (AGvzrtMO). Here, not in e2e, which runs without motion.
 */
test('a tap whose lift is sent late opens the task it pressed, though the page moved', async ({
  page,
}) => {
  const stage = await openStage(page, 'phone-upcoming-up', { init: touchOnlyPhone });
  // (Near the row's top: what's above it comes under the finger.)
  const row = page.locator('main [data-testid=task]', { hasText: 'Send the invoice' });
  const box = (await row.boundingBox())!;
  await tap(page, { x: box.x + 60, y: box.y + 6 }, 700);
  await expect(page.locator('[data-float-card]:not([data-closing])')).toHaveCount(1);
  await stage.settled();
  await expect(page.locator('[data-float-card] [data-detail-title]')).toHaveValue(
    'Send the invoice',
  );
  await expect(row).toHaveCount(1);
});

// What that must not touch: the heading's own tap, and a finger that went somewhere.
test('a tap on the day’s heading whose lift is sent late folds the day', async ({ page }) => {
  const stage = await openStage(page, 'phone-upcoming-up', { init: touchOnlyPhone });
  const heading = page.getByRole('button', { name: 'Show or hide Tomorrow' });
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  const box = (await heading.boundingBox())!;
  await tap(page, { x: box.x + 30, y: box.y + box.height / 2 }, 700);
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await stage.settled();
  await expect(page.locator('[data-float-card]')).toHaveCount(0);
});

for (const [how, late] of [
  ['at once', 0],
  ['late', 700],
] as const)
  test(`a finger that moved, its lift sent ${how}, opens and folds nothing`, async ({ page }) => {
    const stage = await openStage(page, 'phone-upcoming-up', { init: touchOnlyPhone });
    const row = page.locator('main [data-testid=task]', { hasText: 'Send the invoice' });
    const box = (await row.boundingBox())!;
    const from = { x: box.x + 60, y: box.y + 6 };
    await page.evaluate(() => {
      const w = window as unknown as { lifts_: number };
      w.lifts_ = 0;
      for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => w.lifts_++, true);
    });
    await tap(page, from, late, { x: from.x, y: from.y - 40 });
    // (The touch was heard to its end, and the click a tap would get is past.)
    await page.waitForFunction(() => (window as unknown as { lifts_: number }).lifts_ > 0);
    await stage.settled();
    await expect(page.locator('[data-float-card]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show or hide Tomorrow' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });
