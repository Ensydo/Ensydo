import { expect, type Page } from '@playwright/test';
import {
  afterSetup,
  test,
  account,
  addTask,
  haveAccount,
  setUp,
  ownAddress,
  settingsTab,
  syncNow,
  tasks,
  signUpWithCode,
  anotherDevice,
  workerRecoveryKey,
} from './helpers';

/**
 * Settings → Login & unlock: making a new recovery key. It replaces one slot of the key blob;
 * the master key stays, so other devices, passkeys and the data are untouched. (Changing the
 * password: auth.spec.)
 */

/**
 * For what waits on Argon2id: every step here that checks the password or wraps the key again
 * (unlock, new recovery key, a password login) runs it in the browser, and a password login on
 * the server too. On a busy runner (8 workers, each with its own Argon2id at once) such a step took
 * more than the default 5 s (knP33Y53; c19UX5B9 for passwords, auth.spec).
 */
const afterKdf = { timeout: 15_000 };

/** Settings → the keys tab, a row's form opened. */
async function openRow(page: Page, tab: string, row: 'recovery') {
  await account(page, 'Settings');
  await settingsTab(page, tab);
  await page.getByTestId(`key-${row}`).getByRole('button', { name: 'New key' }).click();
}

/** Makes a new recovery key, confirmed with `current`; returns it. */
async function newRecoveryKey(page: Page, tab: string, current: string, label: string | RegExp) {
  await openRow(page, tab, 'recovery');
  const row = page.getByTestId('key-recovery');
  await row.getByLabel(label).fill(current);
  await row.getByRole('button', { name: 'Continue' }).click();
  const key = (await row.getByTestId('recovery-key').textContent())!.trim();
  await row.getByTestId('rk-next').click();
  await row.getByLabel('Recovery key', { exact: true }).fill(key);
  await row.getByRole('button', { name: 'Use the new key' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'New recovery key saved' })).toBeVisible(
    afterKdf,
  );
  return key;
}

// @feature:backup.recovery-key-new
test('a new recovery key, confirmed with the old one: other devices stay, old backups need the old key', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const user = `e2e-keys-${Date.now()}`;
  const ctxA = await browser.newContext({ acceptDownloads: true });
  const a = await ctxA.newPage();
  await setUp(a, user);
  const oldKey = await workerRecoveryKey();
  await addTask(a, 'Kept through it all');
  await syncNow(a);

  // B is signed in and unlocked before anything changes (bound, as after its unlock: one through
  // the screen would move the login to stronger parameters meanwhile, a key change of its own).
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await anotherDevice(b, user);
  await expect(tasks(b).filter({ hasText: 'Kept through it all' })).toBeVisible(afterKdf);

  // A backup made with the old recovery key, before it's replaced.
  await account(a, 'Settings');
  await settingsTab(a, 'Backup & export');
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    a.getByTestId('backup-download').click(),
  ]);
  const oldBackup = (await download.path())!;
  await a.keyboard.press('Escape');

  // A new recovery key, confirmed with the old one (as if the password were at hand only there).
  const newKey = await newRecoveryKey(a, 'Privacy & security', oldKey, 'Current password');
  expect(newKey).not.toBe(oldKey);
  await a.keyboard.press('Escape');

  // B stays unlocked, and its changes still sync.
  await b.reload();
  await expect(tasks(b).filter({ hasText: 'Kept through it all' })).toBeVisible();
  await addTask(b, 'From B after the change');
  await syncNow(b);

  // The backup made before opens with the old key only (it carries the old recovery slot).
  await account(a, 'Settings');
  await settingsTab(a, 'Backup & export');
  const restore = a.getByTestId('restore-backup');
  await restore.getByTestId('restore-file').setInputFiles(oldBackup);
  await restore.getByLabel('Recovery key').fill(newKey);
  await restore.getByTestId('restore-run').click();
  await expect(restore.getByRole('alert')).toBeVisible();
  await restore.getByLabel('Recovery key').fill(oldKey);
  await restore.getByTestId('restore-run').click();
  await expect(restore.getByTestId('restore-result')).toBeVisible();
  await a.keyboard.press('Escape');

  // Every device that was unlocked still is.
  for (const p of [a, b]) {
    await p.reload();
    await expect(tasks(p).filter({ hasText: 'From B after the change' })).toBeVisible();
  }
  for (const ctx of [ctxA, ctxB]) await ctx.close();
});

