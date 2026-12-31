import { expect } from '@playwright/test';
import { test, account, openHistory, setUp, settingsTab, tasks } from './helpers';

const HEADER =
  '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"';
const row = (folder: string, list: string, title: string, id: string) =>
  `"${folder}","${list}","${title}","TEXT","","","N","","","","","0","0","","","1","UTC","false","false","","","list","${id}",""`;
const csv = (rows: string[]) => ['"Date: 2026-11-18+0000"', HEADER, ...rows].join('\n');

// @feature:import.ticktick @feature:import.merge-choice
test('TickTick import: every list with Keep · Omit · Archive, a leading emoji as its icon', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-import-lists-${Date.now()}`);
  await account(a, 'Settings');
  await settingsTab(a, 'Import');
  await a.getByTestId('import-source-ticktick').click();
  await a.getByTestId('import-file').setInputFiles({
    name: 'backup.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      csv([
        row('', '🛒 Groceries', 'Milk', 't1'),
        row('', 'Someday', 'Learn Latin', 't2'),
        row('🏠 Home', 'Chores', 'Vacuum', 't3'),
        row('🏠 Home', '2019 Move', 'Boxes', 't4'),
      ]),
    ),
  });
  const preview = a.getByTestId('import-preview');
  await expect(preview).toContainText('Found 4 lists with 4 tasks.');
  // TickTick's backup has no archived or pinned state: the dialog says so.
  await expect(preview).toContainText("doesn't say which lists are archived");

  // Every list, by folder, its emoji shown as its icon, Keep for all at first.
  const groups = a.getByTestId('import-lists');
  await expect(groups.locator('h4')).toHaveText(['Lists', '🏠 Home']);
  await expect(a.getByTestId('import-list-name')).toHaveText([
    'Groceries',
    'Someday',
    'Chores',
    '2019 Move',
  ]);
  const rowOf = (name: string) =>
    a.getByTestId('import-list').filter({ has: a.getByTestId('import-list-name').getByText(name) });
  for (const name of ['Groceries', 'Someday', 'Chores', '2019 Move'])
    await expect(rowOf(name).getByRole('radio', { name: 'Keep', exact: true })).toBeChecked();
  await expect(rowOf('Groceries')).toContainText('🛒');

  await rowOf('Someday').getByRole('radio', { name: 'Omit' }).click();
  await rowOf('2019 Move').getByRole('radio', { name: 'Archive' }).click();
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(a.getByTestId('import-done')).toHaveText('Imported: 3 new lists, 3 tasks.');
  await a.keyboard.press('Escape');

  // (The archived list is a new list too.)
  // Groceries has 🛒 as its icon and not in its name; Someday stayed out; 2019 Move is archived.
  const lists = a.getByTestId('list');
  await expect(lists.filter({ hasText: 'Groceries' }).getByTestId('list-name')).toHaveText(
    'Groceries',
  );
  await expect(lists.filter({ hasText: 'Groceries' })).toContainText('🛒');
  await expect(lists.filter({ hasText: 'Chores' })).toHaveCount(1);
  await expect(lists.filter({ hasText: 'Someday' })).toHaveCount(0);
  await expect(lists.filter({ hasText: '2019 Move' })).toHaveCount(0);
  await expect(a.getByTestId('area-name').getByText('Home', { exact: true })).toBeVisible();
  await openHistory(a, 'Archived lists');
  await a
    .getByTestId('archive')
    .getByRole('button', { name: /2019 Move/ })
    .click();
  await expect(tasks(a)).toHaveText(['Boxes']);
  await ctx.close();
});

// @feature:import.progress
test('import: a progress bar, still there after Settings is closed and opened again', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-import-progress-${Date.now()}`);
  await account(a, 'Settings');
  await settingsTab(a, 'Import');
  await a.getByTestId('import-source-ticktick').click();
  // Enough tasks that the import takes a while.
  const many = Array.from({ length: 3000 }, (_, i) => row('', 'Big', `Task ${i}`, `t${i}`));
  await a.getByTestId('import-file').setInputFiles({
    name: 'backup.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv(many)),
  });
  await a.getByTestId('import-preview').getByRole('button', { name: 'Import' }).click();
  const bar = a.getByTestId('import-progress');
  await expect(bar).toContainText(/\d+ of 3000 tasks/);

  // Closing Settings doesn't stop it: opened again, the bar is back and goes on.
  await a.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await account(a, 'Settings');
  await settingsTab(a, 'Import');
  await a.getByTestId('import-source-ticktick').click();
  await expect(bar.getByRole('progressbar')).toBeVisible();
  // (Read without waiting: the bar goes when the import ends.)
  const now = async () =>
    Number(
      (await bar.getByRole('progressbar').count())
        ? await bar.getByRole('progressbar').getAttribute('aria-valuenow', { timeout: 100 })
        : Infinity,
    );
  const first = await now();
  await expect.poll(now).toBeGreaterThan(first);
  // Done: the bar goes, and the page that was closed meanwhile says how it ended.
  await expect(bar).toHaveCount(0, { timeout: 120_000 });
  await expect(a.getByTestId('import-done')).toHaveText('Imported: 1 new list, 3000 tasks.');
  await a.keyboard.press('Escape');
  await a.getByTestId('list').filter({ hasText: 'Big' }).click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Big');
  await expect(tasks(a).first()).toHaveText('Task 0');
  await ctx.close();
});

// @feature:import.merge-choice
test(
  'import on a narrow phone in German: both answers for a list with the same name fit (NRcqH8CU)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 320, height: 740 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-import-narrow-${Date.now()}`, async (s) => {
      await s.list('Groceries');
    });
    // German, as chosen in Settings (setUp waits for the English Inbox).
    await a.evaluate(() => localStorage.setItem('ensydo:language', 'de'));
    await a.goto('/settings/import');
    await a.getByTestId('import-source-ticktick').click();
    await a.getByTestId('import-file').setInputFiles({
      name: 'backup.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv([row('', 'Groceries', 'Milk', 't1')])),
    });
    const answers = a
      .getByTestId('import-preview')
      .getByRole('radiogroup', { name: 'Groceries' })
      .getByRole('radio');
    await expect(answers).toHaveText(['Beide behalten', 'Zu meiner hinzufügen']);
    for (const answer of await answers.all())
      expect(await answer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await ctx.close();
  },
);
