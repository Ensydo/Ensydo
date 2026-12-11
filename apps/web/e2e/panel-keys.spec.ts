import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask, viewOptions } from './helpers';

/**
 * (lfas9EI0) Desktop, tasks opening in the side panel: a click beside the panel leaves no caret
 * behind, so T, N and the other keys work. Only a click on a row's title edits it in the row
 * (fL2fwmHL).
 */
test.use({ viewport: { width: 1280, height: 900 } });

const row = (a: Page, t: string) => tasks(a).filter({ hasText: t });
/** A click on the row, right of its title */
async function clickRow(a: Page, t: string) {
  const r = (await row(a, t).boundingBox())!;
  await a.mouse.click(r.x + r.width - 40, r.y + r.height / 2);
}
const writing = (a: Page) =>
  a.evaluate(() => !!document.activeElement?.closest('input, textarea, [contenteditable=true]'));

test('a click beside the side panel lets go of the caret, so T adds a task', async ({
  page: a,
}) => {
  await setUp(a, `e2e-panel-keys-${Date.now()}`, async (s) => s.open(await s.list('Garden')));
  for (const t of ['Mow the lawn', 'Prune the roses', 'Seeds https://example.com'])
    await addTask(a, t);
  await viewOptions(a);
  await a.getByRole('radio', { name: 'Side panel' }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByRole('menu')).toHaveCount(0);
  const panel = a.getByTestId('detail-panel');

  // Opened from its row, not its title: the panel shows it and nothing has the caret.
  await clickRow(a, 'Mow the lawn');
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Mow the lawn');
  // (Its title editable in its row: where the focus went before lfas9EI0.)
  await expect(row(a, 'Mow the lawn').locator('[data-row-title-field]')).toBeVisible();
  await expect.poll(() => writing(a)).toBe(false);

  // Writing in the panel's description, then another row clicked: the caret goes, T adds a task.
  await panel.getByLabel('Description').click();
  await expect.poll(() => writing(a)).toBe(true);
  await clickRow(a, 'Prune the roses');
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Prune the roses');
  await expect(row(a, 'Prune the roses').locator('[data-row-title-field]')).toBeVisible();
  await expect.poll(() => writing(a)).toBe(false);
  await a.mouse.move(1, 1);
  await a.keyboard.press('t');
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(row(a, 'Prune the roses').getByTestId('task-title')).toHaveText('Prune the roses');

  // A title with a link is edited in the panel: a click on its row doesn't focus it there either.
  await clickRow(a, 'Seeds');
  await expect(panel).toContainText('example.com');
  await expect.poll(() => writing(a)).toBe(false);

  // A click on the title itself still edits it right there.
  const title = row(a, 'Mow the lawn').getByTestId('task-title');
  await title.click();
  await expect(title).toBeFocused();
});
