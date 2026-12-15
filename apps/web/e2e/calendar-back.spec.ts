import { expect, type Page } from '@playwright/test';
import { addTask, localDay, phoneTool, setUp, tasks, test } from './helpers';

// Back and Forward go through the calendar's ranges, at the days each showed; moving within a
// range isn't a step (Q9FGMnfs; docs/decisions, 2026-11-04, Back goes through the calendar's ranges).

const calendar = (a: Page) => a.getByTestId('calendar-page');
/** Desktop: the range shown (View's button says it, also without the switcher) */
const desk = (a: Page, name: 'Day' | 'Week' | 'Month') =>
  expect(a.getByTestId('calendar-view-button')).toHaveAttribute('data-range', name.toLowerCase());
/** Phones: a range from the View sheet */
const phoneRange = async (a: Page, id: 'month' | '3day') => {
  await a.getByTestId('view-options').click();
  await a.getByTestId(`view-sheet-range:${id}`).click();
};
/** Phones: the range shown (Schedule's list, the month, or the day columns). Not the strip's days
 *  lit: the strip shows the anchor's week, so 3 days running into the next week light 1 or 2. */
async function phone(a: Page, range: 'schedule' | 'month' | 'day' | '3day') {
  const page = calendar(a);
  await expect(page.getByTestId('calendar-agenda')).toHaveCount(range === 'schedule' ? 1 : 0);
  await expect(page.getByTestId('calendar-month')).toHaveCount(range === 'month' ? 1 : 0);
  if (range === 'day' || range === '3day')
    await expect(page.getByTestId('calendar-day')).toHaveCount(range === 'day' ? 1 : 3);
}
/** The first day the desktop's week or day shows */
const firstDay = (a: Page) => a.getByTestId('calendar-day').first().getAttribute('data-day');

// @feature:calendar.views
test('desktop: Back goes month ← week ← day, at the days each showed, then leaves the calendar', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calback-${Date.now()}`);
  await addTask(a, 'Water the plants today');
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toBeVisible();
  const inbox = a.url();

  // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  await expect(a).toHaveURL(/\/calendar$/);
  await desk(a, 'Week');
  const opened = await firstDay(a);
  const toolbar = a.getByTestId('calendar-toolbar');
  const pick = async (name: string) => {
    await toolbar.getByTestId('calendar-view-button').click();
    await a.getByRole('menuitemradio', { name: new RegExp(`^${name} `) }).click();
  };
  await pick('Month');
  await desk(a, 'Month');
  // A task opened and closed in the month is no step (its URL is written in place, the month's
  // entry kept).
  await calendar(a).getByText('Water the plants').click();
  await expect(a.getByTestId('task-detail')).toBeVisible();
  await expect(a).toHaveURL(/\/calendar\/t\//);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await expect(a).toHaveURL(/\/calendar$/);
  // Within the month: a month later (not a step of its own).
  const title = a.getByTestId('calendar-title');
  const thisMonth = (await title.textContent())!;
  await a.keyboard.press('ArrowRight');
  await expect(title).not.toHaveText(thisMonth);
  const month = (await title.textContent())!;
  await pick('Week');
  await desk(a, 'Week');
  // A week later, then Day (with its key).
  const monthsWeek = await firstDay(a);
  await a.keyboard.press('ArrowRight');
  await expect.poll(() => firstDay(a)).not.toBe(monthsWeek);
  const week = await firstDay(a);
  await a.keyboard.press('d');
  await desk(a, 'Day');
  await expect(a.getByTestId('calendar-day')).toHaveCount(1);
  const day = await firstDay(a);

  // Back: the week at the week it showed, the month at its month, the week the calendar opened
  // on (this week), then the Inbox. The URL stays the calendar's throughout.
  await a.goBack();
  await desk(a, 'Week');
  await expect.poll(() => firstDay(a)).toBe(week);
  await expect(a).toHaveURL(/\/calendar$/);
  await a.goBack();
  await desk(a, 'Month');
  await expect(title).toHaveText(month);
  await a.goBack();
  await desk(a, 'Week');
  await expect.poll(() => firstDay(a)).toBe(opened);
  await a.goBack();
  await expect(calendar(a)).toHaveCount(0);
  expect(a.url()).toBe(inbox);

  // Forward comes back the same way, to the day.
  await a.goForward();
  await desk(a, 'Week');
  await a.goForward();
  await desk(a, 'Month');
  await a.goForward();
  await desk(a, 'Week');
  await a.goForward();
  await desk(a, 'Day');
  await expect.poll(() => firstDay(a)).toBe(day);
});

// @feature:calendar.views
test('phone: Back goes month ← day ← 3 days, then leaves the calendar', async ({ browser }) => {
  const a = await (await browser.newContext({ hasTouch: true })).newPage();
  await setUp(a, `e2e-calback-phone-${Date.now()}`, (s) => s.tasks(s.inbox, ['Water the plants']));
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toBeVisible();
  await a.setViewportSize({ width: 390, height: 800 });
  const inbox = a.url();
  // Schedule last time (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-phone-range', '"schedule"'));
  await phoneTool(a, 'calendar');
  await expect(a).toHaveURL(/\/calendar$/);
  await phone(a, 'schedule');

  // Month from the View sheet (the calendar's ranges).
  await phoneRange(a, 'month');
  await phone(a, 'month');
  // A day tapped in the month: that day (tomorrow, unless that's next month).
  const day = localDay(1).slice(0, 7) === localDay(0).slice(0, 7) ? localDay(1) : localDay(0);
  const shownDay = calendar(a).getByTestId('calendar-day');
  await a.locator(`[data-testid=calendar-month-day][data-day="${day}"]`).click();
  await phone(a, 'day');
  await expect(shownDay).toHaveAttribute('data-day', day);
  // 3 days from the View sheet.
  await phoneRange(a, '3day');
  await phone(a, '3day');

  await a.goBack();
  await phone(a, 'day');
  await expect(shownDay).toHaveAttribute('data-day', day);
  await a.goBack();
  await phone(a, 'month');
  await expect(a.locator(`[data-testid=calendar-month-day][data-day="${day}"]`)).toBeVisible();
  await a.goBack();
  await phone(a, 'schedule');
  await expect(a).toHaveURL(/\/calendar$/);
  await a.goBack();
  await expect(calendar(a)).toHaveCount(0);
  expect(a.url()).toBe(inbox);
});
