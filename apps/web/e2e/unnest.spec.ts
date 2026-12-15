import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, settled, saved, reload, toast, fromMore, touchAgain } from './helpers';

// A subtask becomes a task of its own again (AXXbbzD0): from its menus (right-click, the open
// task's ⋯, the phone's ⋯ sheet), or dragged out of its parent onto the top level of its own
// section, with a mouse and a finger. Dragged into another section (a board's other column) it
// stays a subtask, shown there (3sjHeZGe; subtask-sections.spec.ts).

/** Plans: Trip with the subtasks Book train and Pack, then Shop; opened. */
async function seedTrip(a: Page, name: string, layout: 'list' | 'board' = 'list') {
  await setUp(a, `e2e-unnest-${name}-${Date.now()}`, async (s) => {
    const list = await s.list('Plans', {
      layout,
      sections: layout === 'board' ? ['Doing'] : [],
      tasks: ['Trip', ...(layout === 'board' ? [{ title: 'Idea', section: 'Doing' }] : ['Shop'])],
    });
    const parent = list.tasks['Trip'];
    await s.tasks(list, [
      { title: 'Book train', parent },
      { title: 'Pack', parent },
    ]);
    s.open(list);
  });
}

const titles = (a: Page) => a.locator('main').getByTestId('task-title');
const nested = (a: Page) => a.getByTestId('subtasks').getByTestId('task-title');

/** Presses on a row's title with the mouse, moves by (dx, dy) in steps, lets go. */
async function mouseDrag(a: Page, title: string, to: { x?: number; y: number }) {
  await expect(a.getByRole('menu')).toHaveCount(0);
  await settled(a);
  const from = (await tasks(a).filter({ hasText: title }).getByTestId('task-title').boundingBox())!;
  const x = from.x + 10;
  const y = from.y + from.height / 2;
  await a.mouse.move(x, y);
  await a.mouse.down();
  await a.mouse.move(x, y + 8, { steps: 3 });
  await a.mouse.move(to.x ?? x, to.y, { steps: 12 });
  await settled(a);
  await a.mouse.up();
}

