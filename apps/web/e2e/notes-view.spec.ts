import { expect } from '@playwright/test';
import { setUp, tasks, test, viewChoice, viewOptions } from './helpers';

/**
 * The Notes view's polish (GiCPzQ4c): a subtitle under its title (as every built-in view has),
 * its + adds notes alone (no Task, no Routine; on a phone + dragged in shows New note as its one
 * spot), and View options group and sort its notes as other views' do, by when they changed
 * unless chosen otherwise. Saved filters have a description, as lists do.
 */

const groupKeys = (a: import('@playwright/test').Page) =>
  a
    .locator('main [data-testid=group-part]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-group-key')));

// @feature:notes.view @feature:settings.notes-view
test('desktop Notes view: subtitle, notes-only Add, and View options group by list', async ({
  page: a,
}) => {
  let ideas = '';
  let trips = '';
  await setUp(a, `e2e-notes-view-${Date.now()}`, async (s) => {
    const one = await s.list('Ideas', {
      tasks: [
        { title: 'Garden', kind: 'note' },
        { title: 'Buy seeds', kind: 'task' },
      ],
    });
    const two = await s.list('Trips', { tasks: [{ title: 'Alps', kind: 'note' }] });
    ideas = one.id;
    trips = two.id;
    s.open('/notes');
  });
  await expect(tasks(a).filter({ hasText: 'Garden' })).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'Buy seeds' })).toHaveCount(0);
  await expect(a.getByTestId('view-subtitle')).toHaveText('All your notes in one place');

  // Add: a note only; nothing else behind an arrow.
  const add = a.getByTestId('header-add');
  await expect(add).toHaveText('Note');
  await expect(a.getByTestId('header-add-more')).toHaveCount(0);

  // By when they changed at first; by their lists, or not at all, once chosen.
  await expect.poll(() => groupKeys(a)).toEqual(['week']);
  // This week takes a new note in place (an added one is this week's).
  await expect(a.locator('main [data-group-key=week] [data-add-row]').first()).toBeAttached();
  await viewOptions(a);
  await expect(a.getByRole('combobox', { name: 'Group', exact: true })).toHaveText('Last changed');
  await viewChoice(a, 'Group', 'List');
  await expect.poll(() => groupKeys(a)).toEqual([ideas, trips]);
  await viewChoice(a, 'Sort', 'Title');
  await viewChoice(a, 'Group', 'None');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Alps', 'Garden']);
  await a.keyboard.press('Escape');

  // One click opens a new note, as N does.
  await add.click();
  await expect(a.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await expect(tasks(a)).toHaveCount(3);
});

// @feature:notes.view @feature:notes.add
test('phone Notes view: + dragged in shows New note as its only spot, and adds a note', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await a.setViewportSize({ width: 432, height: 936 });
  await setUp(a, `e2e-notes-drop-${Date.now()}`, async (s) => {
    await s.list('Ideas', {
      tasks: [
        { title: 'Garden', kind: 'note' },
        { title: 'Kitchen', kind: 'note' },
      ],
    });
    s.open('/notes');
  });
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const row = tasks(a).filter({ hasText: 'Kitchen' });
  await expect(row).toBeVisible();
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  const from = { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 };
  const r = (await row.boundingBox())!;
  // Over the left part, where a list's outline has its New task spot.
  const to = { x: r.x + r.width * 0.25, y: r.y + r.height / 4 };
  await touch('touchStart', from.x, from.y);
  for (let i = 1; i <= 14; i++)
    await touch(
      'touchMove',
      from.x + ((to.x - from.x) * i) / 14,
      from.y + ((to.y - from.y) * i) / 14,
    );
  await expect(a.getByTestId('add-drop-line')).toBeVisible();
  await expect(a.getByTestId('add-drop-note')).toBeVisible();
  await expect(a.getByTestId('add-drop-task')).toHaveCount(0);
  await expect(a.getByTestId('add-drop-line')).toHaveAttribute('data-note');
  await touch('touchEnd');
  // The notebook layout makes the note at once and opens it in its sheet (S0eHUMHo).
  await expect(a.getByTestId('task-sheet')).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'New note ' })).toHaveCount(1);
  await ctx.close();
});

// @feature:views.saved-filters @feature:notes.list-description
test('a saved filter has a description, as a list does', async ({ page: a }) => {
  await setUp(a, `e2e-filter-description-${Date.now()}`, async (s) => {
    await s.list('Work', { tasks: [{ title: 'Call Bob', priority: 3 }] });
  });
  await a.getByTestId('sidebar-new').click();
  await a.getByTestId('new-filter').click();
  const dialog = a.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('Urgent');
  await dialog.getByRole('button', { name: 'High', exact: true }).click();
  await dialog.getByTestId('filter-save').click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Urgent');
  await expect(tasks(a).filter({ hasText: 'Call Bob' })).toBeVisible();

  const notes = a.getByTestId('list-notes');
  await a.getByTestId('filter-header-menu').click();
  await a.getByRole('menuitem', { name: 'Add description' }).click();
  await expect(notes.getByRole('textbox')).toBeFocused();
  await a.keyboard.type('What must **not** wait');
  await expect(notes.locator('strong')).toHaveText('not');
  await a.waitForTimeout(600);
  await a.reload();
  await expect(notes).toContainText('What must not wait');
  await a.getByTestId('filter-header-menu').click();
  await expect(a.getByRole('menuitem', { name: 'Edit description' })).toBeVisible();
});
