import { expect, type Locator } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { test, setUp, localDay, viewChoice, viewOptions } from './helpers';
import type { SeededList } from './seed';

// UHUnulWx ("Add a task" showed up under Today's Routines and nowhere else; Routines
// should say "Add a routine", and every other part but the Schedule should have its own). Desktop
// Today: Routines ends with Add a routine; each group a new task stays in (grouped by list: each
// list's) ends with its own Add a task, which writes the new task there; Overdue has none (a new
// task can't be overdue), nor is there one between Routines and the groups.

/** The add row shows (layout.css: opacity 1 once the pointer is over its part) */
const shown = (row: Locator) =>
  expect.poll(() => row.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

// @feature:views.today
test("desktop Today: Routines' row adds a routine, each list's group its own task, Overdue none", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  let home!: SeededList;
  let inboxId = '';
  await setUp(a, `e2e-today-add-rows-${Date.now()}`, async (s) => {
    inboxId = s.inbox.id;
    await s.tasks(s.inbox, [
      { title: 'Inbox one', start: { date: localDay(0), time: null } },
      { title: 'Late one', start: { date: localDay(-2), time: null } },
    ]);
    home = await s.list('Home', {
      tasks: [{ title: 'Home one', start: { date: localDay(0), time: null } }],
    });
    await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-3) });
    s.open('/today');
  });
  const view = a.getByTestId('smart-view');
  const routines = a.getByTestId('today-habits');
  await expect(routines).toContainText('Drink water');
  await expect(view.getByTestId('task')).toHaveCount(3);
  // Grouped by list (Today's default is by date: JYUtw1eS)
  await viewOptions(a);
  await viewChoice(a, 'Group', 'List');
  await a.keyboard.press('Escape');

  // Routines: Add a routine, no Add a task; and none loose in the view (it sat under Routines).
  const addRoutine = routines.getByTestId('habit-add-row');
  await expect(addRoutine).toHaveText('Add a routine');
  await expect(routines.getByTestId('add-row')).toHaveCount(0);
  await expect(view.locator(':scope > [data-add-row]')).toHaveCount(0);

  // A row per list's group; Overdue (holding Late one) has none.
  const part = (key: string) => view.locator(`[data-testid=group-part][data-group-key="${key}"]`);
  await expect(view.getByTestId('group-part')).toHaveCount(2);
  await expect(part(inboxId)).toContainText('Inbox one');
  await expect(part(home.id)).toContainText('Home one');
  await expect(part(home.id).getByTestId('add-row-task')).toHaveAttribute(
    'aria-label',
    /: Add a task to .*Home$/,
  );
  const late = view.getByTestId('task').filter({ hasText: 'Late one' });
  await expect(view.getByTestId('group-part').filter({ has: late })).toHaveCount(0);

  // The pointer over Routines shows its row; a click starts a new routine.
  await routines.getByText('Drink water').hover();
  await shown(addRoutine);
  await addRoutine.click();
  const editor = a.getByTestId('habit-editor');
  await expect(editor).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  // Home's row: the new task is written at the group's end and added there, for today.
  await part(home.id).getByText('Home one').hover();
  const addHome = part(home.id).getByTestId('add-row');
  await shown(addHome);
  await addHome.getByTestId('add-row-task').click();
  const card = a.getByTestId('new-task-card');
  // (The card floats over the view; its place is marked in the group, after Home one.)
  await expect(card).toBeVisible();
  await expect(part(home.id).getByTestId('new-task-place')).toHaveCount(1);
  await expect(view.getByTestId('new-task-place')).toHaveCount(1);
  await card.getByLabel('Title').fill('Home two');
  await card.getByLabel('Title').press('Enter');
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(part(home.id).getByTestId('task')).toHaveText([/Home one/, /Home two/]);
  await expect(part(inboxId).getByTestId('task')).toHaveCount(1);
  await ctx.close();
});

// @feature:views.today
test('desktop Today grouped by priority: no group keeps a new task, so one Add a task ends the view', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-today-add-end-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Low one', start: { date: localDay(0), time: null } },
      { title: 'Urgent one', priority: 3, start: { date: localDay(0), time: null } },
    ]);
    s.open('/today');
  });
  const view = a.getByTestId('smart-view');
  await expect(view.getByTestId('task')).toHaveCount(2);
  // (By date, Today's default: the day's group has its own.)
  await expect(view.getByTestId('group-part')).toHaveCount(1);
  await viewOptions(a);
  await viewChoice(a, 'Group', 'Priority');
  await a.keyboard.press('Escape');
  await expect(view.getByTestId('group-part')).toHaveCount(0);
  // One row, after the last task, shown with the pointer anywhere over the view (the view's
  // fallback; only over it since brA9mCfX).
  const end = view.locator(':scope > [data-add-row][data-fallback]');
  await expect(view.getByTestId('add-row')).toHaveCount(1);
  await expect(end).toHaveCount(1);
  const last = (await view.getByTestId('task').last().boundingBox())!;
  expect((await end.boundingBox())!.y).toBeGreaterThan(last.y);
  const box = (await view.boundingBox())!;
  await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => end.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

  // Its card is written right above it, and the task added.
  await end.getByTestId('add-row-task').click();
  const card = a.getByTestId('new-task-card');
  await expect(card).toBeVisible();
  const place = view.getByTestId('new-task-place');
  await expect(place).toHaveCount(1);
  expect((await place.boundingBox())!.y).toBeGreaterThan(last.y);
  await card.getByLabel('Title').fill('Third one');
  await card.getByLabel('Title').press('Enter');
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(view.getByTestId('task').filter({ hasText: 'Third one' })).toHaveCount(1);
  await ctx.close();
});
