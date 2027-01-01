import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Page } from '@playwright/test';
import { createArea, createCalendar, createHabit, setPlacement } from '@ensydo/kernel';
import {
  clippedEdges,
  phoneTool,
  setUp,
  tasks,
  test,
  addTask,
  settled,
  shifted,
  sheetRight,
  withMotion,
  localDay,
  now,
  habitCards,
} from './helpers';
import { demo, NOW } from '../e2e-marketing/demo';

const SHOTS = process.env.CALENDAR_SHOTS;
/** Px per hour in the desktop's time grid (CalendarPage's HOUR) */
const HOUR = 44;

/** Drags with the mouse from one point to another in steps, past the 4 px that start a drag */
async function dragTo(a: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await a.mouse.move(from.x, from.y);
  await a.mouse.down();
  await a.mouse.move(from.x - 20, from.y + 20, { steps: 4 });
  await a.mouse.move(to.x, to.y, { steps: 8 });
}

/** Phones: a range from the View sheet (the header's View button: vIohy5ee) */
async function phoneRange(a: Page, id: 'schedule' | 'day' | '3day' | 'week' | 'month') {
  await a.getByTestId('calendar-page').getByTestId('view-options').click();
  await a.getByTestId(`view-sheet-range:${id}`).click();
  await expect(a.getByTestId('view-sheet')).toHaveCount(0);
}

