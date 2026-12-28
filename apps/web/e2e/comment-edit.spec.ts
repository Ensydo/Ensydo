import { createComment } from '@ensydo/kernel';
import { expect } from '@playwright/test';
import { saved, setUp, tasks, test } from './helpers';

// @feature:comments.reply-edit-delete
test("a comment's edit that wasn't saved is there again when the task is opened, until it's cancelled or saved (zrVb0iBW)", async ({
  page,
}) => {
  await setUp(page, `e2e-comment-edit-${Date.now()}`, async (s) => {
    const list = await s.list('Party', { tasks: ['Cake'] });
    await createComment(s.engine, list.tasks['Cake']!, { body: 'Lemon', author: s.userId });
    await s.engine.sync();
    s.open(list);
  });
  const detail = page.getByTestId('task-detail');
  const edit = detail.getByTestId('comment-edit').getByRole('textbox');
  const body = detail.getByTestId('comment-body');
  const openTask = () => tasks(page).filter({ hasText: 'Cake' }).getByTestId('task-title').click();
  const startEdit = async () => {
    await detail.getByTestId('comment').hover();
    await detail.getByTestId('comment').getByRole('button', { name: 'Comment menu' }).click();
    await page.getByRole('menuitem', { name: 'Edit comment' }).click();
    await expect(edit).toBeFocused();
  };
  const again = async () => {
    await saved(page);
    await page.reload();
    if (!(await detail.isVisible())) await openTask();
  };
  await openTask();
  await startEdit();
  await page.keyboard.type(' or orange');
  await expect(edit).toHaveText('Lemon or orange');
  await again();
  await expect(edit).toHaveText('Lemon or orange');
  await expect(edit).not.toBeFocused();

  await detail.getByRole('button', { name: 'Cancel' }).click();
  await expect(body).toHaveText('Lemon');
  await again();
  await expect(body).toHaveText('Lemon');

  await startEdit();
  await page.keyboard.type(' or lime');
  await again();
  await expect(edit).toHaveText('Lemon or lime');
  await detail.getByRole('button', { name: 'Save' }).click();
  await expect(body).toHaveText('Lemon or lime');
  await again();
  await expect(body).toHaveText('Lemon or lime');
});
