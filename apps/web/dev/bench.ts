/**
 * Load test of the web app with an account full of tasks (apps/cli/dev/seed.ts): logs in on a
 * fresh browser and measures the first sync, memory and storage, opening the list, a warm start
 * (reload) and the page filter, at full speed and with the CPU slowed down 4× (about a phone).
 *
 *   pnpm exec tsx dev/bench.ts <app url> <email> <list name> [password]
 */
import { chromium, type Page } from '@playwright/test';

const [base, email, listName, password = 'correct horse battery staple'] = process.argv.slice(2);
if (!base || !email || !listName) {
  console.error('usage: bench.ts <app url> <email> <list name> [password]');
  process.exit(1);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 800 } });
// tsx keeps function names with a helper that the page doesn't have.
await ctx.addInitScript('globalThis.__name = (f) => f');
const page = await ctx.newPage();
page.setDefaultTimeout(600_000);
const cdp = await ctx.newCDPSession(page);
await cdp.send('Performance.enable');
const results = new Proxy({} as Record<string, string | number>, {
  // Printed as they come in, so a run that hangs still tells what it got.
  set(target, key, value) {
    console.log(`${String(key)}: ${value}`);
    target[key as string] = value;
    return true;
  },
});
const ms = (t: number) => Math.round(performance.now() - t);

/** Records in the local database (all of the app's IndexedDB databases) */
const localRecords = (p: Page) =>
  p.evaluate(async () => {
    let n = 0;
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
      if (db.objectStoreNames.contains('records'))
        n += await new Promise<number>((ok) => {
          const r = db.transaction('records').objectStore('records').count();
          r.onsuccess = () => ok(r.result);
        });
      db.close();
    }
    return n;
  });

/** Marks the start of something to time, in the page's clock (see `settled`). */
const mark = (p: Page) =>
  p.evaluate(() => ((globalThis as { __t0?: number }).__t0 = performance.now()));
/**
 * Waits until the page has had nothing to do for a while (frames no longer than `slow` ms, for
 * ten in a row) and returns when its work ended, in ms after `mark`, by the page's clock.
 */
const settled = (p: Page, slow = 40) =>
  p.evaluate(
    (slow) =>
      new Promise<number>((done) => {
        // A page just loaded has no mark: from its start.
        const t0 = (globalThis as { __t0?: number }).__t0 ?? 0;
        let last = performance.now();
        let busyEnd = last;
        let quiet = 0;
        const frame = () => {
          const now = performance.now();
          if (now - last < slow) quiet++;
          else {
            quiet = 0;
            busyEnd = now;
          }
          last = now;
          if (quiet >= 10 || now - t0 > 60_000) done(Math.round(busyEnd - t0));
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    slow,
  );
const idle = (p: Page) => settled(p, 40 * rate);
let rate = 1;

const heapMb = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const used = metrics.find((m) => m.name === 'JSHeapUsedSize')!.value;
  return Math.round(used / 1e5) / 10;
};

const rows = page.getByTestId('task');
const openList = async () => {
  const t = performance.now();
  await mark(page);
  await page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: listName }).click();
  await rows.first().waitFor();
  const first = ms(t);
  return { first, settled: await idle(page) };
};

// Log in on a fresh device: everything comes down from the server.
await page.goto('/');
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password', { exact: true }).fill(password);
let t = performance.now();
await page.getByRole('button', { name: 'Log in', exact: true }).click();
await page
  .locator('[data-sidebar] [data-testid=list]')
  .filter({ hasText: listName })
  .waitFor({ timeout: 600_000 });
results['login → the list shows in the sidebar, ms'] = ms(t);
const expected = Number(listName.match(/\d+/)?.[0] ?? 0);
for (;;) {
  if ((await localRecords(page)) >= expected) break;
  await page.waitForTimeout(250);
}
results['first sync (login → all records local), ms'] = ms(t);
await idle(page);
results['JS heap after sync (Inbox open), MB'] = await heapMb();
const usage = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
results['storage used (IndexedDB etc.), MB'] = Math.round(usage / 1e5) / 10;

for (const [label, r] of [
  ['', 1],
  [' (CPU 4× slower)', 4],
] as const) {
  rate = r;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  // Away and back, so the list is built anew.
  await page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: 'Inbox' }).click();
  await idle(page);
  const open = await openList();
  results[`open the list: first row${label}, ms`] = open.first;
  results[`open the list: settled${label}, ms`] = open.settled;
  if (rate === 1) results['JS heap with the list open, MB'] = await heapMb();

  // An edit: the first task checked off, twice.
  for (const what of ['complete a task', 'complete the next'] as const) {
    await mark(page);
    await rows.first().getByRole('checkbox').click();
    results[`${what}${label}, ms`] = await idle(page);
  }

  // Warm start: the list was the last one shown, the data is local.
  t = performance.now();
  await page.reload();
  await rows.first().waitFor({ timeout: 120_000 });
  results[`reload: first row${label}, ms`] = ms(t);
  // (The page's clock starts with the new page: its work ended that long after it began.)
  results[`reload: settled${label}, ms`] = await settled(page, 40 * rate);

  // The page filter, typed in one go.
  await page.keyboard.press('f');
  const field = page.getByTestId('filter-input');
  await field.waitFor();
  await mark(page);
  // The rows shown before: done once they're others (matching may wait for a pause in typing).
  const before = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main [data-task-id]:not([hidden])')]
      .slice(0, 20)
      .map((el) => el.dataset.taskId)
      .join(),
  );
  await field.fill('invoice');
  await page.waitForFunction(
    (before) =>
      [...document.querySelectorAll<HTMLElement>('main [data-task-id]:not([hidden])')]
        .slice(0, 20)
        .map((el) => el.dataset.taskId)
        .join() !== before,
    before,
    { polling: 'raf' },
  );
  results[`filter "invoice"${label}, ms`] = await idle(page);
  await page.keyboard.press('Escape');
  await idle(page);
}
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

console.log(JSON.stringify({ email, listName, ...results }, null, 2));
await browser.close();
