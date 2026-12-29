import { expect, type Page } from '@playwright/test';
import { linkCode, updateList } from '@ensydo/kernel';
import {
  addTask,
  deleteFromDetail,
  openHistory,
  reload,
  saved,
  setUp,
  tasks,
  test,
  toast,
  withMotion,
} from './helpers';

// A deleted task's details, opened again by Forward, a reload or its link, looked like any other
// task's (wfgdxuBA): they say it's in the trash, with the trash's Restore.

for (const phone of [false, true]) {
  // @feature:history.trash-note @feature:history.trash @feature:tasks.delete @feature:tasks.checklist
  test(`a deleted task opened again says it's in the trash and can be restored, ${phone ? 'phone' : 'desktop'} (wfgdxuBA)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { ...withMotion, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }
        : withMotion,
    );
    const a = await ctx.newPage();
    await setUp(a, `e2e-trashed-${phone}-${Date.now()}`, (s) =>
      s.tasks(s.inbox, ['Call the vet', 'Water plants']),
    );
    const detail = a.getByTestId('task-detail').filter({ visible: true });
    const banner = a.getByTestId('trash-banner');
    const title = detail.getByLabel('Title', { exact: true });
    const row = tasks(a).filter({ hasText: 'Call the vet' });

    await row.getByTestId('task-title').click();
    await expect(title).toHaveValue('Call the vet');
    await expect(a).toHaveURL(/\/t\//);
    const link = a.url();
    await expect(banner).toHaveCount(0);

    // Its details close without saying so on their way out.
    await a.evaluate(() => {
      const w = window as unknown as { __said: boolean };
      w.__said = false;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid=trash-banner]')) w.__said = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await deleteFromDetail(detail);
    await expect(detail).toHaveCount(0);
    await expect(row).toHaveCount(0);
    expect(await a.evaluate(() => (window as unknown as { __said: boolean }).__said)).toBe(false);
    await saved(a);

    // (A desktop's details have no entry of their own to go forward to.)
    if (phone) await a.goForward();
    else await a.goto(link);
    await expect(title).toHaveValue('Call the vet');
    await expect(banner).toContainText('This task is in the trash');

    await reload(a);
    await expect(title).toHaveValue('Call the vet');
    await expect(banner).toBeVisible();

    // What's typed into its checklist meanwhile stays with it: it was gone without a word.
    await detail.getByTestId('checklist-toggle').click();
    const add = detail.getByTestId('checklist-add');
    await add.fill('Bring the papers');
    await add.press('Enter');
    const line = detail.getByTestId('checklist-item').locator('textarea');
    await expect(line).toHaveValue('Bring the papers');
    await saved(a);
    await reload(a);
    await expect(line).toHaveValue('Bring the papers');

    await banner.getByRole('button', { name: 'Restore' }).click();
    await expect(banner).toHaveCount(0);
    await expect(title).toHaveValue('Call the vet');
    await expect(line).toHaveValue('Bring the papers');
    await saved(a);
    await a.goto('/');
    await expect(row).toHaveCount(1);
    await ctx.close();
  });
}

// @feature:history.trash
test('a task restored while its Delete forever waits for the Undo to go stays', async ({
  page: a,
}) => {
  let link = '';
  await setUp(a, `e2e-restored-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Pack', deletedAt: new Date().toISOString() }]);
    link = `/t/${linkCode(s.inbox.tasks['Pack']!)}`;
  });
  await addTask(a, `Ask about ${new URL(a.url()).origin}${link}`);
  await saved(a);
  await openHistory(a, 'Trash');
  const trashed = a.getByTestId('trashed').filter({ hasText: 'Pack' });
  await trashed.getByRole('button', { name: 'Delete task for good' }).click();
  await expect(trashed).toHaveCount(0);
  const waits = toast(a, 'Task deleted for good');
  await expect(waits).toBeVisible();

  // Its details by a link in the app, where the toast stays
  await a.getByRole('link', { name: 'Inbox', exact: true }).click();
  await a.locator('.task-link').click();
  const banner = a.getByTestId('trash-banner');
  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(banner).toHaveCount(0);
  await expect(waits).toBeVisible();
  await expect(waits).toHaveCount(0, { timeout: 15_000 });
  await saved(a);

  await reload(a);
  await expect(tasks(a).filter({ hasText: 'Pack', hasNotText: 'Ask about' })).toHaveCount(1);
  await openHistory(a, 'Trash');
  await expect(trashed).toHaveCount(0);
});

/**
 * A deleted list Trip with a deleted task Pack; gives back Pack's link over Today or the Inbox, or
 * its own (`link`), which a task in the Inbox has in its title too.
 */
