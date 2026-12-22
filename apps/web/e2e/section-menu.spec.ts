import { expect } from '@playwright/test';
import { setUp, test } from './helpers';

// A section's ⋯ builds its menu once the pointer or the focus comes to it, not with every heading
// of a list being opened (U8iSXCDI). However it's opened, it's the menu it always was.
// @feature:sections.manage
test("a section's menu is built as the pointer or focus comes to it, and opens by mouse, keys and script", async ({
  page,
}) => {
  await setUp(page, `e2e-section-menu-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Trip', {
        sections: ['Before', 'There', 'After'],
        tasks: [{ title: 'Pack', section: 'Before' }],
      }),
    ),
  );
  const buttons = page.getByRole('button', { name: 'Section menu' });
  const rename = page.getByRole('menuitem', { name: 'Rename' });
  const built = page.locator('[data-dropdown-menu-trigger]').and(buttons);
  await expect(buttons).toHaveCount(3);
  await expect(built).toHaveCount(0);

  // Keys: Tab to it, Enter opens it with its first item focused, Escape gives the focus back.
  const first = buttons.nth(0);
  await first.focus();
  await expect(built).toHaveCount(1);
  await expect(first).toBeFocused();
  for (const key of ['Enter', 'Space', 'ArrowDown']) {
    await page.keyboard.press(key);
    await expect(rename).toBeFocused();
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(rename).toHaveCount(0);
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('aria-expanded', 'false');
  }

  // Mouse: one press opens it, under its button, and the section doesn't fold.
  const second = buttons.nth(1);
  await second.click();
  await expect(rename).toBeVisible();
  const at = (await second.boundingBox())!;
  const menu = (await page.getByRole('menu').boundingBox())!;
  expect(menu.y).toBeGreaterThanOrEqual(at.y + at.height - 1);
  expect(Math.abs(menu.x + menu.width - (at.x + at.width))).toBeLessThan(3);
  await rename.click();
  await expect(page.getByLabel('Section name')).toBeFocused();
  await page.keyboard.press('Escape');

  // A click with no pointer or focus before it, as a screen reader sends it.
  await buttons.nth(2).evaluate((el: HTMLElement) => el.click());
  await expect(rename).toBeVisible();
});