// @feature:tasks.unnest
test('a subtask becomes a task of its own from its menus, with Undo', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await seedTrip(a, 'menu');
  await expect(titles(a)).toHaveText(['Trip', 'Book train', 'Pack', 'Shop']);
  await expect(nested(a)).toHaveText(['Book train', 'Pack']);

  // A task at the top has no such entry.
  await tasks(a).filter({ hasText: 'Shop' }).click({ button: 'right' });
  await expect(a.getByTestId('task-menu')).toBeVisible();
  await expect(a.getByTestId('detail-unnest')).toHaveCount(0);
  await a.keyboard.press('Escape');

  // Right-click → Make it a normal task: right below its parent's subtasks, at the top level.
  await tasks(a).filter({ hasText: 'Pack' }).click({ button: 'right' });
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Make it a normal task' }).click();
  await expect(nested(a)).toHaveText(['Book train']);
  await expect(titles(a)).toHaveText(['Trip', 'Book train', 'Pack', 'Shop']);
  await expect(toast(a, 'No longer a subtask of "Trip"')).toBeVisible();
  // Undo puts it back under its parent.
  await toast(a, 'No longer a subtask of "Trip"').getByRole('button', { name: /Undo/ }).click();
  await expect(nested(a)).toHaveText(['Book train', 'Pack']);

  // The open task's ⋯ has it too; the parent's link goes with it.
  await tasks(a).filter({ hasText: 'Book train' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await expect(detail.getByTestId('parent-task')).toHaveText('Trip');
  await fromMore(a, 'detail-unnest');
  await expect(detail.getByTestId('parent-task')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(nested(a)).toHaveText(['Pack']);
  await saved(a);
  await reload(a);
  await expect(nested(a)).toHaveText(['Pack']);
  await expect(titles(a)).toHaveText(['Trip', 'Pack', 'Book train', 'Shop']);
  await ctx.close();
});

// @feature:tasks.unnest
test('a subtask dragged out of its parent in a list is a task of its own there', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await seedTrip(a, 'drag');
  await expect(nested(a)).toHaveText(['Book train', 'Pack']);

  // Pack, dragged below Shop: a task at the top, there.
  const shop = (await tasks(a).filter({ hasText: 'Shop' }).boundingBox())!;
  await mouseDrag(a, 'Pack', { y: shop.y + shop.height * 1.2 });
  await expect(nested(a)).toHaveText(['Book train']);
  await expect(titles(a)).toHaveText(['Trip', 'Book train', 'Shop', 'Pack']);
  await expect(toast(a, 'No longer a subtask of "Trip"')).toBeVisible();

  // Book train, moved a little and let go where it was: it stays a subtask.
  const book = (await tasks(a).filter({ hasText: 'Book train' }).boundingBox())!;
  await mouseDrag(a, 'Book train', { y: book.y + book.height / 2 + 4 });
  await expect(nested(a)).toHaveText(['Book train']);
  // Dragged to the left there, it goes out of its parent in that place.
  const left = (await tasks(a)
    .filter({ hasText: 'Book train' })
    .getByTestId('task-title')
    .boundingBox())!;
  await mouseDrag(a, 'Book train', { x: left.x - 40, y: left.y + left.height / 2 + 4 });
  await expect(nested(a)).toHaveCount(0);
  await expect(titles(a)).toHaveText(['Trip', 'Book train', 'Shop', 'Pack']);

  // Dragged right onto the task above, it's a subtask again (as any task).
  await settled(a);
  const row = (await tasks(a)
    .filter({ hasText: 'Book train' })
    .getByTestId('task-title')
    .boundingBox())!;
  await a.mouse.move(row.x + 4, row.y + 4);
  await a.mouse.down();
  await a.mouse.move(row.x + 14, row.y + 6, { steps: 3 });
  await a.mouse.move(row.x + 90, row.y + 6, { steps: 8 });
  await a.mouse.up();
  await expect(nested(a)).toHaveText(['Book train']);
  await saved(a);
  await reload(a);
  await expect(nested(a)).toHaveText(['Book train']);
  await expect(titles(a)).toHaveText(['Trip', 'Book train', 'Shop', 'Pack']);
  await ctx.close();
});

test('board: a subtask card dragged into another column is a card there, still its subtask', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await seedTrip(a, 'board', 'board');
  const columns = a.getByTestId('column');
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Trip', 'Book train', 'Pack']);
  const idea = (await tasks(a).filter({ hasText: 'Idea' }).boundingBox())!;
  await mouseDrag(a, 'Pack', { x: idea.x + 30, y: idea.y + idea.height - 4 });
  await expect(nested(a)).toHaveText(['Book train']);
  // (Above or below Idea is dnd-kit's call, as for any card: what's checked is the column.)
  const inDoing = async () =>
    (await columns.nth(1).getByTestId('task-title').allTextContents()).sort();
  await expect.poll(inDoing).toEqual(['Idea', 'Pack']);
  // Into another column it stays a subtask (3sjHeZGe, one rule with Move to section): its parent
  // named on it, and Trip's card says where it is; let go at the top level of Trip's own column
  // it would be a task of its own.
  await expect(tasks(a).filter({ hasText: 'Pack' }).getByTestId('task-up')).toHaveText('↰ Trip');
  await expect(columns.nth(0).getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await expect(toast(a, 'Moved to Doing')).toBeVisible();
  await saved(a);
  await reload(a);
  await expect.poll(inDoing).toEqual(['Idea', 'Pack']);
  await expect(nested(a)).toHaveText(['Book train']);
  await expect(tasks(a).filter({ hasText: 'Trip' }).getByTestId('subtask-count')).toHaveText('0/2');
  await ctx.close();
});

// @feature:tasks.unnest
test('phone: a subtask is held and dragged out of its parent, or made a task in the ⋯ sheet', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await seedTrip(a, 'phone');
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  await expect(nested(a)).toHaveText(['Book train', 'Pack']);
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: string, points: { x: number; y: number }[] = []) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });

  // Held a moment, Pack is dragged below Shop.
  await settled(a);
  const box = (await tasks(a).filter({ hasText: 'Pack' }).getByTestId('task-title').boundingBox())!;
  const from = { x: box.x + 20, y: box.y + box.height / 2 };
  const shop = (await tasks(a).filter({ hasText: 'Shop' }).boundingBox())!;
  // (Into Shop's lower half: just below it is the Completed part, which would check it off.)
  const to = { x: from.x, y: shop.y + shop.height * 0.8 };
  await touch('touchStart', [from]);
  await a.waitForTimeout(450);
  for (let i = 1; i <= 16; i++) {
    await touch('touchMove', [{ x: from.x, y: from.y + ((to.y - from.y) * i) / 16 }]);
    await a.waitForTimeout(16);
  }
  await settled(a);
  await touch('touchEnd');
  await expect(nested(a)).toHaveText(['Book train']);
  await expect(titles(a)).toHaveText(['Trip', 'Book train', 'Shop', 'Pack']);

  // Book train, from its ⋯ sheet: More → Own task.
  await tasks(a).filter({ hasText: 'Book train' }).getByTestId('task-title').tap();
  await a.getByTestId('task-detail').getByTestId('detail-more').tap();
  const sheet = a.getByTestId('more-sheet');
  await sheet.getByTestId('more-expand').tap();
  await a.getByTestId('detail-unnest').tap();
  await expect(sheet).toHaveCount(0);
  await expect(a.getByTestId('task-detail').getByTestId('parent-task')).toHaveCount(0);
  await expect(nested(a)).toHaveCount(0);
  await ctx.close();
});
