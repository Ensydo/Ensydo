import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, settled, saved, viewOptions, viewChoice, localDay } from './helpers';

// 7z2xztas: a list's Pinned has an "Add a task" like a section's (like any other section). Written there, the new task is pinned, at Pinned's end.

const pinnedTitles = (a: Page) => a.getByTestId('pinned-group').getByTestId('task-title');
const sectionAdd = (a: Page, name: string) =>
  a.getByRole('button', { name: `Add a task to ${name}` });

test("desktop: Pinned's Add a task adds a pinned task at its end", async ({ page: a }) => {
  await setUp(a, `e2e-pinned-add-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: [
          { title: 'Packing list', pinnedAt: '2026-01-01T00:00:00.000Z' },
          'Loose end',
          { title: 'Book flights', section: 'Trip' },
        ],
      }),
    ),
  );
  await expect(pinnedTitles(a)).toHaveText(['Packing list']);

  // The same row as a section's, lined up with it.
  const add = sectionAdd(a, 'Pinned');
  // (Its row fades as a whole: the + New ☐ Task button is in it, brA9mCfX.)
  await expect(a.locator('main [data-add-row]', { has: add })).toHaveCount(1);
  await a.getByTestId('pinned-group').hover();
  await settled(a);
  const x = async (b: ReturnType<typeof sectionAdd>) => (await b.boundingBox())!.x;
  expect(await x(add)).toBeCloseTo(await x(sectionAdd(a, 'Trip')), 0);

  for (const t of ['Renew passport', 'Charger']) {
    await add.click();
    await a.keyboard.type(t);
    await a.keyboard.press('Enter');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  }
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Renew passport', 'Charger']);
  // Nothing else changed: the loose task and the section's stay where they were.
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    'Packing list',
    'Renew passport',
    'Charger',
    'Loose end',
    'Book flights',
  ]);

  // Stored pinned, not just shown there.
  await a.reload();
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Renew passport', 'Charger']);

  // A section's Add a task still adds unpinned, into the section.
  await sectionAdd(a, 'Trip').click();
  await a.keyboard.type('Sunscreen');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Renew passport', 'Charger']);
  await expect(
    a
      .locator('main [data-section-id]')
      .filter({ has: a.locator('[data-section-heading]', { hasText: 'Trip' }) })
      .getByTestId('task-title'),
  ).toHaveText(['Book flights', 'Sunscreen']);
});

test("desktop: a folded Pinned unfolds for its Add a task's new task", async ({ page: a }) => {
  await setUp(a, `e2e-pinned-add-fold-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        tasks: [{ title: 'Packing list', pinnedAt: '2026-01-01T00:00:00.000Z' }, 'Loose end'],
      }),
    ),
  );
  const pinned = a.getByTestId('pinned-group');
  await pinned.locator('[data-section-toggle]').click();
  await expect(pinnedTitles(a)).toHaveCount(0);
  await sectionAdd(a, 'Pinned').click();
  await a.keyboard.type('Renew passport');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Renew passport']);
});

// bMqfyM8p: T over a pinned task (or Pinned's heading) opened a card beside it in its section,
// where the task isn't shown: nothing showed at all. It opens at Pinned's end, title focused.
test('desktop: T in Pinned opens the new task card there, title focused', async ({ page: a }) => {
  await setUp(a, `e2e-pinned-t-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: [
          { title: 'Packing list', pinnedAt: '2026-01-01T00:00:00.000Z' },
          { title: 'Visa', section: 'Trip', pinnedAt: '2026-01-02T00:00:00.000Z' },
          'Loose end',
          { title: 'Book flights', section: 'Trip' },
        ],
      }),
    ),
  );
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Visa']);
  // (The card floats over the list, by its mark there.)
  const card = a.getByTestId('new-task-card');
  const add = async (hover: () => Promise<void>, title: string) => {
    await hover();
    await a.keyboard.press('t');
    await expect(card.getByLabel('Title')).toBeFocused();
    await a.keyboard.type(title);
    await a.keyboard.press('Enter');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  };
  // Over a pinned task of a section (the case that showed nothing)…
  await add(() => pinnedTitles(a).filter({ hasText: 'Visa' }).hover(), 'Renew passport');
  // …and over Pinned's heading.
  await add(
    () => a.getByTestId('pinned-group').locator('[data-section-toggle]').hover(),
    'Charger',
  );
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Visa', 'Renew passport', 'Charger']);
  await saved(a);
  await a.reload();
  await expect(pinnedTitles(a)).toHaveText(['Packing list', 'Visa', 'Renew passport', 'Charger']);
});

// (Grouped by priority: Pinned is a group of the list's view there, not a section of its own.)
test('desktop: T over a pinned task in a list grouped by priority opens the card below it', async ({
  page: a,
}) => {
  await setUp(a, `e2e-pinned-t-prio-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        tasks: [
          { title: 'Packing list', pinnedAt: '2026-01-01T00:00:00.000Z' },
          { title: 'Loose end', priority: 3 },
        ],
      }),
    ),
  );
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Priority');
  await a.keyboard.press('Escape');
  await tasks(a).filter({ hasText: 'Packing list' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Renew passport');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  const titles = tasks(a).getByTestId('task-title');
  await expect(titles).toHaveText(['Packing list', 'Renew passport', 'Loose end']);
});

