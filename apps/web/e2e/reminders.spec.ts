import { expect } from '@playwright/test';
import {
  test,
  account,
  setUp,
  settingsTab,
  tasks,
  addTask,
  anotherDevice,
  clippedEdges,
  closeWhenPanel,
  saved,
  syncNow,
} from './helpers';

// @feature:reminders.page @feature:reminders.missed
test('reminders tool: coming up, missed with a badge, done and checked in clear it', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  // 8:00 today: the 9:00 reminder is ahead, then the clock moves past it.
  const at = (h: number, min = 0) => {
    const d = new Date();
    d.setHours(h, min, 0, 0);
    return d;
  };
  await a.clock.install({ time: at(8) });
  await setUp(a, `e2e-reminders-${Date.now()}`);
  const detail = a.getByTestId('task-detail');

  // A task at 9:00 reminds at its time without being told: that's everyone's default (93x0Zqy4).
  await addTask(a, 'Call the dentist today 9am');
  await tasks(a).filter({ hasText: 'Call the dentist' }).getByTestId('task-title').click();
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  const menu = a.getByTestId('due-editor');
  await expect(menu.getByTestId('reminder-value')).toHaveText(/^Today 9:00/);
  await menu.getByRole('button', { name: /^Reminder/ }).click();
  await expect(menu.getByRole('button', { name: 'On time', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await closeWhenPanel(a);
  await menu.getByTestId('when-done').click();
  await a.keyboard.press('Escape');

  // A habit that reminds at 8:30.
  await a.getByTestId('tool-habits').click();
  await a.getByRole('button', { name: 'New routine' }).first().click();
  const editor = a.getByTestId('habit-editor');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByTestId('habit-row-reminders').click();
  await a.getByRole('button', { name: 'Add a reminder' }).click();
  await a.getByLabel('Type a time').fill('08:30');
  await a.getByLabel('Type a time').press('Enter');
  await a.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(a.getByTestId('habit').filter({ hasText: 'Stretch' })).toBeVisible();

  // Both are coming up today; nothing is missed yet.
  await a.getByTestId('sidebar-updates').click();
  await a.getByTestId('updates-tab-reminders').click();
  await expect(a).toHaveURL(/\/reminders$/);
  const view = a.getByTestId('reminders-view');
  const coming = view.getByTestId('reminder-coming');
  await expect(coming.first()).toContainText('Stretch');
  await expect(coming.filter({ hasText: 'Call the dentist' })).toContainText('9:00');
  await expect(view.getByTestId('reminder-missed')).toHaveCount(0);
  await expect(a.getByTestId('sidebar-updates-count')).toHaveCount(0);

  // 9:30: both fired and wait, and the rail says so.
  await a.clock.setSystemTime(at(9, 30));
  await a.clock.runFor(31_000);
  const missed = view.getByTestId('reminder-missed');
  await expect(missed).toHaveCount(2);
  await expect(a.getByTestId('sidebar-updates-count')).toHaveText('2');
  // For you leads with them too, and its tab carries the bell's number.
  await expect(a.getByTestId('updates-tab-updates-count')).toHaveText('2');
  await a.getByTestId('updates-tab-updates').click();
  const forYouMissed = a.getByTestId('for-you-view').getByTestId('reminder-missed');
  await expect(forYouMissed).toHaveCount(2);
  // Neither was seen anywhere: each carries the dot the bell's number counts (OrmvtmCK).
  await expect(forYouMissed.getByTestId('reminder-new-dot')).toHaveCount(2);
  // Each says when it reminded and why it's still there (vdCQhbAj), in the
  // short line (OrmvtmCK).
  const dentistWhy = forYouMissed
    .filter({ hasText: 'Call the dentist' })
    .getByTestId('reminder-why');
  await expect(dentistWhy).toHaveText(/^9:00( AM)? · Planned Today$/);
  await expect(forYouMissed.filter({ hasText: 'Stretch' }).getByTestId('reminder-why')).toHaveText(
    /^8:30( AM)? · Routine, open today$/,
  );
  await a.screenshot({ path: test.info().outputPath('for-you-reminders.png') });
  expect(await clippedEdges(a, '[data-testid=for-you-view]')).toEqual([]);
  await a.getByTestId('updates-tab-reminders').click();
  await a.screenshot({ path: test.info().outputPath('reminders-desktop.png') });
  await a.emulateMedia({ colorScheme: 'dark' });
  await a.screenshot({ path: test.info().outputPath('reminders-desktop-dark.png') });
  await a.emulateMedia({ colorScheme: 'light' });

  // The Reminders tab marks them the same way.
  await expect(missed.getByTestId('reminder-new-dot')).toHaveCount(2);

  // The filter: only habits, then habits and tasks; let go, everything again.
  const kind = (k: string) => view.locator(`[data-testid=reminders-kind][data-kind=${k}]`);
  await expect(view.getByTestId('reminders-kind')).toHaveText([/Tasks\s*1/, /Routines\s*1/]);
  await kind('habit').click();
  await expect(kind('habit')).toHaveAttribute('aria-pressed', 'true');
  await expect(missed).toHaveText([/Stretch/]);
  await expect(coming.filter({ hasText: 'Call the dentist' })).toHaveCount(0);
  await kind('task').click();
  await expect(missed).toHaveCount(2);
  await kind('habit').click();
  await expect(missed).toHaveText([/Call the dentist/]);
  await kind('task').click();
  await expect(missed).toHaveCount(2);
  // The badge counts every kind, whatever is shown.
  await expect(a.getByTestId('sidebar-updates-count')).toHaveText('2');

  // Phones: the badge on Browse, also while in Updates (it goes once they're seen or dealt with,
  // OrmvtmCK), and on Updates in its head.
  await a.setViewportSize({ width: 390, height: 844 });
  await expect(a.getByTestId('fab-places').getByTestId('reminders-badge')).toHaveText('2');
  await expect(missed).toHaveCount(2);
  await a.screenshot({ path: test.info().outputPath('reminders-phone.png') });
  await missed.first().getByTestId('reminder-done').focus();
  expect(await clippedEdges(a, '[data-testid=reminders-view]')).toEqual([]);
  await a.getByTestId('fab-places').click();
  const updates = a.getByTestId('nav-menu-places').getByTestId('browse-updates');
  await expect(updates).toHaveText('2');
  await expect(updates).toHaveAccessibleName('Updates (2)');
  await a.screenshot({ path: test.info().outputPath('reminders-phone-menu.png') });
  await a.keyboard.press('Escape');
  await a.getByTestId('fab-slot-0').click();
  await expect(a.getByTestId('fab-places').getByTestId('reminders-badge')).toHaveText('2');
  // With missed reminders, Updates opens on For you, not on the tab shown last (klOFEV7b).
  await a.getByTestId('fab-places').click();
  await a.getByTestId('nav-menu-places').getByTestId('browse-updates').click();
  await expect(a).toHaveURL(/\/updates$/);
  await expect(a.getByTestId('updates-tab-updates-count')).toHaveText('2');
  await expect(a.getByTestId('for-you-view').getByTestId('reminder-missed')).toHaveCount(2);
  await a.screenshot({ path: test.info().outputPath('for-you-phone.png') });
  await a.getByTestId('updates-tab-reminders').click();
  await a.setViewportSize({ width: 1280, height: 800 });

  // A row opens its task.
  await missed.filter({ hasText: 'Call the dentist' }).getByTestId('reminder-open').click();
  const panel = a.getByRole('complementary');
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue(/Call the dentist/);
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);

  // Their boxes clear them: the task's checkbox, the habit's round one (checked in today).
  await missed.filter({ hasText: 'Call the dentist' }).getByTestId('reminder-done').click();
  await expect(missed).toHaveCount(1);
  await missed.filter({ hasText: 'Stretch' }).getByTestId('reminder-done').click();
  await expect(missed).toHaveCount(0);
  await expect(a.getByTestId('sidebar-updates-count')).toHaveCount(0);
  await expect(a.getByTestId('updates-tab-updates-count')).toHaveCount(0);
  await a.setViewportSize({ width: 390, height: 844 });
  await expect(a.getByTestId('fab-places').getByTestId('reminders-badge')).toHaveCount(0);
  await a.setViewportSize({ width: 1280, height: 800 });
  // Nothing missed: the tab shown last again.
  await a.getByTestId('tool-tasks').click();
  await a.getByTestId('sidebar-updates').click();
  await expect(a).toHaveURL(/\/reminders$/);
  // The habit's next days are still coming: the tool shows up to this time in a week, so the
  // next 7 days' 8:30, as a daily repeating task's (core reminders.test.ts). Checked in today, it
  // has a streak now: each evening from tomorrow its streak reminder at 18:00 too, everyone's
  // default (wfDP03qW; core streak-reminder.test.ts).
  const stretch = coming.filter({ hasText: 'Stretch' });
  const streak = stretch.filter({ hasText: 'last day of the streak' });
  await expect(streak).toHaveCount(6);
  await expect(streak.first()).toContainText(/18:00|6:00\sPM/);
  await expect(stretch).toHaveCount(7 + 6);

  // Turned off in Settings › Notifications: only its own reminders are left.
  await account(a, 'Settings');
  await settingsTab(a, 'Notifications');
  await expect(a.getByTestId('streak-reminder')).toHaveText(/^18:00|^6:00\sPM/);
  await a.getByTestId('streak-reminder').click();
  await a.getByRole('option', { name: 'Off', exact: true }).click();
  await expect(a.getByTestId('streak-reminder')).toHaveText('Off');
  await a.keyboard.press('Escape');
  await a.getByTestId('sidebar-updates').click();
  await a.getByTestId('updates-tab-reminders').click();
  await expect(streak).toHaveCount(0);
  await expect(stretch).toHaveCount(7);

  await ctx.close();
});

// @feature:reminders.missed
test('missed reminders: marked seen by a swipe, by ⋯ and all at once, on every device', async ({
  browser,
}) => {
  const at = (h: number, min = 0) => {
    const d = new Date();
    d.setHours(h, min, 0, 0);
    return d;
  };
  const day = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const user = `e2e-reminders-seen-${Date.now()}`;
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  // 9:30: three tasks reminded at 9:00 (their time, everyone's default) and wait.
  await a.clock.install({ time: at(9, 30) });
  await setUp(a, user, async (s) => {
    const start = { date: day(at(9)), time: '09:00' };
    // (At its time, as everyone's default gives one in the app.)
    const reminders = [0];
    await s.tasks(s.inbox, [
      { title: 'Call the dentist', start, reminders },
      { title: 'Pay the rent', start, reminders },
      { title: 'Book a table', start, reminders },
    ]);
  });
  await a.getByTestId('sidebar-updates').click();
  await a.getByTestId('updates-tab-updates').click();
  const missed = a.getByTestId('for-you-view').getByTestId('reminder-missed');
  const row = (title: string) => missed.filter({ hasText: title });
  await expect(missed).toHaveCount(3);
  await expect(missed.getByTestId('reminder-new-dot')).toHaveCount(3);
  await expect(a.getByTestId('sidebar-updates-count')).toHaveText('3');
  // The short line: when, then what for.
  await expect(row('Pay the rent').getByTestId('reminder-why')).toHaveText(
    /^9:00( AM)? · Planned Today$/,
  );

  // Phones: a touch swipe to the left lays Seen open behind the row.
  await a.setViewportSize({ width: 390, height: 844 });
  const badge = a.getByTestId('fab-places').getByTestId('reminders-badge');
  await expect(badge).toHaveText('3');
  const dentist = row('Call the dentist');
  // Closed, what's behind it can't be reached.
  const behind = dentist.getByTestId('reminder-swipe-actions');
  await expect(behind).toHaveAttribute('inert');
  const open = dentist.getByTestId('reminder-open');
  const box = (await open.boundingBox())!;
  const y = box.y + box.height / 2;
  const touch = (type: string, x: number) =>
    open.dispatchEvent(type, {
      pointerType: 'touch',
      pointerId: 7,
      isPrimary: true,
      clientX: x,
      clientY: y,
      bubbles: true,
    });
  const x = box.x + box.width / 2;
  await touch('pointerdown', x);
  for (let i = 1; i <= 6; i++) await touch('pointermove', x - (160 * i) / 6);
  await touch('pointerup', x - 160);
  await expect(behind).not.toHaveAttribute('inert');
  await a.screenshot({ path: test.info().outputPath('for-you-swiped.png') });
  expect(await clippedEdges(a, '[data-testid=for-you-view]')).toEqual([]);
  await dentist.getByTestId('reminder-swipe-seen').click();
  // Seen: no dot, the badges count one less; it still waits in Missed until it's dealt with.
  await expect(dentist.getByTestId('reminder-new-dot')).toHaveCount(0);
  await expect(dentist).toHaveAttribute('data-seen', 'true');
  await expect(badge).toHaveText('2');
  await expect(a.getByTestId('updates-tab-updates-count')).toHaveText('2');
  await expect(missed).toHaveCount(3);
  // The row is closed again, its title not covered.
  await expect(dentist.getByTestId('reminder-swipe-seen')).toHaveCount(0);
  await expect(behind).toHaveAttribute('inert');

  // ⋯ on a phone: the app's bottom menu.
  await row('Pay the rent').getByTestId('reminder-more').click();
  const sheet = a.getByTestId('reminder-menu-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('reminder-menu-seen').click();
  await expect(row('Pay the rent').getByTestId('reminder-new-dot')).toHaveCount(0);
  await expect(badge).toHaveText('1');

  // Desktop, the Reminders tab: All seen takes the rest, and goes with nothing left to see.
  await a.setViewportSize({ width: 1280, height: 800 });
  await a.getByTestId('updates-tab-reminders').click();
  const view = a.getByTestId('reminders-view');
  await expect(view.getByTestId('reminder-new-dot')).toHaveCount(1);
  await view.getByTestId('reminders-all-seen').click();
  await expect(view.getByTestId('reminder-new-dot')).toHaveCount(0);
  await expect(view.getByTestId('reminders-all-seen')).toHaveCount(0);
  await expect(a.getByTestId('sidebar-updates-count')).toHaveCount(0);
  await expect(view.getByTestId('reminder-missed')).toHaveCount(3);
  await saved(a);
  await syncNow(a);

  // Another device of the user's has them seen too: no badge there.
  const ctx2 = await browser.newContext();
  const b = await ctx2.newPage();
  await b.clock.install({ time: at(9, 31) });
  await anotherDevice(b, user);
  await b.getByTestId('sidebar-updates').click();
  await b.getByTestId('updates-tab-reminders').click();
  await expect(b.getByTestId('reminders-view').getByTestId('reminder-missed')).toHaveCount(3);
  await expect(b.getByTestId('reminders-view').getByTestId('reminder-new-dot')).toHaveCount(0);
  await expect(b.getByTestId('sidebar-updates-count')).toHaveCount(0);

  // A ⋯ on the desktop: a dropdown; a seen one offers Snooze and Open, no Seen.
  await view
    .getByTestId('reminder-missed')
    .filter({ hasText: 'Book a table' })
    .getByTestId('reminder-more')
    .click();
  await expect(a.getByTestId('reminder-menu-seen')).toHaveCount(0);
  await a.getByTestId('reminder-menu-snooze').click();
  await expect(view.getByTestId('reminder-missed')).toHaveCount(2);
  await ctx2.close();
  await ctx.close();
});
