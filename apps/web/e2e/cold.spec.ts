import { expect, type Page } from '@playwright/test';
import {
  NOT_WARM,
  addTask,
  changeLocalRecord,
  reload,
  setUp,
  syncNow,
  tasks,
  test,
} from './helpers';

/**
 * Makes a completed task look completed 60 days ago, in this device's local data only (as if it
 * had been checked off then): from the next start on it's cold, not read at start.
 */
const completedLongAgo = (page: Page, id: string) =>
  changeLocalRecord(page, id, (r) => {
    const p = r.payload as { fields: { completedAt: string } };
    p.fields.completedAt = new Date(Date.now() - 60 * 86_400_000).toISOString();
    return r;
  });

// @feature:views.show-older
test('tasks completed long ago are read only when something shows them', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-cold-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  for (const title of ['Open one', 'Recent one', 'Old one']) await addTask(a, title);
  // Its link, for later.
  await tasks(a).filter({ hasText: 'Old one' }).getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/\w+$/);
  const link = a.url();
  const id = (await tasks(a).filter({ hasText: 'Old one' }).getAttribute('data-task-id'))!;
  await a.keyboard.press('Escape');
  for (const title of ['Recent one', 'Old one'])
    await tasks(a).filter({ hasText: title }).getByRole('checkbox').click();
  const chip = a.getByTestId('done-filter-chip');
  await expect(chip).toHaveText(/Completed\s*2/);
  // In a Completed section at the end.
  await chip.click();
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  const done = a.getByTestId('completed-list').getByTestId('task-title');
  await expect(done).toHaveText(['Old one', 'Recent one']);

  // Backdated only once the server has the checkoff: a push still on its way came back from the
  // server later and put the real time back.
  await syncNow(a);
  await completedLongAgo(a, id);
  await a.reload();
  // Not read at start, but counted: offered below the recent ones.
  await expect(done).toHaveText(['Recent one']);
  await expect(chip).toHaveText(/Completed\s*2/);
  const older = a.getByTestId('show-older');
  await expect(older).toHaveText('Show older (1)');
  await older.click();
  await expect(done).toHaveText(['Recent one', 'Old one']);
  await expect(older).toHaveCount(0);

  // A link to it opens it.
  await a.reload();
  await expect(done).toHaveText(['Recent one']);
  await a.goto(link);
  await expect(a.locator(`textarea[data-detail-title]${NOT_WARM}`).first()).toHaveValue('Old one');
  await a.getByRole('complementary').getByRole('button', { name: 'Close' }).click();
  await expect(a).not.toHaveURL(/\/t\//);

  // Search offers the old ones too.
  await a.reload();
  await expect(done).toHaveText(['Recent one']);
  await a.getByTestId('sidebar-search').click();
  await a.getByTestId('search-input').fill('one');
  await expect(a.getByTestId('search-task')).toHaveText([/Open one/, /Recent one/]);
  await a.getByTestId('search-completed-too').click();
  await expect(a.getByTestId('search-task')).toHaveText([/Open one/, /Recent one/, /Old one/]);
  await expect(a.getByTestId('search-completed-too')).toHaveCount(0);
  await a.keyboard.press('Escape');

  // Reopened, it's read at start again.
  await tasks(a).filter({ hasText: 'Old one' }).getByRole('checkbox').click();
  await expect(done).toHaveText(['Recent one']);
  // (Once the reopening is stored: it shows before it is, bX2Xckz4.)
  await reload(a);
  await expect(tasks(a).filter({ hasText: 'Old one' })).toBeVisible();
  await expect(a.getByTestId('show-older')).toHaveCount(0);
  await ctx.close();
});
