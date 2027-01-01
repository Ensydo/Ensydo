import { expect, type Browser, type Page, type Request } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  fromBase64,
  keyBlob,
  unwrapWithRecoveryKey,
  WrongRecoveryKeyError,
  wrapMasterKey,
  type KeyBlob,
  type RecoverySlot,
} from '@ensydo/kernel';
import {
  loginScreen,
  test,
  account,
  addTask,
  downloadText,
  haveAccount,
  inNewList,
  login,
  ownAddress,
  PASSPHRASE,
  reload,
  saved,
  settingsTab,
  syncNow,
  tasks,
  signUpWithCode,
  signedInOnly,
  PASSWORD,
  appOpened,
} from './helpers';

const notes = Buffer.from('Sharpen first.\n'.repeat(2000));

/** Get started on the start screen: straight into the app */
async function getStarted(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
}

// @feature:onboarding.local-mode @feature:tasks.add
test('local mode: the first frame has the Inbox, shown on a slow disk too (AGvzrtMO)', async ({
  page,
}) => {
  // A slow disk: every write to the local database is said to be done 200 ms later.
  await page.addInitScript(() => {
    const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete')!;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...done,
      set(this: IDBTransaction, then: ((e: Event) => void) | null) {
        const late = then && ((e: Event) => void setTimeout(() => then.call(this, e), 200));
        done.set!.call(this, this.mode === 'readwrite' ? late : then);
      },
    });
  });
  await page.goto('/');
  await expect(page.getByTestId('start-go')).toBeVisible();
  // The lists in the sidebar as it first shows
  await page.evaluate(() => {
    const look = () => {
      const sidebar = document.querySelector('[aria-label="Sidebar"]');
      if (!sidebar) return requestAnimationFrame(look);
      document.documentElement.dataset.first =
        sidebar.querySelector('[data-testid="list"]')?.textContent.trim() ?? 'no list';
    };
    look();
  });
  await page.getByTestId('start-go').click();
  await expect(page.locator('html')).toHaveAttribute('data-first', /^Inbox/);
  await addTask(page, 'Written at once');
  await expect(tasks(page)).toHaveText([/Written at once/]);
});

// @feature:onboarding.local-mode @feature:settings.local-delete @feature:onboarding.start-choice
test('local mode: get started without an account, no lock, delete', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.getByTestId('start-screen')).toBeVisible();
  // The tab says "Ensydo", plus the built-in view shown (Akd5Hdly).
  await expect(page).toHaveTitle('Ensydo');

  // From here on, nothing goes to the server.
  const asked: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) asked.push(r.url());
  });
  // No passphrase and no recovery key to note down at the first start: straight into the app,
  // with an Inbox.
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  await expect(page).toHaveTitle('Ensydo - Inbox');
  await addTask(page, 'Only here');
  await expect(page.getByTestId('sync-status')).toHaveCount(0);

  // The next start opens without asking; there's no lock anywhere. (Once the task is stored.)
  await reload(page);
  await expect(tasks(page).filter({ hasText: 'Only here' })).toBeVisible();
  await page.getByRole('button', { name: 'Account' }).first().click();
  // Log out is there (it keeps the data: signin.spec), Lock isn't.
  await expect(page.getByRole('menuitem', { name: 'Log out' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Lock' })).toHaveCount(0);
  await page.getByTestId('open-settings').click();
  // (Settings is there before its tabs are counted: it comes on its own, lib/lazy.svelte.ts.)
  await expect(page.getByRole('tab', { name: /Appearance/ })).toBeVisible();
  await expect(page).toHaveTitle('Ensydo - Settings');
  await expect(page.getByRole('tab', { name: /Lock|Login/ })).toHaveCount(0);
  // No diagnostics switch (an account setting): Privacy says nothing is sent (y5xNKF5E).
  await settingsTab(page, 'Privacy');
  await expect(page.getByTestId('local-diagnostics')).toHaveText(
    'Diagnostics: off. If something goes wrong, Ensydo asks before sending a report.',
  );
  await expect(page.getByRole('switch', { name: 'Send diagnostics' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveTitle('Ensydo - Inbox');
  expect(asked).toEqual([]);

  // Deleting isn't one tap from the avatar (cDIsqml6): it's in Settings › Backup & export, asks first,
  // then everything here is gone and the start screen is back.
  await page.getByRole('button', { name: 'Account' }).first().click();
  await expect(page.getByRole('menuitem', { name: /Delete everything/ })).toHaveCount(0);
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Backup & export' }).click();
  await page
    .getByTestId('local-delete')
    .getByRole('button', { name: 'Delete everything…' })
    .click();
  await expect(page.getByText('Delete everything on this device?')).toBeVisible();
  await page.getByRole('button', { name: 'Delete everything', exact: true }).click();
  await expect(page.getByTestId('start-screen')).toBeVisible();
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs.filter((n) => n?.startsWith('ensydo-'))).toEqual([]);
  await ctx.close();
});

test('the login leads back to the start screen', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  await haveAccount(page);
  await expect(loginScreen(page)).toBeVisible();
  await page.getByTestId('without-account').click();
  await expect(page.getByTestId('start-screen')).toBeVisible();
  await ctx.close();
});

// @feature:backup.local-setup @feature:backup.restore
test('local mode: backups show the recovery key once, and restore on a new device without an account', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  await getStarted(a);
  await inNewList(a, 'Garden');
  await addTask(a, 'Cut the hedge');
  // Attachments are kept on the device: there's no server for them.
  await tasks(a).filter({ hasText: 'Cut the hedge' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'shears.txt', mimeType: 'text/plain', buffer: notes }]);
  await expect(detail.getByTestId('attachment')).toHaveCount(1);
  await a.keyboard.press('Escape');

  // The first download shows a recovery key, kept once it's typed in again, then downloads.
  const { key, path } = await downloadFirstBackup(a);
  await expect(a.getByTestId('backup-done')).toBeVisible();
  expect((await readFile(path)).includes(Buffer.from('Cut the hedge'))).toBe(false);

  // A new device: Restore from backup on the start screen, no account.
  const ctx2 = await browser.newContext({ acceptDownloads: true });
  const b = await ctx2.newPage();
  await b.goto('/');
  await b.getByTestId('start-restore').click();
  const restore = b.getByTestId('restore-backup');
  await restore.getByTestId('restore-file').setInputFiles(path);
  await restore.getByLabel('Recovery key').fill('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH');
  await restore.getByTestId('restore-run').click();
  await expect(restore.getByRole('alert')).toHaveText(/recovery key/i);
  await restore.getByLabel('Recovery key').fill(key);
  await restore.getByTestId('restore-run').click();
  await b.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await expect(tasks(b).filter({ hasText: 'Cut the hedge' })).toBeVisible();
  // Its attachment came along and opens.
  await tasks(b).filter({ hasText: 'Cut the hedge' }).getByTestId('task-title').click();
  const file = await downloadText(b, b.getByTestId('task-detail'), 'shears.txt');
  expect((await readFile((await file.path())!)).equals(notes)).toBe(true);
  await b.keyboard.press('Escape');
  // One Inbox, the backup's.
  await expect(b.getByTestId('list').filter({ hasText: 'Inbox' })).toHaveCount(1);

  // Its recovery key is the backup's: backups made here open with it, no new one to note.
  await account(b, 'Settings');
  await settingsTab(b, 'Backup & export');
  await expect(b.getByTestId('backup-download')).toBeVisible();
  await ctx.close();
  await ctx2.close();
});

