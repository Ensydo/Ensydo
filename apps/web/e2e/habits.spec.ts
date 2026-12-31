import { expect } from '@playwright/test';
import {
  test,
  setUp,
  settled,
  tasks,
  clippedEdges,
  now,
  shifted,
  localDay,
  headerAdd,
  viewOptions,
  reload,
  saved,
  holdWrites,
  habitCards,
  routinesByList,
  todayAsBoard,
} from './helpers';
import { createArea, createHabit, linkCode, setPlacement } from '@ensydo/kernel';
import type { Locator, Page } from '@playwright/test';

// The cards (their check, history and lines): Year, as before Table was the default
test.beforeEach(habitCards);

// @feature:habits.create @feature:habits.check-in @feature:habits.streaks @feature:habits.past-days @feature:habits.today-strip @feature:habits.skip @feature:habits.goals @feature:habits.page
test('habits: create, check off (once and counted), streaks, past days, Today rows, archive, sync', async ({
  browser,
}) => {
  const user = `e2e-habits-${Date.now()}`;
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, user);
  await a.getByTestId('tool-habits').click();
  await expect(a).toHaveURL(/\/routines$/);
  await expect(a.getByText('No routines yet', { exact: true })).toBeVisible();

  // Once a day.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  const editor = a.getByTestId('habit-editor');
  await editor.getByLabel('Name').fill('Read');
  // The icon and its colour are behind the icon button beside the name, as for lists.
  await editor.getByRole('button', { name: 'Icon and colour' }).click();
  const picker = a.getByTestId('habit-icon-popover');
  await picker
    .getByRole('radiogroup', { name: 'Colour' })
    .getByRole('radio', { name: 'Blue' })
    .click();
  await a.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(editor).toBeVisible();
  // The rows open their choices in a popover: Reminders, then Add a reminder (its time).
  await editor.getByTestId('habit-row-reminders').click();
  const reminders = a.getByTestId('habit-reminders-popover');
  await reminders.getByRole('button', { name: 'Add a reminder' }).click();
  await a.getByLabel('Type a time').fill('21:30');
  await a.getByLabel('Type a time').press('Enter');
  await expect(reminders.getByTestId('habit-reminders')).toContainText('9:30');
  await a.keyboard.press('Escape');
  await expect(reminders).toHaveCount(0);
  await expect(editor.getByTestId('habit-row-reminders')).toContainText('9:30');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  const read = a.getByTestId('habit').filter({ hasText: 'Read' });
  await expect(read).toContainText('Every day');
  // The new habit's details open beside the cards.
  const detail = a.getByTestId('habit-detail');
  await expect(detail.getByTestId('habit-title')).toHaveText('Read');
  await expect(detail).toContainText('9:30');

  await read.getByTestId('habit-check').click();
  await expect(read.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  await expect(read.getByTestId('habit-streak')).toHaveText('1');
  // Yesterday, filled in from the month calendar: a streak of 2.
  const yesterday = new Date(now().getTime() - 86_400_000);
  const ymd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const month = detail.getByTestId('habit-month');
  // Yesterday may be in last month.
  if (ymd(yesterday).slice(0, 7) !== ymd(now()).slice(0, 7))
    await month.getByRole('button', { name: 'Previous month' }).click();
  await month.locator(`[data-date="${ymd(yesterday)}"]`).click();
  await expect(detail.getByTestId('habit-streak')).toHaveText('2');
  // Again: skipped, the streak counts only today; a third time clears it.
  await month.locator(`[data-date="${ymd(yesterday)}"]`).click();
  await expect(month.locator(`[data-date="${ymd(yesterday)}"]`)).toHaveAttribute(
    'data-state',
    'skipped',
  );
  // A day's button is called by the number it shows, also today's and yesterday's (L22w05x9).
  await expect(month.locator(`[data-date="${ymd(yesterday)}"]`)).toHaveAccessibleName(
    new RegExp(`^Read, Yesterday, .*\\b${yesterday.getDate()}\\b.*: skipped$`),
  );
  // Marked with a faint skip icon, not only a shade of grey.
  await expect(
    month.locator(`[data-date="${ymd(yesterday)}"] [data-testid="skip-mark"]`),
  ).toBeVisible();
  await expect(detail.getByTestId('habit-streak')).toHaveText('1');

  // Counted: 3 times a day.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await editor.getByLabel('Name').fill('Water');
  await editor.getByTestId('habit-row-often').click();
  const goal = a.getByTestId('habit-often-popover');
  await goal.getByRole('radio', { name: 'Custom…' }).click();
  await goal.getByLabel('How many').fill('3');
  await goal.getByLabel('How many').press('Tab');
  await goal.getByRole('combobox', { name: 'Per' }).click();
  await a.getByRole('option', { name: 'a day' }).click();
  await a.keyboard.press('Escape');
  await expect(editor.getByTestId('habit-row-often')).toContainText('3 times a day');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  const water = a.getByTestId('habit').filter({ hasText: 'Water' });
  await expect(water).toContainText('3 times a day');
  // By keyboard: the card's text is the button that opens it, called what it shows; today's check
  // comes next, beside it and not in it (L22w05x9, bOl5nuCD).
  const open = read.getByRole('button', { name: /^Read\b.*Every day/ });
  await expect(open.getByRole('button')).toHaveCount(0);
  await open.focus();
  await a.keyboard.press('Enter');
  await expect(detail.getByTestId('habit-title')).toHaveText('Read');
  await expect(open).toHaveAttribute('aria-pressed', 'true');
  await expect(open).toBeFocused();
  await a.keyboard.press('Tab');
  await expect(read.getByTestId('habit-check')).toBeFocused();
  // Dragging adds no button or tab stop of its own around them.
  await expect(read).toHaveAttribute('role', 'group');
  // The open one stands out from the others.
  const wash = (card: Locator) => card.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(await wash(read)).not.toBe(await wash(water));
  await expect(read).not.toHaveAttribute('tabindex');
  await water.getByTestId('habit-name').click();
  await water.getByTestId('habit-check').click();
  await expect(water.getByTestId('habit-card-progress')).toHaveText('1/3');
  // A past day's count: its day in the month calendar opens a small editor.
  await expect(detail.getByTestId('habit-title')).toHaveText('Water');
  if (ymd(yesterday).slice(0, 7) !== ymd(now()).slice(0, 7))
    await month.getByRole('button', { name: 'Previous month' }).click();
  const waterYesterday = month.locator(`[data-date="${ymd(yesterday)}"]`);
  await waterYesterday.click();
  const dayEditor = a.getByTestId('habit-day-editor');
  await dayEditor.getByRole('button', { name: 'One more' }).click();
  await dayEditor.getByRole('button', { name: 'One more' }).click();
  await expect(dayEditor.getByTestId('habit-day-count')).toHaveText('2/3');
  await expect(waterYesterday).toHaveAttribute('data-state', 'partial');
  await dayEditor.getByRole('button', { name: 'All 3' }).click();
  await expect(waterYesterday).toHaveAttribute('data-state', 'done');
  await dayEditor.getByRole('button', { name: 'One less' }).click();
  await expect(waterYesterday).toHaveAttribute('data-state', 'partial');
  await a.keyboard.press('Escape');
  await expect(dayEditor).toHaveCount(0);
  await expect(detail).toBeVisible();

  // Today's circles: Water still to do first, Read done at the end.
  // From Habits (the whole width) back to the Tasks tool's views.
  await a.getByTestId('tool-tasks').click();
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  const strip = a.getByTestId('today-habits').getByTestId('list-habit');
  await expect(strip).toHaveText([/Water/, /Read/]);
  // How far it is fills the ring; it's told, not written there.
  await expect(strip.first().getByTestId('habit-check')).toHaveAttribute('aria-description', '1/3');
  await strip.first().getByTestId('habit-check').click();
  await strip.first().getByTestId('habit-check').click();
  await expect(strip.first().getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  // Done, it stays where it was, under the finger; the view opened anew has the done ones last.
  await expect(strip).toHaveText([/Water/, /Read/]);

  // Another device sees it all.
  const b = await ctx.newPage();
  await b.goto('/routines');
  await expect(b.getByTestId('habit')).toHaveCount(2);
  await expect(
    b.getByTestId('habit').filter({ hasText: 'Water' }).getByTestId('habit-check'),
  ).toHaveAttribute('data-done', 'true');

  // Table: a row per habit, the last 14 days; a count habit's day counts up with each click.
  await b
    .getByRole('radiogroup', { name: 'Show history as' })
    .getByRole('radio', { name: 'Table' })
    .click();
  const table = b.getByTestId('habits-table');
  const waterRow = table.getByTestId('habit').filter({ hasText: 'Water' });
  await expect(waterRow.locator('[data-date]')).toHaveCount(14);
  await expect(waterRow.locator(`[data-date="${ymd(now())}"]`)).toHaveAttribute(
    'data-state',
    'done',
  );
  const waterRowYesterday = waterRow.locator(`[data-date="${ymd(yesterday)}"]`);
  await expect(waterRowYesterday).toHaveAttribute('data-state', 'partial');
  await waterRowYesterday.click();
  await expect(waterRowYesterday).toHaveAttribute('data-state', 'done');
  // The row's button is called what it shows (L22w05x9).
  await waterRow.getByRole('button', { name: /^Water\s+Streak\s*2$/ }).click();
  await expect(waterRow).not.toHaveAttribute('role');
  await expect(waterRow).not.toHaveAttribute('tabindex');
  await expect(b.getByTestId('habit-detail').getByTestId('habit-title')).toHaveText('Water');
  await b
    .getByRole('radiogroup', { name: 'Show history as' })
    .getByRole('radio', { name: 'Year' })
    .click();
  await expect(table).toHaveCount(0);

  // Archived: off the page and the strip, folded away at the bottom.
  await a.getByTestId('tool-habits').click();
  await water.click();
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await a.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(a.getByTestId('habit')).toHaveCount(1);
  await a.getByRole('button', { name: 'Show or hide Archived' }).click();
  await expect(a.getByTestId('archived-habits')).toContainText('Water');
  // From Habits (the whole width) back to the Tasks tool's views.
  await a.getByTestId('tool-tasks').click();
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(strip).toHaveText([/Read/]);
  await ctx.close();
});

// A release run once: on Saturday the 31st today's day sat in the month's last column, at the
// sheet scroller's edge, and the scroller cut its ring. Any day in that column (weeks from Sunday)
// will do; the week strip always ends with today.
test(
  "habits on a phone: today's ring in the last column of the sheet isn't cut",
  { tag: '@visual' },
  async ({ browser }) => {
    test.skip(shifted, 'pins its own clock');
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, locale: 'en-US' });
    const a = await ctx.newPage();
    const saturday = new Date();
    saturday.setHours(12, 0, 0, 0);
    while (saturday.getDay() !== 6) saturday.setDate(saturday.getDate() + 1);
    await a.clock.install({ time: saturday });
    await setUp(a, `e2e-habits-ring-${Date.now()}`);
    await a.setViewportSize({ width: 390, height: 800 });
    await a.goto('/routines');
    await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).click();
    const editor = a.getByTestId('habit-editor');
    await editor.getByLabel('Name').fill('Read');
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await a.getByTestId('habit').filter({ hasText: 'Read' }).getByTestId('habit-name').click();
    const sheet = a.getByTestId('habit-sheet');
    const today = sheet
      .getByTestId('habit-month')
      .locator(`[data-date="${saturday.toLocaleDateString('sv')}"]`);
    await expect(today).toBeVisible();
    await settled(a);
    expect(await clippedEdges(a, '[data-testid="habit-sheet"]')).toEqual([]);
    await ctx.close();
  },
);

