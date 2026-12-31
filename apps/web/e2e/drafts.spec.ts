import { expect, type Browser, type Page } from '@playwright/test';
import {
  test,
  setUp,
  anotherDevice,
  tasks,
  syncNow,
  saved,
  openHistory,
  deleteFromDetail,
  headerAdd,
  account,
  loginScreen,
  toast,
} from './helpers';

// History › Drafts (W1W0v2AG): a device that wrote in a task offline while another device deleted
// it for good keeps what it wrote (the sync engine's kept records); the Drafts tab shows it, and
// Restore makes it a task again, Let go throws it away.

const describe = async (page: Page, title: string, body: string) => {
  await tasks(page).filter({ hasText: title }).getByTestId('task-title').click();
  const description = page.getByTestId('task-detail').getByLabel('Description');
  await description.fill(body);
  await description.blur();
  await page.keyboard.press('Escape');
  await saved(page);
};

/** B made a routine in a list offline while A deleted that list for good; both synced since. */
async function routineOfADeletedList(browser: Browser, user: string) {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user, async (s) => s.open(await s.list('Party')));

  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await anotherDevice(b, user);
  await b.getByTestId('list').filter({ hasText: 'Party' }).click();
  await ctxB.setOffline(true);
  await headerAdd(b, 'habit');
  const editor = b.getByTestId('habit-editor');
  await expect(editor.getByTestId('habit-row-list')).toContainText('Party');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(b.getByTestId('list-habit').filter({ hasText: 'Stretch' })).toBeVisible();
  await saved(b);

  await a.getByRole('button', { name: 'List menu' }).last().click();
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await openHistory(a, 'Trash');
  await a.getByRole('button', { name: 'Delete list for good' }).click();
  await expect(toast(a, 'List deleted for good')).toBeHidden({ timeout: 10_000 });
  await saved(a);
  await syncNow(a);

  await ctxB.setOffline(false);
  await syncNow(b);
  await expect(b.getByTestId('list').filter({ hasText: 'Party' })).toHaveCount(0);
  return { a, b };
}

// @feature:history.drafts @feature:tasks.unsaved-drafts
test('changes to a task deleted for good on another device meanwhile show in Drafts: Restore, Let go (W1W0v2AG)', async ({
  browser,
}) => {
  const user = `e2e-drafts-${Date.now()}`;
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user, async (s) => {
    const home = await s.list('Home', {
      tasks: [
        { title: 'Plan trip', body: 'Flights' },
        { title: 'Old idea', body: 'Maybe' },
      ],
    });
    s.open(home);
  });
  await expect(tasks(a)).toHaveCount(2);

  // The other device; service workers blocked, as Playwright's offline mode doesn't apply to
  // requests that pass through one.
  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await anotherDevice(b, user);
  await b.getByTestId('list').filter({ hasText: 'Home' }).click();
  await expect(tasks(b)).toHaveCount(2);
  // Nothing kept: no Drafts tab.
  await openHistory(b, 'Completed');
  await expect(b.getByTestId('history-tab-drafts')).toHaveCount(0);
  await b.getByTestId('tool-tasks').click();

  // B, offline (in the train): writes in both.
  await ctxB.setOffline(true);
  await describe(b, 'Plan trip', 'Flights\nNotes from the train');
  await describe(b, 'Old idea', 'Maybe\nOr not');

  // A, meanwhile: deletes both, then empties the trash.
  for (const title of ['Plan trip', 'Old idea']) {
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await deleteFromDetail(a.getByTestId('task-detail'));
    await expect(tasks(a).filter({ hasText: title })).toHaveCount(0);
  }
  await openHistory(a, 'Trash');
  await a.getByRole('button', { name: 'Empty trash' }).click();
  await expect(toast(a, 'Trash emptied')).toBeHidden({ timeout: 10_000 });
  await saved(a);
  await syncNow(a);

  // B back online: the tasks are gone, what it wrote is in Drafts.
  await ctxB.setOffline(false);
  await syncNow(b);
  await expect(tasks(b)).toHaveCount(0);
  await openHistory(b, 'Completed');
  await b.getByTestId('history-tab-drafts').click();
  const rows = b.getByTestId('draft');
  await expect(rows.getByTestId('draft-title')).toHaveText(['Old idea', 'Plan trip']);
  const trip = rows.filter({ hasText: 'Plan trip' });
  await expect(trip.getByTestId('draft-where')).toHaveText(
    'In Home · Deleted for good on another device',
  );
  await expect(trip.getByTestId('draft-changes')).toHaveText('Description: + Notes from the train');
  await expect(trip).toContainText('Your changes from');

  // Restore: a task again, in Home, with what B wrote; on A too.
  await trip.getByTestId('draft-restore').click();
  await expect(rows.getByTestId('draft-title')).toHaveText(['Old idea']);
  // Let go: gone for good.
  await rows.getByTestId('draft-let-go').click();
  await expect(rows).toHaveCount(0);
  await expect(b.getByText('No drafts', { exact: true })).toBeVisible();
  await saved(b);
  // Once there's none, the tab goes too (it's there while shown).
  await b.getByTestId('history-tab-completed').click();
  await expect(b.getByTestId('history-tab-drafts')).toHaveCount(0);

  await syncNow(b);
  await syncNow(a);
  for (const page of [a, b]) {
    await page.getByTestId('tool-tasks').click();
    await page.getByTestId('list').filter({ hasText: 'Home' }).click();
    await expect(tasks(page)).toHaveText([/Plan trip/]);
    await tasks(page).filter({ hasText: 'Plan trip' }).getByTestId('task-title').click();
    const description = page.getByTestId('task-detail').getByLabel('Description');
    await expect(description).toContainText('Flights');
    await expect(description).toContainText('Notes from the train');
    await page.keyboard.press('Escape');
  }
  // Kept on B only: reloaded, nothing comes back.
  await b.reload();
  await expect(b.getByTestId('sidebar-account')).toBeVisible();
  await openHistory(b, 'Completed');
  await expect(b.getByTestId('history-tab-drafts')).toHaveCount(0);
});

