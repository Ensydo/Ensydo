import { expect, type Browser } from '@playwright/test';
import { test, setUp } from './helpers';

// A list's section headings are in the colour of its icon (b35QUZiP: a
// yellow list's headings were a dark olive next to its bright yellow truck). Yellows took
// a darker "ink" for all text on white; headings now keep the icon's tone, light and dark, on
// desktop and phones, in a list and on a board.

const devices = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true },
} as const;

async function open(
  browser: Browser,
  device: keyof typeof devices,
  theme: 'light' | 'dark',
  layout: 'list' | 'board',
) {
  const ctx = await browser.newContext({ ...devices[device], colorScheme: theme });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-heading-colour-${device}-${theme}-${layout}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      const list = await s.list('Outrider', {
        layout,
        sections: ['Current', 'Good to know'],
        tasks: [
          { title: 'Terraform state', section: 'Current' },
          { title: 'Site studio', section: 'Good to know' },
        ],
      });
      await s.set(list, { color: 'yellow' });
      s.open(list);
    },
  );
  return a;
}

for (const device of ['desktop', 'phone'] as const)
  for (const theme of ['light', 'dark'] as const)
    for (const layout of ['list', 'board'] as const) {
      if (device === 'phone' && layout === 'board') continue;
      test(`${device}, ${theme}, ${layout}: section headings have the list icon's colour`, async ({
        browser,
      }) => {
        const a = await open(browser, device, theme, layout);
        if (theme === 'dark') await expect(a.locator('html')).toHaveClass(/dark/);
        // The list's icon in its header
        const icon = a.locator('[data-list-pane] header svg.text-tint.tint-h-100').first();
        await expect(icon).toBeVisible();
        const iconColour = await icon.evaluate((el) => getComputedStyle(el).color);
        const names = a.getByTestId('section-name');
        await expect(names).toHaveCount(2);
        for (const name of await names.all())
          await expect
            .poll(() => name.evaluate((el) => getComputedStyle(el).color))
            .toBe(iconColour);
      });
    }