// A release run once: yesterday was in last month, and the month calendar kept the
// month the previous habit's details showed, so 'Previous month' went one month too far.
// @feature:habits.details
test("habits on the 1st: yesterday is a month back, for each habit's details", async ({
  browser,
}) => {
  test.skip(shifted, 'pins its own clock');
  const ctx = await browser.newContext({ locale: 'en-US' });
  const a = await ctx.newPage();
  const first = new Date();
  first.setMonth(first.getMonth() + 1, 1);
  first.setHours(12, 0, 0, 0);
  const yesterday = new Date(first);
  yesterday.setDate(0);
  const day = (d: Date) => d.toLocaleDateString('sv');
  const monthName = (d: Date) => d.toLocaleDateString('en-US', { month: 'long' });
  await a.clock.install({ time: first });
  await setUp(a, `e2e-habits-first-${Date.now()}`);
  await a.goto('/routines');
  const editor = a.getByTestId('habit-editor');
  const detail = a.getByTestId('habit-detail');
  const month = detail.getByTestId('habit-month');
  for (const name of ['Read', 'Walk']) {
    await a.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(detail.getByTestId('habit-title')).toHaveText(name);
    // Each habit's details open on this month, even after the last one's went back a month.
    await expect(month).toContainText(monthName(first));
    await expect(month.locator(`[data-date="${day(first)}"]`)).toBeVisible();
    await month.getByRole('button', { name: 'Previous month' }).click();
    await expect(month).toContainText(monthName(yesterday));
    await month.locator(`[data-date="${day(yesterday)}"]`).click();
    await expect(month.locator(`[data-date="${day(yesterday)}"]`)).toHaveAttribute(
      'data-state',
      'done',
    );
  }
  await ctx.close();
});

// @feature:habits.create @feature:habits.check-in @feature:habits.details
test('habits on a phone: create one, check it off, details in a sheet', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  // The week's cards (phones open in Table until a view is picked).
  await a.evaluate(() => localStorage.setItem('ensydo:habits-view-phone', JSON.stringify('week')));
  await a.goto('/routines');
  // The big + in the bottom bar makes a habit here, not a task.
  await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).click();
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  const editor = a.getByTestId('habit-editor');
  // Straight to typing the name, as New list (Rahr5kXZ).
  await expect(editor.getByLabel('Name')).toBeFocused();
  await a.keyboard.type('Stretch');
  await expect(editor.getByLabel('Name')).toHaveValue('Stretch');
  // Phones: the editor is a bottom sheet; the icon and colour are a page of it, Back returns to the fields.
  await editor.getByRole('button', { name: 'Icon and colour' }).click();
  await editor
    .getByRole('radiogroup', { name: 'Colour' })
    .getByRole('radio', { name: 'Green' })
    .click();
  await editor.getByRole('button', { name: 'Back' }).click();
  await expect(editor.getByLabel('Name')).toHaveValue('Stretch');
  await editor.getByTestId('habit-row-often').click();
  await editor.getByRole('radio', { name: 'On weekdays' }).click();
  await editor.getByRole('button', { name: 'Back' }).click();
  await editor.getByRole('button', { name: 'Create routine' }).click();
  const habit = a.getByTestId('habit').filter({ hasText: 'Stretch' });
  // The card says how often as the editor does (4hmBGNL8)
  await expect(habit).toContainText('On weekdays');
  await expect(a.getByTestId('habit-week')).toBeVisible();
  // A day of the week takes a tap right on the card; the details stay closed.
  const yesterday = habit.getByTestId('habit-week').locator('button[data-date]').nth(5);
  const was = await yesterday.getAttribute('data-state');
  await yesterday.click();
  await expect(yesterday).not.toHaveAttribute('data-state', was!);
  await expect(a.getByTestId('habit-sheet')).toHaveCount(0);
  await habit.getByTestId('habit-name').click();
  const sheet = a.getByTestId('habit-sheet');
  await expect(sheet.getByTestId('habit-title')).toHaveText('Stretch');
  // Edit from the sheet: the sheet makes way for the editor and comes back after it.
  await sheet.getByRole('button', { name: 'Routine menu' }).click();
  await a.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await editor.getByLabel('Name').fill('Stretch more');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByTestId('habit-title')).toHaveText('Stretch more');
  await expect(habit).toContainText('Stretch more');
  // Still there after a reload: it was saved.
  await saved(a);
  await a.reload();
  await expect(a.getByTestId('habit')).toHaveCount(1);

  // Other views: View in the header (beside ⋯), as in lists.
  await sheet.waitFor({ state: 'detached' });
  const views = a.getByTestId('view-sheet').locator('[data-testid^="view-sheet-view:"]');
  await a.getByTestId('view-options').click();
  await expect(views).toHaveText(['Week', 'Month', 'Year', 'Table', 'Compact']);
  await expect(views.filter({ hasText: 'Week' })).toHaveAttribute('aria-pressed', 'true');
  await views.filter({ hasText: 'Table' }).click();
  const table = a.getByTestId('habits-table');
  await expect(table).toBeVisible();
  const todayCell = table.locator('[data-date]').last();
  await expect(table.locator('[data-date]')).toHaveCount(5);
  await todayCell.click();
  await expect(todayCell).toHaveAttribute('data-state', /done|off/);
  await a.getByTestId('view-options').click();
  await expect(views.filter({ hasText: 'Table' })).toHaveAttribute('aria-pressed', 'true');
  await views.filter({ hasText: 'Compact' }).click();
  await expect(a.getByTestId('habits-table')).toHaveCount(0);
  await expect(a.getByTestId('habit-week')).toHaveCount(0);
  // Compact: the rows lists and Today use.
  await expect(a.getByTestId('list-habit').filter({ hasText: 'Stretch more' })).toBeVisible();
  // Phones remember their own view.
  await reload(a);
  await expect(a.getByTestId('list-habit').filter({ hasText: 'Stretch more' })).toBeVisible();
  await ctx.close();
});

