import { expect } from '@playwright/test';
import { settled, setUp, test } from './helpers';

/**
 * A card's bottom row (a new task's: chips, tools, Save) is the card's own surface at rest, not a
 * band of its own (v4tZUwlu: it must not look like an opaque
 * background). It was painted `--island-solid` all the time, the island's colour over a plain
 * page, so over a list's rows it showed as an opaque strip in the frosted card. It needs a cover
 * only while the card grows or shrinks (`data-morphing`), when the details can pass under it.
 */

const many = Array.from({ length: 30 }, (_, i) => `Task ${i + 1}`);
const shots = process.env.FOOT_SHOTS;

// (Each layout once, one in each theme: the rule is the same in both.)
for (const [phone, theme] of [
  [false, 'light'],
  [true, 'dark'],
] as const)
  test(
    `${phone ? 'phone' : 'desktop'}, ${theme}: a new task's bottom row is the card's glass`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        colorScheme: theme,
        ...(phone
          ? { hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } }
          : { viewport: { width: 1280, height: 800 } }),
      });
      await ctx.addInitScript(() => {
        localStorage.setItem('ensydo:task-details', '"inline"');
        localStorage.setItem('ensydo:phone-details', '"inline"');
      });
      const page = await ctx.newPage();
      await setUp(page, `e2e-foot-glass-${phone}-${theme}-${Date.now()}`, async (s) => {
        s.open(await s.list('Long', { tasks: many }));
      });
      await expect(page.locator('html')).toHaveAttribute('data-islands', '');
      if (phone) await page.getByTestId('fab-add').tap();
      else {
        await page.mouse.move(1, 1);
        await page.keyboard.press('t');
      }
      const card = page.locator('[data-float-card]').filter({ visible: true });
      await expect(card).toBeVisible();
      await card.getByLabel('Title').fill('Open the firewall');
      await settled(page);
      await expect(card).not.toHaveAttribute('data-morphing');
      if (shots)
        await page.screenshot({ path: `${shots}/${phone ? 'phone' : 'desktop'}-${theme}.png` });

      // The row in the card has no colour of its own over the card's.
      const foot = card.locator('[data-detail-foot]');
      await expect(foot).toBeVisible();
      expect(
        await foot.evaluate((f) => {
          const parts = [f, ...f.querySelectorAll<HTMLElement>('*')];
          return parts
            .filter((e) => e.getBoundingClientRect().width > f.getBoundingClientRect().width * 0.9)
            .map((e) => getComputedStyle(e).backgroundColor)
            .filter((c) => !/^rgba\(.*,\s*0\)$|^transparent$/.test(c));
        }),
        'the bottom row paints no band of its own',
      ).toEqual([]);
      await ctx.close();
    },
  );
