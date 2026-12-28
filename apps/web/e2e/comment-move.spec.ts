import { expect, type Page } from '@playwright/test';
import { fromMore, reload, saved, setUp, tasks, test, viewOptions } from './helpers';

// @feature:comments.draft @feature:tasks.move
test('a comment begun on a task is still there after the task moved to another list, and back (wfgdxuBA)', async ({
  page,
}) => {
  await setUp(page, `e2e-comment-move-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Plan trip'] });
    await s.list('Holidays');
    s.open(home);
  });
  const row = tasks(page).filter({ hasText: 'Plan trip' });
  const detail = page.getByTestId('task-detail');
  const field = detail.getByRole('textbox', { name: 'Add a comment' });
  const goTo = (name: string) => page.getByTestId('list').filter({ hasText: name }).click();
  const openTask = () => row.getByTestId('task-title').click();

  await openTask();
  await detail.getByTestId('detail-more').click();
  await page.getByTestId('add-comment').click();
  await field.fill('Ask about');
  await saved(page);

  await row.click({ button: 'right' });
  await page.getByTestId('task-menu').getByTestId('more-move').click();
  await page.getByRole('menuitem', { name: 'Holidays', exact: true }).click();
  await expect(row).toHaveCount(0);
  await saved(page);
  await goTo('Holidays');
  await openTask();
  await expect(field).toHaveText('Ask about');

  // Written on there, then the move undone: with what was added.
  await field.press('ControlOrMeta+End');
  await page.keyboard.type(' the ferry');
  await expect(field).toHaveText('Ask about the ferry');
  await page.getByTestId('undo').filter({ visible: true }).click();
  await expect(row).toHaveCount(0);
  await saved(page);
  await goTo('Home');
  await openTask();
  await expect(field).toHaveText('Ask about the ferry');

  // Emptied, it doesn't come back from under one of the IDs the task had before.
  await field.fill('');
  await saved(page);
  await reload(page);
  if (!(await detail.isVisible())) await openTask();
  await expect(detail.getByLabel('Description')).toBeVisible();
  await detail.getByTestId('detail-more').click();
  await page.getByTestId('add-comment').click();
  await expect(field).toBeFocused();
  await expect(field).toHaveText('');
});

// @feature:comments.draft @feature:tasks.move
test('a comment stays in its field, with its files, when the task moves while it is open, and is gone once sent (wfgdxuBA)', async ({
  page,
}) => {
  await setUp(page, `e2e-comment-move-open-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Plan trip', 'Buy bread'] });
    await s.list('Holidays');
    s.open(home);
  });
  await viewOptions(page);
  await page.getByRole('radio', { name: 'Side panel' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-bits-floating-content-wrapper]')).toHaveCount(0);
  const row = (title: string) => tasks(page).filter({ hasText: title });
  const panel = page.getByTestId('detail-panel');
  const title = panel.getByLabel('Title', { exact: true });
  const field = panel.getByRole('textbox', { name: 'Add a comment' });
  const move = async (from: string, to: string) => {
    await row('Plan trip').click({ button: 'right' });
    await page.getByTestId('task-menu').getByTestId('more-move').click();
    await page.getByRole('menuitem', { name: to, exact: true }).click();
    await expect(row('Plan trip'), `gone from ${from}`).toHaveCount(0);
    await saved(page);
    await expect(title).toHaveValue('Plan trip');
  };
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });

  await row('Plan trip').getByTestId('task-title').click();
  await panel.getByTestId('detail-more').click();
  await page.getByTestId('add-comment').click();
  await field.fill('Ask about the ferry');
  await panel.getByTestId('comment-attach-input').setInputFiles({
    name: 'ferry.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Ferry'),
  });
  await move('Home', 'Holidays');
  await expect(field).toHaveText('Ask about the ferry');
  await expect(panel.getByTestId('comment-file')).toHaveCount(1);

  // Sent, and another task opened before its file is up.
  await panel.getByRole('button', { name: 'Send comment' }).click();
  await expect(panel.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();
  await row('Buy bread').getByTestId('task-title').click();
  await expect(title).toHaveValue('Buy bread');
  release();
  await saved(page);
  await page.getByTestId('list').filter({ hasText: 'Holidays' }).click();
  await row('Plan trip').getByTestId('task-title').click();
  await expect(panel.getByTestId('comment').getByTestId('attachment')).toHaveCount(1);
  await panel.getByTestId('comment-open').click();
  await expect(field).toHaveText('');
});

// A moved task has its new ID while the old one is still stored, for a moment, most with a file: a
// done one's old ID looked like another task's then, and what was kept under it stayed (in about
// half the runs).
// @feature:comments.draft @feature:tasks.move
test('a comment begun on a done task and emptied after the task moved does not come back (wfgdxuBA)', async ({
  page,
}) => {
  await setUp(page, `e2e-comment-move-done-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Plan trip'] });
    await s.list('Holidays');
    s.open(home);
  });
  await viewOptions(page);
  await page.getByRole('radio', { name: 'Side panel' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-bits-floating-content-wrapper]')).toHaveCount(0);
  const panel = page.getByTestId('detail-panel');
  const field = panel.getByRole('textbox', { name: 'Add a comment' });
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const copying = page.waitForRequest('**/api/spaces/*/files/*/copy');
  await page.route('**/api/spaces/*/files/*/copy', async (route) => {
    await held;
    await route.fallback();
  });

  await tasks(page).getByTestId('task-title').click();
  await panel.getByTestId('attach-input').setInputFiles({
    name: 'ferry.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Ferry'),
  });
  await expect(panel.getByTestId('attachment')).toHaveCount(1);
  await panel.getByRole('checkbox').first().click();
  await expect(panel.getByRole('checkbox').first()).toBeChecked();
  await panel.getByTestId('detail-more').click();
  await page.getByTestId('add-comment').click();
  await field.fill('Ask about the ferry');
  await saved(page);
  await expect.poll(() => keptComments(page)).toHaveLength(1);

  await fromMore(page, 'more-move');
  await page.getByRole('menuitem', { name: 'Holidays', exact: true }).click();
  await copying;
  // Shown as moved, and the menu's gone, which gives the focus back as it closes.
  await expect(panel.getByRole('button', { name: 'Move to' })).toHaveText(/Holidays/);
  await expect(page.locator('[data-bits-floating-content-wrapper]')).toHaveCount(0);
  release();
  await saved(page);
  await expect(field).toHaveText('Ask about the ferry');
  await field.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await expect(field).toHaveText('');
  await saved(page);
  // Nothing of it under any of the task's IDs, for the field to open with again.
  await expect.poll(() => keptComments(page)).toEqual([]);
});

/** The rows of comments begun, by key (`comment:<task ID>`) */
const keptComments = (page: Page) =>
  page.evaluate(async () => {
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, no) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error ?? new Error('not read'));
      });
    const keys: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      const db = await done(indexedDB.open(name!));
      if (db.objectStoreNames.contains('drafts'))
        keys.push(
          ...((await done(
            db.transaction('drafts').objectStore('drafts').getAllKeys(),
          )) as string[]),
        );
      db.close();
    }
    return keys.filter((k) => k.startsWith('comment:'));
  });
