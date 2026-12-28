import { expect } from '@playwright/test';
import { test, setUp } from './helpers';

// @feature:account.menu
test('a menu opened the moment its button’s tooltip comes takes the focus (xDzlhfj8)', async ({
  page,
}) => {
  // The tooltip counted as a focus scope: coming up between the menu and the menu's opening
  // focus, it paused the menu's, and the focus stayed on the button, no key reaching the menu.
  await setUp(page, `e2e-menu-focus-${Date.now()}`);
  const account = page.getByTestId('sidebar-account');
  const menu = page.getByRole('menu');
  // The keyboard is in use: only then does the focus bring a tooltip.
  await page.keyboard.press('Tab');
  // Enter this long after the button got the focus, which brings its tooltip up (in the page: a
  // key sent from here comes some milliseconds later, now before the tooltip, now after it).
  for (const gap of [0, 0, 4, 8]) {
    // (None left from the round before: closing the menu gave the button the focus back.)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(page.getByTestId('tip')).toHaveCount(0);
    await account.evaluate(async (el: HTMLElement, gap) => {
      el.focus();
      if (gap) await new Promise((r) => setTimeout(r, gap));
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    }, gap);
    await expect(menu.locator(':focus'), `Enter ${gap} ms after the focus`).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});
