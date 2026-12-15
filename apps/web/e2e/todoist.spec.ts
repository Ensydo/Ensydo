import { expect } from '@playwright/test';
import {
  test,
  account,
  addTask,
  inNewList,
  localDay,
  pickDay,
  newList,
  setUp,
  settingsTab,
  tasks,
  toast,
} from './helpers';

// @feature:reminders.default @feature:tasks.duplicate @feature:tasks.reschedule @feature:tasks.templates
test('default reminder, duplicates, Reschedule and templates', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-todoist-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  const heading = a.getByRole('heading', { level: 1 });

  // A default reminder: a task given a time gets it. Nobody picked one yet: at due time.
  await account(a, 'Settings');
  await settingsTab(a, 'Notifications');
  await expect(a.getByTestId('default-reminder')).toHaveText("When it's due");
  await a.getByTestId('default-reminder').click();
  await a.getByRole('option', { name: '30 minutes before' }).click();
  await expect(a.getByTestId('default-reminder')).toHaveText('30 minutes before');
  await a.keyboard.press('Escape');
  await addTask(a, 'Call mom tomorrow 9am');
  const call = tasks(a).filter({ hasText: 'Call mom' });
  await call.getByTestId('task-title').click();
  await expect(detail.getByLabel('Reminders')).toBeVisible();
  await a.keyboard.press('Escape');

  // None, picked, is kept: the next task with a time gets no reminder (93x0Zqy4).
  await account(a, 'Settings');
  await settingsTab(a, 'Notifications');
  await a.getByTestId('default-reminder').click();
  await a.getByRole('option', { name: 'None' }).click();
  await expect(a.getByTestId('default-reminder')).toHaveText('None');
  await a.keyboard.press('Escape');
  await addTask(a, 'Water plants tomorrow 8am');
  await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').click();
  await expect(detail.getByRole('button', { name: 'When', exact: true })).toContainText('8:00');
  await expect(detail.getByLabel('Reminders')).toHaveCount(0);
  await a.keyboard.press('Escape');
  // Reloaded, it's still None (the record holds the pick, not the default).
  await a.reload();
  await account(a, 'Settings');
  await settingsTab(a, 'Notifications');
  await expect(a.getByTestId('default-reminder')).toHaveText('None');
  await a.keyboard.press('Escape');

  // Duplicate: a second one right below, gone again with Undo.
  await call.click({ button: 'right' });
  await a.getByTestId('task-menu').getByTestId('duplicate').click();
  await expect(call).toHaveCount(2);
  await toast(a, 'Task duplicated').getByRole('button', { name: 'Undo' }).click();
  await expect(call).toHaveCount(1);

  // Reschedule: a task started two days ago is overdue in Today; moved to tomorrow, it's gone.
  await addTask(a, 'Old thing');
  const old = tasks(a).filter({ hasText: 'Old thing' });
  await old.getByTestId('task-title').click();
  const menu = a.getByTestId('due-editor');
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await pickDay(menu, localDay(-2));
  await menu.getByRole('button', { name: 'Done', exact: true }).click();
  await a.keyboard.press('Escape');
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(heading).toHaveText('Today');
  // Reschedule sits on the Overdue group's heading (pdl9ab1F), no line of its own.
  const overdue = a.getByTestId('group').filter({ hasText: 'Overdue' });
  await overdue.getByTestId('reschedule').click();
  await a.getByTestId('reschedule-tomorrow').click();
  await expect(toast(a, '1 task moved to Tomorrow')).toBeVisible();
  await expect(old).toHaveCount(0);
  await expect(overdue).toHaveCount(0);
  await expect(a.getByTestId('reschedule')).toHaveCount(0);

  // A template from a list, and a list from the template, with its sections and tasks.
  await inNewList(a, 'Trip');
  await addTask(a, 'Pack bags');
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByTestId('list-copies').click();
  await a.getByTestId('list-save-template').click();
  await expect(toast(a, 'Saved Trip as a template')).toBeVisible();
  await newList(a);
  const editor = a.getByTestId('list-editor');
  await editor.getByTestId('list-template').click();
  await a.getByRole('option', { name: 'Trip' }).click();
  await editor.getByLabel('Name', { exact: true }).fill('Rome');
  await editor.getByLabel('Name', { exact: true }).press('Enter');
  await expect(heading).toHaveText('Rome');
  await expect(tasks(a).filter({ hasText: 'Pack bags' })).toHaveCount(1);
  await account(a, 'Settings');
  await settingsTab(a, 'Templates');
  await expect(a.getByTestId('template-name')).toHaveText(['Trip']);
  await a.keyboard.press('Escape');

  // Duplicate a list: right below it, with its open tasks; the Undo says what stays behind.
  await addTask(a, 'Book hotel');
  await tasks(a).filter({ hasText: 'Book hotel' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Book hotel' })).toHaveCount(0);
  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByTestId('list-copies').click();
  await a.getByTestId('list-duplicate').click();
  await expect(heading).toHaveText('Rome (copy)');
  await expect(toast(a, 'Copied 1 open task')).toBeVisible();
  await expect(a.getByTestId('undo-detail')).toHaveText('Done tasks stay in the original.');
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/desktop.png` });
  await expect(tasks(a).filter({ hasText: 'Pack bags' })).toHaveCount(1);
  await expect(tasks(a).filter({ hasText: 'Book hotel' })).toHaveCount(0);
  await expect(a.getByTestId('list')).toHaveText([
    /Inbox/,
    /Trip/,
    /Rome(?! \(copy)/,
    /Rome \(copy\)/,
  ]);
  await ctx.close();
});
