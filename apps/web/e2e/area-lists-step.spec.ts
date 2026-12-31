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

// @feature:views.sidebar
test(
  'the developer switch: the folded strip keeps one line of icons, a dragged list keeps its step',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-lists-step-strip-${Date.now()}`, async (s) => {
      const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
      const work = await createArea(s.engine, { name: 'Work', order: 'b00' });
      await setPlacement(s.engine, (await s.list('Chores')).id, home);
      await setPlacement(s.engine, (await s.list('Q4')).id, work);
    });
    await switchOn(a);
    const sidebar = a.locator('[data-sidebar=sidebar]');
    const { listIcon } = await edges(sidebar);

    // Picked up, the row under the pointer starts where the list's did
    const row = sidebar.getByTestId('list').filter({ hasText: 'Q4' });
    const drag = a.getByTestId('list-drag');
    await expect(async () => {
      await a.mouse.up();
      const from = await box(row);
      await a.mouse.move(from.x + 60, from.y + from.height / 2);
      await a.mouse.down();
      await a.mouse.move(from.x + 60, from.y + from.height / 2 + 6, { steps: 3 });
      await expect(drag).toBeVisible({ timeout: 300 });
    }).toPass();
    expect(Math.abs((await box(drag.locator('svg').first())).x - listIcon.x)).toBeLessThanOrEqual(
      2,
    );
    await a.keyboard.press('Escape');
    await a.mouse.up();
    await expect(drag).toHaveCount(0);

    await a.getByTestId('sidebar-close').click();
    await a.mouse.move(1100, 400);
    await expect(async () => {
      const folded = await edges(sidebar);
      expect(Math.abs(middle(folded.areaIcon) - middle(folded.listIcon))).toBeLessThanOrEqual(1);
    }).toPass();
    await ctx.close();
  },
);
