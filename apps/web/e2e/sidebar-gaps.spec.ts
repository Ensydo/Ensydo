import { expect, type Page } from '@playwright/test';
import { test, setUp, clippedEdges } from './helpers';

/**
 * The sidebar's groups stand apart by space (6zu5kFXC). With the rail in the sidebar, New task, the Inbox and the smart views are one block on
 * desktops, the lists a gap after it.
 */

/** Space between two rows' boxes, in px */
const between = (a: Page, upper: string, lower: string) =>
  a.evaluate(
    ([u, l]) => {
      const box = (s: string) =>
        document.querySelector(`[data-slot=sidebar-inner] ${s}`)!.getBoundingClientRect();
      return box(l).top - box(u).bottom;
    },
    [upper, lower] as const,
  );

test.use({ viewport: { width: 1440, height: 900 } });

test(
  'sidebar: New task, the Inbox and the smart views in one block, the lists a gap after it',
  { tag: '@visual' },
  async ({ page: a }) => {
    await setUp(a, `e2e-sidebar-gaps-${Date.now()}`, async (s) => {
      await s.list('Project');
    });
    await expect(a.locator('[aria-label=Lists] [data-testid=list]')).toHaveText(/Project/);
    const lastView = await a.evaluate(() => {
      const views = document.querySelectorAll('[data-slot=sidebar-inner] [data-testid=view]');
      return views[views.length - 1]!.getAttribute('data-view-id');
    });
    const afterAdd = await between(a, '[data-testid=sidebar-add]', '[data-testid=list]');
    const afterInbox = await between(a, '[data-testid=list]', '[data-view-id=today]');
    const beforeLists = await between(
      a,
      `[data-view-id="${lastView}"]`,
      '[aria-label=Lists] [data-testid=list]',
    );
    expect(beforeLists).toBeGreaterThan(afterInbox + 8);
    expect(Math.abs(afterInbox - afterAdd)).toBeLessThanOrEqual(1);
    expect(await clippedEdges(a, '[data-slot=sidebar-inner]')).toEqual([]);
  },
);
