import { expect, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

const detail = (page: Page) => page.getByTestId('task-detail');
const field = (page: Page) => detail(page).getByRole('textbox', { name: 'Add a comment' });
const sent = (page: Page) => detail(page).getByTestId('comment');

/** The task open, up to the cursor in its comment field */
async function begin(page: Page, name: string) {
  await setUp(page, `e2e-${name}-${Date.now()}`, (s) => s.tasks(s.inbox, ['Groceries']));
  await tasks(page).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  await detail(page).getByRole('button', { name: 'More' }).click();
  await page.getByTestId('add-comment').click();
  await expect(field(page)).toBeFocused();
}

// @feature:comments.draft
test('a comment being written keeps its last words over a reload, and not once emptied (wfgdxuBA)', async ({
  page,
}) => {
  await begin(page, 'comment-typed');
  await page.keyboard.type('Half a line');
  await page.reload();
  await expect(field(page)).toHaveText('Half a line');
  await field(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.reload();
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue('Groceries');
  await expect(detail(page).getByText('Half a line')).toHaveCount(0);
});

// @feature:comments.draft
test('a comment sent right before a reload is there once, and not in the field again (wfgdxuBA)', async ({
  page,
}) => {
  await begin(page, 'comment-sent');
  await page.keyboard.type('Oat milk');
  await page.keyboard.press('Enter');
  // Again, nothing of it being left for the second start
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(sent(page)).toHaveText([/Oat milk/]);
    await expect(detail(page).getByTestId('comment-open')).toBeVisible();
  }
});
