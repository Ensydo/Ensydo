import { expect, type Locator, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask, settled, reload, headerAdd } from './helpers';

// A list's Pinned part takes dragged tasks like a section (bgjdvmPv): dropped in, a task is
// pinned; dragged out into a section, it's unpinned and goes there. Pinned stays to drop back
// into while the last pinned task is dragged out, and goes once it's dropped.

/** Drags a task's row by its title to just above `onto`'s row (or below it) */
async function drag(a: Page, title: string, onto: string, below = false) {
  // (Not while rows still glide to their places, nor while a menu fades: it takes the page's
  // pointer until it has gone, and a drag started meanwhile didn't.)
  await expect(a.getByRole('menu')).toHaveCount(0);
  await settled(a);
  /** The part a row is in: Pinned or a section */
  const partOf = (row: Locator) =>
    row.evaluate((el) => {
      const part = el.closest('[data-testid=pinned-group], [data-section-id]');
      return part?.getAttribute('data-section-id') ?? part?.getAttribute('data-testid') ?? '';
    });
  const goal = await partOf(tasks(a).filter({ hasText: onto }).first());
  const from = (await tasks(a).filter({ hasText: title }).getByTestId('task-title').boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
  // Held there until its row has moved into that part: dropped after a fixed wait, a busy
  // machine let go before the rows had made room, and it stayed where it was (A2UeaoMz).
  // (The first move: the copy under the pointer comes after the rows. Measured again each time:
  // the rows make room as it goes.)
  const dragged = tasks(a).filter({ hasText: title }).and(a.locator('[data-dragging]'));
  let steps = 12;
  await expect(async () => {
    const to = (await tasks(a).filter({ hasText: onto }).first().boundingBox())!;
    await a.mouse.move(from.x + 10, to.y + to.height * (below ? 1.2 : -0.2), { steps });
    steps = 4;
    await settled(a);
    expect(await partOf(dragged)).toBe(goal);
  }).toPass();
  await a.mouse.up();
}

// @feature:tasks.pin
test('dragged into Pinned a task is pinned; out into a section, unpinned', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-pin-drag-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  for (const t of ['Gamma', 'Beta', 'Alpha']) await addTask(a, t);
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Trip');
  await a.getByLabel('Section name').press('Enter');
  // Stored after Enter: a menu opened before shows it "Untitled" (1nKPTerT).
  await expect(a.getByTestId('section-name')).toHaveText('Trip');
  await tasks(a).filter({ hasText: 'Gamma' }).click({ button: 'right' });
  // (Under More since xwLID0Cr)
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: 'Trip' }).click();
  await tasks(a).filter({ hasText: 'Alpha' }).click({ button: 'right' });
  await a.getByTestId('pin').click();

  const pinned = a.getByTestId('pinned-group');
  const trip = a.locator('main [data-section-id]').filter({ hasText: 'Trip' });
  await expect(pinned.getByTestId('task-title')).toHaveText(['Alpha']);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Alpha', 'Beta', 'Gamma']);

  // (Where among them it lands is dnd-kit's, as in any section: what's checked is where it is.)
  const titles = async (l: typeof pinned) =>
    (await l.getByTestId('task-title').allTextContents()).sort();

  // Beta, dropped onto Alpha in Pinned: pinned.
  await drag(a, 'Beta', 'Alpha');
  await expect.poll(() => titles(pinned)).toEqual(['Alpha', 'Beta']);
  await reload(a);
  await expect.poll(() => titles(pinned)).toEqual(['Alpha', 'Beta']);
  // Its menu says so too.
  await tasks(a).filter({ hasText: 'Beta' }).click({ button: 'right' });
  await expect(a.getByTestId('pin')).toHaveText(/Unpin/);
  await a.keyboard.press('Escape');

  // Alpha, dragged out below Gamma in Trip: unpinned, there.
  await drag(a, 'Alpha', 'Gamma', true);
  await expect(pinned.getByTestId('task-title')).toHaveText(['Beta']);
  await expect.poll(() => titles(trip)).toEqual(['Alpha', 'Gamma']);
  await reload(a);
  await expect(pinned.getByTestId('task-title')).toHaveText(['Beta']);
  await expect.poll(() => titles(trip)).toEqual(['Alpha', 'Gamma']);
  await tasks(a).filter({ hasText: 'Alpha' }).click({ button: 'right' });
  await expect(a.getByTestId('pin')).toHaveText(/^\s*Pin\s*$/);
  await a.keyboard.press('Escape');

  // The last pinned one out: Pinned goes.
  await drag(a, 'Beta', 'Gamma');
  await expect(pinned).toHaveCount(0);
  await expect.poll(() => titles(trip)).toEqual(['Alpha', 'Beta', 'Gamma']);
  await ctx.close();
});

/**
 * A drop whose saved order isn't the dragged one (eCzIJd9X): tasks pinned at the
 * same moment (Pin on a selection) sort by ID, so one dropped between two of them lands back
 * where it was. The dragged order was kept until the list had it, i.e. for good: the list froze
 * and every other list showed its tasks as empty.
 */
// @feature:tasks.drag-reorder
test('a drop that saves another order leaves no list frozen or empty', async ({ page: a }) => {
  const at = '2026-11-02T10:00:00.000Z';
  await setUp(a, `e2e-pin-tie-${Date.now()}`, async (s) => {
    const errands = await s.list('Errands', {
      tasks: [
        { title: 'Pin one', pinnedAt: at },
        { title: 'Pin two', pinnedAt: at },
        { title: 'Pin three', pinnedAt: at },
        'Loose',
      ],
    });
    await s.list('Garden', { tasks: ['Water the beds', 'Cut the hedge'] });
    s.open(errands);
  });
  const pinned = a.getByTestId('pinned-group');
  await expect(pinned.getByTestId('task-title')).toHaveCount(3);
  // (Tied, they show by their random IDs: named after they're shown.)
  const [first, second, third] = await pinned.getByTestId('task-title').allTextContents();
  // The last one between the first two: saved at the same time, it sorts back to the end.
  await settled(a);
  const row = (title: string) => tasks(a).filter({ hasText: title });
  const from = (await row(third!).getByTestId('task-title').boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + from.height / 2 - 10, { steps: 3 });
  // Up a little at a time until it's shown between them (rows make room as it goes).
  let y = from.y + from.height / 2 - 10;
  await expect(async () => {
    y -= 6;
    await a.mouse.move(from.x + 10, y, { steps: 2 });
    await settled(a);
    expect(await pinned.getByTestId('task-title').allTextContents()).toEqual([
      first,
      third,
      second,
    ]);
  }).toPass();
  await a.mouse.up();
  await expect(pinned.getByTestId('task-title')).toHaveText([first!, second!, third!]);
  // The list still shows what changes: a task ticked off leaves it.
  await tasks(a).filter({ hasText: 'Loose' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Loose' })).toHaveCount(0);
  // Another list shows its tasks.
  await a.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Water the beds', 'Cut the hedge']);
});