test('habits: categories group them like sections (add, pick in the editor, fold, move, delete)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-habit-categories-${Date.now()}`);
  await a.goto('/routines');
  const editor = a.getByTestId('habit-editor');
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await editor.getByLabel('Name').fill('Read');
  // No categories yet: no choice in the editor.
  await expect(editor.getByTestId('habit-row-category')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Create routine' }).click();

  // A new category's name is typed in place, as a new section's.
  await a.getByTestId('add-habit-category').click();
  await a.getByLabel('Category name').fill('Morning');
  await a.getByLabel('Category name').press('Enter');
  const heading = a.getByTestId('section');
  await expect(heading.getByTestId('section-name')).toHaveText(['Morning']);
  const inMorning = a.locator('[data-section-id] + * [data-habit-grid]').getByTestId('habit');

  // Its + makes a habit in it.
  // (The group's own Add a routine row at its end has the same name)
  await heading.hover();
  await heading.getByRole('button', { name: 'Add a routine to Morning' }).click();
  await expect(editor.getByTestId('habit-row-category')).toContainText('Morning');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(inMorning).toHaveText([/Stretch/]);

  // An existing habit moves into it from the editor.
  await a.getByTestId('habit').filter({ hasText: 'Read' }).click();
  const detail = a.getByTestId('habit-detail');
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await a.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
  await editor.getByTestId('habit-row-category').click();
  await a.getByTestId('habit-category-popover').getByRole('radio', { name: 'Morning' }).click();
  await expect(editor.getByTestId('habit-row-category')).toContainText('Morning');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(inMorning).toHaveText([/Read/, /Stretch/]);

  // Folded: its habits hide; the count is in its ⋯ menu, not its heading (3KkysFsI).
  await a.getByRole('button', { name: 'Show or hide Morning' }).click();
  await expect(a.getByTestId('habit')).toHaveCount(0);
  await expect(heading.getByTestId('section-count')).toHaveCount(0);
  await heading.hover();
  await heading.getByRole('button', { name: 'Category menu' }).click();
  await expect(a.getByRole('menu').getByTestId('section-count')).toHaveText('2 routines');
  await a.keyboard.press('Escape');
  await a.getByRole('button', { name: 'Show or hide Morning' }).click();
  await expect(a.getByTestId('habit')).toHaveCount(2);

  // A second one, moved up above the first.
  await a.getByTestId('add-habit-category').click();
  await a.getByLabel('Category name').fill('Evening');
  await a.getByLabel('Category name').press('Enter');
  await expect(heading.getByTestId('section-name')).toHaveText(['Morning', 'Evening']);
  await heading.filter({ hasText: 'Evening' }).hover();
  await heading
    .filter({ hasText: 'Evening' })
    .getByRole('button', { name: 'Category menu' })
    .click();
  await a.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(heading.getByTestId('section-name')).toHaveText(['Evening', 'Morning']);

  // A habit dragged onto a category's heading goes into it (here an empty one), and back again.
  const inCategory = (name: string) =>
    a.locator(`[data-section-id]:has-text("${name}") + * [data-habit-grid]`).getByTestId('habit');
  const dragOnto = async (card: string, target: string) => {
    // (Headings still sliding from the last move: measured mid-way, the drop would miss.)
    await settled(a);
    const from = (await a.getByTestId('habit').filter({ hasText: card }).boundingBox())!;
    const to = (await heading.filter({ hasText: target }).boundingBox())!;
    await a.mouse.move(from.x + 20, from.y + 14);
    await a.mouse.down();
    await a.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 12 });
    // Held there until dnd-kit has found the heading under it: the card shows in that category
    // (a fixed 150 ms wasn't always enough under load, and the drop went nowhere).
    await expect(inCategory(target).filter({ hasText: card })).toHaveCount(1);
    await a.mouse.up();
  };
  await dragOnto('Read', 'Evening');
  await expect(inCategory('Evening')).toHaveText([/Read/]);
  await expect(inCategory('Morning')).toHaveText([/Stretch/]);
  // (At its start or end, by where the card's middle is when it's let go: not checked.)
  const namesIn = async (name: string) =>
    (await inCategory(name).getByTestId('habit-name').allTextContents())
      .map((t) => t.trim())
      .sort();
  await dragOnto('Read', 'Morning');
  await expect.poll(() => namesIn('Morning')).toEqual(['Read', 'Stretch']);
  await expect(inCategory('Evening')).toHaveCount(0);

  // Every habit in a category: dragged above the first heading, out of them all (rOSNilLA).
  const uncategorized = a
    .locator('[data-habit-grid]:not([data-section-id] + * [data-habit-grid])')
    .getByTestId('habit');
  await settled(a);
  const drop = a.getByTestId('habit-drop-no-category');
  await expect(drop).toHaveCSS('opacity', '0');
  const from = (await a.getByTestId('habit').filter({ hasText: 'Stretch' }).boundingBox())!;
  const first = (await heading.first().boundingBox())!;
  await a.mouse.move(from.x + 20, from.y + 14);
  await a.mouse.down();
  await a.mouse.move(from.x + 20, from.y + 4, { steps: 3 });
  // Seen as the drag starts; nothing moved for it.
  await expect(drop).toHaveCSS('opacity', '1');
  expect((await heading.first().boundingBox())!.y).toBe(first.y);
  await a.mouse.move(first.x + 40, first.y - 8, { steps: 12 });
  await expect(uncategorized.filter({ hasText: 'Stretch' })).toHaveCount(1);
  await a.mouse.up();
  await expect(uncategorized).toHaveText([/Stretch/]);
  await expect(inCategory('Morning')).toHaveText([/Read/]);
  await dragOnto('Stretch', 'Morning');
  await expect.poll(() => namesIn('Morning')).toEqual(['Read', 'Stretch']);
  await expect(uncategorized).toHaveCount(0);

  // Another device sees them.
  const b = await ctx.newPage();
  await b.goto('/routines');
  await expect(b.getByTestId('section').getByTestId('section-name')).toHaveText([
    'Evening',
    'Morning',
  ]);
  await b.close();

  // Deleted: its habits stay, without a category; Undo brings it back with them.
  await heading.filter({ hasText: 'Morning' }).hover();
  await heading
    .filter({ hasText: 'Morning' })
    .getByRole('button', { name: 'Category menu' })
    .click();
  await a.getByRole('menuitem', { name: 'Delete category' }).click();
  await expect(heading.getByTestId('section-name')).toHaveText(['Evening']);
  await expect(a.getByTestId('habit')).toHaveCount(2);
  await expect(inMorning).toHaveCount(0);
  await a.getByRole('button', { name: 'Undo' }).click();
  await expect(heading.getByTestId('section-name')).toHaveText(['Evening', 'Morning']);
  await expect.poll(() => namesIn('Morning')).toEqual(['Read', 'Stretch']);
  await ctx.close();
});