// @feature:backup.recovery-key-new
test('password account: a new recovery key, confirmed with the password', async ({ browser }) => {
  const email = `e2e-keys-pw-${Date.now()}@example.test`;
  const ctxA = await browser.newContext(ownAddress());
  const a = await ctxA.newPage();
  await a.goto('/');
  await haveAccount(a);
  await a.getByTestId('tab-signup').click();
  await signUpWithCode(a, email, 'first-password');
  const oldKey = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(oldKey);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  await afterSetup(a);
  await addTask(a, 'Password kept');
  await syncNow(a);

  // The password unlocks: the recovery key asks for the password.
  await account(a, 'Settings');
  await settingsTab(a, 'Privacy & security');
  // Password accounts only ever read "password" (Kwquf957).
  await expect(a.getByText('Unlocks your data if you forget your password.')).toBeVisible();
  await expect(a.locator('body')).not.toContainText(/passphrase/i, { useInnerText: true });
  await a.keyboard.press('Escape');
  await openRow(a, 'Privacy & security', 'recovery');
  const row = a.getByTestId('key-recovery');
  await row.getByLabel('Current password').fill('wrong-password');
  await row.getByRole('button', { name: 'Continue' }).click();
  await expect(row.getByRole('alert')).toHaveText(
    "That's neither your password nor your recovery key.",
    afterKdf,
  );
  await row.getByRole('button', { name: 'Cancel' }).click();
  await a.keyboard.press('Escape');
  const newKey = await newRecoveryKey(
    a,
    'Privacy & security',
    'first-password',
    'Current password',
  );
  expect(newKey).not.toBe(oldKey);

  // The password still logs in and unlocks elsewhere.
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await b.goto('/');
  await haveAccount(b);
  await b.getByLabel('Email').fill(email);
  await b.getByLabel('Password', { exact: true }).fill('first-password');
  await b.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(tasks(b).filter({ hasText: 'Password kept' })).toBeVisible(afterKdf);
  await ctxA.close();
  await ctxB.close();
});

// @feature:backup.recovery-key-new
test('local mode: a new recovery key in Backup', async ({ browser }) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await addTask(page, 'Only here');

  // The first download notes a recovery key, and a new one replaces it (no passphrase to confirm
  // with).
  await account(page, 'Settings');
  await settingsTab(page, 'Backup & export');
  await expect(page.getByTestId('local-recovery-new')).toHaveCount(0);
  await page.getByTestId('backup-download').click();
  const oldKey = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(oldKey);
  await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: "I've saved it" }).click(),
  ]);
  await page.getByTestId('local-recovery-new').click();
  const newKey = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  expect(newKey).not.toBe(oldKey);
  await page.getByLabel('Recovery key', { exact: true }).fill(newKey);
  await page.getByRole('button', { name: 'Use the new key' }).click();
  await expect(page.getByTestId('local-recovery-new')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('backup-download').click(),
  ]);
  const path = (await download.path())!;

  // The backup opens with the new key, not the old one.
  const ctx2 = await browser.newContext();
  const b = await ctx2.newPage();
  await b.goto('/');
  await b.getByTestId('start-restore').click();
  const restore = b.getByTestId('restore-backup');
  await restore.getByTestId('restore-file').setInputFiles(path);
  await restore.getByLabel('Recovery key').fill(oldKey);
  await restore.getByTestId('restore-run').click();
  await expect(restore.getByRole('alert')).toHaveText(/recovery key/i);
  await restore.getByLabel('Recovery key').fill(newKey);
  await restore.getByTestId('restore-run').click();
  await expect(tasks(b).filter({ hasText: 'Only here' })).toBeVisible();
  await ctx.close();
  await ctx2.close();
});
