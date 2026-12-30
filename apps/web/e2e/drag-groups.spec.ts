import { expect } from '@playwright/test';
import {
  test,
  setUp,
  tasks,
  addTask,
  toast,
  settled,
  dayHeading,
  localDay,
  viewOptions,
  viewChoice,
} from './helpers';

// @feature:tasks.drag-reorder @feature:views.upcoming
test('Upcoming: a task dropped on another day moves there; Undo puts it back', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-drag-groups-${Date.now()}`);
  await addTask(a, 'Soon tomorrow');
  await addTask(a, 'Later in 3 days');
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Upcoming');
  const soon = tasks(a).filter({ hasText: 'Soon' });
  const later = tasks(a).filter({ hasText: 'Later' });
  const day = await dayHeading(later);
  const groups = a.getByTestId('group');
  await expect(groups).toHaveCount(2);

  const from = (await soon.getByTestId('task-title').boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
  // While dragging, every day of the week shows, the empty ones too, and Later and No date.
  await expect(groups).toHaveCount(9);
  // Nothing changes yet, so nothing shows under the dragged task.
  const preview = a.getByTestId('drop-preview');
  await expect(preview.locator('[data-drop-chip]')).toHaveCount(0);
  const to = (await later.boundingBox())!;
  await a.mouse.move(from.x + 10, to.y + to.height - 4, { steps: 10 });
  // Under it: what letting go there changes (rUfbJOtm).
  await expect(preview.locator('[data-drop-chip=day]')).toHaveText(day);
  await a.mouse.up();
  await expect(toast(a, `Moved to ${day}`)).toBeVisible();
  await expect(groups).toHaveCount(1);
  expect(await dayHeading(soon)).toBe(day);

  await toast(a, `Moved to ${day}`).getByRole('button', { name: 'Undo' }).click();
  await expect(groups).toHaveCount(2);
  expect(await dayHeading(soon)).not.toBe(day);
  await ctx.close();
});

// @feature:tasks.quick-edit
test('Quick edit: a task held over it opens it, and dropped on a change gets just that', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-quick-edit-${Date.now()}`, (s) => s.tasks(s.inbox, ['Plain task']));
  const row = tasks(a).filter({ hasText: 'Plain task' });
  const quick = a.getByTestId('quick-edit');
  await expect(quick).toHaveCount(0);

  /** Drags the row onto Quick edit, waits for it to open, and lets go on `option`. */
  async function dropOn(option: string) {
    const from = (await row.getByTestId('task-title').boundingBox())!;
    await a.mouse.move(from.x + 10, from.y + from.height / 2);
    await a.mouse.down();
    await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
    await expect(quick).toBeVisible();
    const pill = (await quick.boundingBox())!;
    await a.mouse.move(pill.x + pill.width / 2, pill.y + pill.height / 2, { steps: 10 });
    await expect(quick).toHaveAttribute('data-state', 'open');
    const target = quick.locator(`[data-quick="${option}"]`);
    const box = (await target.boundingBox())!;
    await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
    await expect(target).toHaveAttribute('data-over');
    await a.mouse.up();
    await expect(quick).toHaveCount(0);
  }

  await dropOn('tomorrow');
  await expect(toast(a, 'Moved to Tomorrow')).toBeVisible();
  await expect(row.getByTestId('due')).toHaveText('Tomorrow');
  await dropOn('p3');
  await expect(toast(a, 'Priority: High')).toBeVisible();
  // Already so: nothing changes.
  await dropOn('p3');
  await ctx.close();
});

