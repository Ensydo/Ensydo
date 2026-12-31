import { expect, type Page } from '@playwright/test';
import { createArea } from '@ensydo/kernel';
import { inNewList, setUp, test } from './helpers';

// The list ⋯ menus (qLVXeYyz): grouped, the rare items folded into Move to area › and Copy &
// export ›, nothing that adds to the list (the header's + does that; on phones Add in the header's ⋯,
// phone-header.spec).

/** What a menu shows: its rows, with a line for each separator. */
const rows = (page: Page) =>
  page
    .getByRole('menu')
    .last()
    .locator('[role=menuitem], [role=menuitemcheckbox], [role=separator]')
    .evaluateAll((els) =>
      // (A line at the start or end, or next to another, is hidden: the Separator components.)
      els
        .filter((e) => getComputedStyle(e).display !== 'none')
        .map((e) =>
          e.getAttribute('role') === 'separator'
            ? '—'
            : (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
    );

// @feature:lists.menu @feature:areas.move-list
test('list menus: the same groups in the sidebar and the header, Move to area, nothing to add', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-list-menu-${Date.now()}`, async (s) => {
    // Two areas of the user's own (no "Personal" made then); the lists in neither show in Work,
    // the first. An area named like a list is still an area.
    await createArea(s.engine, { name: 'Work', order: 'a0' });
    await createArea(s.engine, { name: 'Home', order: 'a1' });
    await s.open(await s.list('Home'));
  });
  await inNewList(a, 'Chores');
  const sidebarList = (name: string) => a.getByTestId('list').filter({ hasText: name }).first();

  // The sidebar's (right-click): Open in new tab on top.
  await sidebarList('Chores').click({ button: 'right' });
  await expect
    .poll(() => rows(a))
    .toEqual([
      'Open in new tab',
      'Edit',
      'Shopping list',
      'Share…',
      'Copy link',
      'Move to area',
      'Copy & export',
      '—',
      'Archive',
      'Delete',
    ]);
  await a.keyboard.press('Escape');

  // The header's: Filter tasks on top (with its key), the description beside Edit.
  await a.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await expect
    .poll(() => rows(a))
    .toEqual([
      'Filter tasks F',
      'Edit',
      'Add description',
      'Shopping list',
      'Share…',
      'Copy link',
      'Move to area',
      'Copy & export',
      '—',
      'Archive',
      'Delete',
    ]);
  for (const gone of ['New routine', 'Add section', 'Section', 'Routine', 'Task', 'Note'])
    await expect(a.getByRole('menuitem', { name: gone, exact: true })).toHaveCount(0);

  // Copy & export: the copies and both exports.
  await a.getByTestId('list-copies').click();
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/copies.png` });
  await expect
    .poll(() => rows(a))
    .toEqual(['Duplicate', 'Save as template', '—', 'Export as JSON', 'Export as CSV']);
  await expect(async () => {
    await a.keyboard.press('Escape');
    await expect(a.getByRole('menu')).toHaveCount(0, { timeout: 500 });
  }).toPass();

  // Move to area: the area it shows in ticked, only areas offered (never the list Home, never
  // a top level); into Home, then back to Work.
  const sidebar = a.locator('[data-sidebar=sidebar]');
  const listsIn = (area: string) =>
    sidebar
      .getByTestId('area')
      .filter({ has: a.getByTestId('area-name').filter({ hasText: area }) })
      .locator('xpath=following-sibling::*[1]')
      .getByTestId('list-name');
  await expect(listsIn('Work').filter({ hasText: 'Chores' })).toHaveCount(1);
  await sidebarList('Chores').click({ button: 'right' });
  await a.getByTestId('list-move').click();
  await expect.poll(() => rows(a)).toEqual(['Work', 'Home']);
  await expect(a.getByRole('menuitem', { name: 'Work' })).toHaveAttribute('aria-current', 'true');
  await expect(a.getByTestId('list-move-top')).toHaveCount(0);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/sidebar-move.png` });
  await a.getByRole('menuitem', { name: 'Home' }).click();
  await expect(listsIn('Home')).toHaveText(['Chores']);
  await expect(listsIn('Work').filter({ hasText: 'Chores' })).toHaveCount(0);
  await expect(a.getByTestId('sublists')).toHaveCount(0);
  await sidebarList('Chores').click({ button: 'right' });
  await a.getByTestId('list-move').click();
  await expect(a.getByRole('menuitem', { name: 'Home' })).toHaveAttribute('aria-current', 'true');
  await expect(a.getByRole('menuitem', { name: 'Work' })).not.toHaveAttribute('aria-current');
  await a.getByRole('menuitem', { name: 'Work' }).click();
  await expect(listsIn('Work').filter({ hasText: 'Chores' })).toHaveCount(1);
  await expect(listsIn('Home')).toHaveCount(0);
  await ctx.close();
});
