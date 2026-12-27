import { expect, type Browser, type Locator } from '@playwright/test';
import {
  test,
  account,
  deleteFromDetail,
  holdWrites,
  setUp,
  settingsTab,
  syncNow,
  tasks,
  toast,
  addTask,
  openHidden,
  closeWhenPanel,
  shifted,
  localDay,
  pickDay,
  saved,
  withServiceWorker,
} from './helpers';

/** A user with tasks to date, and what the date menu takes */
async function start(browser: Browser, name: string, options = {}) {
  const ctx = await browser.newContext(options);
  const a = await ctx.newPage();
  await setUp(a, `e2e-${name}-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  const heading = a.getByRole('heading', { level: 1 });
  const add = async (title: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
  };
  const local = localDay;
  const views = a.getByTestId('view');
  const inbox = a.getByTestId('list').filter({ hasText: 'Inbox' });
  // Everything about time is in one menu, opened from the date button.
  const dateButton = detail.getByRole('button', { name: 'When', exact: true });
  const menu = a.getByTestId('due-editor');
  const done = () => menu.getByTestId('when-done').click();

  /** Picks a day in the menu's calendar, moving months as needed. */
  const pickDate = async (date: string, button = dateButton, editor = menu) => {
    await button.click();
    await pickDay(editor, date);
    await editor.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(editor).toBeHidden();
  };

  return { ctx, a, detail, heading, add, local, views, inbox, dateButton, menu, done, pickDate };
}

// @feature:tasks.due-date @feature:tasks.deadline @feature:reminders.set @feature:views.today @feature:views.upcoming
test('start dates, deadlines, reminders, Today, Upcoming', async ({ browser }) => {
  const { ctx, a, detail, heading, add, local, views, inbox, dateButton, menu, done, pickDate } =
    await start(browser, 'due', withServiceWorker); // reminders: push needs the worker
  await add('Pay rent');
  await add('Dentist');
  await add('Overdue thing');

  // Quick add reads a date from the title (in views like Anytime, the card adds to the Inbox).
  await openHidden(a, 'anytime');
  await addTask(a, 'Call mom tomorrow 9am');
  await inbox.click();
  // (Until the view before has faded out, its row is there too.)
  await expect(tasks(a).filter({ hasText: 'Call mom' })).toHaveCount(1);
  const called = tasks(a).filter({ hasText: 'Call mom' });
  // The date words at the end come out of the title.
  await expect(called.getByTestId('task-title')).toHaveText('Call mom');
  await expect(called.getByTestId('due')).toHaveText(/Tomorrow, 9:00/);
  await called.getByTestId('task-title').click();
  await deleteFromDetail(detail);

  // Due today via the quick button, with a time and reminders.
  await tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('task-title').click();
  await dateButton.click();
  await menu.getByRole('button', { name: 'Today', exact: true }).click();
  // A quick date closes the menu; the rest of the setup reopens it.
  await dateButton.click();
  // Time, reminders, repeat and the deadline are chips that open a page of their own.
  await menu.getByRole('button', { name: /^Start time/ }).click();
  await menu.getByLabel('Type a time').fill('23:59');
  await menu.getByLabel('Type a time').press('Enter');
  await expect(menu.getByTestId('time-value')).toHaveText(/11:59|23:59/);
  // (Typed, the time's dropdown stays open: closed, the Reminder chip under it is free again)
  await closeWhenPanel(a);
  await menu.getByRole('button', { name: /^Reminder/ }).click();
  // (At the due time, 23:59, so it's still ahead whenever the test runs.)
  // When it's due is on already: the default reminder (93x0Zqy4), listed by when it fires.
  await expect(menu.getByRole('button', { name: 'On time', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const set = menu.getByTestId('reminder-set');
  await expect(set).toHaveText([/(11:59|23:59).*When it's due/]);
  // Another one: 3 hours before, on the wheel.
  await menu.getByTestId('reminder-custom-start').click();
  const other = menu.getByTestId('reminder-other');
  const unit = other.getByRole('listbox', { name: 'Unit' });
  await unit.getByRole('option', { name: 'hrs' }).click();
  await expect(unit.getByRole('option', { selected: true })).toHaveText('hrs');
  await other
    .getByRole('listbox', { name: 'How long before' })
    .getByRole('option', { name: '3', exact: true })
    .click();
  await expect(
    other.getByRole('listbox', { name: 'How long before' }).getByRole('option', { selected: true }),
  ).toHaveText('3');
  await expect(other.getByTestId('reminder-other-when')).toHaveText(/(8:59\sPM|20:59)$/);
  await other.getByRole('button', { name: 'Add', exact: true }).click();
  // Listed earliest first; × takes it away.
  await expect(set).toHaveText([/3 hours before/, /When it's due/]);
  await set
    .filter({ hasText: '3 hours before' })
    .getByRole('button', { name: 'Remove reminder' })
    .click();
  await expect(set).toHaveText([/When it's due/]);
  // The deadline's are on its own page.
  await expect(menu.getByTestId('reminders-deadline')).toHaveCount(0);
  await closeWhenPanel(a);
  // The chip lists them by when they fire.
  await expect(menu.getByTestId('reminder-value')).toHaveText(/^Today (11:59|23:59)/);
  await done();
  await expect(dateButton).toHaveText(/Today, (11:59|23:59)/);
  await expect(tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('due')).toContainText('Today');

  // In three days; and one started two days ago: it shows that day in red, like a missed
  // deadline (RlOgrnxn).
  await tasks(a).filter({ hasText: 'Dentist' }).getByTestId('task-title').click();
  await pickDate(local(3));
  const late = tasks(a).filter({ hasText: 'Overdue thing' });
  await late.getByTestId('task-title').click();
  await pickDate(local(-2));
  await expect(late.getByTestId('due')).not.toHaveText('Today');
  await expect(late.getByTestId('due')).toHaveClass(/text-destructive/);
  // A deadline is a chip in the same menu: its page has a calendar of its own.
  const pickDeadline = async (date: string) => {
    await dateButton.click();
    await menu.getByRole('button', { name: /^Deadline/ }).click();
    await expect(menu.getByTestId('deadline-page')).toBeVisible();
    // (On desktops the page is a menu of its own beside the first, which has the start's calendar.)
    const page = menu.filter({ has: a.getByTestId('deadline-page') });
    await pickDay(page, date);
    await done();
    // (On desktops the deadline's page beside the menu closes with it.)
    await expect(menu).toHaveCount(0);
  };
  // Missed, it's red.
  await pickDeadline(local(-1));
  await expect(late.getByTestId('deadline')).toHaveText('Yesterday');
  await expect(late.getByTestId('deadline')).toHaveClass(/text-destructive/);
  // In its last week it counts down; the one chip shows the start and the deadline.
  await pickDeadline(local(3));
  await expect(late.getByTestId('deadline')).toHaveText('3 days left');
  await expect(late.getByTestId('deadline')).not.toHaveClass(/text-destructive/);
  await expect(dateButton.getByTestId('when-start')).toBeVisible();
  await expect(dateButton.getByTestId('when-deadline')).toHaveText('3 days left');
  // Missed again: Today puts it first further down.
  await pickDeadline(local(-1));
  await expect(late.getByTestId('deadline')).toHaveText('Yesterday');

  // Today: started tasks and missed deadlines, what started on an earlier day under Overdue at
  // the top; adding there makes a task start today.
  await views.filter({ hasText: 'Today' }).click();
  await expect(heading).toHaveText('Today');
  await expect(tasks(a)).toHaveText([/Overdue thing/, /Pay rent/]);
  await expect(a.getByTestId('group').first()).toContainText('Overdue');
  await add('Added from the view');
  // Today is by date, most important first: the same priority keeps the list's order (6zRmgfRH).
  await expect(tasks(a)).toHaveText([/Overdue thing/, /Pay rent/, /Added from the view/]);
  // Started yesterday, it joins Overdue: its date stays red there, like the heading (RlOgrnxn).
  const added = tasks(a).filter({ hasText: 'Added from the view' });
  await added.getByTestId('task-title').click();
  await pickDate(local(-1));
  await expect(tasks(a)).toHaveText([/Overdue thing/, /Added from the view/, /Pay rent/]);
  await expect(added.getByTestId('due')).toHaveText('Yesterday');
  const color = (l: typeof late) => l.evaluate((e) => getComputedStyle(e).color);
  const overdue = a.getByTestId('group').first();
  await expect(overdue).toContainText('Overdue');
  expect(await color(added.getByTestId('due'))).toBe(
    await color(overdue.locator('[data-section-label]')),
  );

  // Upcoming: by day; adding there makes a task start tomorrow.
  await views.filter({ hasText: 'Upcoming' }).click();
  await expect(heading).toHaveText('Upcoming');
  await add('Prepare slides');
  // Under the Tomorrow heading the row doesn't say Tomorrow again, nor the heading "in 1 day".
  await expect(tasks(a).filter({ hasText: 'Prepare slides' }).getByTestId('due')).toHaveCount(0);
  await expect(a.locator('main h2')).toHaveText([/^\s*Tomorrow/, /.+/]);
  await expect(a.locator('main h2').first()).not.toContainText('in 1 day');
  await expect(tasks(a)).toHaveCount(2);

  // The server got the reminder's time, and nothing else; and, with two tasks overdue, the
  // daily overdue nudge's: every morning at 9:00 for 35 days, on by default (DmxScquF).
  await syncNow(a);
  const [y, m, d] = (await a.evaluate(() => new Date().toLocaleDateString('sv'))).split('-');
  const expected = await a.evaluate(
    ([y, m, d]) => new Date(Number(y), Number(m) - 1, Number(d), 23, 59).toISOString(),
    [y, m, d],
  );
  const mornings = await a.evaluate(() =>
    Array.from({ length: 35 }, (_, i) => {
      const at = new Date();
      at.setDate(at.getDate() + i);
      at.setHours(9, 0, 0, 0);
      return at;
    })
      .filter((at) => +at > Date.now())
      .map((at) => at.toISOString()),
  );
  const schedule = () =>
    a.evaluate(
      async () =>
        (
          (await (await fetch('/api/reminders')).json()) as {
            reminders: { fire_at: string; token: string }[];
          }
        ).reminders,
    );
  // (Polled: the upload is housekeeping after the sync, which shows "synced" before it runs;
  // until then the server has the previous upload, with the deleted "Call mom" one.)
  await expect
    .poll(async () => (await schedule()).map((r) => r.fire_at), { timeout: 15_000 })
    .toEqual([expected, ...mornings].sort());

  // A reminder push shows the task's title, read from the local data by the service worker.
  // Headless Chromium can't grant notification permission to service workers, so record what
  // would be shown instead.
  const cdp = await ctx.newCDPSession(a);
  const registration = new Promise<string>((resolve) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
      const r = e.registrations.find((r) => !r.isDeleted);
      if (r) resolve(r.registrationId);
    }),
  );
  await cdp.send('ServiceWorker.enable');
  const sw = ctx.serviceWorkers()[0]!;
  await sw.evaluate(() => {
    const scope = self as unknown as {
      registration: { showNotification: unknown };
      shown: unknown[];
    };
    scope.shown = [];
    scope.registration.showNotification = async (title: string, o: NotificationOptions) => {
      scope.shown.push([title, o.body, (o as { actions?: unknown[] }).actions?.length]);
    };
  });
  // The server knows the reminder only by its token; the service worker finds the task.
  // (Pay rent's: before 9:00, this morning's overdue nudge comes first.)
  const userId = await a.evaluate(
    async () => ((await (await fetch('/api/me')).json()) as { id: string }).id,
  );
  const token = (await schedule()).find((r) => r.fire_at === expected)!.token;
  expect(token).toMatch(/^[0-9a-f]{32}$/);
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(a.url()).origin,
    registrationId: await registration,
    data: JSON.stringify({ type: 'reminder', userId, token, fireAt: expected }),
  });
  await expect
    .poll(() => sw.evaluate(() => (self as unknown as { shown: unknown[] }).shown))
    // Why it reminds, at its time, and its list (yS5JGtyB).
    .toEqual([['Pay rent', expect.stringMatching(/^At (23:59|11:59 PM) · Inbox$/), 2]]);

  // The overdue nudge's push: what's overdue, the oldest first, without buttons (DmxScquF).
  const nudge = (await schedule()).find((r) => r.fire_at === mornings[0])!;
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(a.url()).origin,
    registrationId: await registration,
    data: JSON.stringify({ type: 'reminder', userId, token: nudge.token, fireAt: nudge.fire_at }),
  });
  await expect
    .poll(() => sw.evaluate(() => (self as unknown as { shown: unknown[] }).shown))
    .toEqual([expect.anything(), ['2 overdue', 'Overdue thing · Added from the view', undefined]]);

  // Turned off in Settings › Notifications: only the task's reminder is left.
  await account(a, 'Settings');
  await settingsTab(a, 'Notifications');
  await expect(a.getByTestId('overdue-nudge')).toHaveText(/^Every day, 9:00( AM)?\s*$/);
  await a.getByTestId('overdue-nudge').click();
  await a.getByRole('option', { name: 'Off', exact: true }).click();
  await expect(a.getByTestId('overdue-nudge')).toHaveText('Off');
  await a.keyboard.press('Escape');
  await syncNow(a);
  await expect
    .poll(async () => (await schedule()).map((r) => r.fire_at), { timeout: 15_000 })
    .toEqual([expected]);

  // Removing the due date removes the reminder.
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('task-title').click();
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await a.getByTestId('due-editor').getByRole('button', { name: 'Clear dates' }).click();
  // No date: just the calendar icon in the footer.
  await expect(detail.getByRole('button', { name: 'When', exact: true })).toHaveText(/^\s*$/);
  await syncNow(a);
  await expect
    .poll(
      async () =>
        a.evaluate(
          async () =>
            ((await (await fetch('/api/reminders')).json()) as { reminders: [] }).reminders.length,
        ),
      { timeout: 15_000 },
    )
    .toBe(0);
});

/** The repeat page's parts: its unit, a radio in one of its segments, the rule in words */
function repeatPage(menu: Locator) {
  return {
    unit: (name: string) =>
      menu.getByTestId('repeat-unit').getByRole('radio', { name, exact: true }),
    summary: menu.getByTestId('repeat-summary'),
    more: menu.getByRole('button', { name: 'One more' }),
    less: menu.getByRole('button', { name: 'One less' }),
    ends: menu.getByTestId('repeat-ends'),
    end: (name: string) => menu.getByTestId('repeat-end').getByRole('radio', { name }),
  };
}

// @feature:tasks.repeat @feature:tasks.repeat-after-completion @feature:tasks.repeat-end-pause
test('repeats: every 2 weeks, after completion, a number of times', async ({ browser }) => {
  const { ctx, a, detail, add, local, dateButton, menu, done } = await start(browser, 'repeat');
  const rep = repeatPage(menu);
  // A repeating task: completing it moves it to the next date and keeps a completed copy.
  await add('Water plants');
  await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').click();
  await dateButton.click();
  await menu.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  // A quick date closes the menu; the rest of the setup reopens it.
  await dateButton.click();
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await rep.unit('Week').click();
  await rep.more.click();
  await expect(menu.getByTestId('repeat-interval')).toHaveText('2');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Every 2 weeks');
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await rep.less.click();
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Weekly');
  await done();
  await detail.getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(toast(a, 'Done. Next:')).toBeVisible();
  const watered = tasks(a).filter({ hasText: 'Water plants' });
  await expect(watered).toHaveCount(1);
  // The completed copy shows where it was once Completed is chosen in the filter bar.
  await a.getByTestId('done-filter-chip').click();
  await expect(watered).toHaveCount(2); // the open one, and the completed copy
  await expect(dateButton).not.toHaveText(/Tomorrow/);
  await toast(a, 'Done. Next:').getByRole('button', { name: 'Undo' }).click();
  await expect(dateButton).toHaveText(/Tomorrow/);
  await deleteFromDetail(detail);

  // Repeat after completion counts from the day it's done, not from the due date.
  await add('Change filter');
  await tasks(a).filter({ hasText: 'Change filter' }).getByTestId('task-title').click();
  await dateButton.click();
  await menu.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  // A quick date closes the menu; the rest of the setup reopens it.
  await dateButton.click();
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await rep.unit('Day').click();
  await saved(a);
  // Each step builds on the one before while its save is under way (z782Reux: under load a
  // change built on the stored rule, still at every 1, and undid the one before it).
  const release = await holdWrites(a);
  await rep.more.click();
  await rep.more.click();
  await release();
  await menu.getByTestId('repeat-mode').click();
  await expect(rep.summary).toContainText('Next: 3 days after you tick it off');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Every 3 days after completion');
  await done();
  await detail.getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(toast(a, 'Done. Next:')).toBeVisible();
  const in3 = new Date(local(3) + 'T00:00:00').toLocaleDateString('en', { weekday: 'long' });
  await expect(dateButton).toHaveText(new RegExp(in3));
  await deleteFromDetail(detail);

  // A repeat that ends after a count: the last occurrence completes the task for good.
  await add('Take pill');
  await tasks(a).filter({ hasText: 'Take pill' }).getByTestId('task-title').click();
  await dateButton.click();
  await menu.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  // A quick date closes the menu; the rest of the setup reopens it.
  await dateButton.click();
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await rep.unit('Day').click();
  await expect(rep.ends).toContainText('Never');
  await rep.ends.click();
  // A save landing between typing a number and leaving its field keeps what was typed
  // (z782Reux: the field got the stored number back, so leaving it changed nothing).
  const landing = await holdWrites(a);
  await rep.end('After a count').click();
  await menu.getByLabel('Number of times').fill('2');
  await landing();
  await saved(a);
  await menu.getByLabel('Number of times').blur();
  await expect(rep.ends).toContainText('After 2 times');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Daily, 2 times left');
  await done();
  await detail.getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(toast(a, 'Done. Next:')).toBeVisible();
  await dateButton.click();
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await expect(rep.ends).toContainText('After 1 time');
  // The last one: nothing comes after it.
  await expect(rep.summary).toContainText('No further dates');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Daily, 1 time left');
  await done();
  // The detail's checkbox again: it isn't left ticked after the repeat moved on.
  await expect(detail.getByRole('checkbox', { name: 'Mark as done' })).not.toBeChecked();
  // (A tap right after a completion is taken as a double tap and ignored.)
  await a.waitForTimeout(1500);
  await detail.getByRole('checkbox', { name: 'Mark as done' }).click();
  // Nothing moves on: the task itself is completed, no next occurrence.
  await expect(detail.getByRole('checkbox', { name: 'Mark as not done' })).toBeVisible();
  await deleteFromDetail(detail);

  await ctx.close();
});

// @feature:tasks.repeat @feature:tasks.repeat-end-pause
test('the repeat page says the rule with its next dates; another unit keeps how it counts, ends and pauses (2vuEaFFg)', async ({
  browser,
}) => {
  const { ctx, a, detail, add, local, dateButton, menu, done } = await start(browser, 'repunit');
  const rep = repeatPage(menu);
  const weekday = (date: string, weekday: 'long' | 'short') =>
    new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday });
  const short = (date: string) =>
    new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  const next = (...days: number[]) => `Next: ${days.map((d) => short(local(d))).join(' · ')}`;

  await add('Stretch');
  await tasks(a).filter({ hasText: 'Stretch' }).getByTestId('task-title').click();
  await dateButton.click();
  await menu.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  await dateButton.click();
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await expect(rep.summary).toContainText("Doesn't repeat");
  await expect(rep.unit('Never')).toBeChecked();

  // Week: on the start's weekday, the next three a week apart.
  await rep.unit('Week').click();
  await expect(rep.unit('Week')).toBeChecked();
  await expect(rep.summary).toContainText(`Every ${weekday(local(1), 'long')}`);
  await expect(rep.summary).toContainText(next(8, 15, 22));
  const days = menu.getByRole('group', { name: 'On these days' });
  await expect(days.getByRole('button', { name: weekday(local(1), 'long') })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Another weekday comes into the rule and its dates; the start's own can't be the last one off.
  await days.getByRole('button', { name: weekday(local(2), 'long') }).click();
  await expect(rep.summary).toContainText('Every week:');
  await expect(rep.summary).toContainText(next(2, 8, 9));
  await days.getByRole('button', { name: weekday(local(1), 'long') }).click();
  await expect(rep.summary).toContainText(`Every ${weekday(local(2), 'long')}`);
  await expect(rep.summary).toContainText(next(2, 9, 16));
  await days.getByRole('button', { name: weekday(local(2), 'long') }).click();
  await expect(days.getByRole('button', { name: weekday(local(2), 'long') })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Day: Weekdays is a day rule, without every N.
  await rep.unit('Day').click();
  await menu.getByTestId('repeat-daily').getByRole('radio', { name: 'Weekdays' }).click();
  await expect(rep.unit('Day')).toBeChecked();
  await expect(rep.summary).toContainText('Every weekday');
  await expect(rep.more).toBeHidden();

  // How it counts, when it ends and the pause stay with another unit.
  await menu.getByTestId('repeat-mode').click();
  await rep.ends.click();
  await rep.end('After a count').click();
  await expect(rep.ends).toContainText('After 5 times');
  await menu.getByTestId('repeat-paused').click();
  await expect(rep.summary).toContainText('Every weekday · paused');
  await rep.unit('Month').click();
  await expect(rep.summary).toContainText(
    `Every month on day ${Number(local(1).slice(8))} · paused`,
  );
  // Paused, completing it finishes it: nothing comes next.
  await expect(rep.summary).toContainText('No further dates');
  await expect(menu.getByTestId('repeat-mode')).toBeChecked();
  await expect(menu.getByTestId('repeat-paused')).toBeChecked();
  await expect(rep.ends).toContainText('After 5 times');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Monthly after completion, paused');

  // Never takes the repeat away.
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await rep.unit('Never').click();
  await expect(rep.summary).toContainText("Doesn't repeat");
  await expect(menu.getByTestId('repeat-mode')).toBeHidden();
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Repeat');
  await done();
  await deleteFromDetail(detail);
  await ctx.close();
});

// @feature:tasks.repeat
test('repeats on the last day of the month (Lzziaw2e)', async ({ browser }) => {
  const { ctx, a, detail, add, local, dateButton, menu, done } = await start(browser, 'lastday');
  const rep = repeatPage(menu);
  const monthly = menu.getByTestId('repeat-monthly');
  const monthEnd = (date: string) => {
    const [y, m] = date.split('-').map(Number) as [number, number];
    return `${date.slice(0, 8)}${new Date(Date.UTC(y, m, 0)).getUTCDate()}`;
  };
  const nextMonthEnd = (date: string) => {
    const [y, m] = date.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m + 1, 0));
    return d.toISOString().slice(0, 10);
  };
  /** The day the menu's calendar has picked */
  const picked = (date: string) =>
    menu.locator(`[data-bits-day][data-value="${date}"][data-selected]:not([data-outside-month])`);

  await add('Pay rent');
  await tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('task-title').click();
  await dateButton.click();
  await menu.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  await dateButton.click();
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await rep.unit('Month').click();
  await monthly.getByRole('radio', { name: 'Last day of the month' }).click();
  await expect(rep.summary).toContainText('Every month on the last day');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Monthly on the last day');
  // Picking it moves the start to its month's last day.
  const end = monthEnd(local(1));
  await expect(picked(end)).toBeVisible();
  await done();
  await saved(a);

  // Done moves it to the next month end (a short month too).
  await detail.getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(toast(a, 'Done. Next:')).toBeVisible();
  await dateButton.click();
  await expect(picked(nextMonthEnd(end))).toBeVisible();

  // Every 2 months, still on the last day; on its date again; another unit drops it.
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await expect(monthly.getByRole('radio', { name: 'Last day of the month' })).toBeChecked();
  await rep.more.click();
  await saved(a);
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Every 2 months on the last day');
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await monthly.getByRole('radio', { name: /^On day \d+$/ }).click();
  await saved(a);
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Every 2 months');
  await menu.getByRole('button', { name: /^Repeat/ }).click();
  await monthly.getByRole('radio', { name: 'Last day of the month' }).click();
  await saved(a);
  await rep.unit('Week').click();
  await expect(monthly).toBeHidden();
  await closeWhenPanel(a);
  await expect(menu.getByTestId('repeat-value')).toHaveText('Weekly');
  await done();
  await deleteFromDetail(detail);
  await ctx.close();
});

// @feature:tasks.someday @feature:views.someday
test('Someday, and search across lists and descriptions', async ({ browser }) => {
  const { ctx, a, detail, heading, add, inbox, dateButton, menu } = await start(browser, 'someday');
  await add('Dentist');
  await add('Someday');

  // Someday: put off, it leaves Anytime.
  await openHidden(a, 'anytime');
  await expect(heading).toHaveText('Anytime');
  await expect(tasks(a).filter({ hasText: 'Someday' })).toBeVisible();
  await tasks(a).filter({ hasText: 'Someday' }).getByTestId('task-title').click();
  await dateButton.click();
  // Someday is typed (no tile of its own); what's typed says what it sets.
  await menu.getByTestId('when-type').fill('some');
  await expect(menu.getByTestId('when-typed')).toHaveText('Someday');
  await menu.getByTestId('when-type').press('Enter');
  await expect(menu).toBeHidden();
  await expect(tasks(a).filter({ hasText: 'Someday' })).toHaveCount(0);
  await openHidden(a, 'someday');
  await expect(heading).toHaveText('Someday');
  await expect(tasks(a)).toHaveText([/Someday/]);

  // Search across lists, including descriptions.
  await inbox.click();
  await tasks(a).filter({ hasText: 'Dentist' }).getByTestId('task-title').click();
  await detail.getByLabel('Description').fill('Dr. Müller, 3rd floor');
  await detail.getByLabel('Description').blur();
  // Search is a popup over the view: the rail's button, Ctrl+K and "/" open it, Enter chooses.
  await a.getByTestId('sidebar-search').click();
  const popup = a.getByTestId('search-dialog');
  const field = popup.getByTestId('search-input');
  await expect(field).toBeFocused();
  await field.fill('nothing like this');
  await expect(popup.getByText('No tasks found.')).toBeVisible();
  await field.fill('muller');
  await expect(popup.getByTestId('search-task')).toHaveText([/Dentist/]);
  // Found in the description: that bit of it shows under the title, the word marked as written.
  await expect(popup.getByTestId('search-context')).toHaveText('Dr. Müller, 3rd floor');
  await expect(popup.getByTestId('search-mark')).toHaveText('Müller');
  await field.fill('dent');
  await expect(popup.getByTestId('search-mark')).toHaveText('Dent');
  await expect(popup.getByTestId('search-context')).toHaveCount(0);
  await expect(heading).toHaveText('Inbox');
  await a.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await a.keyboard.press('Control+k');
  await expect(field).toHaveValue('');
  await field.fill('dentist');
  await a.keyboard.press('Enter');
  await expect(popup).toBeHidden();
  await expect(detail.getByLabel('Description')).toContainText('Dr. Müller');
  // Not while typing in a field ("/" is text there).
  await detail.getByLabel('Description').press('/');
  await expect(popup).toBeHidden();
  await inbox.click();
  await heading.click();
  await a.keyboard.press('/');
  await expect(popup).toBeVisible();
  await a.keyboard.press('Escape');

  await ctx.close();
});

// @feature:settings.formats
test('time picker: wheels on a phone, Exact minutes, 12-hour format from Settings', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, locale: 'en-GB' });
  const a = await ctx.newPage();
  await setUp(a, `e2e-time-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Dentist');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await tasks(a).filter({ hasText: 'Dentist' }).getByTestId('task-title').click();
  const sheet = a.getByTestId('task-sheet');
  await sheet.getByRole('button', { name: 'When', exact: true }).click();
  await a.locator('[data-row=time]').click();
  const wheel = a.getByTestId('time-wheel');
  // No typing on phones: all day or at a time, then suggestions and wheels.
  await expect(a.getByLabel('Type a time')).toHaveCount(0);
  const timed = a.getByTestId('start-timed');
  await expect(timed.getByRole('radio', { name: 'All day' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(wheel).toHaveCount(0);
  const hourWheel = wheel.getByRole('listbox', { name: 'Hour' });
  const minuteWheel = wheel.getByRole('listbox', { name: 'Minute' });
  const shows = async (h: string, min: string) => {
    await expect(hourWheel.getByRole('option', { selected: true })).toHaveText(h);
    await expect(minuteWheel.getByRole('option', { selected: true })).toHaveText(min);
  };
  // At a time: nothing set on this device yet, so 9:00, saved at once (2vuEaFFg).
  await timed.getByRole('radio', { name: 'Time' }).click();
  await shows('09', '00');
  await a.getByTestId('page-done').click();
  await expect(a.getByTestId('time-value')).toHaveText(/^0?9:00$/);
  await a.locator('[data-row=time]').click();
  // A suggested time saves at once, and the wheels go there.
  await a.getByRole('button', { name: '18:00', exact: true }).click();
  await shows('18', '00');
  // A tap on a minute scrolls its wheel there, and the wheels save as they turn (2vuEaFFg).
  await minuteWheel.getByRole('option', { name: '45' }).click();
  await shows('18', '45');
  // The wheels loop, as an alarm clock's: past 23 comes 00, and back.
  await hourWheel.focus();
  for (const hour of ['19', '20', '21', '22', '23', '00']) {
    await a.keyboard.press('ArrowDown');
    await expect(hourWheel.getByRole('option', { selected: true })).toHaveText(hour);
  }
  await a.keyboard.press('ArrowUp');
  await shows('23', '45');
  await minuteWheel.getByRole('option', { name: '55' }).click();
  await shows('23', '55');
  await minuteWheel.focus();
  await a.keyboard.press('ArrowDown');
  await shows('23', '00');
  await hourWheel.getByRole('option', { name: '18' }).click();
  await minuteWheel.getByRole('option', { name: '45' }).click();
  await shows('18', '45');
  // ✓ goes back to When; the last turn is kept.
  await a.getByTestId('page-done').click();
  await expect(a.getByTestId('time-value')).toHaveText('18:45');
  await a.keyboard.press('Escape');
  await expect(tasks(a).filter({ hasText: 'Dentist' }).getByTestId('due')).toContainText('18:45');
  await a.keyboard.press('Escape');

  // A task without a time: at a time, it starts at the start time last set, not 9:00 (okRsmOtR).
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Haircut');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await tasks(a).filter({ hasText: 'Haircut' }).getByTestId('task-title').click();
  await sheet.getByRole('button', { name: 'When', exact: true }).click();
  await a.locator('[data-row=time]').click();
  await timed.getByRole('radio', { name: 'Time' }).click();
  await shows('18', '45');
  // All day takes it away again.
  await timed.getByRole('radio', { name: 'All day' }).click();
  await expect(wheel).toHaveCount(0);
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');

  // 12-hour format, synced: times show with PM and the picker gets an AM/PM wheel.
  await a.setViewportSize({ width: 1280, height: 800 });
  await account(a, 'Settings');
  await settingsTab(a, 'Language & region');
  await a.getByLabel('Time format').click();
  await a.getByRole('option', { name: '12-hour' }).click();
  await a.keyboard.press('Escape');
  await expect(tasks(a).filter({ hasText: 'Dentist' }).getByTestId('due')).toContainText('6:45 PM');
  await tasks(a).filter({ hasText: 'Dentist' }).getByTestId('task-title').click();
  await a.getByTestId('task-detail').getByRole('button', { name: 'When', exact: true }).click();
  await a.locator('[data-row=time]').click();
  await expect(
    a.getByRole('listbox', { name: 'AM or PM' }).getByRole('option', { selected: true }),
  ).toHaveText('PM');
  await ctx.close();
});

// @feature:tasks.this-evening
test('This Evening from the date menu shows under its own heading in Today', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-evening-${Date.now()}`);
  const add = async (title: string) => {
    await addTask(a, title);
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
  };
  await add('Water plants');
  await add('Watch film');
  await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await a.getByTestId('due-editor').getByRole('button', { name: 'Today', exact: true }).click();
  await expect(a.getByTestId('due-editor')).toBeHidden();
  await tasks(a).filter({ hasText: 'Watch film' }).getByTestId('task-title').click();
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await a.getByTestId('pick-evening').click();
  await expect(a.getByTestId('due-editor')).toBeHidden();

  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Today');
  const evening = a.getByTestId('group').filter({ hasText: 'This Evening' });
  await expect(evening).toHaveCount(1);
  // The heading comes before the evening task and after the day's.
  const rows = a.getByTestId('smart-view').getByTestId('task-title');
  await expect(rows).toHaveText(['Water plants', 'Watch film']);

  // Moving it to another day ends This Evening.
  await tasks(a).filter({ hasText: 'Watch film' }).getByTestId('task-title').click();
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await a.getByTestId('due-editor').getByRole('button', { name: 'Tomorrow', exact: true }).click();
  await expect(a.getByTestId('due-editor')).toBeHidden();
  await expect(a.getByTestId('group').filter({ hasText: 'This Evening' })).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.this-evening
test('This Evening offers the evening for a reminder, a tap each (pGAmkgPe)', async ({
  browser,
}) => {
  test.skip(shifted, 'pins its own clock');
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const at = new Date();
  at.setHours(10, 0, 0, 0);
  await a.clock.install({ time: at });
  await setUp(a, `e2e-evening-remind-${Date.now()}`);
  await addTask(a, 'Watch film');
  await tasks(a).filter({ hasText: 'Watch film' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const menu = a.getByTestId('due-editor');
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await a.getByTestId('pick-evening').click();
  await expect(menu).toBeHidden();
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await menu.getByRole('button', { name: /^Reminder/ }).click();
  // Not 9:00 or days before: the evening's hours, earliest first, said as just the time.
  const choices = menu.locator('button[aria-pressed]').filter({ hasText: /^\s*\d{1,2}:00/ });
  await expect(choices).toHaveText([/17:00|5:00/, /18:00|6:00/, /19:00|7:00/, /20:00|8:00/]);
  await choices.nth(1).click();
  await expect(choices.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await closeWhenPanel(a);
  await expect(menu.getByTestId('reminder-value')).toHaveText(/^Today (18:00|6:00)/);
  await ctx.close();
});

test('a task open in Today stays where it is when its date is removed, until it closes', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  // The card in place (the default).
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-today-hold-${Date.now()}`);
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  for (const t of ['Three', 'Two', 'One']) {
    await addTask(a, t);
    await expect(tasks(a).filter({ hasText: t })).toBeVisible();
  }
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Three', 'Two', 'One']);
  const rows = await a.evaluate(() => {
    const els = [...document.querySelectorAll('main [data-task-id]')];
    els.forEach((e) => ((e as HTMLElement & { kept?: boolean }).kept = true));
    return els.length;
  });
  expect(rows).toBe(3);

  await tasks(a).filter({ hasText: 'Two' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await a
    .getByTestId('due-editor')
    .getByRole('button', { name: 'Clear dates' })
    .dispatchEvent('click');
  // Still open, in its place, without a date; the rows around it are the same ones.
  await expect(detail.getByRole('button', { name: 'When', exact: true })).not.toContainText(
    'Today',
  );
  await expect(detail.getByLabel('Title')).toHaveValue('Two');
  // (Its row too, under its card.)
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Three', 'Two', 'One']);
  const y = async (l: Locator) => (await l.boundingBox())!.y;
  const card = await y(detail);
  expect(card).toBeGreaterThan(await y(tasks(a).filter({ hasText: 'Three' })));
  expect(card).toBeLessThan(await y(tasks(a).filter({ hasText: 'One' })));
  expect(
    await a.evaluate(() =>
      [...document.querySelectorAll('main [data-testid=task]')].every(
        (e) => (e.closest('[data-task-id]') as HTMLElement & { kept?: boolean }).kept,
      ),
    ),
  ).toBe(true);

  // Closed: it leaves Today.
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Three', 'One']);
  await ctx.close();
});

// @feature:tasks.due-date
test('When opens on Today for a task without a date; stored only with what needs it (AR5EoMRS)', async ({
  browser,
}) => {
  const { ctx, a, add, dateButton, menu, done } = await start(browser, 'when-today');
  await add('Water the plants');
  const row = tasks(a).filter({ hasText: 'Water the plants' });
  await row.getByTestId('task-title').click();
  await dateButton.click();
  // Today is picked, so reminders and repeat can be set from the start.
  await expect(menu.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(menu.locator('[data-row=reminder]')).toBeEnabled();
  await expect(menu.locator('[data-row=repeat]')).toBeEnabled();
  // Closed untouched, it keeps no date.
  await done();
  await expect(menu).toBeHidden();
  await expect(dateButton).not.toContainText('Today');
  await expect(row.getByTestId('due')).toHaveCount(0);

  // A deadline doesn't need a start: it doesn't store Today either.
  await dateButton.click();
  await menu.getByRole('button', { name: /^Deadline/ }).click();
  await pickDay(menu.filter({ has: a.getByTestId('deadline-page') }), localDay(3));
  await done();
  await expect(menu).toHaveCount(0);
  await expect(dateButton).not.toContainText('Today');

  // A reminder stores Today with it.
  await dateButton.click();
  await menu.locator('[data-row=reminder]').click();
  await a.getByRole('button', { name: /^On the day/ }).click();
  await closeWhenPanel(a);
  await expect(menu.getByTestId('reminder-value')).toHaveText(/^Today/);
  await done();
  // (Stored: the button shows the task's own start, never the menu's)
  await expect(dateButton).toContainText('Today');
  await ctx.close();
});

// @feature:tasks.clear-dates
test('several tasks: Clear dates takes their dates away, one Undo brings them back (GpdwexsS)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-batch-clear-${Date.now()}`, (s) => s.tasks(s.inbox, ['Two', 'One']));
  const row = (t: string) => tasks(a).filter({ hasText: t });
  const bar = a.getByTestId('batch-bar');
  const menu = a.getByTestId('due-editor');
  const pick = async () => {
    await row('One')
      .getByTestId('task-title')
      .click({ modifiers: ['ControlOrMeta'] });
    await row('Two')
      .getByTestId('task-title')
      .click({ modifiers: ['ControlOrMeta'] });
    await expect(bar.getByTestId('batch-count')).toHaveText('2');
  };
  await pick();
  // Several tasks' dates aren't shown: nothing is picked when it opens.
  await bar.getByRole('button', { name: 'When' }).click();
  await expect(menu.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await menu.getByRole('button', { name: 'Today', exact: true }).click();
  for (const t of ['One', 'Two']) await expect(row(t).getByTestId('due')).toContainText('Today');

  await a.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await pick();
  await bar.getByRole('button', { name: 'When' }).click();
  await menu.getByRole('button', { name: 'Clear dates' }).click();
  for (const t of ['One', 'Two']) await expect(row(t).getByTestId('due')).toHaveCount(0);
  await toast(a, 'Clear dates').getByRole('button', { name: 'Undo' }).click();
  for (const t of ['One', 'Two']) await expect(row(t).getByTestId('due')).toContainText('Today');
  await ctx.close();
});
