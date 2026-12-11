import { expect, type Locator, type Page } from '@playwright/test';
import { test, setUp, tasks, settled } from './helpers';

// One task menu (xwLID0Cr): a row's right-click and ⋯ and the open task's ⋯ are the
// same menu (TaskMenuBody): Add tiles, When and Priority with their one-click choices, the task's
// buttons, More, Delete. Its entries have keys (lib/task-keys.ts) that work while it's open and,
// on the open task, while it isn't.

const id = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function open(a: Page, titles: string[]) {
  await setUp(a, `e2e-task-menu-${id()}`, async (s) =>
    s.open(await s.list('Project', { tasks: titles })),
  );
  await expect(tasks(a).getByTestId('task-title')).toHaveText(titles);
  await settled(a);
}

const row = (a: Page, title: string) => tasks(a).filter({ hasText: title });

/** The entries a menu has, in order (their test IDs) */
const entries = (menu: Locator) =>
  menu.evaluate((el) =>
    [...el.querySelectorAll('[role^=menuitem]')].map((i) => i.getAttribute('data-testid') ?? ''),
  );

/** The open task's comment field (its editor once started, as comment-bar.spec's) */
const comment = (a: Page) =>
  a.getByTestId('task-detail').getByRole('textbox', { name: 'Add a comment' });

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("a row's menu and the open task's ⋯ are the same menu", async ({ page: a }) => {
    await open(a, ['Pack the kitchen', 'Book the van']);
    await row(a, 'Book the van').getByTestId('task-title').click({ button: 'right' });
    const rowMenu = a.getByTestId('task-menu');
    await expect(rowMenu.getByTestId('menu-add')).toBeVisible();
    const fromRow = await entries(rowMenu);
    await a.keyboard.press('Escape');
    await expect(rowMenu).toBeHidden();

    await row(a, 'Book the van').getByTestId('task-title').click();
    await a.getByTestId('task-detail').getByTestId('detail-more').click();
    const detailMenu = a.getByTestId('more-menu');
    await expect(detailMenu.getByTestId('menu-add')).toBeVisible();
    expect(await entries(detailMenu)).toEqual(fromRow);
    // Everything there: add, set, the task, More, Delete last.
    for (const part of [
      'add-comment',
      'more-due',
      'menu-today',
      'menu-done',
      'more-move',
      'more-expand',
    ])
      expect(fromRow, part).toContain(part);
    expect(fromRow.at(-1)).toBe('detail-delete');
  });

  test("a row's Add tile opens the task with that part started", async ({ page: a }) => {
    await open(a, ['Pack the kitchen', 'Book the van']);
    await row(a, 'Book the van').getByTestId('task-title').click({ button: 'right' });
    await a.getByTestId('task-menu').getByTestId('add-comment').click();
    await expect(a.getByTestId('task-detail')).toBeVisible();
    await expect(comment(a)).toBeFocused();
  });

  test('keys: with the menu open, and on the open task', async ({ page: a }) => {
    await open(a, ['Pack the kitchen', 'Book the van']);
    const van = row(a, 'Book the van');
    // Menu open: 3 is High, and the menu closes as after a click.
    await van.getByTestId('task-title').click({ button: 'right' });
    await expect(a.getByTestId('task-menu')).toBeVisible();
    await a.keyboard.press('3');
    await expect(a.getByTestId('task-menu')).toBeHidden();
    await expect(van.locator('[data-priority]')).toHaveAttribute('data-priority', '3');

    // The open task, its menu closed: P pins it, R starts a comment.
    await row(a, 'Pack the kitchen').getByTestId('task-title').click();
    await expect(a.getByTestId('task-detail')).toBeVisible();
    await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await a.keyboard.press('p');
    await expect(a.getByTestId('pinned-group')).toContainText('Pack the kitchen');
    await a.keyboard.press('r');
    await expect(comment(a)).toBeFocused();
  });

  test("a new task's menu keeps every tile in its place, greyed where it can't be used yet", async ({
    page: a,
  }) => {
    await open(a, ['Pack the kitchen']);
    await a.keyboard.press('t');
    const card = a.getByTestId('task-detail');
    await expect(card).toBeVisible();
    await card.getByTestId('detail-more').click();
    const menu = a.getByTestId('more-menu');
    for (const part of [
      'menu-subtask',
      'add-comment',
      'menu-done',
      'pin',
      'more-copy-link',
      'duplicate',
    ])
      await expect(menu.getByTestId(part), part).toHaveAttribute('data-disabled', '');
    for (const part of ['more-checklist', 'more-tags', 'more-due'])
      await expect(menu.getByTestId(part), part).not.toHaveAttribute('data-disabled');
  });
});