/**
 * Settings → Backup → Download in local mode, the first time: the recovery key is noted (typed in
 * again), then the backup downloads. Nothing to turn on: the web has no automatic backups.
 */
async function downloadFirstBackup(page: Page): Promise<{ key: string; path: string }> {
  await account(page, 'Settings');
  await settingsTab(page, 'Backup & export');
  await expect(page.getByRole('button', { name: /turn on/i })).toHaveCount(0);
  await expect(page.getByTestId('local-recovery-new')).toHaveCount(0);
  await page.getByTestId('backup-download').click();
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: "I've saved it" }).click(),
  ]);
  const path = (await download.path())!;
  await expect(page.getByTestId('backup-done')).toBeVisible();
  // From now on the download is one tap, and a new recovery key can be made.
  await expect(page.getByTestId('local-recovery-new')).toBeVisible();
  return { key, path };
}

/** Local mode with a task in Garden that has an attachment (`notes`); the local profile's ID */
async function localWithAttachment(a: Page): Promise<string> {
  await getStarted(a);
  await inNewList(a, 'Garden');
  await addTask(a, 'Plant the tulips');
  await tasks(a).filter({ hasText: 'Plant the tulips' }).getByTestId('task-title').click();
  await a
    .getByTestId('task-detail')
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'bulbs.txt', mimeType: 'text/plain', buffer: notes }]);
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveCount(1);
  await a.keyboard.press('Escape');
  return a.evaluate(() => JSON.parse(localStorage.getItem('ensydo:me')!).id);
}

/** Notes whether the recovery key was asked for (its field, which may only flash by): keyAsked */
async function watchKeyAsked(a: Page) {
  await a.addInitScript(() => {
    new MutationObserver(() => {
      if (document.getElementById('restore-key'))
        (window as unknown as { keyAsked?: boolean }).keyAsked = true;
    }).observe(document, { childList: true, subtree: true });
  });
}
const keyAsked = (a: Page) =>
  a.evaluate(() => (window as unknown as { keyAsked?: boolean }).keyAsked === true);

/** The signed-in account's key blob, as the server keeps it */
const accountBlob = (a: Page) =>
  a.evaluate(async () => {
    const res = await fetch('/api/keys');
    return ((await res.json()) as { blob: KeyBlob }).blob;
  });

/** The local profile's recovery slot (its kept keys) */
const localSlot = async (a: Page) => (await localKeys(a)).recovery as RecoverySlot;

/**
 * A new password account for `user`, signed up elsewhere (as through the app's browser), and its
 * password typed once more here: the move goes on from there
 */
async function signUpForMove(a: Page, user: string) {
  // The login for the move (Settings' page has the same heading): only it can call the move off.
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  // The page loads again: nothing of the move is in memory any more.
  await signedInOnly(a, user);
  await expect(a.getByText('Confirm your password')).toBeVisible();
  await a.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await a.getByRole('button', { name: 'Continue' }).click();
}