// @feature:habits.categories
test('habits: dropped into a category, a routine stays there while an earlier change is still being saved (AGvzrtMO)', async ({
  page,
}) => {
  await setUp(page, `e2e-habit-drop-stays-${Date.now()}`);
  await page.goto('/routines');
  const editor = page.getByTestId('habit-editor');
  const card = (name: string) => page.getByTestId('habit').filter({ hasText: name });
  for (const name of ['Read', 'Stretch']) {
    await page.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(card(name)).toHaveCount(1);
  }
  await page.getByTestId('add-habit-category').click();
  await page.getByLabel('Category name').fill('Morning');
  await page.getByLabel('Category name').press('Enter');
  const heading = page.getByTestId('section').filter({ hasText: 'Morning' });
  await expect(heading).toHaveCount(1);
  await saved(page);

  // Both changes wait to be stored: the check first, its read-back comes before the drop's write.
  const release = await holdWrites(page);
  await card('Read').getByRole('checkbox', { name: 'Mark Read done' }).click();
  await settled(page);
  const from = (await card('Stretch').boundingBox())!;
  const to = (await heading.boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 12 });
  const inMorning = page.locator('[data-section-id] + * [data-habit-grid]').getByTestId('habit');
  await expect(inMorning).toHaveText([/Stretch/]);
  await page.mouse.up();
  await settled(page);
  // Where its card is, each time that changes from here on.
  await page.evaluate(() => {
    const w = window as unknown as { __groups: string[] };
    w.__groups = [];
    const look = () => {
      const cards = [...document.querySelectorAll('[data-habit-grid] > [data-habit-id]')];
      const el = cards.find((c) => c.textContent?.includes('Stretch'));
      const group = el
        ? el.closest('[data-routine-group]')!.getAttribute('data-routine-group') || 'no category'
        : 'missing';
      if (w.__groups.at(-1) !== group) w.__groups.push(group);
    };
    look();
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
  });
  const category = await heading.getAttribute('data-section-id');
  await expect(page.locator('html[data-saving]')).toHaveCount(1);
  await release();
  await saved(page);
  await settled(page);
  expect(await page.evaluate(() => (window as unknown as { __groups: string[] }).__groups)).toEqual(
    [category],
  );
  // And it's saved there.
  await reload(page);
  await expect(inMorning).toHaveText([/Stretch/]);
});

/** Drags a routine's card onto a heading of the Routines page, or onto what's left of its place */
async function dragCard(page: Page, name: string, to: Locator) {
  const from = (await page.getByTestId('habit').filter({ hasText: name }).boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 24, { steps: 3 });
  const at = (await to.boundingBox())!;
  await page.mouse.move(at.x + 40, at.y + at.height / 2, { steps: 12 });
}
/** The group the routine's card is in ('': no category), 'missing' without a card */
const groupOf = (page: Page, name: string) =>
  page.evaluate((name) => {
    const cards = [...document.querySelectorAll('[data-habit-grid] > [data-habit-id]')];
    const el = cards.find((c) => c.textContent?.includes(name));
    return el ? el.closest('[data-routine-group]')!.getAttribute('data-routine-group') : 'missing';
  }, name);

// @feature:habits.categories
test('habits: a routine dropped twice while the first drop is being saved ends where it was dropped last (1gWBt7gI)', async ({
  page,
}) => {
  await setUp(page, `e2e-habit-drop-twice-${Date.now()}`);
  await page.goto('/routines');
  const editor = page.getByTestId('habit-editor');
  const card = (name: string) => page.getByTestId('habit').filter({ hasText: name });
  const heading = (name: string) => page.getByTestId('section').filter({ hasText: name });
  for (const name of ['Read', 'Stretch']) {
    await page.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(card(name)).toHaveCount(1);
  }
  for (const name of ['Morning', 'Evening']) {
    await page.getByTestId('add-habit-category').click();
    await page.getByLabel('Category name').fill(name);
    await page.getByLabel('Category name').press('Enter');
    await expect(heading(name)).toHaveCount(1);
  }
  const morning = (await heading('Morning').getAttribute('data-section-id'))!;
  const evening = (await heading('Evening').getAttribute('data-section-id'))!;
  const drop = async (name: string, to: string, id: string) => {
    await dragCard(page, name, heading(to));
    await expect.poll(() => groupOf(page, name)).toBe(id);
    await page.mouse.up();
    await settled(page);
  };
  await drop('Stretch', 'Morning', morning);
  await saved(page);

  // Into Evening and back to Morning, where it's still saved: the second drop counts too.
  const release = await holdWrites(page);
  await drop('Stretch', 'Evening', evening);
  await drop('Stretch', 'Morning', morning);
  await expect(page.locator('html[data-saving]')).toHaveCount(1);
  await release();
  await saved(page);
  await settled(page);
  expect(await groupOf(page, 'Stretch')).toBe(morning);
  await reload(page);
  await expect(card('Stretch')).toHaveCount(1);
  expect(await groupOf(page, 'Stretch')).toBe(morning);
});

// @feature:habits.in-list
test('habits: a routine dropped into a list and on into another while the first move is being saved ends in the last, once (1gWBt7gI)', async ({
  page,
  context,
}) => {
  await routinesByList({ context });
  const lists: Record<string, string> = {};
  await setUp(page, `e2e-habit-move-twice-${Date.now()}`, async (s) => {
    for (const name of ['Home', 'Work', 'Trip']) lists[name] = (await s.list(name)).id;
    for (const [i, name] of ['Home', 'Work', 'Trip'].entries())
      await createHabit(
        s.engine,
        { name: `In ${name}`, order: `a${i}`, startDate: localDay(-3) },
        lists[name],
      );
  });
  await page.goto('/routines');
  const card = (name: string) => page.getByTestId('habit').filter({ hasText: name });
  await expect(card('In Home')).toHaveCount(1);
  const drop = async (over: string) => {
    await dragCard(page, 'In Home', card(over));
    // (Its list left empty, the page moves up under the pointer: to where the card is now)
    await expect(async () => {
      const at = (await card(over).boundingBox())!;
      await page.mouse.move(at.x + 40, at.y + at.height / 2, { steps: 4 });
      expect(await groupOf(page, 'In Home')).toBe(await groupOf(page, over));
    }).toPass();
    await page.mouse.up();
    await settled(page);
  };
  const home = await groupOf(page, 'In Home');
  const release = await holdWrites(page);
  await drop('In Work');
  await drop('In Trip');
  await expect(page.locator('html[data-saving]')).toHaveCount(1);
  await release();
  await saved(page);
  await settled(page);
  await reload(page);
  await expect(page.getByTestId('habit')).toHaveCount(3);
  expect(await groupOf(page, 'In Home')).toBe(await groupOf(page, 'In Trip'));
  expect(await groupOf(page, 'In Home')).not.toBe(home);
});

// @feature:habits.categories
test('habits: a category put back while a routine dropped into it is being saved, the page goes on showing changes (AGvzrtMO)', async ({
  page,
}) => {
  await setUp(page, `e2e-habit-drop-lets-go-${Date.now()}`);
  await page.goto('/routines');
  const editor = page.getByTestId('habit-editor');
  const card = (name: string) => page.getByTestId('habit').filter({ hasText: name });
  const add = async (name: string) => {
    await page.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
  };
  await add('Stretch');
  await expect(card('Stretch')).toHaveCount(1);
  await page.getByTestId('add-habit-category').click();
  await page.getByLabel('Category name').fill('Morning');
  await page.getByLabel('Category name').press('Enter');
  const heading = page.getByTestId('section').filter({ hasText: 'Morning' });
  await expect(heading).toHaveCount(1);
  await saved(page);

  const release = await holdWrites(page);
  const from = (await card('Stretch').boundingBox())!;
  const to = (await heading.boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 12 });
  const inMorning = page.locator('[data-section-id] + * [data-habit-grid]').getByTestId('habit');
  await expect(inMorning).toHaveText([/Stretch/]);
  await page.mouse.up();
  await settled(page);
  // The only category, picked up and let go: it stays where it is.
  const at = (await heading.boundingBox())!;
  await page.mouse.move(at.x + 40, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + at.height / 2 + 30, { steps: 8 });
  // Folded while a category is dragged
  await expect(inMorning).toHaveCount(0);
  await page.mouse.up();
  await expect(inMorning).toHaveText([/Stretch/]);
  await settled(page);
  await expect(page.locator('html[data-saving]')).toHaveCount(1);
  await release();
  await saved(page);
  await add('Read');
  await expect(card('Read')).toHaveCount(1);
});

