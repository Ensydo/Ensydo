import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { test, account, addTask, newList, setUp, settingsTab, tasks } from './helpers';

const fixture = (name: string) =>
  readFileSync(new URL(`../src/lib/test-fixtures/${name}`, import.meta.url));

// @feature:import.ics @feature:import.merge-choice
test('import .ics files: errors per file, names you already have, one list per file', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-import-ics-${Date.now()}`);
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Haushalt');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Haushalt');
  await addTask(a, 'Fenster putzen');

  await account(a, 'Settings');
  await settingsTab(a, 'Import');
  await a.getByTestId('import-source-ics').click();
  const file = a.getByTestId('import-ics-file');
  await file.setInputFiles([
    { name: 'notes.ics', mimeType: 'text/calendar', buffer: Buffer.from('hello') },
    { name: 'haushalt.ics', mimeType: 'text/calendar', buffer: fixture('nextcloud-tasks.ics') },
    { name: 'Aufgaben.ics', mimeType: 'text/calendar', buffer: fixture('thunderbird.ics') },
  ]);
  await expect(a.getByRole('alert')).toContainText("notes.ics isn't an iCalendar file");
  const preview = a.getByTestId('import-ics-preview');
  await expect(preview).toContainText('Found 2 lists with 7 tasks.');
  await preview.getByRole('radio', { name: 'Add to mine' }).click();
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(a.getByTestId('import-ics-done')).toHaveText('Imported: 1 new list, 7 tasks.');
  await a.keyboard.press('Escape');

  // Haushalt got the open tasks next to its own; Thunderbird's file is a list of its own.
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Haushalt');
  for (const title of ['Fenster putzen', 'Müll rausbringen', 'Steuererklärung abgeben'])
    await expect(tasks(a).filter({ hasText: title })).toHaveCount(1);
  await expect(tasks(a).filter({ hasText: 'Alte Fahrradreifen' })).toHaveCount(0);
  await a.getByTestId('list').filter({ hasText: 'Aufgaben' }).click();
  await expect(tasks(a)).toHaveText([/Zahnarzt anrufen/, /Ölwechsel/]);
  await ctx.close();
});