// @feature:calendar.views @feature:calendar.plan-mode @feature:calendar.drag-move @feature:calendar.layers @feature:calendar.add-task
test('calendar view: calm week, Plan mode, drag to a time with a ghost, resize, month, layers, new task in an hour', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calview-${Date.now()}`);
  const add = async (title: string, shown: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: shown })).toBeVisible();
  };
  await add('Plan the sprint today at 10am', 'Plan the sprint');
  await add('Water the plants today', 'Water the plants');
  await add('Book train', 'Book train');

  // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  await expect(a).toHaveURL(/\/calendar$/);
  // The sidebar leaves with the Tasks tool, the calendar gliding into its room: measured after.
  await settled(a);
  const page = a.getByTestId('calendar-page');
  // At rest: the timed task in today's column, the untimed one in the row above the hours, and
  // no To schedule.
  const plan = page.getByTestId('calendar-task').filter({ hasText: 'Plan the sprint' });
  await expect(plan).toBeVisible();
  await expect(page.getByTestId('calendar-allday').getByText('Water the plants')).toBeVisible();
  // (In its own column beside the page since vIohy5ee, as the sidebar is)
  const tray = a.getByTestId('calendar-tray');
  await expect(tray).toHaveCount(0);
  // The column beside the rail: the small month and what shows.
  const column = a.getByTestId('calendar-sidebar');
  await expect(column.getByTestId('calendar-mini')).toBeVisible();
  const inboxLayer = column.getByTestId('calendar-layer').filter({ hasText: 'Inbox' });
  await expect(inboxLayer).toBeVisible();
  // The row is the switch, the list's own icon its one mark (JzEIUm07: no tick box beside it).
  await expect(inboxLayer.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  // A time but no duration: a thin chip from its time, no invented half hour (b8gk8pjh).
  await expect(plan).toHaveAttribute('data-point');
  expect((await plan.boundingBox())!.height).toBeLessThan(HOUR / 2 - 2);
  await expect(plan).toHaveText('Plan the sprint');
  const planColumn = page
    .locator('[data-cal-drop=time]')
    .filter({ has: a.getByTestId('calendar-task').filter({ hasText: 'Plan the sprint' }) });
  expect(Math.round((await plan.boundingBox())!.y - (await planColumn.boundingBox())!.y)).toBe(
    10 * HOUR,
  );
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/week.png` });

  // P: Plan mode, with To schedule and the day's booked time.
  await a.keyboard.press('p');
  await expect(tray.getByTestId('tray-task')).toHaveText([/Book train/]);
  await expect(page.getByTestId('calendar-booked').first()).toBeVisible();
  // Free time: 45 min or more between now and 21:00 (freeGaps), so none on the week's last day
  // after 20:00 (every run failed then).
  const t = now();
  const later = await page
    .getByTestId('calendar-day')
    .evaluateAll((els, today) => els.some((e) => e.dataset.day! > today), localDay(0));
  if (later || t.getHours() * 60 + t.getMinutes() <= 20 * 60)
    await expect(page.getByTestId('calendar-free').first()).toBeAttached();
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/week-plan.png` });

  // From To schedule to 14:00 on the sprint's day, a ghost where it lands while dragging.
  const dayColumn = page
    .locator('[data-cal-drop=time]')
    .filter({ has: a.getByTestId('calendar-task').filter({ hasText: 'Plan the sprint' }) });
  const day = (await dayColumn.getAttribute('data-day'))!;
  const col = (await dayColumn.boundingBox())!;
  const scroller = page.getByTestId('calendar-grid').locator('.overflow-y-auto');
  await scroller.evaluate((el, h) => (el.scrollTop = h * 12), HOUR);
  const colTop = (await dayColumn.boundingBox())!.y;
  const item = (await tray.getByTestId('tray-task').first().boundingBox())!;
  // Grabbed on its title, away from the checkbox.
  await dragTo(
    a,
    { x: item.x + 90, y: item.y + 10 },
    { x: col.x + col.width / 2, y: colTop + 14 * HOUR + 2 },
  );
  await expect(dayColumn.getByTestId('calendar-drop-preview')).toContainText('Book train');
  await a.mouse.up();
  const book = page.getByTestId('calendar-task').filter({ hasText: 'Book train' });
  await expect(book).toBeVisible();
  await expect(tray.getByTestId('tray-task')).toHaveCount(0);
  const top = (await book.boundingBox())!.y - (await dayColumn.boundingBox())!.y;
  expect(Math.round(top)).toBe(14 * HOUR);

  // Longer: dragged at its bottom edge to 15:30.
  const handle = (await book.getByTestId('calendar-resize').boundingBox())!;
  await a.mouse.move(handle.x + 10, handle.y + 2);
  await a.mouse.down();
  await a.mouse.move(handle.x + 10, (await dayColumn.boundingBox())!.y + 15.5 * HOUR - 4, {
    steps: 6,
  });
  await a.mouse.up();
  // (Dropped from To schedule it had no duration: a point, stretched it has one.)
  await expect(book).toContainText(/2:00.*3:30|14:00.*15:30/);
  await expect(book).not.toHaveAttribute('data-point');

  // A click opens the task in a card floating beside it; enlarged, it's in the side panel (and
  // the next one opens there), minimized it floats again.
  await book.click();
  const floating = a.getByTestId('card-detail');
  await expect(floating.getByTestId('task-detail')).toBeVisible();
  await floating.getByTestId('detail-expand').click();
  const panel = a.getByTestId('detail-panel');
  await expect(panel.getByTestId('task-detail')).toBeVisible();
  await expect(floating).toHaveCount(0);
  // The panel is a sheet of its own beside the calendar's, as beside a list or a board (EZlaoHxc:
  // it lay over the calendar's sheet): the sheet and the grid end before it, apart.
  await settled(a);
  const panelLeft = (await panel.boundingBox())!.x;
  expect(await sheetRight(a)).toBeLessThan(panelLeft);
  const grid = (await a.getByTestId('calendar-grid').boundingBox())!;
  expect(grid.x + grid.width).toBeLessThanOrEqual((await sheetRight(a)) + 1);
  await panel.getByTestId('detail-inline').click();
  await expect(floating.getByTestId('task-detail')).toBeVisible();
  // Floating again, the calendar's sheet is whole again: the card lies over it.
  await settled(a);
  expect(await sheetRight(a)).toBeGreaterThan(panelLeft);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // A click on an empty hour: a new task's card beside its ghost there, with the time filled in;
  // it goes to the Inbox at that time.
  await scroller.evaluate((el, h) => (el.scrollTop = h * 12), HOUR);
  const box = (await dayColumn.boundingBox())!;
  await a.mouse.click(box.x + box.width / 2, box.y + 17 * HOUR + 10);
  await expect(dayColumn.getByTestId('calendar-draft')).toBeVisible();
  const newCard = a.getByTestId('calendar-new-card');
  await expect(newCard.getByLabel('Title', { exact: true })).toBeFocused();
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/new-card.png` });
  await newCard.getByLabel('Title', { exact: true }).fill('Call the bank');
  await newCard.getByLabel('Title', { exact: true }).press('Enter');
  await expect(newCard).toHaveCount(0);
  const bank = page.getByTestId('calendar-task').filter({ hasText: 'Call the bank' });
  await expect(bank).toBeVisible();
  expect(Math.round((await bank.boundingBox())!.y - (await dayColumn.boundingBox())!.y)).toBe(
    17 * HOUR,
  );
  // A click is a time, not a length: a point.
  await expect(bank).toHaveAttribute('data-point');

  // Dragged down over half an hour: a task of 30 min, a block (the half hour is real now).
  const from = (await dayColumn.boundingBox())!;
  await a.mouse.move(from.x + from.width / 2, from.y + 19 * HOUR + 4);
  await a.mouse.down();
  await a.mouse.move(from.x + from.width / 2, from.y + 19.25 * HOUR + 2, { steps: 6 });
  await a.mouse.up();
  await expect(dayColumn.getByTestId('calendar-draft')).toContainText(/7:00.*7:30|19:00.*19:30/);
  await newCard.getByLabel('Title', { exact: true }).fill('Stretch');
  await newCard.getByLabel('Title', { exact: true }).press('Enter');
  await expect(newCard).toHaveCount(0);
  const stretch = page.getByTestId('calendar-task').filter({ hasText: 'Stretch' });
  await expect(stretch).not.toHaveAttribute('data-point');
  expect(Math.round((await stretch.boundingBox())!.height)).toBe(HOUR / 2 - 2);

  // Month: the tasks on their day. Dragged over another day, a ghost shows there; dropped on
  // To schedule, the task loses its date.
  await a.keyboard.press('m');
  const cell = page.locator(`[data-testid=calendar-month-day][data-day="${day}"]`);
  await expect(cell).toContainText('Book train');
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/month.png` });
  const chip = (await cell
    .getByTestId('calendar-task')
    .filter({ hasText: 'Book train' })
    .boundingBox())!;
  // Another day, by its date: the ghost adds the title to it while dragging.
  const otherDay = await page
    .locator('[data-testid=calendar-month-day]')
    .filter({ hasNot: a.getByText('Book train') })
    .nth(10)
    .getAttribute('data-day');
  const other = page.locator(`[data-testid=calendar-month-day][data-day="${otherDay}"]`);
  const otherBox = (await other.boundingBox())!;
  await dragTo(
    a,
    { x: chip.x + 60, y: chip.y + 8 },
    { x: otherBox.x + otherBox.width / 2, y: otherBox.y + otherBox.height - 10 },
  );
  await expect(other.getByTestId('calendar-drop-preview')).toContainText('Book train');
  const trayBox = (await tray.boundingBox())!;
  await a.mouse.move(trayBox.x + 100, trayBox.y + 300, { steps: 8 });
  await a.mouse.up();
  await expect(tray.getByTestId('tray-task')).toHaveText([/Book train/]);
  await expect(cell).not.toContainText('Book train');

  // A click on a day's empty room: a new task on that day.
  const empty = (await other.boundingBox())!;
  await a.mouse.click(empty.x + empty.width / 2, empty.y + empty.height - 8);
  await expect(other.getByTestId('calendar-draft')).toBeVisible();
  await newCard.getByLabel('Title', { exact: true }).fill('Pay the rent');
  await newCard.getByLabel('Title', { exact: true }).press('Enter');
  await expect(other).toContainText('Pay the rent');
  // Another day clicked while a new task's card is open: that click only closes it (vIohy5ee:
  // a press beside an open card shouldn't start the next one); the next makes one there.
  const dayAt = async (n: number) =>
    page.locator(
      `[data-testid=calendar-month-day][data-day="${await page
        .locator('[data-testid=calendar-month-day]')
        .nth(n)
        .getAttribute('data-day')}"]`,
    );
  // (Days in one column: the card beside a day covers the days to its right.)
  for (const n of [9, 2, 16]) {
    const d = await dayAt(n);
    const b = (await d.boundingBox())!;
    // (The first: no card is open since Enter added the task.)
    if (n !== 9) {
      await a.mouse.click(b.x + b.width / 2, b.y + b.height - 8);
      await expect(newCard).toHaveCount(0);
      await expect(d.getByTestId('calendar-draft')).toHaveCount(0);
    }
    await a.mouse.click(b.x + b.width / 2, b.y + b.height - 8);
    await expect(d.getByTestId('calendar-draft')).toBeVisible();
    await expect(newCard.getByLabel('Title', { exact: true })).toBeFocused();
    // Shown beside that day's ghost (it was anchored by a selector, looked up once: a ghost that
    // came a moment later left the card hidden and its field blurred, in a release run).
    await expect(newCard).toBeVisible();
    await expect
      .poll(async () => {
        const g = (await d.getByTestId('calendar-draft').boundingBox())!;
        const c = (await newCard.boundingBox())!;
        return Math.min(Math.abs(c.x - (g.x + g.width + 8)), Math.abs(c.x + c.width - (g.x - 8)));
      })
      .toBeLessThan(2);
  }
  await a.keyboard.press('Escape');
  await expect(newCard).toHaveCount(0);

  // To schedule narrowed down: by name, by a least priority (a chip to take it off again).
  const search = tray.getByTestId('tray-search');
  await search.fill('zzz');
  await expect(tray.getByTestId('tray-task')).toHaveCount(0);
  await search.fill('');
  await tray.getByTestId('tray-filters').click();
  await a.getByRole('radio', { name: 'High' }).click();
  await expect(tray.getByTestId('tray-task')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await tray.getByTestId('tray-chips').getByRole('button').click();
  await expect(tray.getByTestId('tray-task')).toHaveText([/Book train/]);
  // Wider by its left edge.
  const before = (await tray.boundingBox())!;
  const grip = (await tray.getByTestId('tray-resize').boundingBox())!;
  await a.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await a.mouse.down();
  await a.mouse.move(grip.x + grip.width / 2 - 100, grip.y + grip.height / 2, { steps: 5 });
  await a.mouse.up();
  expect(Math.round((await tray.boundingBox())!.width - before.width)).toBe(100);

  // What shows: the Inbox hidden from the layers menu (L), and back.
  await a.keyboard.press('Escape');
  await a.keyboard.press('w');
  await a.keyboard.press('l');
  const menu = a.getByTestId('calendar-layers');
  await menu.getByTestId('calendar-layer').filter({ hasText: 'Inbox' }).click();
  await expect(
    page.getByTestId('calendar-task').filter({ hasText: 'Plan the sprint' }),
  ).toHaveCount(0);
  await menu.getByTestId('calendar-layer').filter({ hasText: 'Inbox' }).click();
  await expect(
    page.getByTestId('calendar-task').filter({ hasText: 'Plan the sprint' }),
  ).toBeVisible();

  // T: a new task's card on today, at no time; Escape with nothing written drops it.
  await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await a.keyboard.press('t');
  await expect(newCard.getByLabel('Title', { exact: true })).toBeFocused();
  await expect(page.getByTestId('calendar-allday').getByTestId('calendar-draft')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(newCard).toHaveCount(0);
  await expect(page.getByTestId('calendar-draft')).toHaveCount(0);
});

