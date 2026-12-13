import { expect } from '@playwright/test';
import { openNavMenu, setUp, test, touchAgain } from './helpers';

/**
 * qfewFTE8: on a phone, Browse is not the desktop's dimmed sidebar: every
 * list is in full colour, the open one marked as on the desktop.
 */
test(
  'phone Browse: lists are in full colour, the open one is marked',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 412, height: 915 },
    });
    const a = await ctx.newPage();
    await setUp(
      a,
      `e2e-browse-colour-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      async (s) => {
        await s.list('Groceries', { tasks: ['Milk'] });
        await s.list('Errands', { tasks: ['Post'] });
      },
    );
    await touchAgain(a);
    const browse = await openNavMenu(a, 'places');
    const open = browse.locator('[data-sidebar="menu-button"][data-active="true"]');
    await expect(open).toHaveCount(1);
    const colour = (l: typeof open) => l.evaluate((el) => getComputedStyle(el).color);
    const openColour = await colour(open);
    const others = browse.locator(
      '[data-testid="list"] [data-sidebar="menu-button"]:not([data-active="true"])',
    );
    expect(await others.count()).toBeGreaterThanOrEqual(2);
    // A list that isn't open has the open one's full text colour, not the desktop's quieter one
    for (const i of [0, 1]) expect(await colour(others.nth(i))).toBe(openColour);
    // ...and the open one carries the pill (the desktop's tint)
    const bg = await open.evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(bg).not.toBe('none');
  },
);
