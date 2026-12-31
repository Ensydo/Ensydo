import { expect } from '@playwright/test';
import { addTask, setUp, tasks, test } from './helpers';

// @feature:search.search
test('search finds a task by its comments, also one written after a search', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-comments-${Date.now()}`);
  await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
  await a.reload();
  await addTask(a, 'Plan the trip');
  await addTask(a, 'Water the plants');

  const popup = a.getByTestId('search-dialog');
  const field = popup.getByTestId('search-input');
  // Searched once before the comment exists: what search keeps of a task must not go stale.
  await a.getByTestId('sidebar-search').click();
  await field.fill('zoe');
  await expect(popup.getByRole('listbox').getByText('No tasks found.')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(popup).toBeHidden();

  await tasks(a).filter({ hasText: 'Plan the trip' }).getByTestId('task-title').click();
  const detail = a.getByTestId('detail-panel');
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('add-comment').click();
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  await input.fill('Ask Zoë about the train tickets');
  await a.keyboard.press('Enter');
  await expect(detail.getByTestId('comment')).toContainText('Ask Zoë about the train tickets');
  await a.keyboard.press('Escape');

  // Found by a word only the comment has (no case, no accents): the comment's bit shows under
  // the title, as a description's would, the word marked as written.
  await a.getByTestId('sidebar-search').click();
  await field.fill('zoe train');
  await expect(popup.getByTestId('search-task')).toHaveText([/Plan the trip/]);
  await expect(popup.getByTestId('search-context')).toHaveText('Ask Zoë about the train tickets');
  await expect(popup.getByTestId('search-mark')).toHaveText(['Zoë', 'train']);
  // A word in the title: no context line, as before.
  await field.fill('trip');
  await expect(popup.getByTestId('search-task')).toHaveText([/Plan the trip/]);
  await expect(popup.getByTestId('search-context')).toHaveCount(0);
  // Chosen, it opens.
  await field.fill('tickets');
  await a.keyboard.press('Enter');
  await expect(popup).toBeHidden();
  await expect(detail.getByTestId('comment')).toContainText('train tickets');

  await ctx.close();
});