/**
 * From the next page load on, the move's backup can't be read (a write transaction on it from
 * another connection) until the returned function lets go: the app comes back from the login and
 * waits for it, as under load.
 */
async function holdMoveBackup(page: Page) {
  await page.evaluate(() => sessionStorage.setItem('e2e:hold-move', '1'));
  return () =>
    page.evaluate(() => {
      sessionStorage.removeItem('e2e:hold-move');
      (window as unknown as { __moveHeld?: boolean }).__moveHeld = false;
    });
}
const holdingMove = () => {
  if (!sessionStorage.getItem('e2e:hold-move')) return;
  const w = window as unknown as { __moveHeld?: boolean };
  void indexedDB.databases().then((dbs) => {
    if (!dbs.some((d) => d.name === 'pending-move')) return;
    const open = indexedDB.open('pending-move');
    open.onsuccess = () => {
      const db = open.result;
      const store = db.transaction('backups', 'readwrite').objectStore('backups');
      w.__moveHeld = true;
      const again = () => {
        const get = store.get('-');
        get.onsuccess = () => (w.__moveHeld ? again() : db.close());
      };
      again();
    };
  });
};

/**
 * Start syncing, through to the tasks moving into a new account for `user`: step 1, the account,
 * then the tasks move in and the account's recovery key is saved at the end (hPJWxuaS).
 */
async function moveInto(a: Page, user: string): Promise<string> {
  await watchKeyAsked(a);
  // Start syncing from the account menu at any time: its step 1, then the login.
  await a.getByTestId('sidebar-account').click();
  await a.getByTestId('menu-start-syncing').click();
  await a.getByTestId('sync-start-go').click();

  // A new account, its password, then the tasks move in with the local profile's keys, still
  // on this device: no recovery key is asked for on the way, though nothing held it across the
  // sign-in; it's saved at the end.
  await signUpForMove(a, user);
  await expect(a.getByRole('heading', { name: 'Save your recovery key' })).toBeVisible({
    timeout: 30_000,
  });
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  await a.getByTestId('sync-done-back').click();
  await a.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await expect(tasks(a).filter({ hasText: 'Plant the tulips' })).toBeVisible();
  expect(await keyAsked(a)).toBe(false);
  return key;
}

/** Another device signs in to `user`'s account and opens the task's attachment */
async function attachmentElsewhere(browser: Browser, user: string) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const b = await ctx.newPage();
  // The password logs in and unlocks.
  await login(b, user);
  await b.getByTestId('list').filter({ hasText: 'Garden' }).click();
  await tasks(b).filter({ hasText: 'Plant the tulips' }).getByTestId('task-title').click();
  const file = await downloadText(b, b.getByTestId('task-detail'), 'bulbs.txt');
  expect((await readFile((await file.path())!)).equals(notes)).toBe(true);
  await ctx.close();
}

/** The names of the page's IndexedDB databases */
const databases = (a: Page) =>
  a.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));

