import { expect, type Browser, type Page } from '@playwright/test';
import { test, fromMore, holdWrites, saved, setUp, syncNow, tasks, toast } from './helpers';

/*
 * An edit runs when its turn comes in the queue, after the edits before it: once the details have
 * closed, their task is gone, and an edit that read it only then threw ("Your last change wasn't
 * saved", n9VRKRnK; dldyHTzs for files and comments, attachments.spec). The lint rule
 * ensydo-edit/late-props keeps components from it; these are the ones a person can hit.
 */

async function device(browser: Browser, name: string, seed?: Parameters<typeof setUp>[2]) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await setUp(page, name, seed);
  return { ctx, page };
}

/** Opens the details' ⋯ menu with everything in it */
async function more(page: Page) {
  await page.getByTestId('task-detail').getByTestId('detail-more').click();
  await page.getByTestId('more-expand').waitFor();
  if (!(await page.getByTestId('more-follow').isVisible()))
    await page.getByTestId('more-expand').click();
}

/** An edit waiting in the queue: `row`'s checkbox ticked while writes are held */
async function busyQueue(page: Page, row: string) {
  const release = await holdWrites(page);
  await tasks(page).filter({ hasText: row }).getByRole('checkbox').click();
  return release;
}

// @feature:tasks.instant-edits
test('the details closed while their edits wait: read mark and follow are kept (n9VRKRnK)', async ({
  browser,
}) => {
  test.slow(); // two users and their syncs
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-late-ann-${stamp}`, `e2e-late-bob-${stamp}`];
  const { ctx: ctxB, page: bob } = await device(browser, bobName);
  // Ann's list, shared with Bob (Follow is only there with others in it), who accepted (seed.ts;
  // sharing.spec shares in the app). She comments on a task.
  const { ctx: ctxA, page: ann } = await device(browser, annName, async (s) => {
    const list = await s.list('Trip', { tasks: ['Pack bags', 'Socks', 'Tickets'] });
    await s.share(list, bob);
    s.open(list);
  });
  await syncNow(bob);
  await bob.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(bob).filter({ hasText: 'Pack bags' })).toBeVisible();

  await tasks(ann).filter({ hasText: 'Pack bags' }).getByTestId('task-title').click();
  await fromMore(ann, 'add-comment');
  const annBar = ann.getByTestId('task-detail').getByTestId('comment-bar');
  await annBar.getByLabel('Add a comment').fill('Passports?');
  await annBar.getByRole('button', { name: 'Send comment' }).click();
  await expect(ann.getByTestId('task-detail').getByTestId('comment')).toHaveCount(1);
  await ann.keyboard.press('Escape');
  await syncNow(ann);
  await syncNow(bob);
  const bags = tasks(bob).filter({ hasText: 'Pack bags' });
  await expect(bags.getByTestId('comment-count')).toHaveAttribute('data-unread', '1');
  const detail = bob.getByTestId('task-detail');

  // Opened with an edit ahead in the queue and closed before its turn: the comment is read.
  let release = await busyQueue(bob, 'Socks');
  await bags.getByTestId('task-title').click();
  await expect(detail.getByTestId('comment')).toHaveCount(1);
  await bob.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await release();
  await saved(bob);
  await expect(toast(bob, "wasn't saved")).toHaveCount(0);
  await expect(bags.getByTestId('comment-count')).not.toHaveAttribute('data-unread');

  // Follow chosen with an edit ahead of it, and the details closed before its turn.
  await bags.getByTestId('task-title').click();
  release = await busyQueue(bob, 'Tickets');
  await more(bob);
  await bob.getByTestId('more-follow').click();
  await bob.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await release();
  await saved(bob);
  await expect(toast(bob, "wasn't saved")).toHaveCount(0);
  await bags.getByTestId('task-title').click();
  await more(bob);
  await expect(bob.getByTestId('more-follow')).toContainText('Unfollow');

  await ctxA.close();
  await ctxB.close();
});