// @feature:history.drafts
test('a draft kept says so at once: Show opens it in History › Drafts (W1W0v2AG)', async ({
  browser,
}) => {
  const user = `e2e-drafts-told-${Date.now()}`;
  const a = await (await browser.newContext()).newPage();
  await setUp(a, user, async (s) => {
    const home = await s.list('Home', { tasks: [{ title: 'Plan trip', body: 'Flights' }] });
    s.open(home);
  });
  await expect(tasks(a)).toHaveCount(1);

  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const b = await ctxB.newPage();
  await anotherDevice(b, user);
  await b.getByTestId('list').filter({ hasText: 'Home' }).click();
  await expect(tasks(b)).toHaveCount(1);

  // B edits it offline while A deletes it for good.
  await ctxB.setOffline(true);
  await describe(b, 'Plan trip', 'Flights\nNotes from the train');
  await tasks(a).filter({ hasText: 'Plan trip' }).getByTestId('task-title').click();
  await deleteFromDetail(a.getByTestId('task-detail'));
  await openHistory(a, 'Trash');
  await a.getByRole('button', { name: 'Empty trash' }).click();
  await expect(toast(a, 'Trash emptied')).toBeHidden({ timeout: 10_000 });
  await saved(a);
  await syncNow(a);

  // B back online, in its list: told right away, with Show.
  await ctxB.setOffline(false);
  await syncNow(b);
  await expect(tasks(b)).toHaveCount(0);
  const told = toast(b, 'Your changes to "Plan trip" were kept: it was deleted on another device');
  await expect(told).toBeVisible();
  await told.getByTestId('feedback-action').filter({ hasText: 'Show' }).click();

  // Show: History › Drafts, at that draft, lit up.
  await expect(b.getByTestId('history-tab-drafts')).toHaveAttribute('data-state', 'active');
  const draft = b.getByTestId('draft').filter({ hasText: 'Plan trip' });
  await expect(draft).toBeInViewport();
  await expect(draft.getByTestId('row-flash')).toHaveCount(1);
  await expect(told).toHaveCount(0);

  // Told once: a reload doesn't tell it again.
  await b.reload();
  await expect(b.getByTestId('drafts-view')).toBeVisible();
  await expect(b.getByTestId('draft')).toHaveCount(1);
  await b.waitForTimeout(2000);
  await expect(toast(b, 'were kept')).toHaveCount(0);
});

// @feature:history.drafts
test('logging out asks about a routine kept from a list deleted for good, and goes on when confirmed', async ({
  browser,
}) => {
  const { b } = await routineOfADeletedList(browser, `e2e-drafts-logout-${Date.now()}`);
  const ask = b.getByRole('alertdialog');
  await account(b, 'Log out');
  await expect(ask).toContainText("1 change hasn't been synced yet");
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);

  await account(b, 'Log out');
  await ask.getByRole('button', { name: 'Log out' }).click();
  await expect(loginScreen(b)).toBeVisible();
});

// @feature:history.drafts @feature:tasks.unsaved-drafts
test('a routine made in a list that another device deleted for good is in Drafts, and Restore makes it one of Only me', async ({
  browser,
}) => {
  const { a, b } = await routineOfADeletedList(browser, `e2e-drafts-routine-${Date.now()}`);
  await expect(
    toast(b, 'Your changes to "Stretch" were kept: you no longer have its list'),
  ).toBeVisible();
  await openHistory(b, 'Completed');
  await b.getByTestId('history-tab-drafts').click();
  const draft = b.getByTestId('draft');
  await expect(draft.getByTestId('draft-title')).toHaveText(['Stretch']);
  await expect(draft.getByTestId('draft-where')).toHaveText('You no longer have this list');

  // Restore: a routine again, there on A too.
  await draft.getByTestId('draft-restore').click();
  await expect(draft).toHaveCount(0);
  await saved(b);
  await syncNow(b);
  await syncNow(a);
  for (const page of [a, b]) {
    await page.getByTestId('tool-habits').click();
    const routine = page.getByRole('main').getByRole('button', { name: 'Stretch', exact: true });
    await expect(routine).toHaveCount(1);
  }
});
