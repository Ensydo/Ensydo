import { expect, type Page } from '@playwright/test';
import {
  emailOf,
  test,
  setUp,
  anotherDevice,
  addTask,
  fromMore,
  newList,
  tasks,
  syncNow,
  syncStatus,
  memberAction,
} from './helpers';

/** Another device of the same account, unlocked */
async function secondDevice(browser: import('@playwright/test').Browser, user: string) {
  const b = await (await browser.newContext()).newPage();
  await anotherDevice(b, user);
  return b;
}

/** Counts the page's pulls from now on */
function pulls(page: Page) {
  const seen = { n: 0, last: Date.now() };
  page.on('request', (r) => {
    if (!r.url().endsWith('/api/sync/pull')) return;
    seen.n++;
    seen.last = Date.now();
  });
  return seen;
}

// @feature:sync.live
test('with the event stream up nothing is polled, and a change from another device arrives through it (GBglQtLj)', async ({
  browser,
}) => {
  const user = `e2e-live-${Date.now()}`;
  const a = await (await browser.newContext()).newPage();
  // The page's clock runs as usual, but can skip ahead: the idle wait below takes no real time
  // (it waited 40 s, the suite's slowest test).
  await a.clock.install();
  const ready = a.waitForResponse((r) => r.url().endsWith('/api/sync/events'));
  await setUp(a, user);
  await ready;
  const b = await secondDevice(browser, user);

  // The new device's own first pushes (its device record, …) tell this one to sync: wait until
  // that's over, then idle for longer than the old 30 s timer (but under SyncPoll's STALE_MS of
  // 60 s since the stream was last heard, as the server's pings don't come in skipped time): not
  // a single pull.
  const count = pulls(a);
  await expect.poll(() => Date.now() - count.last, { timeout: 30_000 }).toBeGreaterThan(5_000);
  const before = count.n;
  await a.clock.runFor(35_000);
  await a.waitForTimeout(500);
  expect(count.n - before).toBe(0);

  // The stream says "sync": it shows up within moments.
  await addTask(b, 'Written on the other device');
  await expect(tasks(a).filter({ hasText: 'Written on the other device' })).toBeVisible({
    timeout: 10_000,
  });
  expect(count.n).toBeGreaterThan(0);
});

// @feature:sync.live
test('with the event stream cut, a change from another device still arrives by polling (GBglQtLj)', async ({
  browser,
}) => {
  const user = `e2e-nostream-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const a = await (await browser.newContext()).newPage();
  await a.clock.install();
  // No stream for this device, ever.
  await a.route('**/api/sync/events', (route) => route.abort());
  await setUp(a, user);
  const b = await secondDevice(browser, user);

  await addTask(b, 'Sent while the stream is down');
  await syncNow(b);
  const count = pulls(a);
  // Polls come 15–45 s apart at first, then 30–90 s (BACKOFF_MS, spread ±50 %), counted from the
  // last sync: under load the first one may already have come while B set up, before its task
  // was there (lwYck1l0: a single 31 s skip missed the next). Skip ahead a poll's worth at a time,
  // up to the longest pause there is.
  const sent = tasks(a).filter({ hasText: 'Sent while the stream is down' });
  for (let skipped = 0; skipped < 3 * 60_000 && !(await sent.count()); skipped += 15_000) {
    await a.clock.runFor(15_000);
    await expect(sent)
      .toBeVisible({ timeout: 1000 })
      .catch(() => {});
  }
  await expect(sent).toBeVisible();
  expect(count.n).toBeGreaterThan(0);
});

// @feature:share.live
test('shares and members reach open devices by the stream; pulls that bring none ask for no shares (bsmFTrcA)', async ({
  browser,
}) => {
  test.slow(); // two users, three devices
  const stamp = Date.now();
  const [annName, bobName] = [`e2e-lann-${stamp}`, `e2e-lbob-${stamp}`];
  const open = async (name: string) => {
    const page = await (await browser.newContext()).newPage();
    const ready = page.waitForResponse((r) => r.url().endsWith('/api/sync/events'));
    await setUp(page, name);
    await ready;
    return page;
  };
  const ann = await open(annName);
  const bob = await open(bobName);
  // Ann's other device: open, never touched until it's checked.
  const ann2 = await secondDevice(browser, annName);
  const live = { timeout: 15_000 };

  await newList(ann);
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Live');
  await ann.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Live');
  await addTask(ann, 'Milk');
  const shareMenu = async () => {
    await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await ann.getByRole('menuitem', { name: 'Share…' }).click();
  };
  await shareMenu();
  await ann.getByLabel('Email of the person to share with').fill(emailOf(bobName));
  await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ann.getByTestId('invited')).toContainText(emailOf(bobName));
  await ann.keyboard.press('Escape');

  // The invitation shows on Bob's open device without him syncing.
  const invitation = bob.getByTestId('invitation');
  await expect(invitation).toContainText('Live', live);
  await invitation.getByRole('button', { name: 'Accept' }).click();
  await bob.getByTestId('list').filter({ hasText: 'Live' }).click();
  await expect(tasks(bob).filter({ hasText: 'Milk' })).toBeVisible(live);

  // Ann's other device learns the new member by itself: Bob is someone to assign to there.
  await ann2.getByTestId('list').filter({ hasText: 'Live' }).click();
  await tasks(ann2).filter({ hasText: 'Milk' }).getByTestId('task-title').click();
  await expect(async () => {
    await fromMore(ann2, 'more-assign');
    try {
      await expect(ann2.getByRole('menuitem', { name: bobName })).toBeVisible({ timeout: 1000 });
    } finally {
      await ann2.keyboard.press('Escape');
    }
  }).toPass(live);
  await ann2.keyboard.press('Escape');

  // Ann adds a task: Bob's device pulls it, and asks for no shares or members (nothing changed).
  await syncNow(bob);
  const asked: string[] = [];
  bob.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path === '/api/shares' || path.endsWith('/members')) asked.push(path);
  });
  const pulled = bob.waitForRequest((r) => r.url().endsWith('/api/sync/pull'));
  await addTask(ann, 'Bread');
  await pulled;
  await expect(tasks(bob).filter({ hasText: 'Bread' })).toBeVisible(live);
  await expect(syncStatus(bob)).toHaveAttribute('data-state', 'synced');
  await bob.waitForTimeout(1000);
  expect(asked).toEqual([]);

  // Ann takes Bob out: the list leaves his open device without him syncing.
  await shareMenu();
  await memberAction(ann, bobName, `Remove ${emailOf(bobName)}`);
  await ann.getByTestId('remove-member-confirm').click();
  await expect(ann.getByTestId('member')).toHaveCount(1);
  await ann.keyboard.press('Escape');
  await expect(bob.getByTestId('list').filter({ hasText: 'Live' })).toHaveCount(0, live);
});

// @feature:sync.live
test('back online, a change goes out within seconds though the last pull got no answer (VPnHgBvN)', async ({
  page,
}) => {
  await setUp(page, `e2e-hung-${Date.now()}`);
  await syncNow(page);
  // The first pull from now on hangs, as on a connection the network change cut off.
  let hangs!: () => void;
  const hung = new Promise<void>((r) => (hangs = r));
  await page.route('**/api/sync/pull', () => hangs(), { times: 1 });
  await addTask(page, 'Written on the train');
  await hung;
  const pushed = page.waitForResponse((r) => r.url().endsWith('/api/sync/push') && r.ok(), {
    timeout: 15_000,
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await pushed;
});
