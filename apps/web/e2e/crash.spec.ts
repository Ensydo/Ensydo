import { expect, type Page } from '@playwright/test';
import { addTask, setUp, tasks, test, viewOptions } from './helpers';

/**
 * Unexpected errors never take the app down (https://app.ensydo.com/t/4HiNRu9v, lib/crash.svelte.ts):
 * a toast says nothing was lost, the failed part is built again and the app goes on; Reload only
 * when a part can't come back. Before, any error in an effect swapped the whole app for
 * SvelteKit's bare "500 Internal Error" page.
 *
 * A guarded part fails on a `ensydo:crash-test` event (CrashProbe.svelte).
 */

function crashIn(page: Page, where: string, how: 'effect' | 'render', sticky = false) {
  return page.evaluate(
    (detail) => dispatchEvent(new CustomEvent('ensydo:crash-test', { detail })),
    {
      where,
      in: how,
      sticky,
    },
  );
}

/** Errors the page logs as uncaught (they'd come back as "Uncaught" or Svelte's own log) */
function pageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

async function noErrorPage(page: Page) {
  await expect(page.getByText('Internal Error')).toHaveCount(0);
  await expect(page.getByTestId('error-page')).toHaveCount(0);
}

test('an effect that throws: a toast says nothing was lost, the list comes back and works', async ({
  page,
}) => {
  await setUp(
    page,
    `e2e-crash-effect-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    (s) => s.tasks(s.inbox, ['Before the crash']),
  );
  const errors = pageErrors(page);

  await crashIn(page, 'list', 'effect');

  const toast = page.getByTestId('crash-toast');
  await expect(toast).toContainText('Something went wrong');
  await expect(toast).toContainText('Nothing was lost');
  // The app goes on: no Reload offered.
  await expect(toast.getByRole('button', { name: 'Reload' })).toHaveCount(0);
  await noErrorPage(page);
  // The list is built again with what it had, and takes new tasks.
  await expect(tasks(page).filter({ hasText: 'Before the crash' })).toBeVisible();
  await addTask(page, 'After the crash');
  await expect(tasks(page).filter({ hasText: 'After the crash' })).toBeVisible();
  // Caught by the part's boundary: never an uncaught error.
  expect(errors).toEqual([]);
  // The toast goes by itself.
  await expect(toast).toHaveCount(0, { timeout: 10_000 });
});

test("a leaf that throws while rendering (the open task's panel): the rest stays, the panel comes back", async ({
  page,
}) => {
  await setUp(page, `e2e-crash-leaf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, (s) =>
    s.tasks(s.inbox, ['Open me']),
  );
  await viewOptions(page);
  await page.getByRole('radio', { name: 'Side panel' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await tasks(page).filter({ hasText: 'Open me' }).getByTestId('task-title').click();
  const panel = page.getByTestId('detail-panel');
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Open me');

  await crashIn(page, 'card', 'render');

  await expect(page.getByTestId('crash-toast')).toContainText('Nothing was lost');
  await noErrorPage(page);
  // The list never went (only the panel was built again), and the panel shows the task again.
  await expect(tasks(page).filter({ hasText: 'Open me' })).toBeVisible();
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Open me');
  await panel.getByLabel('Title', { exact: true }).fill('Still editable');
  await expect(tasks(page).filter({ hasText: 'Still editable' })).toBeVisible();
});

test('the whole page throws: it is built again, the app goes on', async ({ page }) => {
  await setUp(page, `e2e-crash-page-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, (s) =>
    s.tasks(s.inbox, ['Survives']),
  );

  await crashIn(page, 'page', 'effect');

  await expect(page.getByTestId('crash-toast')).toContainText('Nothing was lost');
  await noErrorPage(page);
  await expect(tasks(page).filter({ hasText: 'Survives' })).toBeVisible();
  await addTask(page, 'Added after');
  await expect(tasks(page).filter({ hasText: 'Added after' })).toBeVisible();
});

test('a part that keeps failing stays away: Reload is offered, the rest still works, Reload brings it back', async ({
  page,
}) => {
  await setUp(
    page,
    `e2e-crash-sticky-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    (s) => s.tasks(s.inbox, ['Still here']),
  );

  await crashIn(page, 'list', 'effect', true);

  const toast = page.getByTestId('crash-toast');
  await expect(toast).toContainText('Part of the app stopped working');
  await expect(toast).toContainText('Nothing was lost');
  const reload = toast.getByRole('button', { name: 'Reload' });
  await expect(reload).toBeVisible();
  await noErrorPage(page);
  // The sidebar is another part: it still works.
  await expect(page.getByTestId('view').filter({ hasText: 'Today' })).toBeVisible();

  await reload.click();
  await expect(tasks(page).filter({ hasText: 'Still here' })).toBeVisible();
  await expect(toast).toHaveCount(0);
});

test('an error in an event handler: the toast, the app never stopped', async ({ page }) => {
  await setUp(
    page,
    `e2e-crash-uncaught-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    (s) => s.tasks(s.inbox, ['Untouched']),
  );

  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error('crash test (uncaught)');
    }),
  );

  const toast = page.getByTestId('crash-toast');
  await expect(toast).toContainText('Something went wrong');
  await expect(toast.getByRole('button', { name: 'Reload' })).toHaveCount(0);
  await expect(tasks(page).filter({ hasText: 'Untouched' })).toBeVisible();
  // Closed by hand.
  await toast.getByRole('button', { name: 'Close' }).click();
  await expect(toast).toHaveCount(0);
});
