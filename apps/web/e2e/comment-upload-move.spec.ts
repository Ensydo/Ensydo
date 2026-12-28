import { expect } from '@playwright/test';
import { fromMore, keptComments, saved, setUp, tasks, test, viewOptions } from './helpers';

// @feature:comments.add @feature:tasks.move
test('a comment whose file is still uploading as the task moves goes along, with its file (wfgdxuBA)', async ({
  page,
}) => {
  await setUp(page, `e2e-comment-move-upload-${Date.now()}`, async (s) => {
    const home = await s.list('Home', { tasks: ['Plan trip'] });
    await s.list('Holidays');
    s.open(home);
  });
  await viewOptions(page);
  await page.getByRole('radio', { name: 'Side panel' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-bits-floating-content-wrapper]')).toHaveCount(0);
  const row = tasks(page).filter({ hasText: 'Plan trip' });
  const panel = page.getByTestId('detail-panel');
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });

  await row.getByTestId('task-title').click();
  await panel.getByTestId('detail-more').click();
  await page.getByTestId('add-comment').click();
  await panel.getByRole('textbox', { name: 'Add a comment' }).fill('Ask about the ferry');
  await panel.getByTestId('comment-attach-input').setInputFiles({
    name: 'ferry.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Ferry at nine'),
  });
  await panel.getByRole('button', { name: 'Send comment' }).click();
  await expect(panel.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();
  await fromMore(page, 'more-move');
  await page.getByRole('menuitem', { name: 'Holidays', exact: true }).click();
  await expect(row).toHaveCount(0);
  release();
  await saved(page);
  await page.getByTestId('list').filter({ hasText: 'Holidays' }).click();
  await row.getByTestId('task-title').click();
  await expect(panel.getByTestId('comment')).toHaveCount(1);
  await expect(panel.getByTestId('comment')).toContainText('Ask about the ferry');
  const file = panel.getByTestId('comment').getByTestId('attachment');
  await expect(file).toHaveCount(1);
  await file.getByRole('button', { name: 'Open ferry.txt' }).click();
  await expect(page.getByTestId('viewer-text')).toContainText('Ferry at nine');
});

// @feature:comments.draft
test('a comment sent with a file isn’t in the field again when its task was closed meanwhile (wfgdxuBA)', async ({
  page,
}) => {
  await setUp(page, `e2e-comment-upload-close-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Plan trip']),
  );
  const row = tasks(page).filter({ hasText: 'Plan trip' });
  const detail = page.getByTestId('task-detail');
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/spaces/*/files/*', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fallback();
  });
  await row.getByTestId('task-title').click();
  await fromMore(page, 'add-comment');
  await detail.getByRole('textbox', { name: 'Add a comment' }).fill('Ask about the ferry');
  await detail.getByTestId('comment-attach-input').setInputFiles({
    name: 'ferry.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Ferry at nine'),
  });
  await detail.getByRole('button', { name: 'Send comment' }).click();
  await expect(detail.getByRole('progressbar', { name: 'Uploading files' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  release();
  await expect(row.getByTestId('comment-count')).toHaveAttribute('aria-label', '1 comment');
  await saved(page);
  // Nothing of it is left for the field to open with.
  await expect.poll(() => keptComments(page)).toEqual([]);
  await row.getByTestId('task-title').click();
  await expect(detail.getByTestId('comment')).toHaveCount(1);
  await expect(detail.getByText('Ask about the ferry')).toHaveCount(1);
  await expect(detail.getByTestId('comment-open')).toBeVisible();
});