// @feature:sync.start
test('local mode: start syncing moves everything into a new account', async ({ browser }) => {
  test.setTimeout(90_000);
  const user = `e2e-move-${Date.now()}`;
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localWithAttachment(a);
  const key = await moveInto(a, user);
  // The master key moved as it was: the recovery key saved at the end opens the account.
  expect(await unwrapWithRecoveryKey(await accountBlob(a), key)).toHaveLength(32);
  await syncNow(a);
  // The local data is gone: it's all in the account. (Deleted once the attachments are up too,
  // after the tasks show: a busy machine took longer than syncNow.)
  await expect.poll(() => databases(a), { timeout: 20_000 }).not.toContain(`ensydo-${localId}`);
  expect(await databases(a)).not.toContain('pending-move');

  // Another device signs in to the account and finds it all, the attachment too.
  await attachmentElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.start
test('local mode: start syncing keeps the data here until its attachments are up', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-move-files-${Date.now()}`;
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const localId = await localWithAttachment(a);
  // The account has no room for the attachment: its upload is refused.
  const uploads = '**/api/spaces/*/files/*';
  await a.route(uploads, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 413,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'storage_full' }),
        })
      : route.fallback(),
  );
  await moveInto(a, user);
  // The attachment can't go up, so the local profile and the move's backup stay all along: also
  // while the move is still at work (a slow move below is then only slow, not losing data).
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));
  // The move is over when it says how many attachments are left: after its syncs with the server,
  // four pushes in a row once the tasks show, so a busy runner's 1.3 s a push was past 5 s
  // (2E3h9nLY).
  // (On the problem card, CrashCard: a failure's words, without the full stop.)
  const left = a.getByTestId('crash-toast').filter({ hasText: /Attachments .*: 1\b/ });
  await expect(left).toBeVisible({ timeout: 30_000 });
  await syncNow(a);
  // The tasks are in the account, but the attachment's only copies are the local profile and
  // the move's backup: both stay, and the app says it uploads it by itself.
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));
  await expect(left).toContainText('They stay on this device and upload by themselves');
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Plant the tulips' })).toBeVisible();
  expect(await databases(a)).toEqual(expect.arrayContaining([`ensydo-${localId}`, 'pending-move']));

  // Room again: the next start uploads it from the backup, and then they go.
  await a.unrouteAll();
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Plant the tulips' })).toBeVisible();
  await expect.poll(() => databases(a), { timeout: 30_000 }).not.toContain(`ensydo-${localId}`);
  expect(await databases(a)).not.toContain('pending-move');
  await attachmentElsewhere(browser, user);
  await ctx.close();
});

// @feature:sync.start
test('local mode: start syncing into a new password account: the account first, the recovery key once at the end', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  // (A password sign-up: its own client address, `ownAddress`.)
  const ctx = await browser.newContext(ownAddress());
  const a = await ctx.newPage();
  await watchKeyAsked(a);
  await getStarted(a);
  await addTask(a, 'Moves along');
  await a.getByTestId('sidebar-account').click();
  await a.getByTestId('menu-start-syncing').click();
  await a.getByTestId('sync-start-go').click();

  // Creating the account comes first; the way back is there.
  await expect(a.getByTestId('tab-signup')).toHaveAttribute('aria-selected', 'true');
  await expect(a.getByTestId('move-cancel')).toHaveText('Keep using this device only');
  await signUpWithCode(a, `e2e-move-pw-${Date.now()}@example.test`, 'move-password');

  // The tasks move in with the keys on this device, then the recovery key, once.
  await expect(a.getByRole('heading', { name: 'Save your recovery key' })).toBeVisible({
    timeout: 30_000,
  });
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  await a.getByTestId('sync-done-back').click();
  await expect(tasks(a).filter({ hasText: 'Moves along' })).toBeVisible();
  expect(await keyAsked(a)).toBe(false);
  await ctx.close();
});

// @feature:sync.start
test('sync flow: no recovery key first, the new account shows its own at the end (hPJWxuaS)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ acceptDownloads: true });
  await ctx.addInitScript(holdingMove);
  const a = await ctx.newPage();
  await watchKeyAsked(a);
  await getStarted(a);
  await addTask(a, 'Moves first');
  // Nobody saw this profile's recovery key: Start syncing opens step 1, no key first.
  await a.getByTestId('sidebar-account').click();
  await a.getByTestId('menu-start-syncing').click();
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('recovery-key')).toHaveCount(0);
  // Back from the login, the move's backup is slow to read: its progress shows meanwhile, never
  // the new account's first recovery key, which the move replaces (it was the one saved, and
  // then typed in where the account's last one was asked for: fyo3RSDk).
  const letGo = await holdMoveBackup(a);
  await signUpForMove(a, `e2e-flow-${Date.now()}`);
  await expect(a.getByTestId('move-progress')).toBeVisible();
  expect(await a.evaluate(() => (window as unknown as { __moveHeld?: boolean }).__moveHeld)).toBe(
    true,
  );
  await expect(a.getByTestId('recovery-key')).toHaveCount(0);
  await letGo();

  // The tasks are in, then the account's recovery key, once: a new one, since nobody has the
  // local profile's.
  await expect(a.getByRole('heading', { name: 'Save your recovery key' })).toBeVisible();
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  // Then the flow's end (no billing here: nothing about a trial).
  await expect(a.getByTestId('sync-done')).toBeVisible();
  await expect(a.getByTestId('sync-done-until')).toHaveCount(0);
  await a.getByTestId('sync-done-back').click();
  await expect(tasks(a).filter({ hasText: 'Moves first' })).toBeVisible();
  expect(await keyAsked(a)).toBe(false);
  expect(await unwrapWithRecoveryKey(await accountBlob(a), key)).toHaveLength(32);
  // Saved: Settings doesn't ask for it.
  await account(a, 'Settings');
  await expect(a.getByTestId('settings-profile-card')).toBeVisible();
  await expect(a.getByTestId('settings-recovery-unsaved')).toHaveCount(0);
  await ctx.close();
});

// @feature:sync.start
test('sync flow: Later on the recovery key leaves a row on top of Settings that makes a new one (hPJWxuaS)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Moves later');
  await account(a, 'Settings');
  await a.getByTestId('settings-start-sync').click();
  await a.getByTestId('sync-start-go').click();
  await signUpForMove(a, `e2e-flow-later-${Date.now()}`);
  const shown = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-later').click();
  await a.getByTestId('sync-done-back').click();
  await expect(tasks(a).filter({ hasText: 'Moves later' })).toBeVisible();

  // Not saved, so Settings asks on top, after a reload too (the key shown is gone then).
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Moves later' })).toBeVisible();
  await account(a, 'Settings');
  await a.getByTestId('settings-recovery-unsaved').click();
  // A new key, without the passphrase: the one shown can't be shown again.
  await a.getByTestId('key-recovery').getByRole('button', { name: 'New key' }).click();
  await expect(a.locator('#key-current')).toHaveCount(0);
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  expect(key).not.toBe(shown);
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByTestId('key-recovery').getByRole('button', { name: 'Use the new key' }).click();
  await expect(a.getByTestId('settings-recovery-unsaved')).toHaveCount(0);
  const blob = await accountBlob(a);
  expect(await unwrapWithRecoveryKey(blob, key)).toHaveLength(32);
  await expect(unwrapWithRecoveryKey(blob, shown)).rejects.toBeInstanceOf(WrongRecoveryKeyError);
  await ctx.close();
});

// @feature:sync.start
test("sync flow: a recovery key saved before (backups) stays the account's, nothing shown (hPJWxuaS)", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Backed up');
  const { key } = await downloadFirstBackup(a);
  const slot = await localSlot(a);
  await a.getByTestId('settings-start-sync').click();
  await a.getByTestId('sync-start-go').click();
  await signUpForMove(a, `e2e-flow-known-${Date.now()}`);
  // No key to note down here, so the flow's end is the first thing after the move: its keys
  // derived (Argon2) and the backup restored into the account took longer than 5 s on a busy
  // runner (bX2Xckz4). The other flows wait on the recovery key's screen there, without a limit.
  await expect(a.getByTestId('sync-done')).toBeVisible({ timeout: 30_000 });
  await a.getByTestId('sync-done-back').click();
  await expect(tasks(a).filter({ hasText: 'Backed up' })).toBeVisible();
  await expect(a.getByTestId('recovery-key')).toHaveCount(0);
  // The same slot, so the same key, the backup's.
  const blob = await accountBlob(a);
  expect(blob.recovery).toEqual(slot);
  expect(await unwrapWithRecoveryKey(blob, key)).toHaveLength(32);
  await account(a, 'Settings');
  await expect(a.getByTestId('settings-profile-card')).toBeVisible();
  await expect(a.getByTestId('settings-recovery-unsaved')).toHaveCount(0);
  await ctx.close();
});

// @feature:sync.start
test('start syncing: without the local keys here the recovery key opens the move (hPJWxuaS)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Asked for');
  const { key } = await downloadFirstBackup(a);
  const localId = await a.evaluate(() => JSON.parse(localStorage.getItem('ensydo:me')!).id);
  // Start syncing in Settings opens step 1 over the app.
  await a.getByTestId('settings-start-sync').click();
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  // The local profile's keys went (another tab started over, storage half cleared): only the
  // move's backup is left, and the recovery key opens it.
  await a.evaluate(async (id: string) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(`ensydo-${id}`);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error as Error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').delete('localKeys');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error as Error);
    });
    db.close();
  }, localId);
  await signUpForMove(a, `e2e-move-ask-${Date.now()}`);
  const moveIn = a.getByTestId('move-in');
  await expect(moveIn.getByTestId('restore-info')).toBeVisible();
  await moveIn.getByLabel('Recovery key').fill(key);
  await moveIn.getByTestId('restore-run').click();
  await expect(tasks(a).filter({ hasText: 'Asked for' })).toBeVisible();
  expect(await unwrapWithRecoveryKey(await accountBlob(a), key)).toHaveLength(32);
  await ctx.close();
});

// @feature:sync.start
test('local mode: start syncing can be called off, back to the tasks on this device', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Stay here');
  await downloadFirstBackup(a);
  // Start syncing in Settings opens step 1 over the app.
  await a.getByTestId('settings-start-sync').click();
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  // Still moving after a reload (as after an abandoned sign-in).
  await a.reload();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  await a.getByTestId('move-cancel').click();
  await expect(tasks(a).filter({ hasText: 'Stay here' })).toBeVisible();
  await ctx.close();
});

/** What the server says it offers, on a page that opens without an answer kept from before */
const answers = {
  'takes new accounts': { signup: true },
  'takes no new accounts': { signup: false, inviteOnly: true },
  "can't be reached": null,
  'answers with an error': 503,
} as const;

/**
 * Every place "Keep using this device only" is drawn at, and the titles with it, from the page's
 * first frame on: a button that moves is missed by whoever is about to click it.
 */
const recordPlaces = () => {
  const drawn: string[] = [];
  (window as unknown as { drawn: string[] }).drawn = drawn;
  const look = () => {
    const box = document.querySelector('[data-testid="move-cancel"]')?.getBoundingClientRect();
    const title = document.querySelector('[data-testid="auth-card"] h1')?.textContent ?? '';
    const now = box && `${title} ${Math.round(box.x)},${Math.round(box.y)}`;
    if (now && !drawn.includes(now)) drawn.push(now);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

/**
 * On a page opened with `hold-by-hand`, the moment without a form (LoginScreen's HOLD_MOVE_MS) is
 * over when the test says so: on a slow machine it would end before the answer that belongs in it.
 */
const holdByHand = () => {
  if (sessionStorage.getItem('hold-by-hand') === null) return;
  const ends: (() => void)[] = [];
  (window as unknown as { ends: typeof ends }).ends = ends;
  const real = window.setTimeout;
  window.setTimeout = ((end: () => void, ms?: number, ...rest: unknown[]) =>
    ms === 1000 ? -ends.push(end) : real(end, ms, ...rest)) as typeof window.setTimeout;
};

for (const [server, offers] of Object.entries(answers)) {
  // @feature:sync.start
  test(`start syncing, opened again: "Keep using this device only" stays in its place when the server's answer comes (it ${server}, KVPLU2of)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    await getStarted(a);
    await addTask(a, 'Stay here');
    await a.getByTestId('sidebar-account').click();
    await a.getByTestId('menu-start-syncing').click();
    await a.getByTestId('sync-start-go').click();
    const back = a.getByTestId('move-cancel');
    await expect(back).toBeVisible();

    const body = (await (await a.request.get('/api/auth/methods')).json()) as object;
    let wait: () => Promise<unknown>;
    await a.route('**/api/auth/methods', async (route) => {
      await wait();
      if (offers === 503) await route.fulfill({ status: 503 });
      else if (offers) await route.fulfill({ json: { ...body, ...offers } });
      else await route.abort();
    });
    await a.addInitScript(recordPlaces);
    await a.addInitScript(holdByHand);
    const isAsked = (r: Request) => r.url().endsWith('/api/auth/methods');
    const answered = () =>
      offers
        ? a.waitForEvent('requestfinished', isAsked)
        : a.waitForEvent('requestfailed', isAsked);
    const drawnOnce = async () => {
      await expect(back).toBeVisible();
      // (The answer read, and frames drawn with it.)
      await a.waitForTimeout(300);
      expect(await a.evaluate(() => (window as unknown as { drawn: string[] }).drawn)).toHaveLength(
        1,
      );
    };

    // Only a server that says it takes no new accounts leaves just the login.
    const signUp = a.getByRole('heading', { name: 'Create your account' });
    const noSignUp = offers !== null && offers !== 503 && !offers.signup;
    const rightForm = async () => {
      await drawnOnce();
      await expect(signUp).toBeVisible({ visible: !noSignUp });
      await expect(a.getByTestId('tab-signup')).toBeVisible({ visible: !noSignUp });
      await expect(a.getByTestId('tab-login')).toBeVisible({ visible: !noSignUp });
    };

    // Within the moment without a form, and still so once that is over.
    wait = () => new Promise((r) => setTimeout(r, 200));
    const soon = answered();
    await a.evaluate(() => sessionStorage.setItem('hold-by-hand', ''));
    await a.reload();
    await soon;
    await rightForm();
    const ended = await a.evaluate(() => {
      const { ends } = window as unknown as { ends: (() => void)[] };
      ends.forEach((end) => end());
      return ends.length;
    });
    expect(ended).toBeGreaterThan(0);
    await rightForm();
    await a.evaluate(() => sessionStorage.removeItem('hold-by-hand'));

    // Long after: the sign-up form and its way back came without the answer, and stay.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    wait = () => held;
    await a.reload();
    await expect(back).toBeVisible();
    await expect(signUp).toBeVisible();
    await a.getByLabel('Email').fill('typing@example.test');
    const place = (await back.boundingBox())!;
    const late = answered();
    release();
    await late;
    await drawnOnce();
    await expect(signUp).toBeVisible();
    await expect(a.getByLabel('Email')).toHaveValue('typing@example.test');
    await a.mouse.click(place.x + place.width / 2, place.y + place.height / 2);
    await expect(tasks(a).filter({ hasText: 'Stay here' })).toBeVisible();
    await ctx.close();
  });
}

