import { expect, type Locator, type Page } from '@playwright/test';
import { test, setUp, tasks, settled, toast } from './helpers';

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

/** The entries a menu has, in order (their test IDs); `add: false` leaves out its Add tiles */
const entries = (menu: Locator, { add = true } = {}) =>
  menu.evaluate(
    (el, add) =>
      [...el.querySelectorAll('[role^=menuitem]')]
        .filter((i) => add || !i.closest('[data-testid=menu-add]'))
        .map((i) => i.getAttribute('data-testid') ?? ''),
    add,
  );

/** The open task's comment field (its editor once started, as comment-bar.spec's) */
const comment = (a: Page) =>
  a.getByTestId('task-detail').getByRole('textbox', { name: 'Add a comment' });

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  // @feature:tasks.context-menu @feature:keys.task-menu-keys @feature:keys.complete-date-priority
  test("one task menu: a row's and the open task's ⋯, its Add tiles, its keys", async ({
    page: a,
  }) => {
    await open(a, ['Pack the kitchen', 'Book the van']);
    /** Every menu and the open task closed (Escape until nothing is open) */
    const closeAll = () =>
      expect(async () => {
        await a.keyboard.press('Escape');
        await expect(a.getByTestId('task-detail').filter({ visible: true })).toHaveCount(0, {
          timeout: 500,
        });
      }).toPass();

    await test.step("a row's menu and the open task's ⋯ are the same menu", async () => {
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
    await closeAll();

    await test.step("a row's Add tile opens the task with that part started", async () => {
      await row(a, 'Book the van').getByTestId('task-title').click({ button: 'right' });
      await a.getByTestId('task-menu').getByTestId('add-comment').click();
      await expect(a.getByTestId('task-detail')).toBeVisible();
      await expect(comment(a)).toBeFocused();
    });
    await closeAll();

    await test.step('keys: with the menu open, and on the open task', async () => {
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
  });

  // @feature:tasks.delete @feature:tasks.context-menu
  test('a right-click inside a selection deletes all of it, the menu fading out without a crash (r20e5ZqR)', async ({
    page: a,
  }) => {
    // Delete empties the selection while the menu still fades out: its model for several was
    // read again from no tasks at all and threw, and the app was rebuilt with the crash toast.
    const errors: string[] = [];
    a.on('pageerror', (err) => errors.push(err.message));
    a.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    const subtasks = ['Plates', 'Glasses', 'Pans', 'Knives'];
    await setUp(a, `e2e-task-menu-${id()}`, async (s) => {
      const list = await s.list('Project', { tasks: ['Pack the kitchen', 'Book the van'] });
      await s.tasks(
        list,
        subtasks.map((title) => ({ title, parent: list.tasks['Pack the kitchen'] })),
      );
      s.open(list);
    });
    await expect(row(a, 'Knives')).toBeVisible();
    await settled(a);
    for (const t of ['Pack the kitchen', ...subtasks])
      await row(a, t)
        .getByTestId('task-title')
        .click({ modifiers: ['ControlOrMeta'] });
    await expect(a.getByTestId('batch-count')).toHaveText('5');

    await row(a, 'Pack the kitchen').getByTestId('task-title').click({ button: 'right' });
    const menu = a.getByTestId('task-menu');
    await expect(menu.getByTestId('detail-delete')).toHaveText(/Delete 5 tasks/);
    await menu.getByTestId('detail-delete').click();
    await expect(menu).toBeHidden();
    await expect(tasks(a).getByTestId('task-title')).toHaveText(['Book the van']);
    await expect(a.getByTestId('crash-toast')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  // @feature:tasks.context-menu
  test("a right-click inside a selection offers the menu for one's actions, for all of them (x3qFzmv0)", async ({
    page: a,
  }) => {
    await open(a, ['Pack the kitchen', 'Book the van', 'Call the bank']);
    const pick = async () => {
      for (const t of ['Pack the kitchen', 'Book the van'])
        await row(a, t)
          .getByTestId('task-title')
          .click({ modifiers: ['ControlOrMeta'] });
      await expect(a.getByTestId('batch-count')).toHaveText('2');
      await row(a, 'Book the van').getByTestId('task-title').click({ button: 'right' });
      return a.getByTestId('task-menu');
    };
    // The menu for one, then for two: the same entries, but for Add's tiles (they open the task
    // with that part started; Tag for several is the selection bar's).
    await row(a, 'Call the bank').getByTestId('task-title').click({ button: 'right' });
    let menu = a.getByTestId('task-menu');
    await menu.getByTestId('more-expand').click();
    const one = await entries(a.getByRole('menu').last());
    const oneMain = await entries(menu, { add: false });
    await a.keyboard.press('Escape');
    await a.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    menu = await pick();
    await menu.getByTestId('more-expand').click();
    expect(await entries(a.getByRole('menu').last())).toEqual(one);
    expect(await entries(menu, { add: false })).toEqual(oneMain);
    for (const e of ['wontdo', 'detail-convert']) expect(one).toContain(e);

    // Won't do: both close, one Undo opens both again.
    await a.getByTestId('wontdo').click();
    await expect(tasks(a).getByTestId('task-title')).toHaveText(['Call the bank']);
    await toast(a, '2 tasks closed as won’t do').getByRole('button', { name: 'Undo' }).click();
    await expect(tasks(a).getByTestId('task-title')).toHaveText([
      'Pack the kitchen',
      'Book the van',
      'Call the bank',
    ]);

    // Duplicate: a copy below each, one Undo drops both.
    await a.keyboard.press('Escape');
    menu = await pick();
    await menu.getByTestId('duplicate').click();
    await expect(tasks(a).getByTestId('task-title')).toHaveText([
      'Pack the kitchen',
      'Pack the kitchen',
      'Book the van',
      'Book the van',
      'Call the bank',
    ]);
    await toast(a, '2 tasks duplicated').getByRole('button', { name: 'Undo' }).click();
    await expect(tasks(a).getByTestId('task-title')).toHaveText([
      'Pack the kitchen',
      'Book the van',
      'Call the bank',
    ]);
  });

  // @feature:keys.task-menu-keys @feature:tasks.context-menu
  test('for a parent and its subtasks: its key duplicates the parent once, Make it a normal task takes the subtasks out (x3qFzmv0)', async ({
    page: a,
  }) => {
    await setUp(a, `e2e-task-menu-${id()}`, async (s) => {
      const list = await s.list('Project', { tasks: ['Pack the kitchen', 'Book the van'] });
      await s.tasks(
        list,
        ['Plates', 'Glasses'].map((title) => ({ title, parent: list.tasks['Pack the kitchen'] })),
      );
      s.open(list);
    });
    const titles = tasks(a).getByTestId('task-title');
    const nested = a.getByTestId('subtasks').getByTestId('task-title');
    await expect(nested).toHaveText(['Plates', 'Glasses']);
    await settled(a);
    const pick = async (picked: string[]) => {
      for (const t of picked)
        await row(a, t)
          .getByTestId('task-title')
          .click({ modifiers: ['ControlOrMeta'] });
      await expect(a.getByTestId('batch-count')).toHaveText(String(picked.length));
      await row(a, picked[0]!).getByTestId('task-title').click({ button: 'right' });
      await expect(a.getByTestId('task-menu')).toBeVisible();
    };

    // D in the menu: the subtasks go along with their parent's copy, not copied twice.
    await pick(['Pack the kitchen', 'Plates', 'Glasses']);
    await a.keyboard.press('d');
    await expect(titles).toHaveText([
      'Pack the kitchen',
      'Plates',
      'Glasses',
      'Pack the kitchen',
      'Plates',
      'Glasses',
      'Book the van',
    ]);
    await toast(a, '1 task duplicated').getByRole('button', { name: 'Undo' }).click();
    await expect(titles).toHaveText(['Pack the kitchen', 'Plates', 'Glasses', 'Book the van']);
    await a.getByTestId('batch-bar').getByTestId('batch-clear').click();

    // Both subtasks out at once, and back under their parent with one Undo.
    await pick(['Plates', 'Glasses']);
    await a.getByTestId('task-menu').getByTestId('more-expand').click();
    await a.getByTestId('detail-unnest').click();
    await expect(nested).toHaveCount(0);
    await toast(a, '2 tasks no longer subtasks').getByRole('button', { name: 'Undo' }).click();
    await expect(nested).toHaveText(['Plates', 'Glasses']);
  });

  // @feature:tasks.context-menu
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
