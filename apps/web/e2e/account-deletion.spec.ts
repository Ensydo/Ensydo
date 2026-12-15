import { expect } from '@playwright/test';
import {
  test,
  account,
  addTask,
  fromMore,
  PASSWORD,
  pulled,
  settingsTab,
  setUp,
  syncNow,
  tasks,
} from './helpers';

// @feature:account.delete
test('deleting an account: shared lists go to a member, comments stay as a former member', async ({
  browser,
}) => {
  test.slow(); // two users and several syncs
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-del-ann-${stamp}`, `e2e-del-bob-${stamp}`];
  // Bob first: on a fresh instance the first person is its admin, and the last admin can't go.
  const ctxB = await browser.newContext();
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  // Ann's list, shared with Bob, who accepted (seed.ts; sharing.spec shares in the app).
  const ctxA = await browser.newContext();
  const ann = await ctxA.newPage();
  await setUp(ann, annName, async (s) => {
    const list = await s.list('Trip', { tasks: ['Tickets'] });
    await s.share(list, bob);
    s.open(list);
  });
  await syncNow(bob);
  await bob.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(bob).filter({ hasText: 'Tickets' })).toBeVisible();

  // Ann comments on its task.
  await tasks(ann).filter({ hasText: 'Tickets' }).getByTestId('task-title').click();
  await fromMore(ann, 'add-comment');
  const field = ann
    .getByTestId('task-detail')
    .getByTestId('comment-bar')
    .getByLabel('Add a comment');
  await field.fill('Bring passports');
  await field.press('Enter');
  await expect(
    ann.getByTestId('task-detail').getByTestId('comments').getByTestId('comment-body'),
  ).toHaveText(['Bring passports']);
  await ann.keyboard.press('Escape');
  await syncNow(ann);
  // Ann's own device knows Bob is in the list (members are fetched after a sync).
  await syncNow(ann);

  // Settings › Login & unlock › Delete account: Trip goes to Bob unless she picks otherwise.
  await account(ann, 'Settings');
  await settingsTab(ann, 'Privacy & security');
  const panel = ann.getByTestId('delete-account');
  await panel.getByTestId('delete-account-start').click();
  const row = panel.getByTestId('delete-account-list');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Trip');
  await expect(row.getByTestId('delete-account-pick')).toHaveText(`Hand over to ${bobName}`);
  await expect(row).toContainText('Stays for its members');
  // A wrong password, or the word not typed: nothing happens.
  await panel.getByLabel('Current password').fill('not my password');
  await panel.getByLabel('Type DELETE to confirm').fill('DELETE');
  await panel.getByTestId('delete-account-confirm').click();
  await expect(panel.getByRole('alert')).toHaveText('The current password is wrong.');
  await panel.getByLabel('Current password').fill(PASSWORD);
  await panel.getByLabel('Type DELETE to confirm').fill('delet');
  await panel.getByTestId('delete-account-confirm').click();
  await expect(panel.getByRole('alert')).toHaveText('Type DELETE to confirm.');
  await panel.getByLabel('Type DELETE to confirm').fill('delete');
  await panel.getByTestId('delete-account-confirm').click();

  // Signed out, told so; signing in again makes a new, empty account.
  await expect(ann.getByTestId('account-deleted')).toHaveText('Your account was deleted.');
  expect((await ann.request.get('/api/me')).status()).toBe(401);

  // Bob owns Trip now. His app made a new key for it (Ann's devices may still know the old one)
  // and cleared the mark; then the server forgot that she was in it (HS7FANsw).
  await syncNow(bob);
  await expect(bob.getByTestId('list').filter({ hasText: 'Trip' })).toBeVisible();
  await expect
    .poll(async () => {
      await syncNow(bob);
      return (await pulled(bob)).spaces.filter((s) => s.rekey).length;
    })
    .toBe(0);
  expect((await pulled(bob)).spaces.filter((s) => s.deleted)).toEqual([]);
  // With its task; Ann's comment is by a former member (nobody here knows her name any more).
  await syncNow(bob);
  await tasks(bob).filter({ hasText: 'Tickets' }).getByTestId('task-title').click();
  const comments = bob.getByTestId('task-detail').getByTestId('comments');
  await expect(comments.getByTestId('comment-body')).toHaveText(['Bring passports']);
  await expect(comments.getByTestId('comment-author')).toHaveText(['Former member']);
  await bob.keyboard.press('Escape');
  // And it still works: a new task syncs.
  await addTask(bob, 'Hotel');
  await syncNow(bob);
  await expect(tasks(bob).filter({ hasText: 'Hotel' })).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});