// @feature:sync.start
test('sync flow: step 1 asked what the server offers: after an error step 2 is still Create your account, where no new accounts are taken just the login (AGvzrtMO)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  const body = (await (await a.request.get('/api/auth/methods')).json()) as object;
  const signUp = a.getByRole('heading', { name: 'Create your account' });
  const logIn = a.getByTestId('tab-login');
  // (A new page: an answer is kept for a minute.)
  const toStep1 = async (answer: { status: number } | { json: object }) => {
    await a.unrouteAll();
    await a.route('**/api/auth/methods', (route) => route.fulfill(answer));
    await a.reload();
    await a.getByTestId('sidebar-account').click();
    const answered = a.waitForResponse('**/api/auth/methods');
    await a.getByTestId('menu-start-syncing').click();
    await (await answered).finished();
    await expect(a.getByTestId('sync-start')).toBeVisible();
  };

  await toStep1({ status: 503 });
  await a.getByTestId('sync-start-go').click();
  await expect(signUp).toBeVisible();
  await expect(logIn).toBeVisible();
  // Back, and on again while the failure is still remembered.
  await a.goBack();
  await a.getByTestId('sync-start-go').click();
  await expect(signUp).toBeVisible();
  await expect(logIn).toBeVisible();
  await a.getByTestId('move-cancel').click();
  await expect(a.getByTestId('list')).toHaveText([/Inbox/]);

  await toStep1({ json: { ...body, signup: false, inviteOnly: true } });
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('login-submit')).toBeVisible();
  await expect(signUp).toHaveCount(0);
  await expect(a.getByTestId('tab-signup')).toHaveCount(0);
  await ctx.close();
});