// @feature:calendar.views @feature:calendar.plan-mode
test('calendar view on a phone: Schedule, the month menu, Day, Plan mode and tap to place', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ hasTouch: true })).newPage();
  await setUp(a, `e2e-calview-phone-${Date.now()}`);
  await addTask(a, 'Dentist today at 3pm');
  await expect(tasks(a).filter({ hasText: 'Dentist' })).toBeVisible();
  await addTask(a, 'Call the plumber');
  await expect(tasks(a).filter({ hasText: 'Call the plumber' })).toBeVisible();
  await a.setViewportSize({ width: 390, height: 800 });
  // Schedule last time (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-phone-range', '"schedule"'));
  await phoneTool(a, 'calendar');
  const page = a.getByTestId('calendar-page');
  const agenda = page.getByTestId('calendar-agenda');
  await expect(agenda.getByTestId('calendar-task').first()).toContainText('Dentist');
  // At 3 PM, and nothing about a length it doesn't have (it said "30 min": b8gk8pjh).
  await expect(agenda.getByTestId('calendar-task').first()).toHaveText('Dentist');
  await expect(agenda.getByTestId('calendar-agenda-day').first()).toContainText(/3:00\s*PM|15:00/);
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/phone-schedule.png` });
  await agenda.getByText('Dentist').click();
  await expect(a.getByTestId('task-detail')).toBeVisible();
  // Its entry first: the sheet shows a moment before its URL is pushed, and a Back in between
  // left the calendar for the Inbox (cRXW2EYl).
  await expect(a).toHaveURL(/\/calendar\/t\//);
  await a.goBack();
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // The View sheet (as a list's View: vIohy5ee): Month, then Day.
  await phoneRange(a, 'month');
  // The month fills the screen with each day's items as chips, as Google Calendar does; a tap
  // on a day opens it.
  const todayCell = page.locator(`[data-testid=calendar-month-day][data-day="${localDay(0)}"]`);
  await expect(todayCell.getByTestId('calendar-month-item')).toHaveText(['Dentist']);
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/phone-month.png` });
  await todayCell.click();
  // Day: its date over the hours' labels, no week strip above (vIohy5ee)
  await expect(page.getByTestId('calendar-strip')).toHaveCount(0);
  await expect(page.getByTestId('calendar-phone-date')).toHaveText(
    new RegExp(`${Number(localDay(0).slice(8))}$`),
  );
  await expect(page.getByTestId('calendar-grid').getByTestId('calendar-task')).toContainText(
    'Dentist',
  );
  await phoneRange(a, 'week');
  // Week: the seven days shown, two letters over each date, in their columns
  await expect(page.getByTestId('calendar-phone-date')).toHaveCount(7);
  await expect(page.getByTestId('calendar-phone-date').first()).toHaveText(/^[A-Z][a-z]\s*\d+$/);
  await phoneRange(a, 'day');
  await expect(page.getByTestId('calendar-phone-date')).toHaveCount(1);
  await expect(page.getByTestId('calendar-grid').getByTestId('calendar-task')).toContainText(
    'Dentist',
  );

  // Plan (in the header: vIohy5ee): the bar opens To schedule; a task picked there goes to the
  // hour tapped next.
  await page.getByTestId('calendar-plan').click();
  await page.getByTestId('calendar-planbar').getByRole('button', { name: 'Open' }).click();
  await a.getByTestId('calendar-plan-sheet').getByText('Call the plumber').click();
  await expect(page.getByTestId('calendar-placing')).toContainText('Call the plumber');
  // Cancel puts it back (the + lay over the bar's last button, and a new task opened, AGvzrtMO).
  await page.getByTestId('calendar-place-cancel').click();
  await expect(page.getByTestId('calendar-placing')).toHaveCount(0);
  await page.getByTestId('calendar-planbar').getByRole('button', { name: 'Open' }).click();
  await a.getByTestId('calendar-plan-sheet').getByText('Call the plumber').click();
  await expect(page.getByTestId('calendar-placing')).toContainText('Call the plumber');
  const dayCol = page.getByTestId('calendar-day').first();
  await page
    .getByTestId('calendar-grid')
    .locator('.overflow-y-auto')
    .evaluate((el) => (el.scrollTop = 50 * 8));
  const c = (await dayCol.boundingBox())!;
  await a.mouse.click(c.x + c.width / 2, c.y + 9 * 50 + 10);
  await expect(page.getByTestId('calendar-placing')).toHaveCount(0);
  const placed = page
    .getByTestId('calendar-grid')
    .getByTestId('calendar-task')
    .filter({ hasText: 'Call the plumber' });
  await expect(placed).toBeVisible();
  expect(Math.round((await placed.boundingBox())!.y - (await dayCol.boundingBox())!.y)).toBe(
    9 * 50,
  );
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/phone-day-plan.png` });
  await page.getByTestId('calendar-plan-done').click();
  await expect(page.getByTestId('calendar-planbar')).toHaveCount(0);
});

// @feature:calendar.plan-mode @feature:calendar.layers
test('calendar header on a phone: Plan, what shows and Today as a calendar with the date', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ hasTouch: true, locale: 'en-US' })).newPage();
  await setUp(a, `e2e-calview-head-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  const page = a.getByTestId('calendar-page');
  const bar = page.getByTestId('calendar-toolbar');
  const today = bar.getByTestId('calendar-today');
  // Today is a calendar icon with today's date in it (vIohy5ee), named for what it does
  await expect(today).toHaveAccessibleName('Today');
  await expect(today.getByTestId('today-icon-day')).toHaveText(
    String(Number(localDay(0).slice(8))),
  );
  // No drawer button: the bar's Places has the lists, as in every view.
  await expect(bar.getByRole('button', { name: 'Open menu' })).toHaveCount(0);

  // Today goes back to today from another day
  const away = localDay(0).endsWith('-01') ? localDay(1) : localDay(-1);
  await page.locator(`[data-testid=calendar-month-day][data-day="${away}"]`).click();
  const date = page.getByTestId('calendar-phone-date');
  await expect(date).toHaveCount(1);
  await expect(date).toHaveText(new RegExp(`${Number(away.slice(8))}$`));
  await today.click();
  await expect(date).toHaveText(new RegExp(`${Number(localDay(0).slice(8))}$`));

  // Light and dark, a phone and the narrowest one: the row fits, nothing cut.
  for (const scheme of ['light', 'dark'] as const) {
    await a.emulateMedia({ colorScheme: scheme });
    for (const width of [390, 340]) {
      await a.setViewportSize({ width, height: 800 });
      await settled(a);
      const where = `${scheme} at ${width} px`;
      expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth), where).toBe(0);
      expect(await clippedEdges(a, '[data-testid=calendar-toolbar]'), where).toEqual([]);
      const title = bar.getByTestId('calendar-title');
      expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth), where).toBe(false);
      await expect(bar.getByTestId('calendar-plan')).toBeVisible();
      await expect(today).toBeInViewport({ ratio: 1 });
      if (SHOTS) await a.screenshot({ path: `${SHOTS}/phone-header-${width}.${scheme}.png` });
    }
  }

  // Week's title is its days: the longest span has room, whatever week it is (D6HAZ4RF)
  await bar.getByTestId('view-options').click();
  await a.getByTestId('view-sheet-range:week').click();
  const title = bar.getByTestId('calendar-title');
  await expect(title).toHaveText(/–/);
  for (const width of [390, 360, 320]) {
    await a.setViewportSize({ width, height: 800 });
    await settled(a);
    const height = (await bar.boundingBox())!.height;
    for (const days of [
      '28. Aug. – 3. Sept.',
      '28. Dez. – 3. Jan.',
      'Aug 29 – Sep 4',
      '4.–10. Jan.',
    ]) {
      const fits = await title.evaluate((el, text) => {
        const was = el.textContent;
        el.textContent = text;
        const whole = el.scrollWidth <= el.clientWidth;
        const tall = el.closest('[data-testid=calendar-toolbar]')!.getBoundingClientRect().height;
        el.textContent = was;
        return { whole, tall };
      }, days);
      expect(fits, `${days} at ${width} px`).toEqual({ whole: true, tall: height });
    }
  }
});

