import { expect, type Locator, type Page } from '@playwright/test';
import { createArea, setPlacement } from '@ensydo/kernel';
import { allLists, setUp, test } from './helpers';

// Phones' Browse: New and Arrange are the lists' last row (more room for the lists), in sight once they're scrolled to the end; New opens a sheet
// (a list, an area, a filter); Arrange a sheet where lists and areas are dragged by their grips,
// with the sidebar's rules.

const phone = { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true };

/** Drags `grip` with the mouse, in small steps, to the middle of `to` (or just above it) */
async function drag(page: Page, grip: Locator, to: Locator, where: 'on' | 'above' = 'on') {
  const g = (await grip.boundingBox())!;
  const t = (await to.boundingBox())!;
  const [x, y] = [g.x + g.width / 2, g.y + g.height / 2];
  const ty = where === 'on' ? t.y + t.height / 2 : t.y + 4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(x, y + ((ty - y) * i) / 12);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(100);
  await page.mouse.up();
}

// @feature:views.phone-arrange
test('phone Browse: New and Arrange end the lists; New is a sheet that makes an area', async ({
  browser,
}) => {
  const ctx = await browser.newContext(phone);
  const a = await ctx.newPage();
  await setUp(a, `e2e-places-new-${Date.now()}`, async (s) => {
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    // Enough lists that Browse scrolls.
    for (let i = 1; i <= 24; i++) {
      const list = await s.list(`List ${String(i).padStart(2, '0')}`);
      await setPlacement(s.engine, list.id, home);
    }
  });

  const box = await allLists(a);
  const newButton = a.getByTestId('nav-menu-places').getByTestId('sidebar-new');
  // The last row of what scrolls: in sight, whole, once the lists are scrolled to their end.
  const scroller = box.locator('[data-sidebar=content]');
  await expect(scroller.getByTestId('sidebar-new')).toHaveCount(1);
  await expect(scroller.getByTestId('switcher-arrange')).toHaveCount(1);
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 100)).toBe(true);
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(newButton).toBeInViewport({ ratio: 1 });
  await expect(a.getByTestId('switcher-arrange')).toBeInViewport({ ratio: 1 });

  // New: a sheet with an area, a list and a filter (8eC7tjR2, zmhqYSSn); a tap outside
  // closes it.
  await newButton.click();
  const sheet = a.getByTestId('new-sheet');
  await expect(sheet).toBeVisible();
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  await expect(sheet.locator('button')).toHaveText(['New area', 'New list', 'New filter']);
  await a.waitForTimeout(400);
  await a.mouse.click(195, 60);
  await expect(sheet).toHaveCount(0);
  // It has its own step back (the card's is gone before it opens): Back closes only the sheet.
  await allLists(a);
  await newButton.click();
  await expect(sheet).toBeVisible();
  await a.waitForTimeout(1000);
  await expect(sheet).toBeVisible();
  await a.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');

  // New area: the area editor; the area shows in Browse.
  await allLists(a);
  await newButton.click();
  await a.getByTestId('new-area').click();
  const editor = a.getByTestId('list-editor');
  await expect(editor.getByLabel('Name', { exact: true })).toBeFocused();
  await a.keyboard.type('Trips');
  await a.keyboard.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect((await allLists(a)).getByTestId('area-name')).toContainText(['Trips']);
  await ctx.close();
});

// @feature:views.phone-arrange
test('phone Arrange: lists move by their grips, into other areas; areas move too', async ({
  browser,
}) => {
  const ctx = await browser.newContext(phone);
  const a = await ctx.newPage();
  await setUp(a, `e2e-places-arrange-${Date.now()}`, async (s) => {
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    for (const [name, area] of [
      ['Chores', home],
      ['Garden', home],
      ['Q4', work],
      ['Hiring', work],
    ] as const) {
      const list = await s.list(name);
      await setPlacement(s.engine, list.id, area);
    }
  });

  await allLists(a);
  await a.getByTestId('switcher-arrange').click();
  const sheet = a.getByTestId('arrange-sheet');
  await expect(sheet).toBeVisible();
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  const area = (name: string) => sheet.getByRole('region', { name, exact: true });
  const listsOf = (name: string) =>
    area(name).getByTestId('arrange-lists').getByTestId('arrange-list');
  const row = (name: string) => sheet.getByTestId('arrange-list').filter({ hasText: name });
  await expect(listsOf('Home')).toHaveText(['Chores', 'Garden']);
  await expect(listsOf('Work')).toHaveText(['Q4', 'Hiring']);
  await a.waitForTimeout(400);

  // Within an area: Garden above Chores.
  await drag(a, row('Garden').getByTestId('arrange-grip'), row('Chores'), 'above');
  await expect(listsOf('Home')).toHaveText(['Garden', 'Chores']);
  // Onto another area's heading: to its end.
  await drag(
    a,
    row('Q4').getByTestId('arrange-grip'),
    area('Home').getByTestId('arrange-area-name'),
  );
  await expect(listsOf('Home')).toHaveText(['Garden', 'Chores', 'Q4']);
  await expect(listsOf('Work')).toHaveText(['Hiring']);

  // An area by its heading's grip: Work above Home.
  const headings = sheet.getByTestId('arrange-area-name');
  await expect(headings.filter({ hasText: /Home|Work/ })).toHaveText(['Home', 'Work']);
  await drag(
    a,
    area('Work').getByTestId('arrange-area-name').getByTestId('arrange-grip'),
    area('Home').getByTestId('arrange-area-name'),
    'above',
  );
  await expect(headings.filter({ hasText: /Home|Work/ })).toHaveText(['Work', 'Home']);

  // The grips don't drag the sheet; Done closes it.
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('arrange-done').click();
  await expect(sheet).toHaveCount(0);

  // Saved: Browse shows the new order, after a reload too.
  for (const reload of [false, true]) {
    if (reload) await a.reload();
    const rows = (await allLists(a)).locator('[data-testid=area-name], [data-testid=list-name]');
    const text = (await rows.allTextContents()).map((t) => t.trim());
    expect(text.slice(text.indexOf('Work'))).toEqual([
      'Work',
      'Hiring',
      'Home',
      'Garden',
      'Chores',
      'Q4',
    ]);
    await a.keyboard.press('Escape');
  }
  await ctx.close();
});
