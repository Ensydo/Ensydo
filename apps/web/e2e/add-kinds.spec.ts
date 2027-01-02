import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask } from './helpers';

/**
 * (brA9mCfX, 2JC2PLrP) Desktop: a list's end says + Add a task to <list>, one line as wide as its
 * rows, with Note, and Routine while the list has no routines, at its right; the sidebar's New is a menu of what can be made.
 */
test.use({ viewport: { width: 1280, height: 900 } });

const newCard = (a: Page) => a.getByTestId('new-task-card');
const row = (a: Page, title: string) => tasks(a).filter({ hasText: title });
const end = (a: Page) => a.locator('main [data-add-row][data-fallback]');
/** The pointer over the list (its scroller), away from its rows */
const overList = async (a: Page) => {
  const b = (await a.locator('main [data-add-rows]').boundingBox())!;
  await a.mouse.move(b.x + b.width / 2, b.y + b.height - 40);
};

// @feature:notes.add @feature:habits.in-list
test('a list’s end adds a task, a note or its first routine', async ({ page: a }) => {
  await setUp(a, `e2e-add-kinds-${Date.now()}`, async (s) => s.open(await s.list('Party')));
  await addTask(a, 'Book the venue');
  await a.keyboard.press('Escape');
  await expect(newCard(a)).toHaveCount(0);

  // Only while the pointer is over the list: not with it over the sidebar.
  await a.getByTestId('sidebar-history').hover();
  await expect(end(a)).toHaveCSS('opacity', '0');
  await overList(a);
  await expect(end(a)).toHaveCSS('opacity', '1');

  // Note: a note's card, added as a note.
  await end(a).getByTestId('add-row-note').click();
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Caterer');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  await expect(row(a, 'Caterer').getByTestId('note-icon')).toBeVisible();

  // The line itself: a task's.
  await overList(a);
  await end(a).getByTestId('add-row-task').click();
  await a.keyboard.type('Send the invites');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  await expect(row(a, 'Send the invites')).toBeVisible();
  await expect(row(a, 'Send the invites').getByTestId('note-icon')).toHaveCount(0);

  // Routine: the list's first one, in this list; then its Routines part adds them, not the end.
  await overList(a);
  await end(a).getByTestId('add-row-routine').click();
  const editor = a.getByTestId('habit-editor');
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('habit-row-list')).toContainText('Party');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);
  await expect(a.getByTestId('list-habit').filter({ hasText: 'Stretch' })).toBeVisible();
  await expect(end(a).getByTestId('add-row-routine')).toHaveCount(0);
  await expect(a.getByTestId('habit-add-row')).toHaveCount(1);
});

// @feature:notes.add
test('the sidebar’s New ▾ makes a task, a note, a routine or a list', async ({ page: a }) => {
  await setUp(a, `e2e-add-kinds-new-${Date.now()}`, async (s) => s.open(await s.list('Party')));
  const menu = async () => {
    await a.getByTestId('sidebar-new').click();
    return a.getByRole('menu');
  };
  // One New ▾ at the top; the foot keeps its own New for an area, a list or a filter (UgFUVoOw).
  await expect(a.getByTestId('sidebar-new')).toHaveCount(1);
  await a.getByTestId('sidebar-new-row').getByTestId('sidebar-foot-new').click();
  await expect(
    a
      .getByRole('menu')
      .locator('[role=menuitem]')
      .evaluateAll((els) => els.map((e) => e.dataset.testid)),
  ).resolves.toEqual(['new-area', 'new-list', 'new-filter']);
  await a.keyboard.press('Escape');
  await expect(a.getByRole('menu')).toHaveCount(0);

  await (await menu()).getByTestId('sidebar-new-note').click();
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  await a.keyboard.type('An idea');
  await a.keyboard.press('Enter');
  await expect(row(a, 'An idea').getByTestId('note-icon')).toBeVisible();

  await (await menu()).getByTestId('sidebar-new-task').click();
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  await a.keyboard.press('Escape');

  await (await menu()).getByTestId('sidebar-new-routine').click();
  const editor = a.getByTestId('habit-editor');
  await expect(editor.getByTestId('habit-row-list')).toContainText('Party');
  await a.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  await (await menu()).getByTestId('new-list').click();
  await expect(a.getByRole('dialog', { name: 'New list' })).toBeVisible();
});