// @feature:calendar.add-task
test('calendar on a phone: + dragged to an hour or a day writes the new task there', async ({
  browser,
}) => {
  test.skip(shifted, 'pins its own clock');
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  // A month's last day (a Thursday): the last week is beside +, where a drop did nothing.
  await a.clock.install({ time: new Date(2026, 11, 31, 10, 0) });
  await setUp(a, `e2e-calview-plus-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  const page = a.getByTestId('calendar-page');
  // Real touches, as + is held on a phone.
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const dragPlus = async (to: { x: number; y: number }) => {
    const b = (await a.getByTestId('fab-add').boundingBox())!;
    const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 14; i++)
      await touch(
        'touchMove',
        from.x + ((to.x - from.x) * i) / 14,
        from.y + ((to.y - from.y) * i) / 14,
      );
    await expect(
      page.getByTestId('calendar-plus-spot').or(page.locator('[data-plus]')),
    ).toBeVisible();
  };
  // The new task's card, as + opens it (it was a sheet with only a title)
  const card = a.locator('[data-float-card]').filter({ visible: true });

  // Day: the half hour under the finger shows, and letting go opens a new task's card for it.
  await phoneRange(a, 'day');
  const grid = page.getByTestId('calendar-grid').locator('.overflow-y-auto');
  await grid.evaluate((el) => (el.scrollTop = 50 * 8));
  // (The column's top is midnight's, scrolled out of sight.)
  const col = (await page.getByTestId('calendar-day').first().boundingBox())!;
  const top = col.y;
  // The finger at 10:15: the new half hour 10:00–10:30.
  await dragPlus({ x: col.x + col.width / 2, y: top + 50 * 10.25 });
  await expect(page.getByTestId('calendar-plus-spot')).toContainText('10:00');
  await touch('touchEnd');
  await expect(page.getByTestId('calendar-plus-spot')).toHaveCount(0);
  await expect(card).toBeVisible();
  await card.getByLabel('Title', { exact: true }).fill('Dropped at ten');
  await card.getByLabel('Title', { exact: true }).press('Enter');
  await expect(card).toHaveCount(0);
  const block = page.getByTestId('calendar-grid').getByTestId('calendar-task');
  await expect(block).toContainText('Dropped at ten');
  // Its top at 10:00.
  expect(Math.abs((await block.boundingBox())!.y - (top + 50 * 10))).toBeLessThan(3);

  // Month: the day under the finger lights up; the task goes on that day, with no time.
  await phoneRange(a, 'month');
  const cellOf = (day: string) =>
    page.locator(`[data-testid=calendar-month-day][data-day="${day}"]`);
  const middle = async (day: string) => {
    const c = (await cellOf(day).boundingBox())!;
    return { x: c.x + c.width / 2, y: c.y + c.height / 2 };
  };
  // A day further up, one in the last week, and today at the month's end.
  for (const [day, title] of [
    ['2026-12-15', 'Water the plants'],
    ['2026-12-29', 'Call the plumber'],
    ['2026-12-31', 'Clean the oven'],
  ] as const) {
    await dragPlus(await middle(day));
    await expect(cellOf(day)).toHaveAttribute('data-plus');
    await touch('touchEnd');
    await expect(card).toBeVisible();
    await card.getByLabel('Title', { exact: true }).fill(title);
    await card.getByLabel('Title', { exact: true }).press('Enter');
    await expect(card).toHaveCount(0);
    await expect(
      cellOf(day).getByTestId('calendar-month-item').filter({ hasText: title }),
    ).toHaveCount(1);
  }

  // Beside the last week, the Inbox still takes it: no day does.
  await dragPlus(await middle('2026-12-29'));
  const inbox = (await a.getByTestId('add-drop-inbox').boundingBox())!;
  await touch('touchMove', inbox.x + inbox.width / 2, inbox.y + inbox.height / 2);
  await expect(page.locator('[data-plus]')).toHaveCount(0);
  await touch('touchEnd');
  const sheet = a.getByTestId('new-task-sheet');
  await expect(sheet.getByTestId('detail-place')).toHaveText(/Inbox/);
  await sheet.getByLabel('Title', { exact: true }).fill('Sort the photos');
  await sheet.getByLabel('Title', { exact: true }).press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByTestId('calendar-month-item').filter({ hasText: 'Sort the photos' }),
  ).toHaveCount(0);

  // Back over its place: nothing is added.
  const before = await page.getByTestId('calendar-month-item').count();
  await dragPlus(await middle('2026-12-29'));
  const home = (await a.getByTestId('add-drop-cancel').boundingBox())!;
  await touch('touchMove', home.x + home.width / 2, home.y + home.height / 2);
  await expect(page.locator('[data-plus]')).toHaveCount(0);
  await touch('touchEnd');
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('calendar-month-item')).toHaveCount(before);
});

// @feature:calendar.views
test('month: a full day shows as many items as fit, then "n more" for the rest', async ({
  page: a,
}) => {
  await setUp(a, `e2e-calview-fit-${Date.now()}`, async (s) => {
    const list = await s.list('Busy');
    await s.tasks(
      list,
      Array.from({ length: 30 }, (_, i) => ({
        title: `Busy ${i + 1}`,
        start: { date: localDay(0), time: null },
      })),
    );
  });
  // High enough for more than four in a month of six weeks too (January 2027).
  await a.setViewportSize({ width: 1440, height: 1200 });
  await a.getByTestId('tool-calendar').click();
  const page = a.getByTestId('calendar-page');
  await a.keyboard.press('m');
  const cell = page.locator(`[data-testid=calendar-month-day][data-day="${localDay(0)}"]`);
  const more = cell.getByTestId('calendar-more');
  await expect(more).toBeVisible();
  const shown = await cell.getByText(/^Busy \d+$/).count();
  expect(shown).toBeGreaterThan(4);
  await expect(more).toHaveText(`${30 - shown} more`);
  // No room left under "more" for another line.
  const c = (await cell.boundingBox())!;
  const mb = (await more.boundingBox())!;
  expect(c.y + c.height - (mb.y + mb.height)).toBeLessThan(21 + 8);
  expect(mb.y + mb.height).toBeLessThanOrEqual(c.y + c.height);
});

// @feature:calendar.layers
test("the calendar's column: the sidebar's tree, each row the switch; only this, show all, an area (JzEIUm07)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-calview-areas-${Date.now()}`, async (s) => {
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    const garden = await s.list('Garden');
    const q4 = await s.list('Q4');
    await setPlacement(s.engine, garden.id, home);
    await setPlacement(s.engine, q4.id, work);
  });
  await a.getByTestId('tool-calendar').click();
  const column = a.getByTestId('calendar-sidebar');
  const layers = column.getByTestId('calendar-layer');
  const layer = (name: string) => layers.filter({ hasText: name });
  const shown = async (...names: string[]) => {
    for (const n of ['Inbox', 'Deadlines', 'Garden', 'Q4'])
      await expect(layer(n).getByRole('switch')).toHaveAttribute(
        'aria-checked',
        String(names.includes(n)),
      );
  };
  // The Inbox and Deadlines on top, then the areas as headings over their lists.
  await expect(column.getByTestId('calendar-area')).toHaveText(['Home', 'Work']);
  await expect(layers).toHaveText(['Inbox', 'Deadlines', 'Garden', 'Q4']);
  const status = column.getByTestId('show-status');
  await expect(status).not.toContainText('hidden');

  // A row is the switch; what's hidden is counted, and Show all brings it back.
  await layer('Garden').click();
  await shown('Inbox', 'Deadlines', 'Q4');
  await expect(status).toContainText('1 hidden');
  await status.getByTestId('show-all').click();
  await shown('Inbox', 'Deadlines', 'Garden', 'Q4');
  await expect(status).not.toContainText('hidden');

  // Hide all (as Routines has it) hides every one; Show all brings them all back.
  await status.getByTestId('hide-all').click();
  await shown();
  await status.getByTestId('show-all').click();
  await shown('Inbox', 'Deadlines', 'Garden', 'Q4');

  // Alt-click: only that one (of the lists and Deadlines).
  await layer('Q4').click({ modifiers: ['Alt'] });
  await shown('Q4');
  // The row's menu: Show only this.
  await layer('Inbox').click({ button: 'right' });
  await a.getByTestId('show-row-menu').getByRole('menuitem', { name: 'Show only this' }).click();
  await shown('Inbox');
  await status.getByRole('button', { name: 'Show all' }).click();

  // An area's row is the switch for all its lists.
  const home = column.getByTestId('calendar-area').filter({ hasText: 'Home' });
  await home.getByRole('switch').click();
  await shown('Inbox', 'Deadlines', 'Q4');
  await expect(home.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await home.getByRole('switch').click();
  await shown('Inbox', 'Deadlines', 'Garden', 'Q4');

  // Its chevron folds Garden away, here and in the sidebar.
  await home.getByRole('button', { name: 'Show or hide Home' }).click();
  await expect(layers).toHaveText(['Inbox', 'Deadlines', 'Q4']);
  await a.getByTestId('tool-tasks').click();
  await expect(
    a
      .locator('[data-sidebar=sidebar] [data-testid=area]')
      .filter({ hasText: 'Home' })
      .getByTestId('fold-area'),
  ).toHaveAttribute('aria-expanded', 'false');
  await ctx.close();
});

/** Texts in the folded sidebar that show but are cut at the icon strip's edge (X3qlusgg) */
const cutAtStrip = (a: Page) =>
  a.locator('[data-state=collapsed] [data-probe=sidebar]').evaluate((side) => {
    const edge = side
      .parentElement!.querySelector('[data-slot=sidebar-gap]')!
      .getBoundingClientRect().right;
    const shown = (el: Element | null) => {
      for (let opacity = 1; el; el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') return false;
        opacity *= parseFloat(cs.opacity);
        if (opacity < 0.05) return false;
      }
      return true;
    };
    const cut: string[] = [];
    for (const el of side.querySelectorAll('*')) {
      const text = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent!.trim())
        .join('');
      if (!text) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.left < edge - 1 && r.right > edge + 1 && shown(el)) cut.push(text);
    }
    return cut;
  });

