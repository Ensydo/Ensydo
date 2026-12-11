import { expect } from '@playwright/test';
import { test, setUp, tasks, settled } from './helpers';

// yGThorZq: a right-click while dragging a task with the mouse cancels the drag, like Escape:
// the task stays where it was, letting go of the left button drops nothing and opens nothing,
// and no context menu (the row's or the browser's) opens.
test('a right-click during a mouse drag cancels it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-drag-right-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => s.open(await s.list('Project', { tasks: ['First', 'Second', 'Third'] })),
  );
  await expect(tasks(a)).toHaveText(['First', 'Second', 'Third']);
  await settled(a);
  const menus = a.getByRole('menu');
  const overlay = a.locator('[data-dnd-overlay]');
  const opened = a.getByTestId('task-detail');

  const from = (await tasks(a)
    .filter({ hasText: 'First' })
    .getByTestId('task-title')
    .boundingBox())!;
  const to = (await tasks(a).filter({ hasText: 'Third' }).boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, to.y + to.height - 2, { steps: 10 });
  // The row being dragged (its place in the list, the overlay draws the moving copy).
  const dragging = a.locator('[data-testid=task][data-dragging]:not([data-dnd-overlay] *)');
  await expect(overlay).not.toHaveCount(0);
  await expect(dragging).toHaveCount(1);

  await a.mouse.down({ button: 'right' });
  await expect(dragging).toHaveCount(0);
  await a.mouse.up({ button: 'right' });
  await a.mouse.move(from.x + 10, to.y + to.height - 4, { steps: 3 });
  await a.mouse.up();
  await settled(a);
  await expect(tasks(a)).toHaveText(['First', 'Second', 'Third']);
  await expect(menus).toHaveCount(0);
  await expect(opened).toHaveCount(0);
  await ctx.close();
});
