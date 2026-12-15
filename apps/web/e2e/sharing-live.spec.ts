import { expect, type Page } from '@playwright/test';
import { test, setUp, syncNow, tasks, newList, addTask, syncStatus } from './helpers';

// The owner has the shared list open while the invitee accepts and writes the first task: it
// shows up live, without a reload or a manual sync. In the walkthrough (770coNuj)
// the server restarted for a deploy just before: one stream reconnected into a 502, after
// which EventSource gives up for good, and the app only polled (every 30 s, then 60, 120) until
// a reload. Here the owner's stream drops and its reconnect is refused the same way.
// @feature:share.live
test("the invitee's first change after accepting reaches the owner live (770coNuj)", async ({
  browser,
}) => {
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-livea-${stamp}`, `e2e-liveb-${stamp}`];
  const device = async (name: string, before?: (page: Page) => Promise<void>) => {
    const page = await (await browser.newContext()).newPage();
    await before?.(page);
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
    });
    const stream = page.waitForResponse((r) => r.url().endsWith('/api/sync/events'));
    await setUp(page, name);
    await stream;
    return { page, errors };
  };
  // Ann's first stream ends right after "ready" (the server going away); EventSource's
  // reconnect waits until `release`, then gets the 502 of a restarting server. Then the real one.
  let streams = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const { page: ann, errors: annErrors } = await device(annName, async (page) => {
    await page.route('**/api/sync/events', async (route) => {
      const n = ++streams;
      if (n === 1)
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
          body: 'retry: 200\n\nevent: ready\ndata: {}\n\n',
        });
      if (n > 2) return route.fallback();
      await held;
      await route.fulfill({ status: 502, body: 'Bad Gateway' });
    });
  });
  const refused = ann.waitForResponse(
    (r) => r.url().endsWith('/api/sync/events') && r.status() === 502,
    { timeout: 120_000 },
  );
  const { page: bob, errors: bobErrors } = await device(bobName);

  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Beach');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Beach');
  await addTask(ann, 'Towels');
  await syncNow(ann);
  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await ann.getByLabel('Email of the person to share with').fill(`${bobName}@example.test`);
  await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ann.getByTestId('invited')).toContainText(`${bobName}@example.test`);
  await ann.keyboard.press('Escape');
  await expect(syncStatus(ann)).toHaveAttribute('data-state', 'synced');

  // The server restarts for a deploy: Ann's stream drops, and its reconnect gets a 502.
  release();
  await refused;
  await expect(syncStatus(ann)).toHaveAttribute('data-state', 'synced');
  // Her own syncs (after edits, a join's news) would bring Bob's task along by chance: it has to
  // come while she's idle, at a person's pace like in the walkthrough (Bob wrote 15 s after).
  let lastPull = Date.now();
  ann.on('request', (r) => {
    if (r.url().endsWith('/api/sync/pull')) lastPull = Date.now();
  });
  const idle = () =>
    expect.poll(() => Date.now() - lastPull, { timeout: 20_000 }).toBeGreaterThan(3_000);
  await idle();

  // From here on Ann only looks: no sync button, no reload.
  await expect(bob.getByTestId('invitation')).toContainText('“Beach”', { timeout: 15_000 });
  await bob.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  await bob.getByTestId('list').filter({ hasText: 'Beach' }).click();
  await expect(tasks(bob).filter({ hasText: 'Towels' })).toBeVisible();
  await idle();
  await addTask(bob, 'Buy sunscreen');
  await expect(syncStatus(bob)).toHaveAttribute('data-state', 'synced');

  await expect(tasks(ann).filter({ hasText: 'Buy sunscreen' })).toBeVisible({ timeout: 5_000 });
  // And it goes on working both ways.
  await addTask(ann, 'Umbrella');
  await expect(tasks(bob).filter({ hasText: 'Umbrella' })).toBeVisible({ timeout: 5_000 });
  const accept404 = (e: string[]) => e.filter((m) => /accept/i.test(m) && /404/.test(m));
  expect.soft(accept404(annErrors)).toEqual([]);
  expect.soft(accept404(bobErrors)).toEqual([]);
});
