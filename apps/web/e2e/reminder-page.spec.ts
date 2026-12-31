import { expect } from '@playwright/test';
import { closeWhenPanel, localDay, setUp, tasks, test } from './helpers';

// The When sheet's Reminder page: what's set, as the moments they fire; chips that add and take
// away the common ones; and one wheel for any other (2vuEaFFg).

// @feature:reminders.set
test('reminder page: a set chip tapped again takes it away; Other… starts on the day and lists its moment (2vuEaFFg)', async ({
  browser,
}) => {
  // (24-hour times: the hour column reads "14")
  const ctx = await browser.newContext({ locale: 'en-GB' });
  const a = await ctx.newPage();
  await setUp(a, `e2e-reminder-page-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [
      {
        title: 'Renew passport',
        start: { date: localDay(3), time: null },
        deadline: { date: localDay(5), time: null },
      },
    ]),
  );
  await tasks(a).filter({ hasText: 'Renew passport' }).getByTestId('task-title').click();
  await a.getByTestId('task-detail').getByRole('button', { name: 'When', exact: true }).click();
  const menu = a.getByTestId('due-editor');
  await menu.locator('[data-row=reminder]').click();
  const start = menu.getByTestId('reminders-start');
  await expect(start).toContainText('(all day)');
  const set = menu.getByTestId('reminder-set');
  await expect(set).toHaveCount(0);
  await expect(menu.getByText('No reminders yet.')).toBeVisible();

  // A chip adds its reminder; pressed, a tap takes it away again.
  const dayBefore = menu.getByRole('button', { name: '1 day', exact: true });
  await dayBefore.click();
  await expect(dayBefore).toHaveAttribute('aria-pressed', 'true');
  await expect(set).toHaveText([/1 day before, 9:00/]);
  await dayBefore.click();
  await expect(dayBefore).toHaveAttribute('aria-pressed', 'false');
  await expect(set).toHaveCount(0);

  // Other…: one wheel, which starts on the day itself, not before it.
  await menu.getByTestId('reminder-custom-start').click();
  await expect(menu.getByTestId('reminder-custom-start')).toHaveAttribute('aria-expanded', 'true');
  const other = menu.getByTestId('reminder-other');
  const day = other.getByRole('listbox', { name: 'Day' });
  await expect(day.getByRole('option').first()).toHaveText('On the day');
  await expect(day.getByRole('option', { selected: true })).toHaveText('On the day');
  await other
    .getByRole('listbox', { name: 'Hour' })
    .getByRole('option', { name: '14', exact: true })
    .click();
  await other.getByRole('listbox', { name: 'Minute' }).getByRole('option', { name: '30' }).click();
  // The moment it fires is spelled out, and that's how the list shows it once added.
  const when = other.getByTestId('reminder-other-when');
  await expect(when).toHaveText(/, 14:30$/);
  const moment = (await when.textContent())!;
  await other.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(other).toHaveCount(0);
  await expect(set).toHaveCount(1);
  await expect(set.getByTestId('reminder-when')).toHaveText(moment);
  await expect(set).toContainText('On the day, 14:30');
  // The same one can't be added twice.
  await menu.getByTestId('reminder-custom-start').click();
  await expect(other.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await closeWhenPanel(a);
  await expect(menu.getByTestId('reminder-value')).toContainText('14:30');

  // The deadline's: the same page, for the deadline, opened from its page.
  await menu.getByRole('button', { name: /^Deadline/ }).click();
  await menu.locator('[data-row=deadline-reminder]').click();
  const deadline = menu.filter({ has: a.getByTestId('reminders-deadline') });
  await expect(deadline.getByTestId('reminders-deadline')).toContainText('Deadline');
  await deadline.getByRole('button', { name: '1 day', exact: true }).click();
  await expect(deadline.getByTestId('reminder-set')).toHaveText([/1 day before, 9:00/]);
  await deadline
    .getByTestId('reminder-set')
    .getByRole('button', { name: 'Remove reminder' })
    .click();
  await expect(deadline.getByTestId('reminder-set')).toHaveCount(0);
  await expect(deadline.getByRole('button', { name: '1 day', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await ctx.close();
});

// @feature:reminders.ask-until-done
test('a reminder that keeps asking: off by default, on with how often, there again after a reload (BgjFBfdv)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ locale: 'en-GB' });
  const a = await ctx.newPage();
  await setUp(a, `e2e-ask-until-done-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Take the tablets', start: { date: localDay(3), time: '08:00' } }]),
  );
  const menu = a.getByTestId('due-editor');
  const openReminders = async () => {
    await tasks(a).filter({ hasText: 'Take the tablets' }).getByTestId('task-title').click();
    await a.getByTestId('task-detail').getByRole('button', { name: 'When', exact: true }).click();
    await menu.locator('[data-row=reminder]').click();
  };
  await openReminders();
  const ask = menu.getByTestId('ask-until-done');
  const on = menu.getByRole('switch', { name: "Ask until it's done" });
  // Nothing to repeat without a reminder.
  await expect(menu.getByTestId('reminders-start')).toBeVisible();
  await expect(ask).toHaveCount(0);
  await menu.getByRole('button', { name: '10 min', exact: true }).click();
  await expect(on).not.toBeChecked();
  const often = ask.getByRole('group', { name: 'How often' });
  await expect(often).toHaveCount(0);

  await on.click();
  const every = (name: string) => often.getByRole('button', { name, exact: true });
  await expect(every('10 min')).toHaveAttribute('aria-pressed', 'true');
  await every('30 min').click();
  await expect(every('30 min')).toHaveAttribute('aria-pressed', 'true');
  await expect(every('10 min')).toHaveAttribute('aria-pressed', 'false');
  // It says that it ends.
  await expect(ask).toContainText('6 hours');

  await a.reload();
  await openReminders();
  await expect(on).toBeChecked();
  await expect(every('30 min')).toHaveAttribute('aria-pressed', 'true');
  await on.click();
  await expect(on).not.toBeChecked();
  await expect(often).toHaveCount(0);
  await ctx.close();
});
