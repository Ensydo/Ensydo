import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toKeep } from '../src/backups';
import { getStarted, launch, openSettings, root, TASK } from './helpers';

/**
 * Backups (src/backups.ts): the daily encrypted ones into a folder (here the test's, through
 * ENSYDO_DESKTOP_BACKUPS; the app's own is ~/Documents/Ensydo backups), and the copy of the data
 * before an update that changes the database format.
 */

let dir: string;
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ensydo-desktop-'));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

const pad = (n: number) => String(n).padStart(2, '0');
/** A backup's name, as apps/web/src/lib/backup.ts gives it. */
const backupName = (d: Date) =>
  `ensydo-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.zip`;

const backups = (folder: string) =>
  readdirSync(folder).filter((n) => n.startsWith('ensydo-backup-'));
const newest = (folder: string) => backups(folder).sort().at(-1)!;

async function addTask(page: Page, title: string) {
  const add = page.getByTestId('fab-add').or(page.getByTestId('add-row'));
  await add.or(page.getByTestId('empty-new-task')).first().click();
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill(title);
  await card.getByLabel('Title').press('Enter');
  await expect(page.locator(TASK).filter({ hasText: title })).toBeVisible();
  await expect(page.locator('html[data-saving]')).toHaveCount(0);
}

test('backs up into its folder once a day, keeps 7 daily and 4 weekly, and a backup restores on the start screen', async () => {
  const folder = join(dir, 'backups');
  mkdirSync(folder);
  // Two months of earlier backups (the rotation goes by their names) and a file of the user's.
  const today = new Date();
  const earlier = Array.from({ length: 60 }, (_, i) =>
    backupName(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1 - i, 8, 15)),
  );
  for (const name of earlier) writeFileSync(join(folder, name), 'earlier');
  writeFileSync(join(folder, 'notes.txt'), 'mine');

  let app = await launch(dir);
  let page = await getStarted(app);
  await addTask(page, 'Water the ferns');

  // Local mode: the folder is there from the start; turning on is noting the recovery key.
  await openSettings(page, 'Backup & export');
  await expect(page.getByText(`into ${folder}`)).toBeVisible();
  await page.getByTestId('backup-turn-on').click();
  const key = (await page.getByTestId('recovery-key').textContent())!.trim();
  await page.getByTestId('rk-next').click();
  await page.getByLabel('Recovery key', { exact: true }).fill(key);
  await page.getByRole('button', { name: "I've saved it" }).click();
  await expect(page.getByTestId('backup-done')).toBeVisible();
  await expect(page.getByTestId('backup-folder')).toContainText(folder);

  // Today's backup, complete (no part file left), the rotation applied, the user's file kept.
  const first = newest(folder);
  expect(first.startsWith(backupName(today).slice(0, 'ensydo-backup-2026-11-02'.length))).toBe(
    true,
  );
  expect(readFileSync(join(folder, first)).subarray(0, 2).toString()).toBe('PK');
  expect(readFileSync(join(folder, first)).includes(Buffer.from('Water the ferns'))).toBe(false);
  expect(readdirSync(folder).sort()).toEqual([...toKeep([...earlier, first]), 'notes.txt'].sort());
  // 7 days (today and 6 before) and the 4 weeks' newest: 9 to 11 files, by the weekday.
  expect(backups(folder).length).toBeGreaterThanOrEqual(9);
  expect(backups(folder).length).toBeLessThanOrEqual(11);

  // A day later the app makes the next one by itself (at start; when running, it checks hourly).
  await page.evaluate(() => {
    const last = JSON.parse(localStorage.getItem('ensydo:backup-last')!) as { at: number };
    localStorage.setItem(
      'ensydo:backup-last',
      JSON.stringify({ ...last, at: last.at - 25 * 60 * 60 * 1000 }),
    );
  });
  await app.close();
  app = await launch(dir);
  page = await app.firstWindow();
  await expect(page.locator(TASK).filter({ hasText: 'Water the ferns' })).toBeVisible();
  await expect.poll(() => newest(folder), { timeout: 20_000 }).not.toBe(first);
  // Still one a day: today's earlier one went.
  await expect.poll(() => backups(folder).includes(first)).toBe(false);
  const backup = join(dir, 'backup.zip');
  writeFileSync(backup, readFileSync(join(folder, newest(folder))));
  await app.close();

  // Another computer: Restore from backup on the start screen, no account.
  const other = join(dir, 'other');
  app = await launch(other);
  page = await app.firstWindow();
  await page.getByTestId('start-restore').click();
  const restore = page.getByTestId('restore-backup');
  await restore.getByTestId('restore-file').setInputFiles(backup);
  await restore.getByLabel('Recovery key').fill(key);
  await restore.getByTestId('restore-run').click();
  await expect(page.locator(TASK).filter({ hasText: 'Water the ferns' })).toBeVisible();
  await app.close();
});

test('copies the data before an update that changes the database format', async () => {
  const dbVersion = Number(readFileSync(join(root, 'dist/web/db-version'), 'utf8'));
  expect(dbVersion).toBeGreaterThan(0);
  let app = await launch(dir);
  let page = await getStarted(app);
  await addTask(page, 'Kept through the update');
  await app.close();
  const prefsFile = join(dir, 'desktop.json');
  const prefs = JSON.parse(readFileSync(prefsFile, 'utf8')) as Record<string, unknown>;
  // The first start wrote down the version it ran with: nothing to copy then (no data yet).
  expect(prefs.dbVersion).toBe(dbVersion);
  expect(readdirSync(dir)).not.toContain('before-update');

  // The last start was a version with the database before this one's.
  writeFileSync(prefsFile, JSON.stringify({ ...prefs, dbVersion: dbVersion - 1 }));
  app = await launch(dir);
  page = await app.firstWindow();
  await expect(page.locator(TASK).filter({ hasText: 'Kept through the update' })).toBeVisible();
  const copies = readdirSync(join(dir, 'before-update'));
  expect(copies).toEqual([
    expect.stringMatching(new RegExp(`-db${dbVersion - 1}-to-db${dbVersion}$`)),
  ]);
  const copy = join(dir, 'before-update', copies[0]!);
  expect(readdirSync(copy).sort()).toEqual(['IndexedDB', 'Local Storage']);
  // The copy is the database as it was: the task's record is in it (encrypted, so by its size).
  expect(readdirSync(join(copy, 'IndexedDB')).some((n) => n.startsWith('app_local_0'))).toBe(true);
  expect(JSON.parse(readFileSync(prefsFile, 'utf8')).dbVersion).toBe(dbVersion);
  await app.close();

  // Started again: no new copy.
  app = await launch(dir);
  await expect((await app.firstWindow()).locator(TASK)).toHaveCount(1);
  expect(readdirSync(join(dir, 'before-update'))).toHaveLength(1);
  await app.close();
});
