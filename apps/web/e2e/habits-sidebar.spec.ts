import { expect } from '@playwright/test';
import { createHabit, createHabitCategory, setCheckin } from '@ensydo/kernel';
import { test, setUp, localDay, saved, viewOptions, habitCards } from './helpers';

/**
 * Desktop: in Habits the sidebar says which habits the page shows. Only me and each list with
 * habits is a switch (Alt-click: only it), an area's row switches its lists, "n hidden · Show
 * all" brings everything back, and what's hidden stays after a reload.
 */
test.use({ viewport: { width: 1280, height: 800 } });

// @feature:habits.sidebar
test("the Habits sidebar's rows show and hide the page's habits", async ({ page: a }) => {
  await setUp(a, `e2e-habits-sidebar-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Fix the tap'] });
    const team = await s.list('Team', { tasks: ['Prepare retro'] });
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-7) });
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a1', startDate: localDay(-7) },
      home.id,
    );
    await createHabit(
      s.engine,
      { name: 'Inbox zero', order: 'a2', startDate: localDay(-7) },
      team.id,
    );
    s.open('/routines');
  });
  const habit = (name: string) => a.getByTestId('habit').filter({ hasText: name });
  await expect(habit('Read')).toBeVisible();
  await expect(habit('Water the plants')).toBeVisible();
  await expect(habit('Inbox zero')).toBeVisible();

  const side = a.getByTestId('habit-lists');
  const row = (name: string) => side.getByRole('switch', { name });
  // Only lists with habits are in it, in the sidebar's order.
  await expect(side.getByTestId('habit-list')).toHaveText(['Home', 'Team']);
  // The line above says nothing is hidden yet; it offers Hide all
  await expect(side.getByTestId('show-status')).not.toContainText('hidden');
  await expect(side.getByTestId('show-all')).toHaveCount(0);

  // A click hides that list's habits; the row stays, switched off, and stays put: the
  // "n hidden" line has its room before anything is hidden ..
  const before = await row('Home').boundingBox();
  await row('Home').click();
  await expect(row('Home')).toHaveAttribute('aria-checked', 'false');
  await expect(habit('Water the plants')).toHaveCount(0);
  await expect(habit('Read')).toBeVisible();
  await expect(side.getByTestId('show-status')).toContainText('1 hidden');
  expect((await row('Home').boundingBox())?.y).toBe(before?.y);

  // Alt-click: only this one.
  await row('Team').click({ modifiers: ['Alt'] });
  await expect(habit('Inbox zero')).toBeVisible();
  await expect(habit('Read')).toHaveCount(0);
  await expect(habit('Water the plants')).toHaveCount(0);
  await expect(row('Only me')).toHaveAttribute('aria-checked', 'false');

  // Kept after a reload (a synced setting), once it's stored: a reload cuts off a write still
  // under way (DMQRVoyQ).
  await saved(a);
  await a.reload();
  await expect(habit('Inbox zero')).toBeVisible();
  await expect(habit('Read')).toHaveCount(0);

  // The right-click menu has Show only this too.
  await row('Home').click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Show only this' }).click();
  await expect(habit('Water the plants')).toBeVisible();
  await expect(habit('Inbox zero')).toHaveCount(0);

  // Everything off: the page says so and brings them back.
  await row('Home').click();
  await expect(habit('Water the plants')).toHaveCount(0);
  await a.getByTestId('habits-show-all').click();
  for (const name of ['Read', 'Water the plants', 'Inbox zero'])
    await expect(habit(name)).toBeVisible();
  await expect(side.getByTestId('show-status')).not.toContainText('hidden');

  // Hide all, and Show all brings them back
  await side.getByTestId('hide-all').click();
  await expect(a.getByTestId('habit')).toHaveCount(0);
  await side.getByTestId('show-all').click();
  for (const name of ['Read', 'Water the plants', 'Inbox zero'])
    await expect(habit(name)).toBeVisible();
});

/**
 * The Routines filters: each kind is a switch, Relevant today leaves out
 * what isn't due, and a row's solo button shows only it (several soloed add up), as a mixer's.
 */
// @feature:habits.sidebar
test('the Routines sidebar filters by kind, by today and solos rows', async ({ page: a }) => {
  await setUp(a, `e2e-habits-filters-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Fix the tap'] });
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-7) });
    await createHabit(s.engine, {
      name: 'No sugar',
      order: 'a1',
      startDate: localDay(-7),
      kind: 'avoid',
      often: { type: 'times', per: 'day', count: 0 },
    });
    const id = await createHabit(
      s.engine,
      {
        name: 'Water the plants',
        order: 'a2',
        startDate: localDay(-7),
        kind: 'chore',
        often: { type: 'every', n: 1, unit: 'week', from: 'done' },
      },
      home.id,
    );
    // Done yesterday: not due again for a week
    await setCheckin(s.engine, id, localDay(-1), { count: 1 });
    s.open('/routines');
  });
  const habit = (name: string) => a.getByTestId('habit').filter({ hasText: name });
  const side = a.getByTestId('habit-lists');
  const kind = (name: string) => side.getByTestId('habits-kind').filter({ hasText: name });
  for (const name of ['Read', 'No sugar', 'Water the plants'])
    await expect(habit(name)).toBeVisible();

  // A kind switched off
  await kind('Avoid').getByRole('switch').click();
  await expect(habit('No sugar')).toHaveCount(0);
  await expect(habit('Read')).toBeVisible();
  await kind('Avoid').getByRole('switch').click();
  await expect(habit('No sugar')).toBeVisible();

  // Relevant today: the chore done yesterday goes; Avoid counts every day
  await side.getByRole('switch', { name: 'Relevant today' }).click();
  await expect(habit('Water the plants')).toHaveCount(0);
  await expect(habit('Read')).toBeVisible();
  await expect(habit('No sugar')).toBeVisible();
  await side.getByRole('switch', { name: 'Relevant today' }).click();
  await expect(habit('Water the plants')).toBeVisible();

  // Solo: only the soloed row's routines; a second solo adds its own
  const home = side.getByTestId('habit-list').filter({ hasText: 'Home' });
  await home.hover();
  await home.getByRole('button', { name: 'Solo Home' }).click();
  await expect(home.getByRole('button', { name: 'Solo Home' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(habit('Water the plants')).toBeVisible();
  await expect(habit('Read')).toHaveCount(0);
  const mine = side.getByTestId('habits-mine');
  await mine.hover();
  await mine.getByRole('button', { name: 'Solo Only me' }).click();
  await expect(habit('Read')).toBeVisible();
  await expect(habit('Water the plants')).toBeVisible();
  // Both soloed: nothing hidden. Show all ends the solos once something is.
  await expect(side.getByTestId('show-all')).toHaveCount(0);
  await home.getByRole('button', { name: 'Solo Home' }).click();
  await expect(habit('Water the plants')).toHaveCount(0);
  await side.getByTestId('show-all').click();
  await expect(habit('Water the plants')).toBeVisible();
  await expect(mine.getByRole('button', { name: 'Solo Only me' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

/**
 * Routines filed by your categories (2026-12-04): the page groups them by category, its
 * sidebar has a row per category, and a list made for a routine is no list: not in the sidebar's
 * lists, its routines under Shared with people.
 */
// @feature:habits.categories @feature:habits.sidebar
test('the Routines page groups by category; the sidebar has the categories and Shared with people', async ({
  page: a,
  context,
}) => {
  await habitCards({ context }); // The cards' labels
  await setUp(a, `e2e-habits-categories-${Date.now()}`, async (s) => {
    const floss = await s.list('Floss');
    await s.set(floss, { forRoutine: true });
    const teeth = await createHabitCategory(s.engine, { name: 'Teeth', order: 'a0' });
    const day = { startDate: localDay(-7) };
    await createHabit(s.engine, { ...day, name: 'Brush', order: 'a0', category: teeth });
    await createHabit(s.engine, { ...day, name: 'Floss', order: 'a1', category: teeth }, floss.id);
    await createHabit(s.engine, { ...day, name: 'Read', order: 'a2' });
    s.open('/routines');
  });
  const habit = (name: string) => a.getByTestId('habit').filter({ hasText: name });
  const side = a.getByTestId('habit-lists');
  // Teeth has both, the one shared through a list of its own too; Read has none.
  const teeth = a.locator('[data-section-id]:has-text("Teeth") + * [data-habit-grid]');
  await expect(teeth.getByTestId('habit-name')).toHaveText(['Brush', 'Floss']);
  await expect(habit('Read')).toBeVisible();
  // Floss's list isn't a list: not in the sidebar, nor a row of the Routines sidebar's lists.
  await expect(a.getByTestId('list').filter({ hasText: 'Floss' })).toHaveCount(0);
  await expect(side.getByTestId('habit-list')).toHaveCount(0);
  await expect(side.getByTestId('habit-category')).toHaveText(['Teeth', 'No category']);
  await expect(side.getByTestId('habits-people')).toHaveText(/Shared with people/);

  // Teeth off: its routines go, wherever they are; Shared with people off: only Floss.
  await side.getByRole('switch', { name: 'Teeth' }).click();
  await expect(habit('Brush')).toHaveCount(0);
  await expect(habit('Floss')).toHaveCount(0);
  await expect(habit('Read')).toBeVisible();
  await side.getByRole('switch', { name: 'Teeth' }).click();
  await side.getByRole('switch', { name: 'Shared with people' }).click();
  await expect(habit('Floss')).toHaveCount(0);
  await expect(habit('Brush')).toBeVisible();
  await side.getByRole('switch', { name: 'Shared with people' }).click();

  // Grouped by list: Only me, then Shared with people; each card says its category.
  await viewOptions(a);
  await a
    .getByRole('radiogroup', { name: 'Group by' })
    .getByRole('radio', { name: 'Lists' })
    .click();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('habits-only-me')).toBeVisible();
  const people = a.getByTestId('habits-group-people');
  await expect(people.getByTestId('habits-people-heading')).toContainText('Shared with people');
  await expect(people.getByTestId('habit-name')).toHaveText(['Floss']);
  await expect(people.getByTestId('habit-card-label')).toHaveText('Teeth');
  await expect(habit('Read').getByTestId('habit-card-label')).toHaveCount(0);
});

/**
 * Phones (B): Browse is always the places, also in Habits (its lists);
 * which habits show is the Habits header's Layers, a sheet with the same
 * rows as the desktop's sidebar.
 */
// @feature:habits.sidebar
test("phones: Browse stays the places in Habits; the header's Layers shows and hides habits", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-layers-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Fix the tap'] });
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-7) });
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a1', startDate: localDay(-7) },
      home.id,
    );
  });
  const habit = (name: string) => a.getByTestId('habit').filter({ hasText: name });
  const browse = a.getByTestId('nav-menu-places');

  // Habits, in the bar.
  await a.locator('[data-nav-button][data-value=habits]').tap();
  await expect(a).toHaveURL(/\/routines$/);
  await expect(habit('Water the plants')).toBeVisible();

  // Browse: still the lists; no habit switches in it.
  await a.getByTestId('fab-places').tap();
  await expect(browse.getByTestId('all-lists-box').getByText('Home')).toBeVisible();
  await expect(browse.getByTestId('habit-lists')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(browse).toHaveCount(0);

  // The header's Layers: Home switched off hides its habit, Show all brings it back.
  await a.getByTestId('habits-layers-button').tap();
  const sheet = a.getByTestId('habits-layers-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('switch', { name: 'Home' }).tap();
  await expect(habit('Water the plants')).toHaveCount(0);
  await expect(habit('Read')).toBeVisible();
  await sheet.getByTestId('show-all').tap();
  await expect(habit('Water the plants')).toBeVisible();
  await ctx.close();
});