// @feature:calendar.add-task
test("the calendar's column: New task on the day shown, no To the top, folded away in a narrow window (JzEIUm07)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-calview-narrow-${Date.now()}`);
  // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  await expect(a.getByTestId('calendar-page')).toBeVisible();
  // Narrower than 1200 px the column folds away by itself (the week's titles were all cut
  // short), to the sidebar's icon strip (the redesign's G2), and opens by hand.
  const collapsed = a.locator('[data-state=collapsed] [data-probe=sidebar]');
  await expect(collapsed).toHaveCount(1);
  // Folded, the strip shows icons only: no text of the calendar's column (its small month, what
  // it shows) cut off at the strip's edge (X3qlusgg: all of it showed, cut by the calendar)
  await expect.poll(() => cutAtStrip(a)).toEqual([]);
  // …and nothing of it to click or tab to there
  await expect(a.getByTestId('calendar-sidebar')).toBeHidden();
  await a.keyboard.press('Control+\\');
  await expect(collapsed).toHaveCount(0);
  await expect(a.getByTestId('calendar-sidebar')).toBeInViewport();
  // The hours open scrolled to the morning; "to the top" (midnight) isn't offered.
  await expect(a.getByTestId('to-top')).toHaveCount(0);
  // New task in the column: on the calendar's day (today), not undated in the Inbox.
  const row = a.getByTestId('sidebar-add');
  await expect(row.locator('kbd')).toHaveText('T');
  await row.getByRole('button').click();
  await expect(
    a.getByTestId('calendar-page').getByTestId('calendar-allday').getByTestId('calendar-draft'),
  ).toBeVisible();
  // Wide again: the setting is still on, so the column is out.
  await a.keyboard.press('Escape');
  await a.setViewportSize({ width: 1400, height: 900 });
  await a.reload();
  await expect(a.getByTestId('calendar-sidebar')).toBeInViewport();
  await ctx.close();
});

