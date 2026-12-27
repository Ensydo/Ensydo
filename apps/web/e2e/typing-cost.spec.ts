import { expect, type Page } from '@playwright/test';
import type { SeededList, SeedTask } from './seed';
import { NOT_WARM, saved, setUp, syncStatus, test } from './helpers';

/**
 * Typing costs the same in a big account as in a small one. What runs at each pause (the save, the
 * sync, the housekeeping after it) used to go through every task: with 6,000 of them two to four
 * long tasks after each pause, up to 155 ms on a fast desktop, while the user typed on.
 *
 * Counted, not timed: the function calls the page makes (V8's precise coverage), the same on a
 * slow runner as on a fast one. A record copied into the kernel is a few dozen calls.
 */
const day = (i: number) => new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
const tasks = (n: number, name: string): SeedTask[] =>
  Array.from({ length: n }, (_, i) => ({
    title: `${name} ${i}`,
    body: `Notes on ${name} ${i}, with a [link](https://example.com/${i}).`,
    // (Dated ones have reminders to work out.)
    ...(i % 2 ? {} : { start: { date: day((i % 40) + 1), time: null } }),
  }));

/** The calls of typing in the description of a dated task, a few words at a time with pauses */
async function typingCalls(page: Page, user: string, others: number) {
  let list!: SeededList;
  await page.addInitScript(() => {
    localStorage.setItem('ensydo:task-details', JSON.stringify('inline'));
    // Without the motion checks, which users don't run: they look at every row each frame.
    Object.defineProperty(window, '__motionChecks', { get: () => undefined, set: () => {} });
  });
  await setUp(page, user, async (s) => {
    list = await s.list('Project', { tasks: tasks(20, 'Project') });
    await s.list('Archive', { tasks: tasks(others, 'Other') });
    s.open(list);
  });
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced', { timeout: 60_000 });
  await page
    .locator(`main [data-testid=task][data-task-id="${list.tasks['Project 2']}"]${NOT_WARM}`)
    .click({ position: { x: 90, y: 16 } });
  const editor = page
    .locator(`[data-testid=inline-detail]${NOT_WARM} .markdown-editor [contenteditable=true]`)
    .first();
  await editor.click();
  await page.keyboard.press('End');

  /** Some words, then until they're saved and synced, and what follows a sync is done */
  const write = async (words: string) => {
    const pushed = page.waitForResponse(
      (r) => r.url().includes('/sync') && r.request().method() === 'POST',
    );
    await page.keyboard.type(words, { delay: 30 });
    await pushed;
    await saved(page);
    await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced');
    await page.waitForTimeout(1500);
  };
  await write(' warm up');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  await cdp.send('Profiler.takePreciseCoverage');
  for (const words of [' and then some', ' more of it', ' to the end']) await write(words);
  const { result } = await cdp.send('Profiler.takePreciseCoverage');
  await cdp.send('Profiler.stopPreciseCoverage');
  await expect(editor).toContainText('warm up and then some more of it to the end');
  const calls = result.flatMap((s) =>
    s.functions.map((f) => ({ name: f.functionName, n: f.ranges[0]!.count })),
  );
  return {
    total: calls.reduce((sum, c) => sum + c.n, 0),
    most: calls.sort((a, b) => b.n - a.n).slice(0, 8),
  };
}

// @feature:tasks.description
test('typing in a description does no more work in an account of many tasks', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const measure = async (user: string, others: number) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const calls = await typingCalls(await ctx.newPage(), user, others);
    await ctx.close();
    return calls;
  };
  const small = await measure(`typing-small-${Date.now()}`, 20);
  const large = await measure(`typing-large-${Date.now()}`, 1500);
  console.log(`calls while typing: ${small.total} with 40 tasks, ${large.total} with 1,520`);
  expect(large.total, JSON.stringify(large.most)).toBeLessThan(small.total * 1.5);
});
