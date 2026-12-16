import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  afterSetup,
  test,
  account,
  addTask,
  downloadText,
  fromMore,
  inNewList,
  login,
  settingsTab,
  syncNow,
  tasks,
  signedInOnly,
  PASSWORD,
} from './helpers';

/** A new account set up through the screens, keeping the recovery key */
async function setUpKeepingKey(page: Page, user: string): Promise<string> {
  // The password unlocks: straight to the recovery key.
  await login(page, user);
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(page);
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  return key;
}

const notes = Buffer.from('Paid in cash.\n'.repeat(3000));

/** What the backup must bring back: a list with an open task (attachment, comment) and a done one */
async function expectRestored(page: Page) {
  await page.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(tasks(page).filter({ hasText: 'Oat milk' })).toBeVisible();
  await page.getByTestId('done-filter-chip').click();
  await expect(
    tasks(page).filter({ hasText: 'Call the plumber' }).getByRole('checkbox'),
  ).toBeChecked();
  await tasks(page).filter({ hasText: 'Oat milk' }).getByTestId('task-title').click();
  const detail = page.getByTestId('task-detail');
  await expect(detail.getByTestId('comment-body')).toHaveText(['Two cartons']);
  // The attachment opens: its file is there, decrypted to what was attached.
  const file = await downloadText(page, detail, 'receipt.txt');
  expect((await readFile((await file.path())!)).equals(notes)).toBe(true);
}

// @feature:backup.download @feature:backup.restore
test('backup: download, restore into a new account (another device), and merge into the same one', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  // Random too: --repeat copies can start in the same ms.
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const ctx = await browser.newContext({ acceptDownloads: true });
  const a = await ctx.newPage();
  const recoveryKey = await setUpKeepingKey(a, `e2e-backup-a-${stamp}`);
  await inNewList(a, 'Groceries');
  await addTask(a, 'Oat milk');
  await addTask(a, 'Call the plumber');
  await tasks(a).filter({ hasText: 'Call the plumber' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Call the plumber' })).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Oat milk' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail
    .getByTestId('attach-input')
    .setInputFiles([{ name: 'receipt.txt', mimeType: 'text/plain', buffer: notes }]);
  await expect(detail.getByTestId('attachment')).toHaveCount(1);
  await fromMore(a, 'add-comment');
  await detail.getByTestId('comment-bar').getByLabel('Add a comment').fill('Two cartons');
  await detail.getByTestId('comment-bar').getByLabel('Add a comment').press('Enter');
  await expect(detail.getByTestId('comment-body')).toHaveText(['Two cartons']);
  await a.keyboard.press('Escape');
  await syncNow(a);

  // Settings → Backup → Download.
  await account(a, 'Settings');
  await settingsTab(a, 'Backup & export');
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    a.getByTestId('backup-download').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^ensydo-backup-\d{4}-\d\d-\d\d-\d{4}\.zip$/);
  const path = (await download.path())!;
  await expect(a.getByTestId('backup-done')).toBeVisible();
  const bytes = await readFile(path);
  // Nothing in the clear the server doesn't see either.
  for (const secret of [
    'Oat milk',
    'plumber',
    'Groceries',
    'Two cartons',
    'Paid in cash',
    'receipt',
  ])
    expect(bytes.includes(Buffer.from(secret))).toBe(false);

  // Restoring into the same account merges: nothing here is newer in it, so nothing changes.
  const restore = a.getByTestId('restore-backup');
  await restore.getByTestId('restore-file').setInputFiles(path);
  await expect(restore.getByTestId('restore-info')).toContainText('Backup from');
  await restore.getByLabel('Recovery key').fill('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH');
  await restore.getByTestId('restore-run').click();
  await expect(restore.getByRole('alert')).toBeVisible();
  await restore.getByLabel('Recovery key').fill(recoveryKey);
  await restore.getByTestId('restore-run').click();
  await expect(restore.getByTestId('restore-result')).toContainText('Restored: 0');

  // A new account on a fresh device (as after losing the phone and the server): the backup is
  // restored on the start screen, without an account, and Start syncing carries it into one.
  const ctx2 = await browser.newContext({ acceptDownloads: true });
  const b = await ctx2.newPage();
  await b.goto('/');
  await b.getByTestId('start-restore').click();
  const local = b.getByTestId('restore-backup');
  await local.getByTestId('restore-file').setInputFiles({
    name: 'not-a-backup.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('hello'),
  });
  await expect(local.getByRole('alert')).toHaveText("This isn't a backup of this app.");
  await local.getByTestId('restore-file').setInputFiles(path);
  await local.getByLabel('Recovery key').fill(recoveryKey);
  await local.getByTestId('restore-run').click();
  await expect(b.getByTestId('list').filter({ hasText: 'Groceries' })).toBeVisible();
  // Its recovery key is known already: Start syncing's step 1, then straight to the login.
  await b.getByTestId('sidebar-account').click();
  await b.getByTestId('menu-start-syncing').click();
  await b.getByTestId('sync-start-go').click();
  await expect(b.getByTestId('move-cancel')).toBeVisible();
  // Signed up elsewhere (as through the app's browser): the page loads again, and the password
  // is typed once more.
  await signedInOnly(b, `e2e-backup-b-${stamp}`);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  // The move needs no key: it opens with the local profile's,
  // still on this device (hPJWxuaS), and goes in at once. Other syncs start all the time
  // meanwhile (the server's "ready", the edits' debounce): the restore's own sync must still
  // count as got through, or its attachments never go up and no other device can open them
  // (02QUZ2m3: one starting during its housekeeping did that).
  const storm = await b.evaluate(() => setInterval(() => dispatchEvent(new Event('online')), 20));
  const uploaded = b.waitForResponse(
    (r) => r.request().method() === 'PUT' && /\/api\/spaces\/[^/]+\/files\//.test(r.url()),
    { timeout: 30_000 },
  );
  await b.getByRole('button', { name: 'Continue' }).click();
  // In: the flow says so, then the app.
  await b.getByTestId('sync-done-back').click({ timeout: 30_000 });
  await expect(b.getByTestId('list').filter({ hasText: 'Groceries' })).toBeVisible();
  // One Inbox: the restored one.
  await expect(b.getByTestId('list').filter({ hasText: 'Inbox' })).toHaveCount(1);
  expect((await uploaded).ok()).toBe(true);
  await b.evaluate((id) => clearInterval(id), storm);
  await syncNow(b);
  await expectRestored(b);

  // It's all on the server: another device of the new account, its password logs in and unlocks.
  const ctx3 = await browser.newContext({ acceptDownloads: true });
  const c = await ctx3.newPage();
  await login(c, `e2e-backup-b-${stamp}`);
  await expectRestored(c);

  // The first account is untouched.
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('list')).toHaveCount(2);
  await ctx.close();
  await ctx2.close();
  await ctx3.close();
});

/**
 * The recovery key's Download at setup saves a text file with the key (eCzIJd9X: it
 * goes through attachments' download(), which the Android app saves with DownloadsPlugin).
 */
// @feature:backup.recovery-key
test('recovery key: Download saves it as a text file', async ({ browser }) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  await login(page, `e2e-rk-file-${Date.now()}`);
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('rk-save').getByRole('button', { name: 'Download' }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('ensydo-recovery-key.txt');
  expect(await readFile((await file.path())!, 'utf8')).toContain(key);
  await ctx.close();
});
