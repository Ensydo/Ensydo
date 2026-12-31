import { expect, type Locator, type Page } from '@playwright/test';
import { createArea, setPlacement } from '@ensydo/kernel';
import { openNavMenu, setUp, test } from './helpers';

// The developer switch "Sidebar: indent an area's lists" (VwWMHI3u): with it a list's icon starts
// under its area's name, in the sidebar and in Browse on a phone, as in the Android app's Browse.

const box = async (l: Locator) => (await l.boundingBox())!;

/** Where the area's icon and name and its list's icon start, inside `root` */
async function edges(root: Locator) {
  const area = root.getByTestId('area').filter({ hasText: 'Work' });
  const list = root.getByTestId('list').filter({ hasText: 'Q4' });
  await expect(list).toBeVisible();
  return {
    areaIcon: await box(area.getByTestId('area-icon')),
    areaName: await box(area.getByTestId('area-name').getByText('Work')),
    listIcon: await box(list.locator('svg').first()),
  };
}

const middle = (b: { x: number; width: number }) => b.x + b.width / 2;

async function switchOn(a: Page) {
  await a.evaluate(() => localStorage.setItem('ensydo:lists-step', 'true'));
  await a.reload();
}

for (const phone of [false, true])
  // @feature:views.sidebar
  test(
    `the developer switch indents an area's lists ${phone ? 'in Browse on a phone' : 'in the sidebar'}`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext(
        phone
          ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
          : { viewport: { width: 1280, height: 900 } },
      );
      const a = await ctx.newPage();
      await setUp(a, `e2e-lists-step-${phone}-${Date.now()}`, async (s) => {
        const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
        const work = await createArea(s.engine, { name: 'Work', order: 'b00' });
        await setPlacement(s.engine, (await s.list('Chores')).id, home);
        await setPlacement(s.engine, (await s.list('Q4')).id, work);
      });
      const open = async () =>
        phone ? openNavMenu(a, 'places') : a.locator('[data-sidebar=sidebar]');

      const off = await edges(await open());
      expect(Math.abs(middle(off.areaIcon) - middle(off.listIcon))).toBeLessThanOrEqual(1);

      await switchOn(a);
      const on = await edges(await open());
      expect(Math.abs(on.listIcon.x - on.areaName.x)).toBeLessThanOrEqual(2);
      await ctx.close();
    },
  );