// @feature:calendar.routine-rings
test("a day's habits: one ring, its popover checks one off (JzEIUm07)", async ({ browser }) => {
  const a = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  ).newPage();
  await a.clock.install({ time: NOW });
  await setUp(a, `e2e-calview-ring-${Date.now()}`, async (s) => {
    await demo(s, s.engine.personalSpace);
  });
  // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  // Today's heading (the demo's Tuesday): one ring for the four habits, no row of dots.
  const today = a.getByTestId('calendar-day-head').filter({ hasText: 'Tue' });
  const ring = today.getByTestId('calendar-habits');
  await expect(ring).toHaveCount(1);
  const before = Number(await ring.getAttribute('data-share'));
  await ring.click();
  const habits = a.getByTestId('calendar-habit');
  await expect(habits).toHaveCount(4);
  const notYet = habits.filter({ hasText: /phone/i });
  await expect(notYet).toHaveAttribute('aria-pressed', 'false');
  await notYet.click();
  await expect(notYet).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(async () => Number(await ring.getAttribute('data-share')))
    .toBeGreaterThan(before);
});

// @feature:calendar.layers
test('a routine hidden in the calendar stays hidden once shared into a list (iCQ7C7WM)', async ({
  browser,
}) => {
  // Sharing moves a routine into the list as a copy under a new ID: hidden by its old one, it
  // came back in the calendar.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await habitCards({ context: ctx });
  const a = await ctx.newPage();
  await setUp(a, `e2e-calview-hidden-share-${Date.now()}`, async (s) => {
    await s.list('Flat');
    const day = { startDate: localDay(-3) };
    await createHabit(s.engine, { ...day, order: 'a0', name: 'Stretch' });
    await createHabit(s.engine, { ...day, order: 'a1', name: 'Read' });
  });
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  const layer = (name: string) =>
    a.getByTestId('calendar-sidebar').getByTestId('calendar-layer').filter({ hasText: name });
  const todays = async () => {
    await a.getByTestId('calendar-day-head').getByTestId('calendar-habits').last().click();
    const names = await a.getByTestId('calendar-habit').allInnerTexts();
    await a.keyboard.press('Escape');
    return names.map((n) => n.trim());
  };
  await layer('Stretch').click();
  await expect(layer('Stretch').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  expect(await todays()).toEqual(['Read']);

  // Shared into Flat from its details on the Routines page.
  await a.getByTestId('tool-habits').click();
  await a.getByTestId('habit').filter({ hasText: 'Stretch' }).click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const sheet = a.getByTestId('habit-move');
  await sheet.getByTestId('habit-share-way-list').click();
  await sheet.getByTestId('habit-move-place').click();
  await a.getByTestId('habit-move-lists').getByRole('menuitem', { name: /Flat/ }).click();
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  // Still in the user's own place on the page (their category's), Flat as its label
  await expect(
    a.getByTestId('habit').filter({ hasText: 'Stretch' }).getByTestId('habit-card-label'),
  ).toHaveText('Flat');

  // Still hidden in the calendar.
  await a.getByTestId('tool-calendar').click();
  await expect(layer('Stretch')).toHaveCount(1);
  await expect(layer('Stretch').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  expect(await todays()).toEqual(['Read']);
  await ctx.close();
});

test(
  "Plan mode on the desktop: each day's heading stays in its column (booked hours, habit dots)",
  { tag: '@visual' },
  async ({ browser }) => {
    // The marketing site's week (four habits, booked days) on its Tuesday: the heading that ran
    // into the next day's at 1440 px ("Tue 10 ●●○○Wed 11 1 h 4…").
    const a = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
    ).newPage();
    await a.clock.install({ time: NOW });
    await setUp(a, `e2e-calview-heads-${Date.now()}`, async (s) => {
      await demo(s, s.engine.personalSpace);
    });
    // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
    await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
    await a.getByTestId('tool-calendar').click();
    const page = a.getByTestId('calendar-page');
    await a.keyboard.press('p');
    await expect(a.getByTestId('calendar-tray')).toBeVisible();
    await expect(page.getByTestId('calendar-habits').first()).toBeVisible();
    await expect(page.getByTestId('calendar-booked').first()).toBeAttached();

    /** What sticks out of a heading or overlaps the next one, as readable lines */
    const overlaps = () =>
      page.getByTestId('calendar-day-head').evaluateAll((heads) => {
        const out: string[] = [];
        const inks = heads.map((h) => {
          const box = h.getBoundingClientRect();
          // Everything painted in the heading: its text and dots, by their own boxes.
          const parts = [...h.querySelectorAll<HTMLElement>('span, button')].filter(
            (e) => !e.querySelector('span, button'),
          );
          let left = Infinity;
          let right = -Infinity;
          for (const e of parts) {
            const r = e.getBoundingClientRect();
            // The booked hours in full, not "1 h 4…" or squeezed to nothing.
            if (e.dataset.testid === 'calendar-booked' && e.scrollWidth > e.clientWidth + 1)
              out.push(`${h.textContent!.trim()}: "${e.textContent!.trim()}" cut short`);
            if (!r.width) continue;
            left = Math.min(left, r.left);
            right = Math.max(right, r.right);
            if (r.left < box.left - 0.5 || r.right > box.right + 0.5)
              out.push(`${h.textContent!.trim()}: "${e.textContent!.trim()}" sticks out`);
          }
          return { left, right, text: h.textContent!.trim() };
        });
        for (let i = 1; i < inks.length; i++)
          if (inks[i]!.left < inks[i - 1]!.right + 2)
            out.push(`"${inks[i - 1]!.text}" runs into "${inks[i]!.text}"`);
        return out;
      });

    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      for (const width of [1280, 1366, 1440, 1536, 1680]) {
        await a.setViewportSize({ width, height: 900 });
        await settled(a);
        expect(await overlaps(), `${scheme} at ${width} px`).toEqual([]);
        expect(
          await clippedEdges(a, '[data-testid=calendar-page]'),
          `${scheme} at ${width} px`,
        ).toEqual([]);
        if (SHOTS) await a.screenshot({ path: `${SHOTS}/week-plan-heads-${width}.${scheme}.png` });
      }
    }

    // Escape leaves Plan mode (DW4evYAm).
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('calendar-tray')).toHaveCount(0);
    await expect(page.getByTestId('calendar-booked')).toHaveCount(0);
  },
);

