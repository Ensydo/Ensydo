import { expect, type Page } from '@playwright/test';
import { createItem, updateItem } from '@ensydo/kernel';
import { ownAddress, saved, setUp, tasks, test, toast } from './helpers';

// A shopping list (MwduwHc4): turned on in a list's ⋯, it puts what's added under its group of
// the shop, remembers where people move things, and offers what they often buy.

const headings = (page: Page) => page.getByTestId('section-name');
/** The rows under a group, as a person reads them */
const under = (page: Page, group: string) =>
  page
    .locator('[data-add-group]')
    .filter({ has: page.getByTestId('section-name').getByText(group, { exact: true }) })
    .getByTestId('task');

async function toggle(page: Page) {
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByTestId('list-shopping').click();
}

async function add(page: Page, title: string) {
  await page.keyboard.press('t');
  await expect(page.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('new-task-card')).toHaveCount(0);
  await expect(tasks(page).filter({ hasText: title })).toHaveCount(1);
  await saved(page);
}

// @feature:lists.shopping
test('a shopping list sorts what you add, remembers a move, and goes back with Undo', async ({
  page,
}) => {
  await setUp(page, `e2e-shopping-${Date.now()}`, async (s) =>
    s.open(await s.list('Groceries', { sections: ['Dairy', 'Party'], tasks: ['2 l milk'] })),
  );
  // Turned on: its own section of that name is the group, and what's there is sorted.
  await toggle(page);
  await expect(toast(page, 'Shopping list on')).toBeVisible();
  await expect(under(page, 'Dairy')).toHaveText([/2 l milk/]);
  // Groups with nothing in them don't show; one's own sections do.
  await expect(headings(page)).toHaveText(['Dairy', 'Party']);
  // Undo: as it was, the task above the sections.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(under(page, 'Dairy')).toHaveCount(0);
  await expect(tasks(page)).toHaveCount(1);

  await toggle(page);
  await expect(under(page, 'Dairy')).toHaveText([/2 l milk/]);
  await add(page, 'butter');
  await expect(under(page, 'Dairy')).toHaveCount(2);
  await add(page, 'Hafermilch');
  await expect(under(page, 'Drinks')).toHaveText([/Hafermilch/]);
  // Unknown words: under Other, until moved once.
  await add(page, 'Flurbel');
  await expect(under(page, 'Other')).toHaveText([/Flurbel/]);
  await tasks(page).filter({ hasText: 'Flurbel' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to', exact: true }).click();
  // (Every group is there to choose, with something in it or not.)
  await page.getByTestId('move-near').filter({ hasText: 'Household' }).click();
  await expect(under(page, 'Household')).toHaveText([/Flurbel/]);
  await expect(headings(page).getByText('Other', { exact: true })).toHaveCount(0);
  await saved(page);
  await add(page, '3 Flurbel');
  await expect(under(page, 'Household')).toHaveCount(2);

  // Ticked off, it leaves the list, and its group with it.
  await under(page, 'Drinks').getByRole('checkbox').click();
  await expect(headings(page).getByText('Drinks', { exact: true })).toHaveCount(0);

  // Off again: the groups with something in them stay as sections.
  await toggle(page);
  await expect(toast(page, 'Shopping list off')).toBeVisible();
  await expect(under(page, 'Household')).toHaveCount(2);
  await expect(under(page, 'Dairy')).toHaveCount(2);
});

// @feature:lists.shopping
test('what you often buy goes back on the list with one tap', async ({ page }) => {
  await setUp(page, `e2e-shopping-often-${Date.now()}`, async (s) => {
    const list = await s.list('Groceries', { tasks: ['Bread'] });
    for (const [title, days] of [
      ['Milk', 9],
      ['1 l milk', 4],
      ['Salt', 4],
    ] as const) {
      const id = await createItem(s.engine, list.id, { title, order: 'a0' });
      const completedAt = new Date(Date.now() - days * 86_400_000).toISOString();
      await updateItem(s.engine, id, { completedAt });
    }
    s.open(list);
  });
  await expect(page.getByTestId('often-bought')).toHaveCount(0);
  await toggle(page);
  const often = page.getByTestId('often-bought');
  // Bought once isn't often; what's on the list isn't offered.
  await expect(often.getByRole('button')).toHaveText([/milk/i]);
  await often.getByRole('button').click();
  await expect(under(page, 'Dairy')).toHaveText([/milk/i]);
  await expect(often).toHaveCount(0);
});

// @feature:lists.shopping
test('on a phone: turned on in the ⋯ sheet, + finds the group, + dragged onto a row keeps the place', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ ...ownAddress(), hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 390, height: 800 });
  await setUp(page, `e2e-shopping-phone-${Date.now()}`, async (s) =>
    s.open(await s.list('Groceries', { tasks: ['Butter', 'Bananas'] })),
  );
  const menu = page.getByRole('button', { name: 'List menu' }).last();
  await menu.tap();
  await expect(page.getByTestId('list-sheet-shopping')).toContainText('Off');
  await page.getByTestId('list-sheet-shopping').tap();
  await expect(under(page, 'Dairy')).toHaveText([/Butter/]);
  await expect(under(page, 'Fruit and vegetables')).toHaveText([/Bananas/]);

  const title = page.getByTestId('new-task-sheet').getByLabel('Title');
  await page.getByTestId('fab-add').click();
  await title.fill('500g mince');
  await title.press('Enter');
  await expect(under(page, 'Meat and fish')).toHaveText([/500g mince/]);
  await saved(page);

  // Dropped onto a row: there, whatever the word list says.
  const add = (await page.getByTestId('fab-add').boundingBox())!;
  const row = (await under(page, 'Fruit and vegetables').first().boundingBox())!;
  await page.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2 + 40, { steps: 5 });
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 4, { steps: 5 });
  await expect(page.getByTestId('add-drop-line')).toBeVisible();
  await page.mouse.up();
  await title.fill('Yoghurt');
  await title.press('Enter');
  await expect(under(page, 'Fruit and vegetables')).toHaveCount(2);
  await expect(under(page, 'Dairy')).toHaveText([/Butter/]);

  await menu.tap();
  await expect(page.getByTestId('list-sheet-shopping')).toContainText('On');
  await ctx.close();
});
