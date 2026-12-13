import { expect } from '@playwright/test';
import { test, setUp } from './helpers';

/**
 * Focus marks only after Tab or the arrow keys (focus-modality.ts). With the mouse, a list's ⋯ menu
 * closed with Escape hands focus back to the ⋯: it showed a focus ring there and the ⋯ stayed out
 * after the pointer left (2026-12-03). By keyboard both still show (tVkKjXJC).
 */
test.use({ viewport: { width: 1280, height: 800 } });

test(
  'mouse: Escape out of a sidebar list menu leaves no focus mark and no ⋯; Tab brings them',
  { tag: '@visual' },
  async ({ page: a }) => {
    await setUp(a, `e2e-focus-marks-${Date.now()}`, async (s) => {
      await s.list('Errands');
      await s.list('Groceries');
    });
    const row = a.locator('[data-testid=list]', { hasText: 'Errands' });
    const more = row.getByRole('button', { name: 'List menu' });
    const look = () =>
      more.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          focused: document.activeElement === el,
          shown: s.opacity === '1',
          mark: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0,
        };
      });

    await row.hover();
    await more.click();
    await expect(a.getByRole('menu')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByRole('menu')).toHaveCount(0);
    await a.mouse.move(700, 400);
    await expect.poll(look).toEqual({ focused: true, shown: false, mark: false });
    // Nor does the sidebar stay out as if kept there by the keyboard (sidebar-held.ts)
    await expect(a.locator('[data-held]')).toHaveCount(0);

    // By keyboard: away and back onto the ⋯
    await a.keyboard.press('Tab');
    await a.keyboard.press('Shift+Tab');
    await expect.poll(look).toMatchObject({ focused: true, shown: true, mark: true });
  },
);
