import { expect, type Page } from '@playwright/test';
import {
  addTask,
  fromMore,
  localRecords,
  setUp,
  syncNow,
  tasks,
  test,
  signedInOnly,
  PASSWORD,
} from './helpers';

/**
 * Updates › For you keeps what others did as New while it's looked at (PBzt9wJM: seen on leave, after some delay): using the app elsewhere doesn't take it as seen (it did:
 * Bob's first visit said "Nothing new" above the very task he'd just been given), a few seconds
 * on the page don't move the rows, and once For you is left it's seen on every device.
 */
// @feature:updates.for-you
test('For you: news stays New while it is looked at, seen once For you is left, everywhere', async ({
  browser,
}) => {
  test.slow(); // two people, three devices, several syncs
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-new-ann-${stamp}`, `e2e-new-bob-${stamp}`];
  const ctxB = await browser.newContext({ serviceWorkers: 'block' });
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  // Ann's list, shared with Bob, who accepted (seed.ts; sharing.spec shares in the app).
  const ctxA = await browser.newContext({ serviceWorkers: 'block' });
  const ann = await ctxA.newPage();
  await setUp(ann, annName, async (s) => {
    const list = await s.list('Weekend trip');
    await s.share(list, bob);
    s.open(list);
  });
  await syncNow(bob);
  await expect(bob.getByTestId('list').filter({ hasText: 'Weekend trip' })).toBeVisible();

  // Ann adds a task, gives it to Bob and asks him something.
  await addTask(ann, 'Check train times');
  await tasks(ann).filter({ hasText: 'Check train times' }).getByTestId('task-title').click();
  await fromMore(ann, 'more-assign');
  await ann.getByRole('menuitem', { name: bobName }).click();
  await fromMore(ann, 'add-comment');
  const detail = ann.getByTestId('task-detail');
  await detail
    .getByTestId('comment-bar')
    .getByLabel('Add a comment')
    .fill('Can you check the 9am train?');
  await ann.keyboard.press('Enter');
  await expect(detail.getByTestId('comment').last()).toContainText('9am train');
  await ann.keyboard.press('Escape');
  await syncNow(ann);

  // Bob's app has it, and he uses the app elsewhere first: back after a while, a click in his
  // lists writes the seen marks at once (lib/seen.ts), which hid it from For you before.
  await syncNow(bob);
  await bob.reload();
  await expect(bob.getByTestId('list').filter({ hasText: 'Weekend trip' })).toBeVisible();
  await bob.getByTestId('list').filter({ hasText: 'Weekend trip' }).click();
  await expect(tasks(bob).filter({ hasText: 'Check train times' })).toBeVisible();
  await expect(async () => {
    // (Written and synced: the seen mark covers the task.)
    await syncNow(bob);
    expect(await seenMarks(bob)).toBeGreaterThan(0);
  }).toPass();

  // Updates › For you: Ann's news, each line with its dot, and a line on top that says so.
  await openForYou(bob);
  const forYou = bob.getByTestId('for-you-view');
  const train = forYou.getByTestId('feed-card').filter({ hasText: 'Check train times' });
  const fresh = forYou.locator('[data-testid=history-event][data-fresh]');
  await expect(train).toBeVisible();
  await expect(train.locator('[data-testid=history-event][data-fresh]')).toContainText([
    /assigned to you/i,
  ]);
  await expect(fresh.getByTestId('history-new-dot').first()).toBeVisible();
  // A comment says what was said, not only "Commented".
  await expect(train.getByTestId('history-quote')).toContainText('Can you check the 9am train?');
  await expect(forYou.getByTestId('for-you-summary')).toContainText(/new changes? since/);
  await expect(forYou.getByTestId('for-you-nothing-new')).toHaveCount(0);
  await bob.screenshot({ path: test.info().outputPath('for-you-new.png') });
  // Looked at for a while: the lines don't change while they're read.
  await bob.waitForTimeout(4000);
  await expect(train.locator('[data-testid=history-event][data-fresh]')).not.toHaveCount(0);
  await expect(forYou.getByTestId('for-you-nothing-new')).toHaveCount(0);

  // Left and back: seen, the same cards in the same place, without dots.
  await bob.getByTestId('updates-tab-reminders').click();
  await expect(bob).toHaveURL(/\/reminders$/);
  await bob.getByTestId('updates-tab-updates').click();
  await expect(forYou.getByTestId('for-you-nothing-new')).toBeVisible();
  await expect(train).toBeVisible();
  await expect(forYou.getByTestId('history-new-dot')).toHaveCount(0);
  await expect(forYou.getByTestId('for-you-summary')).toHaveCount(0);
  await expect(forYou.getByTestId('feed-seen-line')).toHaveCount(0);
  await bob.screenshot({ path: test.info().outputPath('for-you-seen.png') });

  // Something new later: its card goes on top with its dot, a line says where the seen ones
  // start, and the seen card stays as it was below it.
  // (Bob away from For you first: what comes in while it's in view counts as looked at.)
  await bob.getByTestId('updates-tab-reminders').click();
  await expect(bob).toHaveURL(/\/reminders$/);
  await addTask(ann, 'Book the hotel');
  await syncNow(ann);
  await syncNow(bob);
  await bob.getByTestId('updates-tab-updates').click();
  const cards = forYou.getByTestId('feed-card');
  await expect(cards.first()).toContainText('Book the hotel');
  await expect(cards.first()).toHaveAttribute('data-fresh', 'true');
  await expect(cards.nth(1)).toContainText('Check train times');
  await expect(cards.nth(1)).not.toHaveAttribute('data-fresh');
  const items = forYou.locator('[data-testid=feed-cards] > li');
  const order = await items.evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-testid') ?? 'day'),
  );
  // (The new card, the line, then the seen ones: the train's and the list's own.)
  const kinds = order.filter((t) => t !== 'day');
  expect(kinds.slice(0, 2)).toEqual(['feed-card', 'feed-seen-line']);
  expect(kinds.slice(2).every((t) => t === 'feed-card')).toBe(true);
  await bob.screenshot({ path: test.info().outputPath('for-you-seen-line.png') });

  // Bob's other device: seen there too.
  await syncNow(bob);
  const ctxB2 = await browser.newContext({ serviceWorkers: 'block' });
  const bob2 = await ctxB2.newPage();
  await signedInOnly(bob2, bobName);
  await bob2.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await bob2.getByRole('button', { name: 'Unlock', exact: true }).click();
  // A new device: the password's key, then its first sync (FirstSync stands in for the view
  // until it's through) took over 5 s in a full release run (0.662.0, e0kL5I9e), as in setUp.
  await expect(bob2.getByTestId('list').filter({ hasText: 'Weekend trip' })).toBeVisible({
    timeout: 15_000,
  });
  await syncNow(bob2);
  await openForYou(bob2);
  const forYou2 = bob2.getByTestId('for-you-view');
  await expect(forYou2.getByTestId('history-event')).not.toHaveCount(0);
  await expect(forYou2.getByTestId('history-new-dot')).toHaveCount(0);

  await ctxA.close();
  await ctxB.close();
  await ctxB2.close();
});

async function openForYou(page: Page) {
  await page.getByTestId('sidebar-updates').click();
  await page.getByTestId('updates-tab-updates').click();
  await expect(page).toHaveURL(/\/updates$/);
}

/** How many seen marks (lib/seen.ts) the device has, from its local database */
const seenMarks = async (page: Page) =>
  (await localRecords(page)).filter((r) => r.payload?.type === 'seen').length;
