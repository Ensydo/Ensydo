import { createComment } from '@ensydo/kernel';
import { expect } from '@playwright/test';
import { setUp, syncNow, tasks, test, workerMasterKey } from './helpers';
import { nodeDevice } from './seed';

// Comments as a thread (dz8wcSxX): no comment button in a task's bottom row. The count is a chip:
// a tap goes to the first new comment, the next down to the reply field with the cursor in it. A
// shared list's task shows the comment field at its end; a list of one's own only through ⋯.
// @feature:comments.unread @feature:comments.add
test("phone card: the comment chip goes to the first new comment, then the reply field; a shared list's task has the field, a private one's doesn't", async ({
  browser,
  baseURL,
}) => {
  test.slow(); // two users and their syncs
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const bobCtx = await browser.newContext();
  const bob = await bobCtx.newPage();
  await setUp(bob, `e2e-thread-bob-${stamp}`);
  const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join('\n\n');
  let cake = '';
  let alone = '';
  await setUp(a, `e2e-thread-ann-${stamp}`, async (s) => {
    alone = (await s.list('Alone', { tasks: ['Mine only'] })).path;
    const list = await s.list('Party', { tasks: [{ title: 'Cake', body: long }, 'Band'] });
    cake = list.tasks['Cake']!;
    await s.share(list, bob);
    await createComment(s.engine, cake, { body: 'Lemon?', author: s.userId });
    await s.engine.sync();
    s.open(list);
  });
  // Bob answers twice: new to Ann.
  const { id } = (await (await bob.request.get('/api/me')).json()) as { id: string };
  const theirs = await nodeDevice(bob.request, baseURL!, id, await workerMasterKey());
  for (const body of [`Lemon, yes\n\n${long}`, 'I pick it up']) {
    await createComment(theirs, cake, { body, author: id });
    await new Promise((r) => setTimeout(r, 20));
  }
  await theirs.sync();
  await syncNow(a);
  await a.setViewportSize({ width: 390, height: 800 });
  const detail = a.getByTestId('inline-detail').filter({ visible: true });
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  const open = async (title: string) => {
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await expect(detail.getByLabel('Title', { exact: true })).toHaveValue(title);
  };

  await open('Cake');
  // No comment button in the row; the count is a chip, marked while some are new.
  await expect(detail.getByTestId('comment-reply')).toHaveCount(0);
  const chip = detail.getByTestId('detail-chips').getByTestId('comments-jump');
  await expect(chip).toHaveText('3');
  await expect(chip).toHaveAttribute('data-unread');
  const comment = (text: string) => detail.getByTestId('comment').filter({ hasText: text });
  await expect(comment('Lemon, yes')).not.toBeInViewport();
  // First tap: the first new comment, nothing being written.
  await chip.click();
  await expect(comment('Lemon, yes')).toBeInViewport();
  // (The reply waits as an "Add a comment" button, fIfRS3I6.)
  await expect(detail.getByTestId('comment-open')).toBeVisible();
  await expect(input).toHaveCount(0);
  // (There, not at the end: the newest is below that long one.)
  await expect(comment('I pick it up')).not.toBeInViewport();
  // Next tap: down to the end, the cursor in the reply field, stuck to the bottom.
  await chip.click();
  await expect(input).toBeFocused();
  await expect(detail.getByTestId('comment-bar')).toHaveAttribute('data-sticky-bottom');
  await expect(comment('I pick it up')).toBeInViewport();
  await input.blur();
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // A shared list's task without comments: no chip, the "Add a comment" button at its end; a tap
  // there writes in the field.
  await open('Band');
  await expect(detail.getByTestId('comments-jump')).toHaveCount(0);
  await expect(detail.getByTestId('comment-bar')).toBeVisible();
  await expect(detail.getByTestId('comment-bar')).not.toHaveAttribute('data-sticky-bottom');
  await detail.getByTestId('comment-open').click();
  await expect(input).toBeFocused();
  // Left empty: the button again.
  await input.blur();
  await expect(detail.getByTestId('comment-open')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // A list of one's own: no field until ⋯ → Add a comment.
  await a.goto(alone);
  await open('Mine only');
  await expect(detail.getByTestId('comment-bar')).toHaveCount(0);
  await ctx.close();
  await bobCtx.close();
});