// @feature:habits.in-list
test('habits in a list: move one in (Each of us), rows above the tasks, leave and join', async ({
  browser,
  context,
}) => {
  await routinesByList({ context }); // Its list's heading
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-list-${Date.now()}`, async (s) =>
    s.open(await s.list('Running crew')),
  );
  await a.getByTestId('tool-habits').click();
  await a.getByRole('button', { name: 'New routine' }).first().click();
  const editor = a.getByTestId('habit-editor');
  await editor.getByLabel('Name').fill('Run');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  const detail = a.getByTestId('habit-detail');
  await expect(detail.getByTestId('habit-title')).toHaveText('Run');
  const run = a.getByTestId('habit').filter({ hasText: 'Run' });
  await run.getByTestId('habit-check').click();
  await expect(run.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');

  // ⋯ → Move to a list: into Running crew, each with their own track.
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await a.getByTestId('habit-move-open').click();
  const move = a.getByTestId('habit-move');
  await move.getByTestId('habit-share-way-list').click();
  await move.getByTestId('habit-move-place').click();
  await a
    .getByTestId('habit-move-lists')
    .getByRole('menuitem', { name: /Running crew/ })
    .click();
  await move.getByTestId('habit-mode-each').click();
  await expect(move).toContainText('Your check-ins so far come along as yours.');
  await move.getByTestId('habit-move-go').click();
  await expect(move).toHaveCount(0);

  // The page groups it under its list, after the user's own (none left); the check came along.
  const group = a.getByTestId('habits-list-group');
  await expect(group).toContainText('Running crew');
  const moved = group.getByTestId('habit').filter({ hasText: 'Run' });
  await expect(moved.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  // Its details stay open, now the list's copy.
  const people = a.getByTestId('habit-people');
  await expect(people).toContainText('Each of us');
  await expect(people.getByTestId('habit-person')).toHaveCount(1);

  // Leaving: no check any more, Join instead; the check-in stays for when they're back.
  await people.getByTestId('habit-leave').click();
  await expect(moved.getByTestId('habit-not-joined')).toBeVisible();
  await expect(moved.getByTestId('habit-check')).toHaveCount(0);

  // The list shows it above its tasks, with Join.
  await a.getByTestId('tool-tasks').click();
  await a.getByTestId('list').filter({ hasText: 'Running crew' }).click();
  const row = a.getByTestId('list-habit').filter({ hasText: 'Run' });
  await row.getByTestId('list-habit-join').click();
  await expect(row.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  // As a board too: the same rows, in the board's first column (3CA8rO8T).
  await viewOptions(a);
  await a.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Board' }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('board')).toBeVisible();
  await expect(row.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');

  // Its name opens the details in place, over the board (a sheet from the right: its cards open
  // in a floating card); All habits goes to the overview with
  // it still open.
  await row.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(a.getByTestId('habit-side-sheet').getByTestId('habit-title')).toHaveText('Run');
  await expect(a).not.toHaveURL(/\/routines/);
  await expect(row).toHaveAttribute('data-open', 'true');
  await a.getByTestId('habit-all').click();
  await expect(a).toHaveURL(/\/routines/);
  await expect(a.getByTestId('habit-side-sheet')).toHaveCount(0);
  await expect(a.getByTestId('habit-detail').getByTestId('habit-title')).toHaveText('Run');

  // Nobody else is in Running crew: its list picker has no Only me (that's only for taking a
  // shared routine back to the user alone; here it would just be moving lists).
  await a.getByTestId('habit-detail').getByRole('button', { name: 'Routine menu' }).click();
  await a.getByTestId('habit-move-open').click();
  await move.getByTestId('habit-move-place').click();
  await expect(a.getByTestId('habit-move-lists').getByRole('menuitem').first()).toBeVisible();
  await expect(a.getByTestId('habit-move-me')).toHaveCount(0);
  await ctx.close();
});

// An area holds lists alone: added on its page, a routine is the user's own.
// @feature:habits.create
test("a new habit on an area's page is the user's own: from the header +, the sidebar's New and H", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-new-in-area-${Date.now()}`, async (s) => {
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    const site = await s.list('Website', { tasks: ['Moodboard'] });
    await setPlacement(s.engine, site.id, work);
    const startDate = localDay(-3);
    await createHabit(s.engine, { name: 'Water the plants', order: 'a0', startDate }, work);
    s.open(`/l/${linkCode(work)}`);
  });
  const rows = a.getByTestId('list-habits').getByTestId('list-habit-name');
  await expect(rows).toHaveText(['Water the plants']);
  // Neither the heading's + nor a row to add one there
  await expect(a.getByTestId('list-habits-add')).toHaveCount(0);
  await expect(a.getByTestId('habit-add-row')).toHaveCount(0);
  const editor = a.getByTestId('habit-editor');
  const panel = a.getByTestId('habit-panel');
  for (const [name, add] of [
    ['Stretch', () => headerAdd(a, 'habit')],
    [
      'Walk',
      async () => {
        await a.getByTestId('sidebar-new').click();
        await a.getByTestId('sidebar-new-routine').click();
      },
    ],
    ['Read', () => a.keyboard.press('h')],
  ] as const) {
    await add();
    await expect(editor.getByTestId('habit-row-list')).toContainText('Only me');
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    // Seen at once, in its details; the area has the one it had.
    await expect(panel.getByTestId('habit-title')).toHaveText(name);
    await expect(rows).toHaveText(['Water the plants']);
    await a.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  }
  await ctx.close();
});

