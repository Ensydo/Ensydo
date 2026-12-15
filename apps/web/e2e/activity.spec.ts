import { expect, type Page } from '@playwright/test';
import { addTask, clippedEdges, fromMore, newList, setUp, syncNow, tasks, test } from './helpers';

/** The tab goes to the background: the activity history waiting on the device is pushed. */
async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
}

// @feature:history.activity @feature:tasks.activity
test('activity history: what both people did, filtered, and per task', async ({ browser }) => {
  test.slow(); // two users and their syncs (AHZerNcu: 36 s on a busy runner)
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-ann-${stamp}`, `e2e-bob-${stamp}`];
  const ctxB = await browser.newContext();
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  // Ann's list with a task and a section, shared with Bob, who accepted (seed.ts: the Share
  // dialog's and Accept's core flows; sharing.spec goes through them in the app).
  const ctxA = await browser.newContext();
  const ann = await ctxA.newPage();
  await setUp(ann, annName, async (s) => {
    const list = await s.list('Groceries', { sections: ['Later'], tasks: ['Milk'] });
    await s.share(list, bob);
    s.open(list);
  });
  await syncNow(bob);
  await bob.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(tasks(bob).filter({ hasText: 'Milk' })).toBeVisible();

  // Ann assigns Milk to Bob; Bob adds Bread, moves Milk to Later and completes it.
  await syncNow(ann);
  await tasks(ann).filter({ hasText: 'Milk' }).getByTestId('task-title').click();
  await fromMore(ann, 'more-assign');
  await ann.getByRole('menuitem', { name: bobName }).click();
  await ann.keyboard.press('Escape');
  await syncNow(ann);
  await syncNow(bob);
  await addTask(bob, 'Bread');
  await tasks(bob).filter({ hasText: 'Milk' }).click({ button: 'right' });
  // (Under More since xwLID0Cr)
  await bob.getByTestId('more-expand').click();
  await bob.getByRole('menuitem', { name: 'Move to section' }).click();
  await bob.getByRole('menuitem', { name: 'Later' }).click();
  await tasks(bob).filter({ hasText: 'Milk' }).getByRole('checkbox').click();

  // Ann's Updates → Activity: everything, newest first, a card per task and day (vdCQhbAj).
  await ann.getByTestId('sidebar-updates').click();
  await ann.getByTestId('updates-tab-activity').click();
  await expect(ann).toHaveURL(/\/activity$/);
  const cards = ann.getByTestId('feed-card');
  const events = ann.getByTestId('history-event');
  const milk = cards.filter({ hasText: 'Milk' });
  // Bob's history waits on his device until the app goes to the background (the completion is
  // written once its animation is done).
  await expect(async () => {
    await hide(bob);
    await syncNow(bob);
    await syncNow(ann);
    await expect(
      milk
        .getByTestId('history-event')
        .filter({ hasText: /completed/i })
        .filter({ hasText: bobName }),
    ).toHaveCount(1, { timeout: 1000 });
  }).toPass();
  // Each card leads with the task's own row (its list and section with it), newest card first.
  await expect(milk).toHaveCount(1);
  await expect(cards.filter({ hasText: 'Bread' })).toHaveCount(1);
  await expect(cards.first()).toContainText('Milk');
  await expect(milk.getByTestId('feed-card-task').getByTestId('task')).toContainText('Later');
  const bread = cards.filter({ hasText: 'Bread' }).getByTestId('history-event');
  await expect(bread).toHaveCount(1);
  await expect(bread.getByTestId('history-who')).toHaveText(bobName);
  await expect(bread).toContainText('Created');
  // Who did it first, then what; one person's changes right after each other share a line.
  await expect(milk.getByTestId('history-who')).toHaveText([bobName, 'You']);
  await expect(milk.getByTestId('history-event')).toContainText([
    'Moved from No section → “Later”, completed',
    `Created, assigned to ${bobName}`,
  ]);
  await expect(milk.getByTestId('history-event').last()).toHaveAttribute('data-entries', '2');
  await ann.screenshot({ path: test.info().outputPath('feed-cards.png') });
  // Today's events say how long ago, not the clock time.
  await expect(events.first().locator('time')).toHaveText(/just now|minutes? ago/);

  // For you: only what others did (Bob's two), the whole feed one click on.
  await ann.getByTestId('sidebar-updates').click();
  await ann.getByTestId('updates-tab-updates').click();
  await expect(ann).toHaveURL(/\/updates$/);
  const forYou = ann.getByTestId('for-you-view');
  await expect(forYou.getByTestId('history-event')).toHaveCount(2);
  const milkNews = forYou.getByTestId('feed-card').filter({ hasText: 'Milk' });
  await expect(milkNews.getByTestId('history-event')).toContainText([
    'Moved from No section → “Later”, completed',
  ]);
  await ann.screenshot({ path: test.info().outputPath('for-you.png') });
  const wide = ann.viewportSize()!;
  await ann.setViewportSize({ width: 390, height: 844 });
  await expect(milkNews.getByTestId('history-event')).toHaveCount(1);
  await ann.screenshot({ path: test.info().outputPath('for-you-phone.png') });
  expect(await clippedEdges(ann, '[data-testid=for-you-view]')).toEqual([]);
  await ann.setViewportSize(wide);
  await ann.getByTestId('for-you-all-activity').click();
  await expect(ann).toHaveURL(/\/activity$/);
  // (The whole feed is under Updates since RDDu4kBq.)
  await expect(ann.getByTestId('updates-tab-activity')).toHaveAttribute('data-state', 'active');

  // Only Bob's: the People chip opens a menu (several at a time), and then says who.
  await ann.getByTestId('history-people').click();
  await ann.getByTestId('history-people-option').filter({ hasText: bobName }).click();
  await ann.keyboard.press('Escape');
  await expect(events).toHaveCount(2);
  await expect(ann.getByTestId('history-people')).toContainText(bobName);
  // A chip turned on, on a phone: its ring isn't cut off by the row that scrolls sideways.
  const size = ann.viewportSize()!;
  await ann.setViewportSize({ width: 390, height: 844 });
  await ann.getByTestId('history-search').focus();
  await expect.poll(() => clippedEdges(ann, '[data-testid=activity-view]')).toEqual([]);
  await ann.setViewportSize(size);
  // Only completions, by anyone ("All" lets the people go).
  await ann.getByTestId('history-people').click();
  await ann.getByTestId('history-people-all').click();
  await ann.keyboard.press('Escape');
  await ann.getByTestId('history-kinds').click();
  await ann.getByTestId('history-kinds-option').filter({ hasText: 'Completed' }).click();
  await ann.keyboard.press('Escape');
  await expect(events).toHaveCount(1);
  await ann.getByTestId('history-clear').click();
  // By title.
  await ann.getByTestId('history-search').fill('bre');
  await expect(events).toHaveCount(1);
  await ann.getByTestId('history-clear').click();

  // A card's task opens beside the feed, without leaving it.
  await milk.getByTestId('task-title').click();
  await expect(ann).toHaveURL(/\/activity\/t\/\w+$/);
  await expect(ann.getByTestId('detail-panel')).toBeVisible();
  await expect(ann.getByTestId('activity-view')).toBeVisible();
  // A task's own history, in its ⋯ menu.
  await ann.getByTestId('task-detail').getByTestId('detail-more').click();
  await ann.getByTestId('more-expand').click();
  await ann.getByTestId('more-activity').click();
  const activity = ann.getByTestId('task-activity');
  await expect(activity.getByTestId('history-event')).toHaveCount(4);
  await expect(activity.getByTestId('history-event').first()).toContainText('Completed');
  await ann.keyboard.press('Escape');
  // Its Move to (from its place in the bottom row, fIfRS3I6) leads on to its place in its list,
  // still open.
  await ann.getByTestId('task-detail').getByTestId('detail-place').click();
  await ann.getByTestId('detail-locate').filter({ hasText: 'Show in Groceries' }).click();
  await expect(ann).toHaveURL(/\/t\/\w+$/);
  await expect(ann).not.toHaveURL(/activity/);
  await expect(ann.getByTestId('activity-view')).toBeHidden();
  await expect(ann.getByTestId('task-detail')).toBeVisible();
  await expect(ann.getByTestId('detail-locate')).toBeHidden();

  // What happens to a list itself: made and moved to the trash; its row opens the trash.
  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Errands');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await ann.getByTestId('list').filter({ hasText: 'Errands' }).click({ button: 'right' });
  await ann.getByRole('menuitem', { name: 'Delete' }).click();
  await ann.getByTestId('sidebar-updates').click();
  await ann.getByTestId('updates-tab-activity').click();
  // (One card, the list's name on top; one line: made and trashed right after each other.)
  const errands = cards.filter({ hasText: 'Errands' });
  await expect(errands).toHaveCount(1);
  await expect(errands.getByTestId('history-event')).toContainText([
    'List created, list moved to the trash',
  ]);
  await errands.getByTestId('history-list-name').click();
  await expect(ann.getByTestId('trashed')).toHaveText([/Errands/]);

  await ctxA.close();
  await ctxB.close();
});