test('calendar view: tasks of lists in the trash or the archive are neither drawn nor to schedule', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const today = localDay(0);
  const on = (title: string, time: string | null = null) => ({
    title,
    start: { date: today, time },
  });
  await setUp(a, `e2e-calview-gone-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [on('Dentist', '10:00'), on('Water the plants'), 'Call the bank']);
    // A removed tour (its lists go to the trash, their tasks stay as they were) and an archived
    // project: they kept filling the calendar and To schedule, with no layer to hide them
    // (lXyyRhvb).
    const tour = await s.list('Tour', {
      tasks: [on('Try the calendar', '11:00'), on('Try a date'), 'Try a task'],
    });
    const old = await s.list('Old project', {
      tasks: [on('Old meeting', '12:00'), on('Old errand'), 'Old idea'],
    });
    await s.set(tour, { deletedAt: new Date().toISOString() });
    await s.set(old, { archivedAt: new Date().toISOString() });
  });
  // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
  await a.getByTestId('tool-calendar').click();
  const page = a.getByTestId('calendar-page');
  // The hours: only the Inbox's timed task (untimed ones are chips above, also calendar-task).
  await expect(page.getByTestId('calendar-day').getByTestId('calendar-task')).toHaveText([
    /Dentist/,
  ]);
  const allDay = page.locator(`[data-testid=calendar-allday][data-day="${today}"]`);
  await expect(allDay).toContainText('Water the plants');
  await expect(allDay).not.toContainText('Try a date');
  await expect(allDay).not.toContainText('Old errand');
  await expect(page.getByTestId('calendar-plan')).toHaveText(/^Plan\s*1$/);
  await a.keyboard.press('p');
  await expect(a.getByTestId('calendar-tray').getByTestId('tray-task')).toHaveText([
    /Call the bank/,
  ]);
});

test(
  "Plan mode on the desktop: a timed block's time stays on one line inside the block (dfMSfqUd)",
  { tag: '@visual' },
  async ({ browser }) => {
    // The marketing site's week in narrow Plan mode columns: "10:00 AM–11:00" / "AM" wrapped and
    // its second line was cut by the block's bottom edge (Team planning, Dark mode screens, Yoga);
    // since b8gk8pjh one line, but 45-minute blocks (Dentist, Haircut) squeezed it to half its height.
    const a = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
    ).newPage();
    await a.clock.install({ time: NOW });
    await setUp(a, `e2e-calview-times-${Date.now()}`, async (s) => {
      await demo(s, s.engine.personalSpace);
    });
    await a.getByTestId('tool-calendar').click();
    const page = a.getByTestId('calendar-page');
    await a.keyboard.press('p');
    await expect(a.getByTestId('calendar-tray')).toBeVisible();
    await expect(page.getByTestId('calendar-task').first()).toBeVisible();

    /** Each block's text lines that wrap or reach past its bottom edge, as readable lines */
    const cut = () =>
      page
        .locator('[data-testid=calendar-task], [data-testid=calendar-event]')
        .evaluateAll((els) => {
          const out: string[] = [];
          for (const el of els) {
            const box = el.getBoundingClientRect();
            for (const line of el.children) {
              if (!(line instanceof HTMLElement) || !line.textContent!.trim()) continue;
              const r = line.getBoundingClientRect();
              if (!r.height) continue;
              const lh = parseFloat(getComputedStyle(line).lineHeight);
              const what = `${el.textContent!.trim()}: "${line.textContent!.trim()}"`;
              if (r.height > lh * 1.5) out.push(`${what} wraps`);
              // Squeezed by the block's column: the lower half of the line cut off.
              if (r.height < lh - 0.5) out.push(`${what} squeezed to ${Math.round(r.height)} px`);
              if (r.bottom > box.bottom + 0.5) out.push(`${what} cut by the bottom edge`);
            }
          }
          return out;
        });

    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      for (const width of [1280, 1366, 1440]) {
        await a.setViewportSize({ width, height: 900 });
        await settled(a);
        expect(await cut(), `${scheme} at ${width} px`).toEqual([]);
        if (SHOTS) await a.screenshot({ path: `${SHOTS}/week-plan-times-${width}.${scheme}.png` });
      }
    }
  },
);

test(
  "phone Day: the day's all-day items sit beside its date, not in a row under it (dnzGW57w)",
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await (
      await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 800 } })
    ).newPage();
    const today = localDay(0);
    await setUp(a, `e2e-calview-dayrow-${Date.now()}`, (s) =>
      s.tasks(
        s.inbox,
        ['Water the plants', 'Book the train', 'Call the bank'].map((title) => ({
          title,
          start: { date: today, time: null },
        })),
      ),
    );
    await a.evaluate(() => localStorage.setItem('ensydo:calendar-phone-range', '"day"'));
    await phoneTool(a, 'calendar');
    const page = a.getByTestId('calendar-page');
    const date = page.getByTestId('calendar-phone-date');
    await expect(date).toHaveCount(1);
    const item = page.getByTestId('calendar-allday').getByText('Water the plants');
    await expect(item).toBeVisible();
    await settled(a);
    if (SHOTS) await a.screenshot({ path: `${SHOTS}/phone-day-allday.png` });
    const d = (await date.boundingBox())!;
    const i = (await item.boundingBox())!;
    // Level with the date, to its right (they were under it, a band of nothing beside the date)
    expect(i.y).toBeLessThan(d.y + d.height);
    expect(i.x).toBeGreaterThanOrEqual(d.x + d.width);
  },
);

test(
  "a deadline opens its task's card beside it, not in a corner",
  { tag: '@visual' },
  async ({ browser }) => {
    // The deadline's chip had no task ID: the card found nothing to stand beside.
    const a = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
    ).newPage();
    await a.clock.install({ time: NOW });
    await setUp(a, `e2e-calview-deadline-${Date.now()}`, async (s) => {
      // (A Wednesday two weeks after the demo's today: in the month's middle, away from its corners)
      await s.tasks(s.inbox, [
        { title: 'Send invoice', deadline: { date: '2026-11-25', time: null } },
      ]);
    });
    await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"month"'));
    await a.getByTestId('tool-calendar').click();
    const chip = a.getByTestId('calendar-deadline').filter({ hasText: 'Send invoice' });
    await chip.click();
    const card = a.getByTestId('card-detail');
    await expect(card.getByTestId('task-detail')).toBeVisible();
    await settled(a);
    const c = (await card.boundingBox())!;
    const d = (await chip.locator('xpath=ancestor::*[@data-day][1]').boundingBox())!;
    // Beside its day: level with the chip, against the day's left or right edge
    const y = (await chip.boundingBox())!.y;
    expect(c.y).toBeLessThan(y + 20);
    expect(c.y + c.height).toBeGreaterThan(y);
    expect(Math.min(Math.abs(c.x - (d.x + d.width)), Math.abs(c.x + c.width - d.x))).toBeLessThan(
      40,
    );
  },
);

/** A calendar feed with one event on the demo's Wednesday, 10:00 to 11:00 (floating time) */
const VIEW_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'X-WR-CALNAME:Team',
  'BEGIN:VEVENT',
  'UID:sync',
  'SUMMARY:Team sync',
  'DTSTART:20261111T100000',
  'DTEND:20261111T110000',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');
let feed: Server;
let feedUrl: string;
test.beforeAll(async () => {
  feed = createServer((_, res) =>
    res.writeHead(200, { 'content-type': 'text/calendar' }).end(VIEW_ICS),
  );
  // Against the Docker image the server fetches the feed from the test container
  // (E2E_FEED_HOST, as calendars.spec.ts has it)
  const host = process.env.E2E_FEED_HOST;
  await new Promise<void>((r) => feed.listen(0, host ? '0.0.0.0' : '127.0.0.1', r));
  feedUrl = `http://${host ?? '127.0.0.1'}:${(feed.address() as AddressInfo).port}/team.ics`;
});
test.afterAll(() => new Promise<void>((r) => feed.close(() => r())));

