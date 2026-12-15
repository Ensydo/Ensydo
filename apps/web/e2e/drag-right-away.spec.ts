import { expect } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

/**
 * A row's drag wiring (its dnd-kit sortable) is made after the frame its list came in, in idle time
 * (SortableTaskRow, Vdj17aCJ: opening a list was ~55 ms faster at 4× CPU). A drag that starts before
 * then must work all the same: the press makes every row's wiring at once. Idle time is held back
 * here (10 s), so only the press can.
 */
// @feature:tasks.drag-reorder
test('a row dragged as soon as its list shows still moves', async ({ page: a }) => {
  await a.addInitScript(() => {
    window.requestIdleCallback = (fn) =>
      window.setTimeout(() => fn({ didTimeout: true, timeRemaining: () => 0 }), 10_000);
  });
  await setUp(a, `e2e-drag-early-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Early', { tasks: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }] }),
    ),
  );
  await expect(tasks(a)).toHaveText(['One', 'Two', 'Three']);

  await tasks(a).filter({ hasText: 'Three' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const box = (await tasks(a).filter({ hasText: 'One' }).boundingBox())!;
  await a.mouse.move(box.x + 40, box.y + 2, { steps: 10 });
  // Its row shows as the one being dragged (a sortable made late once lost track of that).
  await expect(
    a.locator('[data-testid=task][data-dragging]:not([data-dnd-overlay] *)'),
  ).toHaveCount(1);
  await a.mouse.up();
  await expect(tasks(a)).toHaveText(['Three', 'One', 'Two']);
});