// @feature:habits.in-list @feature:habits.create
test('a new habit in a list: from the header +, the habit block, H and the Habits page, made in place', async ({
  browser,
  context,
}) => {
  await routinesByList({ context }); // Its list's heading
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-new-in-list-${Date.now()}`, async (s) => s.open(await s.list('Home')));
  // + → Habit: the editor is set to this list. Nobody else is in it, so whose check-ins count
  // isn't asked.
  await headerAdd(a, 'habit');
  const editor = a.getByTestId('habit-editor');
  const list = editor.getByTestId('habit-row-list');
  await expect(list).toContainText('Home');
  await expect(editor.getByTestId('habit-mode-together')).toHaveCount(0);
  await editor.getByLabel('Name').fill('Feed the cat');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  // It stays in the list: its row above the tasks, its details beside them.
  await expect(a).not.toHaveURL(/\/routines/);
  const panel = a.getByTestId('habit-panel');
  await expect(panel.getByTestId('habit-title')).toHaveText('Feed the cat');
  await expect(a.getByTestId('list-habit').filter({ hasText: 'Feed the cat' })).toBeVisible();
  // The block's +: another one in the list.
  await a.getByTestId('list-habits-add').click();
  await expect(list).toContainText('Home');
  await editor.getByLabel('Name').fill('Run');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(panel.getByTestId('habit-title')).toHaveText('Run');
  await expect(a.getByTestId('list-habit')).toHaveCount(2);
  // Escape closes the details; H makes a third here.
  await a.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await a.keyboard.press('h');
  await expect(list).toContainText('Home');
  await editor.getByLabel('Name').fill('Water the plants');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(a.getByTestId('list-habit')).toHaveCount(3);
  // The Habits page has all three under the list; its heading's + makes another there.
  await a.getByTestId('tool-habits').click();
  const group = a.getByTestId('habits-list-group');
  await expect(group.getByTestId('habit')).toHaveCount(3);
  await group.getByTestId('section-add').click();
  await expect(list).toContainText('Home');
  await a.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  // From the Habits page's New habit: the user's own unless a list is picked.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await expect(list).toContainText('Only me');
  // Its list from the row's choices (any number of lists: they scroll).
  await list.click();
  await a.getByTestId('habit-list-popover').getByRole('radio', { name: 'Home' }).click();
  await expect(a.getByTestId('habit-list-popover')).toHaveCount(0);
  await expect(list).toContainText('Home');
  await ctx.close();
});

// @feature:habits.in-list
test("a list's habits on the Habits page: dragged to reorder within the list, the order kept and shown by the list too, and out of it", async ({
  browser,
  context,
}) => {
  await routinesByList({ context }); // Its list's heading
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-list-order-${Date.now()}`, async (s) => s.open(await s.list('Home')));
  const editor = a.getByTestId('habit-editor');
  for (const name of ['Feed the cat', 'Water the plants']) {
    await headerAdd(a, 'habit');
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(a.getByTestId('list-habit').filter({ hasText: name })).toBeVisible();
    await a.keyboard.press('Escape');
  }
  // One of the user's own too, above the list's.
  await a.getByTestId('tool-habits').click();
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await editor.getByLabel('Name').fill('Read');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);
  await a.keyboard.press('Escape');

  const group = a.getByTestId('habits-list-group');
  const names = async () =>
    (await group.getByTestId('habit-name').allTextContents()).map((t) => t.trim());
  await expect.poll(names).toEqual(['Feed the cat', 'Water the plants']);
  const card = (name: string) => a.getByTestId('habit').filter({ hasText: name });
  const press = async (name: string) => {
    await settled(a);
    const from = (await card(name).boundingBox())!;
    await a.mouse.move(from.x + 20, from.y + 14);
    await a.mouse.down();
  };

  // Water the plants onto Feed the cat's place: before it.
  await press('Water the plants');
  const to = (await card('Feed the cat').boundingBox())!;
  await a.mouse.move(to.x + 10, to.y + to.height / 2, { steps: 12 });
  await expect.poll(names).toEqual(['Water the plants', 'Feed the cat']);
  await a.mouse.up();
  await settled(a);
  await expect.poll(names).toEqual(['Water the plants', 'Feed the cat']);
  // Saved (the user's own order, habitPrefs): still so after a reload.
  await reload(a);
  await expect.poll(names).toEqual(['Water the plants', 'Feed the cat']);

  // Kept: after a reload, and in the list's rows above its tasks.
  await reload(a);
  await expect.poll(names).toEqual(['Water the plants', 'Feed the cat']);
  await a.getByTestId('tool-tasks').click();
  await a.getByTestId('list').filter({ hasText: 'Home' }).click();
  await expect(a.getByTestId('list-habit')).toHaveText([/Water the plants/, /Feed the cat/]);

  // A list's habit dragged among the user's own goes out of the list (NATTSBKu): Home has nobody
  // else in it, so at once, nothing asked.
  await a.getByTestId('tool-habits').click();
  await press('Water the plants');
  const read = (await card('Read').boundingBox())!;
  await a.mouse.move(read.x + 10, read.y + read.height / 2, { steps: 12 });
  await expect(group.getByTestId('habit').filter({ hasText: 'Water the plants' })).toHaveCount(0);
  // The move stores a copy under a new ID, then purges the old one: never both on the screen.
  const most = await a.evaluateHandle(() => {
    const seen = { ids: 0 };
    const look = () => {
      const cards = [...document.querySelectorAll<HTMLElement>('[data-testid=habit]')].filter((e) =>
        e.textContent.includes('Water the plants'),
      );
      seen.ids = Math.max(seen.ids, new Set(cards.map((e) => e.dataset.habitId)).size);
      requestAnimationFrame(look);
    };
    look();
    return seen;
  });
  await a.mouse.up();
  await expect(a.getByTestId('habit-move')).toHaveCount(0);
  await saved(a);
  await expect.poll(names).toEqual(['Feed the cat']);
  await expect(card('Water the plants')).toBeVisible();
  expect(await most.evaluate((seen) => seen.ids)).toBe(1);
  await reload(a);
  await expect.poll(names).toEqual(['Feed the cat']);
  await expect(card('Water the plants')).toBeVisible();
  await ctx.close();
});

test('habits open in place: search finds them, a task takes their place, and phones get a sheet', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-habits-in-place-${Date.now()}`, async (s) =>
    s.open(await s.list('Home', { tasks: ['Take out the bins'] })),
  );
  await headerAdd(a, 'habit');
  const editor = a.getByTestId('habit-editor');
  await editor.getByLabel('Name').fill('Water the plants');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  const panel = a.getByTestId('habit-panel');
  await expect(panel).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // Search: the habit by its name, opened where the user is.
  await a.keyboard.press('/');
  await a.getByTestId('search-input').fill('water');
  await a.getByTestId('search-habit').filter({ hasText: 'Water the plants' }).click();
  await expect(panel.getByTestId('habit-title')).toHaveText('Water the plants');
  await expect(a).not.toHaveURL(/\/routines/);
  // A task opened: its details take the place.
  await tasks(a).filter({ hasText: 'Take out the bins' }).click();
  await expect(a.locator('main [data-selected]')).toHaveCount(1);
  await expect(panel).toHaveCount(0);
  // The habit again: the task makes way.
  await a.getByTestId('list-habit').getByRole('button', { name: 'Water the plants' }).click();
  await expect(panel.getByTestId('habit-title')).toHaveText('Water the plants');
  await expect(a.locator('main [data-selected]')).toHaveCount(0);
  // Checked off from the details: the row shows it.
  await panel.getByTestId('habit-check').click();
  await expect(a.getByTestId('list-habit').getByTestId('habit-check')).toHaveAttribute(
    'data-done',
    'true',
  );
  // Another list: the details close.
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(panel).toHaveCount(0);
  await a.getByTestId('list').filter({ hasText: 'Home' }).click();

  // Phones: a sheet over the list, All habits goes to the overview.
  await a.setViewportSize({ width: 390, height: 800 });
  await a.getByTestId('list-habit').getByRole('button', { name: 'Water the plants' }).click();
  const sheet = a.getByTestId('habit-sheet');
  await expect(sheet.getByTestId('habit-title')).toHaveText('Water the plants');
  await expect(a).not.toHaveURL(/\/routines/);
  // (Also at the details' end; the half-open sheet shows their top.)
  await sheet.getByRole('button', { name: 'Routine menu' }).click();
  await a.getByTestId('habit-all-menu').click();
  await expect(sheet).toHaveCount(0);
  await expect(a).toHaveURL(/\/routines/);
  await expect(a.getByTestId('habit').filter({ hasText: 'Water the plants' })).toBeVisible();
  await ctx.close();
});
test('a key just after the habit editor closes is a shortcut: / opens search while it fades out (cTEScFnI)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-habits-key-after-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => s.open(await s.list('Home')),
  );
  await headerAdd(a, 'habit');
  const editor = a.getByTestId('habit-editor');
  await editor.getByLabel('Name').fill('Water the plants');
  // Its fade-out stretched, as on a busy machine: the app's own animation speed, from now on (its
  // motions are the runtime's, which plays them at it; a CSS animation's duration is nothing now).
  // Set as another tab would (the preference follows a storage event).
  await a.evaluate(() => {
    const key = 'ensydo:animation-speed';
    localStorage.setItem(key, '"0.04"');
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue: '"0.04"', storageArea: localStorage }),
    );
  });
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(a.getByTestId('habit-panel')).toBeVisible();
  await expect(editor).toHaveAttribute('data-state', 'closed');
  // There the focus stayed on its button until it was gone (in several runs). Its button
  // tries to take it again (Svelte keeps a leaving element as it was: its label, its focus); with
  // the focus there or not, the key is a shortcut while it fades out.
  await editor
    .getByRole('button', { name: /^(Save|Create routine)$/ })
    .focus({ timeout: 1000 })
    .catch(() => {});
  await a.keyboard.press('/');
  await expect(a.getByTestId('search-input')).toBeVisible({ timeout: 2000 });
  await expect(editor).toHaveCount(1);
  await ctx.close();
});
for (const phone of [false, true])
  test(
    `yellow habits (${phone ? 'phone' : 'desktop'}): the check, the icon's box and done days stay bright on white, like the icon`,
    { tag: '@visual' },
    async ({ browser }) => {
      const shots = process.env.SHOTS;
      const ctx = await browser.newContext(
        phone ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } } : {},
      );
      const a = await ctx.newPage();
      await setUp(a, `e2e-habits-yellow-${phone ? 'p' : 'd'}-${Date.now()}`);
      // The week's cards (phones open in Table until a view is picked).
      if (phone)
        await a.evaluate(() =>
          localStorage.setItem('ensydo:habits-view-phone', JSON.stringify('week')),
        );
      await a.goto('/routines');
      await (
        phone
          ? a.getByRole('navigation').getByRole('button', { name: 'New routine' })
          : a.getByRole('button', { name: 'New routine' }).first()
      ).click();
      const editor = a.getByTestId('habit-editor');
      await editor.getByLabel('Name').fill('Sunny');
      await editor.getByRole('button', { name: 'Icon and colour' }).click();
      await a
        .getByRole('radiogroup', { name: 'Colour' })
        .getByRole('radio', { name: 'Amber' })
        .click();
      if (phone) await editor.getByRole('button', { name: 'Back' }).click();
      else await a.keyboard.press('Escape');
      await editor.getByRole('button', { name: 'Create routine' }).click();
      const card = a.getByTestId('habit').filter({ hasText: 'Sunny' });
      const check = card.getByTestId('habit-check');
      const colours = () =>
        card.evaluate((el) => {
          const icon = el.querySelector('svg')!;
          const check = el.querySelector('[data-testid=habit-check]')!;
          const day = el.querySelector('[data-testid=habit-week] [data-state=done]');
          return {
            icon: getComputedStyle(icon).color,
            box: getComputedStyle(icon.parentElement!).color,
            check: getComputedStyle(check).borderTopColor,
            fill: getComputedStyle(check).backgroundColor,
            day: day && getComputedStyle(day).backgroundColor,
            card: getComputedStyle(el).color,
          };
        });
      const before = await colours();
      // The card's own text colour is the dark ink on white…
      expect(before.card).not.toBe(before.icon);
      // …but the check's ring and the icon's box are marks: the bright fill, like the icon.
      expect(before.check).toBe(before.icon);
      expect(before.box).toBe(before.icon);
      await check.click();
      await expect(check).toHaveAttribute('data-done', 'true');
      await expect.poll(async () => (await colours()).fill).toBe(before.icon);
      // Today in the week's days, where the card shows them
      const day = (await colours()).day;
      if (day) expect(day).toBe(before.icon);
      if (shots)
        await card.screenshot({ path: `${shots}/${phone ? 'phone' : 'desktop'}-light.png` });
      // Dark: the yellows' text is bright already; the marks stay the icon's colour too.
      await a.emulateMedia({ colorScheme: 'dark' });
      await expect(a.locator('html')).toHaveClass(/dark/);
      await expect
        .poll(async () => {
          const c = await colours();
          return c.check === c.icon && c.fill === c.icon;
        })
        .toBe(true);
      if (shots)
        await card.screenshot({ path: `${shots}/${phone ? 'phone' : 'desktop'}-dark.png` });
      await ctx.close();
    },
  );