// @feature:tasks.drag-reorder
test('a task dropped on Today in the sidebar is due today', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-drag-today-${Date.now()}`, (s) => s.tasks(s.inbox, ['Plain task']));
  const row = tasks(a).filter({ hasText: 'Plain task' });
  const from = (await row.getByTestId('task-title').boundingBox())!;
  const today = a.locator('[data-sidebar] [data-testid=view][data-view-id=today]');
  const to = (await today.boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
  await a.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await expect(today).toHaveAttribute('data-drop-target', '');
  await a.mouse.up();
  await expect(toast(a, 'Moved to Today')).toBeVisible();
  await expect(row.getByTestId('due')).toHaveText('Today');
  await ctx.close();
});

// @feature:board.cards @feature:views.sort-group
test('a board grouped by priority: a column per priority, a card dropped into an empty one takes it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-groups-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        tasks: ['Plain one', { title: 'High one', priority: 3 }],
      }),
    ),
  );
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Priority');
  await a.keyboard.press('Escape');
  const columns = a.getByTestId('column');
  await expect(columns.getByTestId('group')).toHaveText([/^\s*High/, /^\s*No priority/]);
  // No adding a section: the columns are priorities.
  await expect(a.getByRole('button', { name: 'Add section' })).toHaveCount(0);

  const plain = tasks(a).filter({ hasText: 'Plain one' });
  const start = (await plain.getByTestId('task-title').boundingBox())!;
  await a.mouse.move(start.x + 10, start.y + start.height / 2);
  await a.mouse.down();
  await a.mouse.move(start.x + 10, start.y + start.height / 2 + 10, { steps: 3 });
  // While dragging, every priority has a column.
  await expect(columns.getByTestId('group')).toHaveText([
    /^\s*High/,
    /^\s*Medium/,
    /^\s*Low/,
    /^\s*No priority/,
  ]);
  const medium = columns.filter({ has: a.getByTestId('group').filter({ hasText: 'Medium' }) });
  const to = (await medium.boundingBox())!;
  await a.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 12 });
  await a.mouse.up();
  await expect(toast(a, 'Priority: Medium')).toBeVisible();
  await expect(columns.getByTestId('group')).toHaveText([/^\s*High/, /^\s*Medium/]);
  await expect(medium.getByTestId('task')).toHaveText(/Plain one/);
  await ctx.close();
});

test(
  'a list grouped by priority: an empty group a task is dragged into keeps its height as it lands (2rqOkqIl)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-drag-into-empty-${Date.now()}`, async (s) =>
      s.open(await s.list('Project', { tasks: ['Plain one', { title: 'High one', priority: 3 }] })),
    );
    await viewOptions(a);
    await viewChoice(a, 'Group', 'Priority');
    await a.keyboard.press('Escape');
    const groups = a.getByTestId('group');
    await expect(groups).toHaveText([/^\s*High/, /^\s*No priority/]);

    const plain = tasks(a).filter({ hasText: 'Plain one' });
    const start = (await plain.getByTestId('task-title').boundingBox())!;
    await a.mouse.move(start.x + 10, start.y + start.height / 2);
    await a.mouse.down();
    await a.mouse.move(start.x + 10, start.y + start.height / 2 - 10, { steps: 3 });
    await expect(groups).toHaveText([/^\s*High/, /^\s*Medium/, /^\s*Low/, /^\s*No priority/]);
    const medium = a.locator('[data-group-drop]', {
      has: a.getByTestId('group').filter({ hasText: 'Medium' }),
    });
    const heading = (await medium.getByTestId('group').boundingBox())!;
    await a.mouse.move(start.x + 10, heading.y + heading.height + 4, { steps: 10 });
    await expect(medium.getByTestId('task')).toHaveText(/Plain one/);
    await settled(a);
    // The group's height from here on, every frame until the drop has landed: the dragged task took
    // the empty group's room as it came in, so nothing below it steps as the data lands (an 8 px
    // jump in one frame, motion:check phone-drag-grouped).
    const during = await medium.evaluate((el) => el.getBoundingClientRect().height);
    await medium.evaluate((el) => {
      const heights: number[] = [];
      (window as unknown as { heights: number[] }).heights = heights;
      const frame = () => {
        heights.push(el.isConnected ? el.getBoundingClientRect().height : -1);
        if (heights.length < 60) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await a.mouse.up();
    await expect(toast(a, 'Priority: Medium')).toBeVisible();
    await expect(groups).toHaveText([/^\s*High/, /^\s*Medium/]);
    // (60 frames: past the glide; the Undo toast's ring never settles.)
    await a.waitForFunction(
      () => (window as unknown as { heights: number[] }).heights.length >= 60,
    );
    const heights = await a.evaluate(() => (window as unknown as { heights: number[] }).heights);
    expect([...new Set(heights)]).toEqual([during]);
    await ctx.close();
  },
);

// @feature:views.sort-group @feature:tasks.drag-reorder
test('a list sorted by priority: a task dropped into another section changes only its section (P5T0rBpB)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-drag-section-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['First', 'Second'],
        tasks: [
          { title: 'Mover', section: 'First' },
          { title: 'Urgent one', section: 'Second', priority: 3 },
        ],
      }),
    ),
  );
  await viewOptions(a);
  await viewChoice(a, 'Sort', 'Priority');
  await a.keyboard.press('Escape');
  const mover = tasks(a).filter({ hasText: 'Mover' });
  const urgent = tasks(a).filter({ hasText: 'Urgent one' });
  await expect(urgent.locator('[data-priority="3"]')).toHaveCount(1);

  const from = (await mover.getByTestId('task-title').boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
  // Right below the high-priority task of the other section: only the section shows.
  const to = (await urgent.boundingBox())!;
  await a.mouse.move(from.x + 10, to.y + to.height - 4, { steps: 12 });
  const preview = a.getByTestId('drop-preview');
  await expect(preview.locator('[data-drop-chip=section]')).toHaveText('Second');
  await expect(preview.locator('[data-drop-chip]')).toHaveCount(1);
  await a.mouse.up();
  const second = a
    .locator('main [data-section-id]')
    .filter({ has: a.locator('[data-section-heading]', { hasText: 'Second' }) });
  await expect(second.getByTestId('task-title')).toContainText(['Urgent one', 'Mover']);
  await expect(mover.locator('[data-priority]')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.drag-reorder @feature:tasks.subtasks @feature:views.upcoming
for (const [where, day] of [
  ['in the view on another day', 3],
  ['not in the view', null],
] as const)
  test(`Upcoming: a subtask with its own day moves to the day it's dropped on, its parent ${where} (6na68HLl)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctx.newPage();
    const broke: string[] = [];
    a.on('pageerror', (e) => broke.push(e.message));
    const on = (n: number) => ({ start: { date: localDay(n), time: null } });
    await setUp(a, `e2e-drag-dated-subtask-${Date.now()}`, async (s) => {
      const home = await s.list('Home', {
        tasks: [
          { title: 'Paint the fence', ...(day ? on(day) : {}) },
          { title: 'Mow the lawn', ...on(1) },
          { title: 'Water the plants', ...on(3) },
        ],
      });
      await s.tasks(home, [
        { title: 'Buy brushes', parent: home.tasks['Paint the fence'], ...on(1) },
      ]);
    });
    await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
    const row = (title: string) => tasks(a).filter({ hasText: title });
    const count = day ? 4 : 3;
    await expect(tasks(a)).toHaveCount(count);
    const to = await dayHeading(row('Water the plants'));

    const from = (await row('Buy brushes').getByTestId('task-title').boundingBox())!;
    await a.mouse.move(from.x + 10, from.y + from.height / 2);
    await a.mouse.down();
    await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
    await expect(a.getByTestId('group')).toHaveCount(9);
    // While it's dragged, it's in the list once.
    await expect(row('Buy brushes')).toHaveCount(1);
    const water = (await row('Water the plants').boundingBox())!;
    await a.mouse.move(from.x + 10, water.y + water.height - 4, { steps: 10 });
    await expect(row('Buy brushes')).toHaveCount(1);
    await expect(a.getByTestId('drop-preview').locator('[data-drop-chip=day]')).toHaveText(to);
    await a.mouse.up();
    await expect(toast(a, `Moved to ${to}`)).toBeVisible();
    await settled(a);
    await expect(tasks(a)).toHaveCount(count);
    expect(await dayHeading(row('Buy brushes'))).toBe(to);

    // Still a subtask, where it was in its list.
    await a.getByTestId('list').filter({ hasText: 'Home' }).click();
    await expect(a.getByTestId('subtasks').filter({ hasText: 'Buy brushes' })).toHaveCount(1);
    expect(broke).toEqual([]);
    await ctx.close();
  });
