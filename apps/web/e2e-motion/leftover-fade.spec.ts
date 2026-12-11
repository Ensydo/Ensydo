/**
 * Part of `pnpm motion:check`: a card dragged across a short board column, and on into the next
 * one, leaves no scroll fade at that column's bottom. With the card over it the column was too
 * long for its room for a moment and faded out at its end; the fade stayed after the card had
 * moved on (https://app.ensydo.com/t/pF6NgnzD).
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use(DESKTOP);

test('a card dragged across a short column leaves no fade there', async ({ page }) => {
  await openStage(page, 'board-drag');
  const columns = page.locator('[data-column-scroll]');
  const doing = columns.nth(1);
  // A window as high as Doing's cards, and a little: one more card there makes it scroll.
  const over = await doing.evaluate((el) => el.clientHeight - el.scrollHeight);
  await page.setViewportSize({ width: 1280, height: 800 - over + 12 });
  await page.waitForTimeout(300);
  expect(await doing.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

  const card = page.locator('main [data-testid=task]', { hasText: 'Record a demo' });
  const from = (await card.boundingBox())!;
  const mid = (await doing.boundingBox())!;
  const done = (await columns.nth(2).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y + from.height / 2, { steps: 3 });
  // Into Doing, down to its last card (it makes room: the column scrolls now), held there.
  await page.mouse.move(mid.x + 60, mid.y + mid.height - 20, { steps: 15 });
  await page.waitForTimeout(400);
  // On into Done, let go there.
  await page.mouse.move(done.x + 60, done.y + 30, { steps: 15 });
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.waitForTimeout(1200);
  await expect(page.locator('[data-column-scroll]').nth(2)).toContainText('Record a demo');
  expect(await doing.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await expect(doing).not.toHaveAttribute('data-fade-bottom');
});
