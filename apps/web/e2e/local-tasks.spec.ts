import { expect, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  account,
  addTask,
  downloadText,
  anotherDevice,
  inNewList,
  settingsTab,
  setUp,
  tasks,
  test,
  signedInOnly,
  PASSWORD,
} from './helpers';

/**
 * Logging in to an account that has data of its own while local mode's tasks are on the device
 * (VF8OYsDA): always asked, never decided silently. Add moves them in
 * (re-encrypted under the account's key, the Inbox's tasks into its Inbox, lists next to its own,
 * nothing of its own changed); Keep goes back to the local profile, untouched; Delete asks again
 * and offers a backup first. Nothing local goes before the server has all of it.
 */

const notes = Buffer.from('Bulbs in October.\n'.repeat(2000));

/** The names of the page's IndexedDB databases */
const databases = (a: Page) =>
  a.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));

/**
 * The account `user` on its own device: its Inbox with a task and a list Work with one. Returns
 * nothing: `elsewhere` looks at it again later.
 */
async function accountWithTasks(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  const b = await ctx.newPage();
  await setUp(b, user, async (s) => {
    await s.tasks(s.inbox, ['Renew the passport']);
    await s.list('Work', { tasks: ['Send the invoice'] });
  });
  await expect(tasks(b).filter({ hasText: 'Renew the passport' })).toBeVisible();
  await ctx.close();
}

/**
 * Local mode on `a`: a task in its Inbox, and a list Garden with a task that has an attachment.
 * Returns the local profile's ID.
 */
async function localTasks(a: Page): Promise<string> {
  await a.goto('/');
  await a.getByRole('button', { name: 'Get started' }).click();
  await expect(a.getByTestId('list')).toHaveText([/Inbox/]);
  await addTask(a, 'Water the ferns');
  await inNewList(a, 'Garden');
  await addTask(a, 'Plant the tulips');
  await tasks(a).filter({ hasText: 'Plant the tulips' }).getByTestId('task-title').click();
  await a
    .getByTestId('task-detail')
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'bulbs.txt', mimeType: 'text/plain', buffer: notes }]);
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveCount(1);
  await a.keyboard.press('Escape');
  return a.evaluate(() => (JSON.parse(localStorage.getItem('ensydo:me')!) as { id: string }).id);
}

/** Start syncing from local mode, then logging in to `user`'s account (it has keys: the unlock) */
async function startSyncingInto(a: Page, user: string) {
  await a.getByTestId('sidebar-account').click();
  // The sync flow's step 1 (r4bGwr0l) at once, then the login.
  await a.getByTestId('menu-start-syncing').click();
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  await loginAndUnlock(a, user);
}

async function loginAndUnlock(a: Page, user: string) {
  await signedInOnly(a, user);
  await a.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await a.getByRole('button', { name: 'Unlock', exact: true }).click();
}

/** The account's unlock is bound to this device: its database has the session key's device copy */
const deviceBound = (a: Page, userId: string) =>
  a.evaluate(async (name) => {
    // (Opening one that isn't there would make it, empty, under the app.)
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return false;
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    try {
      if (!db.objectStoreNames.contains('meta')) return false;
      const row = db.transaction('meta').objectStore('meta').get('sessionKeyCopy');
      await new Promise((done) => (row.onsuccess = done));
      return !!(row.result as { value?: string } | undefined)?.value;
    } finally {
      db.close();
    }
  }, `ensydo-${userId}`);

/** The question, with what this device holds */
async function asked(a: Page) {
  const screen = a.getByTestId('local-tasks');
  await expect(
    screen.getByRole('heading', { name: 'This device already has tasks' }),
  ).toBeVisible();
  await expect(screen).toContainText(
    /2 tasks and 1 list \(Garden\) were made here before you logged in to \S+/,
  );
  await expect(a.getByTestId('local-tasks-ticks').getByRole('listitem')).toHaveText([
    'Inbox tasks go into your Inbox',
    'Lists come over as they are, next to yours',
    'Nothing in your account is changed or replaced',
  ]);
  // Nothing was decided meanwhile: the app isn't open behind it.
  await expect(a.getByTestId('sidebar-account')).toHaveCount(0);
  return screen;
}

/** The sidebar's Inbox */
const inboxLink = (page: Page) => page.getByRole('link', { name: 'Inbox', exact: true });

