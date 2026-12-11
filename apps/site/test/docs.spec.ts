// The encryption pages' Mermaid diagrams (mermaid.ts) are drawn in both themes. Mermaid's colour
// code throws on the theme's oklch() colours, and then no diagram was drawn at all: the pages
// showed empty boxes. Their tables don't make the page scroll sideways either.
import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark'] as const)
  for (const path of ['/docs/encryption/', '/docs/encryption/details/'])
    test(`${path} draws every diagram in ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript((t) => localStorage.setItem('starlight-theme', t), theme);
      await page.goto(path);
      const figures = page.locator('.mermaid-diagram');
      const count = await figures.count();
      expect(count, 'diagrams on the page').toBeGreaterThan(0);
      await expect(page.locator('.mermaid-diagram[data-drawn] svg')).toHaveCount(count);
      expect(errors).toEqual([]);
      const side = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(side, 'page wider than the viewport').toBeLessThanOrEqual(0);
    });