// @feature:sync.start
test("sync flow: the browser's Back goes back one step, not past the page (YFhqmyzw)", async ({
  browser,
}) => {
  // Step 1 had no history entry: Back left the page it was opened over.
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Stay here');
  await downloadFirstBackup(a);
  await a.getByTestId('settings-start-sync').click();
  await expect(a.getByTestId('sync-start')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeHidden();
  await expect(tasks(a).filter({ hasText: 'Stay here' })).toBeVisible();
  // Again from a page of Settings, now that step 1 is loaded and shows at once: its entry came
  // before Settings had closed, and Back opened them again (xDzlhfj8).
  await account(a, 'Settings');
  await settingsTab(a, 'Backup & export');
  await a.getByTestId('settings-start-sync').click();
  await expect(a.getByTestId('sync-start')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeHidden();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await expect(a).not.toHaveURL(/settings/);
  // Step 2's Back is step 1, step 1's the app. (Settings closed as step 1 opened.)
  await a.getByTestId('sidebar-account').click();
  await a.getByTestId('menu-start-syncing').click();
  await a.getByTestId('sync-start-go').click();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  // The emailed code's screen: Back is the form again, as its own Back.
  await a.getByLabel('Email').fill(`e2e-back-${Date.now()}@example.test`);
  await a.getByLabel('Password', { exact: true }).fill('back-password');
  await a.getByTestId('login-submit').click();
  await expect(a.getByTestId('signup-code')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('signup-code')).toBeHidden();
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeVisible();
  await expect(a.getByTestId('move-cancel')).toBeHidden();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeHidden();
  await expect(tasks(a).filter({ hasText: 'Stay here' })).toBeVisible();
  await ctx.close();
});

// @feature:sync.start
test('sync flow: Back goes from Forgot password and the two-step code to the login, then to step 1', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Stay here');
  await downloadFirstBackup(a);
  await a.getByTestId('settings-start-sync').click();
  await a.getByTestId('sync-start-go').click();
  await a.getByTestId('tab-login').click();
  await a.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(a.getByTestId('forgot-warning')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('forgot-warning')).toHaveCount(0);
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  // An account with two-step sign-in on: the login answers with a challenge.
  await a.route('**/api/auth/password/login', (r) => r.fulfill({ json: { twoStep: 'challenge' } }));
  await a.getByLabel('Email').fill(`e2e-back-two-${Date.now()}@example.test`);
  await a.getByLabel('Password', { exact: true }).fill('back-password');
  await a.getByTestId('login-submit').click();
  await expect(a.getByTestId('two-step-code').first()).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('two-step-code')).toHaveCount(0);
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeVisible();
  await ctx.close();
});