/**
 * In the app: one Inbox with the account's task and the local one, Garden next to Work, in one
 * "Personal" area (the local profile's joined the account's)
 */
async function allIn(page: Page) {
  const lists = page.getByTestId('list');
  await expect(lists.filter({ hasText: 'Work' })).toHaveCount(1);
  await expect(lists.filter({ hasText: 'Garden' })).toHaveCount(1);
  await expect(inboxLink(page)).toHaveCount(1);
  expect(await page.getByRole('link', { name: 'Personal', exact: true }).count()).toBeLessThan(2);
  await inboxLink(page).click();
  await expect(tasks(page).filter({ hasText: 'Renew the passport' })).toBeVisible();
  await expect(tasks(page).filter({ hasText: 'Water the ferns' })).toBeVisible();
  await lists.filter({ hasText: 'Work' }).click();
  await expect(tasks(page).filter({ hasText: 'Send the invoice' })).toBeVisible();
  await lists.filter({ hasText: 'Garden' }).click();
  await expect(tasks(page).filter({ hasText: 'Plant the tulips' })).toBeVisible();
}

/** Another device of the account: everything added is there, the attachment too */
async function addedElsewhere(browser: Browser, user: string) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const c = await ctx.newPage();
  await anotherDevice(c, user);
  await allIn(c);
  await tasks(c).filter({ hasText: 'Plant the tulips' }).getByTestId('task-title').click();
  const file = await downloadText(c, c.getByTestId('task-detail'), 'bulbs.txt');
  expect((await readFile((await file.path())!)).equals(notes)).toBe(true);
  await ctx.close();
}

/** Another device of the account: only the account's own lists and tasks */
async function unchangedElsewhere(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  const c = await ctx.newPage();
  await anotherDevice(c, user);
  const lists = c.getByTestId('list');
  await expect(lists.filter({ hasText: 'Work' })).toHaveCount(1);
  await expect(lists.filter({ hasText: 'Garden' })).toHaveCount(0);
  await inboxLink(c).click();
  await expect(tasks(c).filter({ hasText: 'Renew the passport' })).toBeVisible();
  await expect(tasks(c).filter({ hasText: 'Water the ferns' })).toHaveCount(0);
  await ctx.close();
}

