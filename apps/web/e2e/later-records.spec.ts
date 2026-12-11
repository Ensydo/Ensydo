import { expect, type Page } from '@playwright/test';
import {
  NOT_WARM,
  addTask,
  changeLocalRecord,
  historyTool,
  setUp,
  syncNow,
  tasks,
  test,
} from './helpers';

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

/** The records the page read after its first screen (data.svelte.ts `ensydo:later`), once done */
const laterRead = (page: Page) =>
  page.evaluate(
    () =>
      (performance.getEntriesByName('ensydo:later')[0] as PerformanceMark | undefined)?.detail
        ?.records as number | undefined,
  );

// ZnGKmo13: history chunks and the comments of tasks done long ago aren't read at start, only
// after the first screen; everything that shows them still sees them.
test("an old task's comments and history show after the start, and a new comment on it", async ({
  browser,
}) => {
  test.slow(); // two users and their syncs
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-later-ann-${stamp}`, `e2e-later-bob-${stamp}`];
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bob = await ctxB.newPage();
  await setUp(bob, bobName);
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ann = await ctxA.newPage();
  await setUp(ann, annName, async (s) => {
    const list = await s.list('Project');
    await s.share(list, bob);
    s.open(list);
  });
  await ann.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
  await ann.reload();

  // Ann writes a task, comments on it and checks it off.
  await addTask(ann, 'Old one');
  const row = tasks(ann).filter({ hasText: 'Old one' });
  const id = (await row.getAttribute('data-task-id'))!;
  await row.getByTestId('task-title').click();
  await expect(ann).toHaveURL(/\/t\/\w+$/);
  const link = ann.url();
  const detail = ann.getByTestId('detail-panel');
  await detail.getByTestId('detail-more').click();
  await ann.getByTestId('add-comment').click();
  await detail.getByRole('textbox', { name: 'Add a comment' }).fill('Notes from back then');
  await ann.keyboard.press('Enter');
  await expect(detail.getByTestId('comment')).toContainText('Notes from back then');
  await ann.keyboard.press('Escape');
  await row.getByRole('checkbox').click();
  await expect(ann.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);
  // In a Completed section at the end (where "Show older" is offered).
  const chip = ann.getByTestId('done-filter-chip');
  await chip.click();
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  // (Its history is written once the checkoff's motion is done, pushed when the app hides.)
  await ann.waitForTimeout(1000);
  await hide(ann);
  await syncNow(ann);
  // Done 60 days ago, on this device: cold from the next start, and its comment with it.
  await changeLocalRecord(ann, id, (r) => {
    (r.payload as { fields: { completedAt: string } }).fields.completedAt = new Date(
      Date.now() - 60 * 86_400_000,
    ).toISOString();
    return r;
  });
  await ann.reload();
  await expect(ann.getByTestId('show-older')).toHaveText('Show older (1)');
  // Its comment and the list's history came after the first screen.
  await expect.poll(() => laterRead(ann)).toBeGreaterThanOrEqual(2);

  // History › Activity has them: the comment, and the checkoff from the history chunk.
  await historyTool(ann);
  await ann.getByTestId('history-tab-activity').click();
  const card = ann.getByTestId('feed-card').filter({ hasText: 'Old one' });
  // (One card; the comment has its own line, the checkoff after it.)
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId('history-event').filter({ hasText: /commented/i })).toHaveCount(1);
  await expect(card.getByTestId('history-event').filter({ hasText: /completed/i })).toHaveCount(1);
  // Named and opened like any task, though it's cold (not "A deleted task").
  await card.getByTestId('task-title').click();
  await expect(ann.getByTestId('detail-panel').getByTestId('comment')).toContainText(
    'Notes from back then',
  );

  // The task, opened by its link, has its comment.
  await ann.reload();
  await ann.goto(link);
  await expect(ann.locator(`textarea[data-detail-title]${NOT_WARM}`).first()).toHaveValue(
    'Old one',
  );
  await expect(ann.getByTestId('detail-panel').getByTestId('comment')).toContainText(
    'Notes from back then',
  );

  // Bob comments on it: For you tells Ann, though the task is long done on her device.
  await ann.goto(link.replace(/\/t\/\w+$/, ''));
  await syncNow(bob);
  await bob.getByTestId('list').filter({ hasText: 'Project' }).click();
  await bob.getByTestId('done-filter-chip').click();
  await bob.getByTestId('done-filter-chip').click();
  await bob.getByTestId('completed-list').getByTestId('task-title').click();
  const bobDetail = bob.getByTestId('task-detail');
  await bobDetail.getByTestId('detail-more').click();
  await bob.getByTestId('add-comment').click();
  await bobDetail.getByRole('textbox', { name: 'Add a comment' }).fill('Picked it up again');
  await bob.keyboard.press('Enter');
  await expect(bobDetail.getByTestId('comment')).toHaveCount(2);
  await syncNow(bob);
  await ann.getByTestId('sidebar-updates').click();
  await ann.getByTestId('updates-tab-updates').click();
  const news = ann
    .getByTestId('for-you-view')
    .getByTestId('feed-card')
    .filter({ hasText: 'Old one' })
    .locator('[data-testid=history-event][data-fresh]');
  await expect(async () => {
    await syncNow(ann);
    await expect(news.filter({ hasText: bobName })).toHaveCount(1, { timeout: 1000 });
  }).toPass();
  await ctxA.close();
  await ctxB.close();
});