// @feature:sync.start
test('sync flow: Back while the login is being checked stays there, on its own history entry (tC557qOX)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Stay here');
  await downloadFirstBackup(a);
  await a.getByTestId('settings-start-sync').click();
  await a.getByTestId('sync-start-go').click();
  await a.getByTestId('tab-login').click();
  // The server's answer waits until the test lets it go.
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await a.route('**/api/auth/password/login', async (r) => {
    await asked;
    await r.fulfill({ json: { twoStep: 'challenge' } });
  });
  await a.getByLabel('Email').fill(`e2e-back-busy-${Date.now()}@example.test`);
  await a.getByLabel('Password', { exact: true }).fill('back-password');
  const submit = a.getByTestId('login-submit');
  await submit.click();
  await expect(submit).toBeDisabled();

  // The same entry again, not a new one: a page that adds an entry without a tap or key has all of
  // its entries skipped by Chrome's Back, so the next Back left the app.
  const cdp = await ctx.newCDPSession(a);
  const shown = async () => {
    const { currentIndex, entries } = await cdp.send('Page.getNavigationHistory');
    return entries[currentIndex]!.id;
  };
  const own = await shown();
  /**
   * One Back or several, each as soon as the app has begun to answer the last (`data-backing`). Not
   * within the last one's own event, before the app can: nobody presses that fast, and now and then
   * the browser then leaves for the page before the app.
   */
  const back = async (times: number) => {
    const before = await a.evaluate(() => history.length);
    await a.evaluate(async (times) => {
      for (let i = 0; i < times; i++) {
        while (i && !('backing' in document.documentElement.dataset))
          await new Promise((r) => setTimeout(r));
        const landed = new Promise((r) => addEventListener('popstate', r, { once: true }));
        history.back();
        await landed;
      }
    }, times);
    await expect.poll(shown, { message: `after ${times}` }).toBe(own);
    expect(await a.evaluate(() => history.length)).toBe(before);
    await expect(submit).toBeDisabled();
  };
  await back(1);
  await back(1);
  await back(2);

  // Answered: Back goes through the steps as always.
  answer();
  await expect(a.getByTestId('two-step-code').first()).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('two-step-code')).toHaveCount(0);
  await expect(a.getByTestId('move-cancel')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('sync-start')).toBeHidden();
  await expect(tasks(a).filter({ hasText: 'Stay here' })).toBeVisible();
  await ctx.close();
});

/** The local profile's kept keys (meta `localKeys` in its IndexedDB database) */
async function localKeys(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const id = (JSON.parse(localStorage.getItem('ensydo:me')!) as { id: string }).id;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(`ensydo-${id}`);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error as Error);
    });
    const row = await new Promise<{ value: string }>((resolve, reject) => {
      const req = db.transaction('meta').objectStore('meta').get('localKeys');
      req.onsuccess = () => resolve(req.result as { value: string });
      req.onerror = () => reject(req.error as Error);
    });
    db.close();
    return JSON.parse(row.value) as Record<string, unknown>;
  });
}

/**
 * Turns the profile into one from the time of the lock (before v0.399.0): its master
 * key wrapped with PASSPHRASE in a key blob, as those versions kept it, and nothing else.
 */