async function packInDeletedTrip(a: Page, name: string, over: 'today' | 'inbox' | 'link') {
  let link = '';
  await setUp(a, `${name}-${Date.now()}`, async (s) => {
    const deletedAt = new Date().toISOString();
    const trip = await s.list('Trip', { tasks: [{ title: 'Pack', deletedAt }] });
    await updateList(s.engine, trip.id, { deletedAt });
    const view = { today: '/today', inbox: `/l/${linkCode(s.inbox.id)}`, link: '' }[over];
    link = `${view}/t/${linkCode(trip.tasks['Pack']!)}`;
    if (over === 'link') {
      const { origin } = new URL(test.info().project.use.baseURL!);
      await s.tasks(s.inbox, [`Ask about ${origin}${link}`]);
    }
  });
  return link;
}

/** After a reload: Pack is in the Inbox once, and Trip still deleted */
async function packInInbox(a: Page) {
  await saved(a);
  await reload(a);
  await a.goto('/');
  await expect(tasks(a).filter({ hasText: 'Pack' })).toHaveCount(1);
  await expect(a.getByRole('link', { name: 'Trip', exact: true })).toHaveCount(0);
}

const restoredToInbox = 'Restored to your Inbox, because its list is deleted';

// (The Trash shows a deleted list, not its tasks: one is restored from its own details.)
// @feature:history.trash-note @feature:history.trash
test('a task restored from a deleted list goes to the Inbox, which is said and shown from another view (Y4PC6e3H)', async ({
  page: a,
}) => {
  await a.goto(await packInDeletedTrip(a, 'e2e-restored-inbox', 'today'));
  const banner = a.getByTestId('trash-banner');
  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(toast(a, restoredToInbox)).toBeVisible();
  await expect(banner).toHaveCount(0);
  await a.getByTestId('undo-show').click();
  await expect(tasks(a).filter({ hasText: 'Pack' })).toHaveCount(1);
  await expect(a.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  await packInInbox(a);
});

// @feature:history.trash-note @feature:history.trash
test('open, a task restored from a deleted list stays open where it is now (Y4PC6e3H)', async ({
  page: a,
}) => {
  await a.goto(await packInDeletedTrip(a, 'e2e-restored-open', 'inbox'));
  const banner = a.getByTestId('trash-banner');
  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(toast(a, restoredToInbox)).toBeVisible();
  await expect(banner).toHaveCount(0);
  const title = a
    .getByTestId('task-detail')
    .filter({ visible: true })
    .getByLabel('Title', { exact: true });
  await expect(title).toHaveValue('Pack');
  // The Inbox is what's behind it: nowhere else to show it.
  await expect(tasks(a).filter({ hasText: 'Pack' })).toHaveCount(1);
  await expect(a.getByTestId('undo-show')).toHaveCount(0);
  await packInInbox(a);
});

// @feature:history.trash-note @feature:history.trash
test('on a phone, a restore to the Inbox is said at once over the open task (Y4PC6e3H)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    ...withMotion,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  await a.goto(await packInDeletedTrip(a, 'e2e-restored-phone', 'inbox'));
  const banner = a.getByTestId('trash-banner');
  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(toast(a, restoredToInbox)).toBeVisible();
  await expect(banner).toHaveCount(0);
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet.getByLabel('Title', { exact: true })).toHaveValue('Pack');
  await packInInbox(a);
  await ctx.close();
});

for (const phone of [false, true]) {
  // The list can't be shown: the task opened, and closed again once the app had synced.
  // @feature:views.url-links @feature:history.trash-note @feature:history.trash
  test(`a link to a task of a deleted list opens it over the Inbox, where it's restored, ${phone ? 'phone' : 'desktop'} (wSQVjkhz)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { ...withMotion, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }
        : withMotion,
    );
    const a = await ctx.newPage();
    const link = await packInDeletedTrip(a, `e2e-deleted-list-link-${phone}`, 'link');
    const banner = a.getByTestId('trash-banner').filter({ visible: true });
    const title = a
      .getByTestId('task-detail')
      .filter({ visible: true })
      .getByLabel('Title', { exact: true });
    const staysOpen = async () => {
      await expect(title).toHaveValue('Pack');
      await expect(banner).toBeVisible();
      // (Up to date with the server is when it closed.)
      await saved(a);
      await a.waitForTimeout(1500);
      await expect(title).toHaveValue('Pack');
      await expect(a).toHaveURL(new RegExp(`${link}$`));
      await expect(toast(a, "isn't shared with you")).toHaveCount(0);
    };

    await a.locator('.task-link').click();
    await staysOpen();
    await a.goto('/today');
    await a.goto(link);
    await staysOpen();
    await reload(a);
    await staysOpen();

    await banner.getByRole('button', { name: 'Restore' }).click();
    await expect(toast(a, restoredToInbox)).toBeVisible();
    await expect(banner).toHaveCount(0);
    await expect(title).toHaveValue('Pack');
    await saved(a);
    await a.goto('/');
    await expect(tasks(a).filter({ hasText: 'Pack', hasNotText: 'Ask about' })).toHaveCount(1);
    await ctx.close();
  });
}