// (It ran in both colour schemes; nothing it checks depends on them, its picture takes both.)
// @feature:habits.check-in @feature:habits.skip
test('habit rows beside tasks on a phone: details after the name, swipes check in and skip', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  let homePath = '';
  await setUp(a, `e2e-habits-rows-${Date.now()}`, async (s) => {
    const home = await s.list('Home', {
      tasks: [{ title: 'Pay rent', start: { date: localDay(-2), time: null } }],
    });
    homePath = home.path;
    await createHabit(
      s.engine,
      {
        name: 'Drink water',
        order: 'a0',
        startDate: localDay(-7),
        goal: { per: 'day', count: 3 },
      },
      home.id,
    );
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a1', startDate: localDay(-7) },
      home.id,
    );
    s.open('/today');
  });
  const block = a.getByTestId('today-habits');
  const water = block.getByTestId('list-habit').filter({ hasText: 'Drink water' });
  await expect(water).toBeVisible();
  // Headings with icons, like the other groups' (NhSWC1R0): Overdue's late clock. (Today's
  // routines are circles under a heading that opens them all, g2TSR48S: today-routines.spec.)
  const overdue = a.getByTestId('group').filter({ hasText: 'Overdue' });
  const late = overdue
    .getByRole('button', { name: 'Show or hide Overdue' })
    .locator('svg.lucide-clock-alert');
  await expect(late).toBeVisible();
  // As a board, Today has them as rows in a column, as a list has its own.
  await todayAsBoard(a);
  await expect(a.getByTestId('habits-heading').locator('svg.lucide-repeat')).toBeVisible();
  // Like a task's: the details follow the name, not pushed to the row's end (lAvI6WPN).
  const gap = async (row: typeof water, part: string) => {
    const name = (await row.getByTestId('list-habit-name').boundingBox())!;
    const after = (await row.getByTestId(part).boundingBox())!;
    return after.x - (name.x + name.width);
  };
  await expect(water.getByTestId('list-habit-progress')).toHaveText('0/3');
  expect(await gap(water, 'list-habit-progress')).toBeLessThan(16);
  const plants = block.getByTestId('list-habit').filter({ hasText: 'Water the plants' });
  expect(await gap(plants, 'list-habit-list')).toBeLessThan(16);

  // Touch swipes, as on a task's row: right checks in (one more of three), left skips today
  // and again doesn't.
  const swipe = async (row: typeof water, dx: number) => {
    await settled(a);
    const box = (await row.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const ev = (type: string, cx: number) =>
      row.dispatchEvent(type, {
        pointerType: 'touch',
        pointerId: 7,
        isPrimary: true,
        clientX: cx,
        clientY: y,
        bubbles: true,
      });
    await ev('pointerdown', x);
    for (let i = 1; i <= 5; i++) await ev('pointermove', x + (dx * i) / 5);
    await ev('pointerup', x + dx);
  };
  // In the list (on a board a sideways swipe turns its columns).
  await a.goto(homePath);
  const inList = a.getByTestId('list-habits').getByTestId('list-habit');
  const listWater = inList.filter({ hasText: 'Drink water' });
  const listPlants = inList.filter({ hasText: 'Water the plants' });
  await swipe(listWater, 160);
  await expect(listWater.getByTestId('list-habit-progress')).toHaveText('1/3');
  // The swipe opened nothing.
  await expect(a.getByTestId('habit-sheet')).toHaveCount(0);
  await settled(a);
  expect(await clippedEdges(a, '[data-testid=list-habits]')).toEqual([]);
  if (process.env.SHOTS)
    for (const scheme of ['dark', 'light'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      await a.screenshot({ path: `${process.env.SHOTS}/habit-rows-${scheme}.png` });
    }
  // A tap beside the name opens it, as a task row's empty space does. (Past the 400 ms in
  // which a swipe drops the click that ends it: the synthetic swipe above sends none.)
  await a.waitForTimeout(500);
  const row = (await listWater.boundingBox())!;
  await a.touchscreen.tap(row.x + row.width - 24, row.y + row.height / 2);
  await expect(a.getByTestId('habit-sheet').getByTestId('habit-title')).toHaveText('Drink water');

  await a.keyboard.press('Escape');
  await expect(a.getByTestId('habit-sheet')).toHaveCount(0);
  // Skipped, it stays in its list, marked, and a second swipe takes it back.
  await swipe(listPlants, -160);
  await expect(listPlants).toHaveAttribute('data-skipped', 'true');
  await swipe(listPlants, -160);
  await expect(listPlants).not.toHaveAttribute('data-skipped');
  await swipe(listPlants, 160);
  await expect(listPlants.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  await settled(a);
  expect(await clippedEdges(a, '[data-testid=list-habits]')).toEqual([]);
  // Skipped, it leaves Today.
  await swipe(listWater, -160);
  await expect(listWater).toHaveAttribute('data-skipped', 'true');
  await saved(a);
  await a.goto('/today');
  await expect(plants).toBeVisible();
  await expect(water).toHaveCount(0);
  await ctx.close();
});

// @feature:habits.check-in
test("quick taps on a counted habit's check each count, before the first is stored (XON6IwJ6)", async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-habits-quick-taps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      await createHabit(s.engine, {
        name: 'Drink water',
        order: 'a0',
        startDate: localDay(-7),
        goal: { per: 'day', count: 3 },
      });
      s.open('/today');
    },
  );
  const row = a
    .getByTestId('today-habits')
    .getByTestId('list-habit')
    .filter({ hasText: 'Drink water' });
  const far = (count: string) =>
    expect(row.getByTestId('habit-check')).toHaveAttribute('aria-description', count);
  await far('0/3');
  // Three taps in one go, as a quick finger does: none waits for the one before to be stored
  // (a release run lost the second of two taps on a busy runner).
  await row.getByTestId('habit-check').evaluate((b: HTMLElement) => {
    b.click();
    b.click();
  });
  await far('2/3');
  await row.getByTestId('habit-check').evaluate((b: HTMLElement) => {
    b.click();
    b.click();
  });
  // 3/3 done, then a tap past the goal starts over.
  await far('0/3');
  await row.getByTestId('habit-check').evaluate((b: HTMLElement) => {
    b.click();
    b.click();
    b.click();
  });
  await expect(row.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  await reload(a);
  await expect(row.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  await ctx.close();
});