async function makeLocked(page: Page) {
  const kept = (await localKeys(page)) as {
    masterKey: string;
    recovery: RecoverySlot;
    recoveryKnown: boolean;
  };
  const slot = await wrapMasterKey(await fromBase64(kept.masterKey), PASSPHRASE);
  const old: { blob: KeyBlob; recoveryKnown: boolean } = {
    blob: keyBlob(slot, kept.recovery),
    recoveryKnown: kept.recoveryKnown,
  };
  await putMeta(page, { localKeys: JSON.stringify(old) });
}

/** Writes values into the local profile's meta table */
async function putMeta(page: Page, values: Record<string, string>) {
  await page.evaluate(async (values) => {
    const id = (JSON.parse(localStorage.getItem('ensydo:me')!) as { id: string }).id;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(`ensydo-${id}`);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error as Error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      for (const [key, value] of Object.entries(values)) tx.objectStore('meta').put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error as Error);
    });
    db.close();
  }, values);
}

/** A meta value of the local profile, as stored */
async function readMeta(page: Page, key: string): Promise<string | undefined> {
  return page.evaluate(async (key) => {
    const id = (JSON.parse(localStorage.getItem('ensydo:me')!) as { id: string }).id;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(`ensydo-${id}`);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error as Error);
    });
    const row = await new Promise<{ value: string } | undefined>((resolve, reject) => {
      const req = db.transaction('meta').objectStore('meta').get(key);
      req.onsuccess = () => resolve(req.result as { value: string } | undefined);
      req.onerror = () => reject(req.error as Error);
    });
    db.close();
    return row?.value;
  }, key);
}

test('local mode: a profile locked with a passphrase unlocks once, then opens without it', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  // With the passphrase.
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'From before');
  // (Stored before the lock goes on and the page reloads: it shows before it is, bX2Xckz4.)
  await saved(a);
  await makeLocked(a);
  await a.reload();
  await expect(a.getByText('Enter your passphrase one last time')).toBeVisible();
  // Its recovery key was never shown: no way in but the passphrase.
  await expect(a.getByRole('button', { name: 'Forgot it?' })).toHaveCount(0);
  await a.getByLabel('Passphrase', { exact: true }).fill('not the passphrase');
  await a.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(a.getByRole('alert')).toHaveText(
    "That passphrase doesn't open your tasks. Check it and try again.",
  );
  await a.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await a.getByRole('button', { name: 'Unlock', exact: true }).click();
  await appOpened(a);
  await expect(tasks(a).filter({ hasText: 'From before' })).toBeVisible();
  // Kept the new way now: the passphrase's blob is gone, the next start asks nothing.
  const kept = await localKeys(a);
  expect(Object.keys(kept).sort()).toEqual(['masterKey', 'recovery', 'recoveryKnown']);
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'From before' })).toBeVisible();
  await ctx.close();

  // Forgot the passphrase, backups were on: the recovery key, and no new passphrase to choose.
  const ctx2 = await browser.newContext();
  const b = await ctx2.newPage();
  await getStarted(b);
  await addTask(b, 'Also from before');
  const { key } = await downloadFirstBackup(b);
  await b.keyboard.press('Escape');
  await saved(b);
  await makeLocked(b);
  await b.reload();
  await b.getByRole('button', { name: 'Forgot it?' }).click();
  await b.getByLabel('Recovery key').fill(key);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(tasks(b).filter({ hasText: 'Also from before' })).toBeVisible();
  await b.reload();
  await expect(tasks(b).filter({ hasText: 'Also from before' })).toBeVisible();
  // Its backups still open with the same recovery key (it stayed the profile's).
  expect((await localKeys(b)).recoveryKnown).toBe(true);
  await ctx2.close();
});

test("local mode, moved to a device whose keystore can't open its keys: the recovery key, once (P2OTtf8o)", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await getStarted(a);
  await addTask(a, 'Came along');
  const { key } = await downloadFirstBackup(a);
  await a.keyboard.press('Escape');
  // As the Android or desktop app keeps them once the recovery key is known: the master key and
  // the storage key wrapped by the old device's keystore, which no vault here opens.
  const kept = (await localKeys(a)) as { masterKey: string };
  await putMeta(a, {
    localKeys: JSON.stringify({ ...kept, masterKey: 'ks1:the-old-phone' }),
    localKey: 'ks1:the-old-phone',
  });
  await a.reload();
  await expect(
    a.getByText("This device can't open the key your tasks are kept with"),
  ).toBeVisible();
  // Nothing to go back to (no passphrase): only the recovery key, or starting over.
  await expect(a.getByTestId('recover-back')).toHaveCount(0);
  await a.getByLabel('Recovery key').fill('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH');
  await a.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(a.getByRole('alert')).toHaveText(
    "That recovery key doesn't match. Check it and try again.",
  );
  await a.getByLabel('Recovery key').fill(key);
  await a.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(tasks(a).filter({ hasText: 'Came along' })).toBeVisible();
  // Kept for this device now (a browser has no vault: as it is), and the next start asks nothing.
  expect((await localKeys(a)).masterKey).toBe(kept.masterKey);
  await expect.poll(() => readMeta(a, 'localKey')).not.toBe('ks1:the-old-phone');
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Came along' })).toBeVisible();
  await ctx.close();
});