// @feature:sync.local-tasks-choice
test('sync flow: start syncing into an account with tasks of its own asks, and Add brings everything in (VF8OYsDA)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-local-add-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  await startSyncingInto(a, user);
  const screen = await asked(a);
  // Still there while asked: the local profile and the move's backup.
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));

  await screen.getByTestId('local-tasks-add').click();
  await expect(a.getByTestId('undo-dock')).toContainText(
    'Added to your account: 2 tasks and 1 list',
  );
  await allIn(a);
  // Gone from this device once the server has all of it, the attachment too.
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  expect(await databases(a)).not.toContain('pending-move');
  // Not asked again.
  await a.reload();
  await expect(tasks(a).first()).toBeVisible();
  await expect(a.getByTestId('local-tasks')).toHaveCount(0);
  await addedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: Keep using this device only goes back to the local tasks, the account as it was (VF8OYsDA)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-local-keep-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  await startSyncingInto(a, user);
  const screen = await asked(a);
  // The recovery key was never shown: a backup couldn't be opened, so Delete offers none (v0IRoEra).
  await screen.getByTestId('local-tasks-delete').click();
  const dialog = a.getByTestId('local-tasks-delete-dialog');
  await expect(dialog.getByTestId('local-tasks-delete-confirm')).toBeDisabled();
  await expect(dialog.getByTestId('local-tasks-backup')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(screen.getByTestId('local-tasks-keep')).toHaveText('Keep using this device only');
  await screen.getByTestId('local-tasks-keep').click();

  // Local mode again, as it was: its lists and tasks, none of the account's.
  await expect(a.getByTestId('sidebar-account')).toBeVisible();
  await a.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await expect(tasks(a).filter({ hasText: 'Plant the tulips' })).toBeVisible();
  await expect(a.getByTestId('list').filter({ hasText: 'Work' })).toHaveCount(0);
  expect(await a.evaluate(() => JSON.parse(localStorage.getItem('ensydo:me')!).id)).toBe(localId);
  expect(await databases(a)).not.toContain('pending-move');
  await a.reload();
  await expect(a.getByTestId('list').filter({ hasText: 'Garden' })).toBeVisible();
  await unchangedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: Delete asks again, offers the backup first and waits for the word typed; the account stays as it was (VF8OYsDA, v0IRoEra)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-local-delete-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  // Backups on: the recovery key was shown, so a backup of these tasks opens for the user.
  await account(a, 'Settings');
  await settingsTab(a, 'Backup & export');
  await a.getByTestId('backup-download').click();
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await Promise.all([
    a.waitForEvent('download'),
    a.getByRole('button', { name: "I've saved it" }).click(),
  ]);
  await expect(a.getByTestId('backup-done')).toBeVisible();
  await a.keyboard.press('Escape');
  await startSyncingInto(a, user);
  const screen = await asked(a);

  await screen.getByTestId('local-tasks-delete').click();
  const dialog = a.getByTestId('local-tasks-delete-dialog');
  await expect(dialog.getByRole('heading', { name: 'Delete the tasks made here?' })).toBeVisible();
  // The backup first: the dialog stays open for Delete after it.
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    dialog.getByTestId('local-tasks-backup').click(),
  ]);
  expect((await readFile((await download.path())!)).length).toBeGreaterThan(notes.length);
  // Cancel deletes nothing.
  await dialog.getByLabel('Type DELETE to confirm').fill('Del');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));
  // Delete waits for the word typed, any case (v0IRoEra); reopened, the field is empty again.
  await screen.getByTestId('local-tasks-delete').click();
  const confirm = dialog.getByTestId('local-tasks-delete-confirm');
  const word = dialog.getByLabel('Type DELETE to confirm');
  await expect(word).toHaveValue('');
  await expect(confirm).toBeDisabled();
  await word.fill('Delet');
  await expect(confirm).toBeDisabled();
  await word.fill('Delete');
  await confirm.click();

  // In the account, as it was; the local tasks are gone from this device.
  await expect(a.getByTestId('list').filter({ hasText: 'Work' })).toBeVisible();
  await expect(a.getByTestId('list').filter({ hasText: 'Garden' })).toHaveCount(0);
  expect(await databases(a)).not.toContain(`ensydo-${localId}`);
  expect(await databases(a)).not.toContain('pending-move');
  await a.reload();
  await expect(a.getByTestId('list').filter({ hasText: 'Work' })).toBeVisible();
  await expect(a.getByTestId('local-tasks')).toHaveCount(0);
  await unchangedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: logged out of local mode, then logged in to an account: asked too, and Add brings them in (VF8OYsDA)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-local-left-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  // Log out of local mode keeps the profile (Continue), then a login on the start screen.
  await a.getByTestId('sidebar-account').click();
  await a.getByRole('menu').getByTestId('logout').click();
  await expect(a.getByTestId('start-go')).toHaveText('Continue');
  await loginAndUnlock(a, user);
  const screen = await asked(a);
  await screen.getByTestId('local-tasks-add').click();
  await expect(a.getByTestId('undo-dock')).toContainText(
    'Added to your account: 2 tasks and 1 list',
  );
  await allIn(a);
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  // The start screen has no local profile to continue any more.
  expect(await a.evaluate(() => localStorage.getItem('ensydo:local-left'))).toBeNull();
  await addedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: Add while the server is out of reach keeps the local tasks until they are in (VF8OYsDA)', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const user = `e2e-local-offline-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  await startSyncingInto(a, user);
  const screen = await asked(a);
  // The connection goes: nothing reaches the server.
  await a.route('**/api/sync/push', (route) => route.abort());
  await a.route('**/api/spaces/*/files/*', (route) => route.abort());
  // And slow: the first pull comes back once the local tasks are in, so the push right after it
  // has them and fails. All of the account is here then: the view shows it, not the first sync's
  // "can't reach" (it did, under load: fyo3RSDk).
  await a.route(
    '**/api/sync/pull',
    async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    },
    { times: 1 },
  );
  await screen.getByTestId('local-tasks-add').click();
  await allIn(a);
  // Not on the server yet: the local profile and the move's backup stay, also over a reload.
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));
  await a.reload();
  await expect(a.getByTestId('list').filter({ hasText: 'Garden' })).toBeVisible();
  await expect(a.getByTestId('local-tasks')).toHaveCount(0);
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));

  // Back online: the next start sends everything, then they go.
  await a.unrouteAll();
  await a.reload();
  await expect(a.getByTestId('list').filter({ hasText: 'Garden' })).toBeVisible();
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  expect(await databases(a)).not.toContain('pending-move');
  await addedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: an Add cut short goes on by itself at the next start, without asking again (VF8OYsDA)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-local-cut-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  await startSyncingInto(a, user);
  await asked(a);
  const me = (await (await a.request.get('/api/me')).json()) as { id: string };
  // The unlock is bound to this device first (bindDevice: its last write is the device copy of
  // the session key): a reload while that's on its way asks for the password again, and the
  // Add waits behind it (Dh2FREXb).
  await expect.poll(() => deviceBound(a, me.id), { timeout: 15_000 }).toBe(true);
  // Add was chosen and the page went before it was done (LocalMode marks the move first).
  await a.evaluate((id) => {
    const move = JSON.parse(localStorage.getItem('ensydo:move')!) as Record<string, unknown>;
    localStorage.setItem('ensydo:move', JSON.stringify({ ...move, adding: id }));
  }, me.id);
  await a.reload();
  // The reload cut the account's first pull short: the Add going on waits for a whole pull and
  // then its own push before it says so, which took more than 5 s under load ("Still getting
  // your tasks" on the screen, Dh2FREXb).
  await expect(a.getByTestId('undo-dock')).toContainText(
    'Added to your account: 2 tasks and 1 list',
    { timeout: 30_000 },
  );
  await allIn(a);
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  await addedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: logged out before the added tasks were sent, the next login goes on with the Add (xDzlhfj8)', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const user = `e2e-local-unsent-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  await startSyncingInto(a, user);
  await asked(a);
  // The account's own data comes, but nothing gets to the server.
  let refused = 0;
  await a.route('**/api/sync/push', (route) => (refused++, route.abort()));
  await a.getByTestId('local-tasks-add').click();
  await expect(a.getByTestId('undo-dock')).toContainText('Added to your account');
  await expect.poll(() => refused).toBeGreaterThan(0);
  await account(a, 'Log out');
  // (The page starts over a moment after the app is gone from it.)
  const startsOver = a.waitForEvent('load');
  await a.getByRole('alertdialog').getByRole('button', { name: 'Log out' }).click();
  await startsOver;
  await expect(a.getByTestId('sidebar-account')).toHaveCount(0);
  await a.unrouteAll();
  // (The account's data on this device is gone, the local profile isn't.)
  expect(await databases(a)).toContain(`ensydo-${localId}`);
  await loginAndUnlock(a, user);
  await expect(a.getByTestId('undo-dock')).toContainText('Added to your account', {
    timeout: 30_000,
  });
  await allIn(a);
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  await addedElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.local-tasks-choice
test('sync flow: added again after an Add cut short and a log-out, every list is there once (NTAfPqfC)', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const user = `e2e-local-twice-${Date.now()}`;
  await accountWithTasks(browser, user);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localTasks(a);
  await startSyncingInto(a, user);
  await asked(a);
  const me = (await (await a.request.get('/api/me')).json()) as { id: string };
  await expect.poll(() => deviceBound(a, me.id), { timeout: 15_000 }).toBe(true);
  // The records get to the server, the attachment's upload hangs: the Add isn't over.
  let uploads = 0;
  await a.route('**/api/spaces/*/files/*', () => void uploads++);
  await a.getByTestId('local-tasks-add').click();
  await expect.poll(() => uploads, { timeout: 30_000 }).toBeGreaterThan(0);
  // Closed there: the next start goes on with it behind the app, and the user logs out meanwhile.
  await a.reload();
  await expect(a.getByTestId('list').filter({ hasText: 'Garden' })).toBeVisible();
  // (The page starts over once the account is gone from it: two waits, each its own time.)
  const startsOver = a.waitForEvent('load');
  await account(a, 'Log out');
  await startsOver;
  // Back to the tasks on this device only, then into the same account again. (The form opens as
  // the login and becomes this one once the server says it takes new accounts: the button moves
  // down then, and a click in that moment hit Continue.)
  await expect(a.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await a.getByTestId('move-cancel').click();
  await expect(a.getByTestId('list').filter({ hasText: 'Garden' })).toBeVisible();
  await a.unrouteAll();
  await startSyncingInto(a, user);
  await asked(a);
  await a.getByTestId('local-tasks-add').click();
  await expect(a.getByTestId('undo-dock')).toContainText('Added to your account');
  await allIn(a);
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  await addedElsewhere(browser, user);
  await ctx.close();
});