test("month: a press on a day's empty room only closes an event's card; one on a task opens it", async ({
  browser,
}) => {
  // The press closed the card and made a new task under it too.
  const a = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  ).newPage();
  await a.clock.install({ time: NOW });
  await setUp(a, `e2e-calview-event-out-${Date.now()}`, async (s) => {
    const source = { kind: 'ics' as const, url: feedUrl };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
    await s.tasks(s.inbox, [{ title: 'Pay rent', start: { date: '2026-11-18', time: '09:00' } }]);
  });
  await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"month"'));
  await a.getByTestId('tool-calendar').click();
  const page = a.getByTestId('calendar-page');
  const event = page.getByTestId('calendar-event').filter({ hasText: 'Team sync' });
  const details = a.getByTestId('event-details');
  const day = page.locator('[data-testid=calendar-month-day][data-day="2026-11-19"]');
  const newTask = a.locator('[data-testid=calendar-new-card], [data-testid=calendar-draft]');
  const card = a.getByTestId('card-detail');

  await event.click();
  await expect(details).toBeVisible();
  await settled(a);
  // The day's empty room, under its date: the card goes, and nothing new is started there
  const d = (await day.boundingBox())!;
  await a.mouse.click(d.x + d.width / 2, d.y + d.height - 8);
  await expect(details).toHaveCount(0);
  await settled(a);
  await expect(newTask).toHaveCount(0);
  await expect(card).toHaveCount(0);

  // With the card open again, a press on a task closes it and opens that task's card
  await event.click();
  await expect(details).toBeVisible();
  await settled(a);
  await page.getByTestId('calendar-task').filter({ hasText: 'Pay rent' }).click();
  await expect(details).toHaveCount(0);
  await expect(card.getByTestId('task-detail')).toBeVisible();
  await expect(card.getByLabel('Title')).toHaveValue('Pay rent');
  await expect(newTask).toHaveCount(0);
});

test(
  "month: a day's items start under the bars over that day, not under the week's",
  { tag: '@visual' },
  async ({ browser }) => {
    // A bar over Monday and Tuesday pushed Friday's items down a line too.
    const a = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
    ).newPage();
    await a.clock.install({ time: NOW });
    await setUp(a, `e2e-calview-own-offset-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, [
        // Monday and Tuesday (a start day and two days: a bar)
        { title: 'Conference', start: { date: '2026-11-16', time: null }, duration: 2 * 24 * 60 },
        { title: 'Monday call', start: { date: '2026-11-16', time: '09:00' }, duration: 30 },
        { title: 'Friday call', start: { date: '2026-11-20', time: '09:00' }, duration: 30 },
      ]);
    });
    await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"month"'));
    await a.getByTestId('tool-calendar').click();
    const page = a.getByTestId('calendar-page');
    const item = (title: string) => page.getByTestId('calendar-task').filter({ hasText: title });
    await expect(item('Monday call')).toBeVisible();
    await expect(item('Friday call')).toBeVisible();
    await settled(a);
    const dayOf = (day: string) =>
      page.locator(`[data-testid=calendar-month-day][data-day="${day}"]`).boundingBox();
    const mon = (await dayOf('2026-11-16'))!;
    const fri = (await dayOf('2026-11-20'))!;
    // The same week: the days' tops level
    expect(Math.abs(mon.y - fri.y)).toBeLessThan(1);
    const bar = (await page.getByText('Conference').boundingBox())!;
    const monItem = (await item('Monday call').boundingBox())!;
    const friItem = (await item('Friday call').boundingBox())!;
    // Monday's under its bar; Friday's higher, where the bar's line would be
    expect(monItem.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    expect(friItem.y).toBeLessThan(monItem.y);
    expect(friItem.y).toBeLessThan(bar.y + bar.height);
  },
);

test(
  'switching tools with the side panel on: the page just shows, nothing glides',
  { tag: '@visual' },
  async ({ browser }) => {
    // Lists ↔ Routines slid the list 12 px (islands.ts took the panel going for a panel closing),
    // and the calendar faded the pane's surface in.
    // (With motion: the e2e suite runs with reduced motion, which has no glides to begin with)
    const a = await (
      await browser.newContext({ ...withMotion, viewport: { width: 1440, height: 900 } })
    ).newPage();
    // (Every glide started on the list's pane, whenever it starts)
    await a.addInitScript(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if (this.matches('[data-list-pane]')) {
          const w = window as unknown as { panes?: string[] };
          (w.panes ??= []).push(JSON.stringify(args[0]));
        }
        return animate.apply(this, args);
      };
    });
    await setUp(a, `e2e-calview-toolswitch-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, ['Call the bank']);
    });
    await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
    await a.reload();
    await settled(a);
    const panes = () => a.evaluate(() => (window as unknown as { panes?: string[] }).panes ?? []);
    const fades = () =>
      a.evaluate(() =>
        document
          .getAnimations()
          .filter((x) => (x.effect as KeyframeEffect | null)?.target?.matches('[data-list-pane]'))
          .map((x) => (x as CSSTransition).transitionProperty ?? x.id),
      );
    const before = (await panes()).length;
    for (const tool of ['tool-habits', 'tool-tasks', 'tool-calendar', 'tool-tasks']) {
      await a.getByTestId(tool).click();
      expect(await fades(), tool).toEqual([]);
      await settled(a);
      expect((await panes()).slice(before), tool).toEqual([]);
    }
  },
);
