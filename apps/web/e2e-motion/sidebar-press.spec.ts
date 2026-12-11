/**
 * Part of `pnpm motion:check`: a click on another list in the sidebar, with a task's card open,
 * goes there; the press doesn't close the card first. A mouse's press and its click are apart
 * (100 ms or more by hand); the press outside the card closed it, and the list changed only at
 * the click: the card closed half way, then the switch (seen in Brave).
 */
import { expect, test } from './fixtures';
import { openStage } from './stage';

test.use({ viewport: { width: 1920, height: 936 } });

test('another list in the sidebar: the press doesn’t close the open card', async ({ page }) => {
  const stage = await openStage(page, 'path-desktop-cut', { rest: 0 });
  await stage.act('open');
  await expect(page.locator('[data-float-card]')).toBeVisible();
  await page.waitForTimeout(800);
  const list = await page
    .locator('[data-testid=list]', { hasText: 'Renovation' })
    .first()
    .boundingBox();
  if (!list) throw new Error('no other list in the sidebar');
  await page.mouse.move(list.x + 40, list.y + list.height / 2);
  await page.mouse.down();
  // Held down: the card stays open, not closing.
  await page.waitForTimeout(150);
  expect(await page.locator('[data-float-card][data-closing]').count()).toBe(0);
  await expect(page.locator('[data-float-card]')).toBeVisible();
  await page.mouse.up();
  // The click goes to the other list, the card with the old one.
  await expect(page.locator('main h1, main header').first()).toContainText('Renovation');
  await expect(page.locator('[data-float-card]')).toHaveCount(0);
});