/**
 * An element found in the page by CSS: the first `in` (with `text` in it, if given), or the first
 * `at` inside that. Found again in every frame, so an element Svelte replaced with an equal one
 * still counts (it looks the same); one not there at all reads as missing.
 */
type Spot = { in: string; text?: string; at?: string };

/**
 * Taps `target` while the app's local writes are held back (holdWrites: the edit waits for its
 * turn, as behind a pulled sync page or another edit on a busy phone), and reads `probe` in every
 * frame from the tap's own until a moment after the write is stored and read back: its `attr`
 * (or its text), `missing` when it isn't there. The tap's frame is the first one sampled
 * (requestAnimationFrame right after the click, in the same task: what Svelte showed for the
 * click is what that frame paints).
 */
async function tapWhileHeld(page: Page, target: Spot, probe: Spot, attr?: string) {
  const release = await holdWrites(page);
  await page.evaluate(
    ({ target, probe, attr }) => {
      const w = window as unknown as {
        __tapFrames: string[];
        __tapStop?: boolean;
        __tapRun?: number;
      };
      const find = (s: { in: string; text?: string; at?: string }) => {
        const box = [...document.querySelectorAll(s.in)].find(
          (el) => !s.text || el.textContent?.includes(s.text),
        );
        return s.at ? box?.querySelector(s.at) : box;
      };
      const read = () => {
        const el = find(probe);
        if (!el) return 'missing';
        return (attr ? el.getAttribute(attr) : el.textContent?.trim()) ?? 'none';
      };
      // This tap's own loop: the last one's next frame may come only after this call (a busy
      // renderer), and it read its own probe into these frames (the big check's "true" as the
      // day's first frame, bX2Xckz4).
      const run = (w.__tapRun ?? 0) + 1;
      w.__tapRun = run;
      w.__tapFrames = [];
      w.__tapStop = false;
      const frame = () => {
        if (w.__tapRun !== run) return;
        w.__tapFrames.push(read());
        if (!w.__tapStop) requestAnimationFrame(frame);
      };
      (find(target) as HTMLElement).click();
      requestAnimationFrame(frame);
    },
    { target, probe, attr },
  );
  // Held for a while (many frames), then stored: the frames after that show it as well.
  await page.waitForTimeout(400);
  await release();
  await saved(page);
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))),
      ),
  );
  return page.evaluate(() => {
    const w = window as unknown as { __tapFrames: string[]; __tapStop?: boolean };
    w.__tapStop = true;
    return w.__tapFrames;
  });
}

// @feature:habits.check-in
test("a habit's tick shows in the tap's frame, not once its write is stored (RB30etuU)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-habits-tap-frame-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      await createHabit(s.engine, {
        name: 'Read',
        order: 'a0',
        startDate: localDay(-7),
        goal: { per: 'day', count: 1 },
      });
      await createHabit(s.engine, {
        name: 'Drink water',
        order: 'a1',
        startDate: localDay(-7),
        goal: { per: 'day', count: 3 },
      });
      await createHabit(s.engine, {
        name: 'Stretch',
        order: 'a2',
        startDate: localDay(-7),
        goal: { per: 'day', count: 1 },
      });
      s.open('/today');
    },
  );
  /** Every frame from the tap's on shows `want` (none the old state, none a flicker back) */
  const shownAtTap = (frames: string[], want: string) => {
    expect(frames.length).toBeGreaterThan(5);
    expect(frames[0], "the tap's frame").toBe(want);
    expect(frames.filter((f) => f !== want)).toEqual([]);
  };
  const check = '[data-testid=habit-check]';

  // Today's circles: a once-a-day habit's check, a counted one's count.
  const rows = '[data-testid=today-habits] [data-testid=list-habit]';
  await expect(a.locator(rows)).toHaveCount(3);
  const read = { in: rows, text: 'Read', at: check };
  shownAtTap(await tapWhileHeld(a, read, read, 'data-done'), 'true');
  const water = { in: rows, text: 'Drink water' };
  shownAtTap(
    await tapWhileHeld(
      a,
      { ...water, at: check },
      // (Its name says how far it is for a moment, so it's found by that.)
      { in: rows, text: '1/3', at: '[data-testid=list-habit-name]' },
    ),
    '1/3',
  );

  // The Habits page: a card's check, then its details' big check and a day of their month.
  await a.getByTestId('tool-habits').click();
  const card = a.getByTestId('habit').filter({ hasText: 'Drink water' });
  await expect(card).toBeVisible();
  const cards = { in: '[data-testid=habit]', text: 'Drink water' };
  shownAtTap(
    await tapWhileHeld(
      a,
      { ...cards, at: check },
      { ...cards, at: '[data-testid=habit-card-progress]' },
    ),
    '2/3',
  );
  await a.getByTestId('habit').filter({ hasText: 'Stretch' }).getByText('Stretch').click();
  const detail = a.getByTestId('habit-detail');
  await expect(detail.getByTestId('habit-title')).toHaveText('Stretch');
  const big = { in: '[data-testid=habit-detail]', at: check };
  shownAtTap(await tapWhileHeld(a, big, big, 'data-done'), 'true');
  const month = detail.getByTestId('habit-month');
  const yesterday = `[data-testid=habit-month] [data-date="${localDay(-1)}"]`;
  // (Yesterday may be in last month.)
  if (!(await month.locator(`[data-date="${localDay(-1)}"]`).count()))
    await month.getByRole('button', { name: 'Previous month' }).click();
  const day = { in: '[data-testid=habit-detail]', at: yesterday };
  shownAtTap(await tapWhileHeld(a, day, day, 'data-state'), 'done');

  // The calendar: a day's ring lists its habits to check one off (on Week: the first start
  // opens on Month, calendar-pass.spec.ts).
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  const ring = a.locator(`[data-probe="cal-head:${localDay(0)}"]`).getByTestId('calendar-habits');
  await ring.click();
  await expect(a.getByTestId('calendar-habit')).toHaveCount(3);
  const last = { in: '[data-testid=calendar-habit]', text: 'Drink water' };
  shownAtTap(await tapWhileHeld(a, last, last, 'aria-pressed'), 'true');

  // All of it was stored.
  await reload(a);
  await a.getByTestId('tool-habits').click();
  await expect(card.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  await ctx.close();
});

test('phone: the routine editor scrolls when the keyboard leaves it little room, its button in sight', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-habit-editor-short-${Date.now()}`, async (s) => {
    await s.list('Home');
  });
  await a.goto('/routines');
  await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).tap();
  const editor = a.getByTestId('habit-editor');
  // The name takes the focus, its ring whole: the scroller around it clips nothing.
  await expect(editor.getByLabel('Name')).toBeFocused();
  await settled(a);
  expect(await clippedEdges(a, '[data-testid=habit-editor]')).toEqual([]);
  const name = editor.getByLabel('Name');
  const description = editor.getByTestId('habit-description-field');
  const heights = async () => [
    (await name.boundingBox())!.height,
    (await description.boundingBox())!.height,
  ];
  const tall = await heights();
  // The keyboard up: the screen above it is short (the sheet sizes to what's left).
  await a.setViewportSize({ width: 390, height: 360 });
  const create = editor.getByRole('button', { name: 'Create routine' });
  await expect(create).toBeInViewport();
  // The name and description keep their size: the form scrolls instead (fboSpOsC: they were
  // squeezed to a sliver)
  await settled(a);
  expect(await heights()).toEqual(tall);
  // The last row is reached by scrolling the form, the button staying put.
  const list = editor.getByTestId('habit-row-list');
  const scroller = editor.getByTestId('habit-editor-scroll');
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await list.scrollIntoViewIfNeeded();
  const [row, box] = [await list.boundingBox(), await scroller.boundingBox()];
  expect(row!.y).toBeGreaterThanOrEqual(box!.y - 1);
  expect(row!.y + row!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
  await expect(create).toBeInViewport();
  await ctx.close();
});