/**
 * The Routines page: it opens in Table, a ? explains the marks, each group
 * ends in "Add a routine", and the details' icon picks the routine's icon and colour.
 */
test('Routines: Table first, the legend, Add a routine, the icon in the details', async ({
  page: a,
}) => {
  await setUp(a, `e2e-routines-page-${Date.now()}`, async (s) => {
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-7) });
    s.open('/routines');
  });
  await expect(a.getByTestId('habit').filter({ hasText: 'Read' })).toBeVisible();
  await expect(a.getByTestId('habit-week')).toHaveCount(0);
  await expect(a.getByTestId('habit-year')).toHaveCount(0);

  await a.getByTestId('routines-legend-open').click();
  await expect(a.getByTestId('routines-legend')).toContainText('Done');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('routines-legend')).toHaveCount(0);

  const add = a.getByRole('button', { name: 'Add a routine' }).first();
  await a.getByTestId('habit').filter({ hasText: 'Read' }).hover();
  await add.click();
  await expect(a.getByTestId('habit-editor')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('habit-editor')).toHaveCount(0);

  await a.getByTestId('habit-name').filter({ hasText: 'Read' }).click();
  const detail = a.getByTestId('habit-detail');
  await detail.getByTestId('habit-detail-icon').click();
  const picker = a.getByTestId('habit-detail-icon-popover');
  const colour = picker.getByRole('radio').nth(3);
  await colour.click();
  await expect(colour).toHaveAttribute('aria-checked', 'true');
  await saved(a);
  await a.reload();
  await a.getByTestId('habit-name').filter({ hasText: 'Read' }).click();
  await a.getByTestId('habit-detail').getByTestId('habit-detail-icon').click();
  await expect(
    a.getByTestId('habit-detail-icon-popover').getByRole('radio').nth(3),
  ).toHaveAttribute('aria-checked', 'true');
});