// xjJHQeZp (the user: "pinned section should behave like any other, i.e. show the + new task on
// hover etc."): Today's (any view of tasks from several lists) Pinned had no Add a task while
// its other groups had theirs, and T over a pinned task wrote an unpinned one, which left Pinned.
test('desktop Today: Pinned has its own Add a task, like the other groups, adding pinned', async ({
  page: a,
}) => {
  await a.setViewportSize({ width: 1280, height: 900 });
  const today = { date: localDay(0), time: null };
  await setUp(a, `e2e-pinned-add-today-${Date.now()}`, async (s) => {
    await s.list('Work');
    await s.tasks(s.inbox, [
      { title: 'Packing list', start: today, pinnedAt: '2026-01-01T00:00:00.000Z' },
      { title: 'Inbox one', start: today },
    ]);
    s.open('/today');
  });
  const view = a.getByTestId('smart-view');
  const part = (key: string) => view.locator(`[data-testid=group-part][data-group-key="${key}"]`);
  await expect(view.getByTestId('task-title')).toHaveText(['Packing list', 'Inbox one']);
  // A part with its Add a task, as the inbox's group (there was none: the row ended the view).
  await expect(view.getByTestId('group-part')).toHaveCount(2);
  const pinned = part('pinned');
  const pinnedTitles = pinned.getByTestId('task-title');
  await expect(pinnedTitles).toHaveText(['Packing list']);

  // Its row shows under the pointer, as the inbox group's does.
  const row = pinned.locator('[data-add-row]');
  await expect(row).toHaveCount(1);
  await pinnedTitles.first().hover();
  await expect.poll(() => row.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

  const write = async (title: string) => {
    await a.keyboard.type(title);
    await a.keyboard.press('Enter');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  };
  await sectionAdd(a, 'Pinned').click();
  await write('Renew passport');
  // T over a pinned task: written below it, pinned too.
  await pinnedTitles.filter({ hasText: 'Renew passport' }).hover();
  await a.keyboard.press('t');
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await write('Charger');
  // Sent to another list from the card ("~Work"): still pinned, Pinned shows every list's.
  await sectionAdd(a, 'Pinned').click();
  await write('Visa ~Work');
  const all = ['Packing list', 'Renew passport', 'Charger', 'Visa'];
  await expect(pinnedTitles).toHaveText(all);

  // Stored pinned, for today; the inbox group's tasks are where they were.
  await saved(a);
  await a.reload();
  await expect(pinnedTitles).toHaveText(all);
  await expect(view.getByTestId('task-title')).toHaveText([...all, 'Inbox one']);
});

// xjJHQeZp: grouped by priority no other group keeps a new task, so one Add a task ends the view
// (UHUnulWx); Pinned keeps its own (a pinned task stays pinned), and the end's stays for the rest.
test('desktop Today grouped by priority: Pinned has its Add a task, the view still ends in one', async ({
  page: a,
}) => {
  await a.setViewportSize({ width: 1280, height: 900 });
  const today = { date: localDay(0), time: null };
  await setUp(a, `e2e-pinned-add-prio-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Packing list', start: today, pinnedAt: '2026-01-01T00:00:00.000Z' },
      { title: 'Urgent one', priority: 3, start: today },
    ]);
    s.open('/today');
  });
  const view = a.getByTestId('smart-view');
  await expect(view.getByTestId('task')).toHaveCount(2);
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Priority');
  await a.keyboard.press('Escape');
  await expect(view.getByTestId('group-part')).toHaveCount(1);
  await expect(view.locator('[data-group-key=pinned][data-testid=group-part]')).toHaveCount(1);
  await expect(view.locator(':scope > [data-add-row][data-fallback]')).toHaveCount(1);
});
