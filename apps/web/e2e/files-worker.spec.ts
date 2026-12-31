import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, type Page, type Worker } from '@playwright/test';
import { addTask, fromMore, saved, setUp, tasks, test, withServiceWorker } from './helpers';

// Attachments are encrypted and decrypted in a worker, not on the page's thread (ErCyAbIj).

const MB = 1024 * 1024;
const bin = (name: string, buffer: Buffer) => ({
  name,
  mimeType: 'application/octet-stream',
  buffer,
});

const isIt = (w: Worker) => /\/files\.worker[.-]/.test(w.url());
const started = (page: Page) => page.waitForEvent('worker', isIt);

/** Opens the task's one file and downloads it: the bytes that arrive */
async function download(page: Page, name: string) {
  const file = page.waitForEvent('download');
  await page
    .getByTestId('task-detail')
    .getByRole('button', { name: `Open ${name}` })
    .click();
  return readFile(await (await file).path());
}

// @feature:attachments.add @feature:attachments.download-share
test('a big file is encrypted and opened in a worker, which goes once it has nothing to do, offline too', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ ...withServiceWorker, acceptDownloads: true });
  const page = await ctx.newPage();
  await setUp(page, `e2e-files-worker-${Date.now()}`);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await addTask(page, 'Survey');
  const open = () => tasks(page).filter({ hasText: 'Survey' }).getByTestId('task-title').click();
  await open();
  // Nothing of it at the start.
  expect(page.workers().filter(isIt)).toEqual([]);

  // Two at once: each with its own key.
  const [big, other] = [randomBytes(3 * MB), randomBytes(2 * MB)];
  const sealing = started(page);
  await page
    .getByTestId('attach-input')
    .setInputFiles([bin('plan.bin', big), bin('other.bin', other)]);
  const worker = await sealing;
  for (const name of ['plan.bin', 'other.bin'])
    await expect(page.getByRole('button', { name: `Open ${name}` })).toBeVisible();
  await saved(page);
  if (page.workers().includes(worker)) await worker.waitForEvent('close');

  // (Kept on the device when it was added: the page starts cold, without a network.)
  await ctx.setOffline(true);
  await page.reload();
  await open();
  const opening = started(page);
  expect((await download(page, 'plan.bin')).equals(big)).toBe(true);
  await opening;
  expect((await download(page, 'other.bin')).equals(other)).toBe(true);
  await ctx.close();
});

// @feature:attachments.add
test('a browser that forbids the worker encrypts and opens a big file all the same', async ({
  page,
}) => {
  // As a stricter policy than ours would (the extension and the desktop app have their own).
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    const headers = response.headers();
    const csp = headers['content-security-policy']!.replace(/;?\s*worker-src[^;]*/, '');
    await route.fulfill({
      response,
      headers: { ...headers, 'content-security-policy': `${csp}; worker-src 'none'` },
    });
  });
  await setUp(page, `e2e-files-no-worker-${Date.now()}`, (s) => s.tasks(s.inbox, ['Survey']));
  await tasks(page).filter({ hasText: 'Survey' }).getByTestId('task-title').click();
  const big = randomBytes(MB);
  await page.getByTestId('attach-input').setInputFiles(bin('plan.bin', big));
  expect((await download(page, 'plan.bin')).equals(big)).toBe(true);
  expect(page.workers().filter(isIt)).toEqual([]);
});

// @feature:attachments.add
test("the task, then the tab closed while files are being encrypted: nothing half saved, a new task's file goes up once at the next start", async ({
  browser,
}) => {
  // (Without the service worker, which would answer for the worker's script.)
  const ctx = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const puts: string[] = [];
  ctx.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/files/')) puts.push(r.url());
  });
  await setUp(page, `e2e-files-cut-${Date.now()}`, (s) => s.tasks(s.inbox, ['Survey']));
  const row = (p: Page, title: string) => tasks(p).filter({ hasText: title });
  // Ready, but it never answers: the files are still in work when the tab goes.
  await page.route(/files\.worker/, (r) =>
    r.fulfill({ contentType: 'text/javascript', body: 'postMessage({ ready: true })' }),
  );
  const [plan, invoice] = [randomBytes(MB), randomBytes(MB)];
  await row(page, 'Survey').hover();
  await page.keyboard.press('t');
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Invoice');
  await card.getByTestId('draft-attach-input').setInputFiles(bin('invoice.bin', invoice));
  await expect(card.getByTestId('attachment')).toHaveText([/invoice\.bin/]);
  const working = started(page);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await working;
  await row(page, 'Survey').getByTestId('task-title').click();
  const detail = page.getByTestId('task-detail');
  await detail.getByTestId('attach-input').setInputFiles(bin('plan.bin', plan));
  await expect(detail.getByText('plan.bin')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  const next = await ctx.newPage();
  await page.close();
  expect(puts).toEqual([]);

  await next.goto('/');
  await row(next, 'Invoice').getByTestId('task-title').click();
  expect((await download(next, 'invoice.bin')).equals(invoice)).toBe(true);
  await expect(next.getByTestId('attachment')).toHaveCount(1);
  expect(puts).toHaveLength(1);
  // (Only a new task's files are kept until they're up.)
  await row(next, 'Survey').getByTestId('task-title').click();
  await expect(next.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    'Survey',
  );
  await expect(next.getByTestId('attachment')).toHaveCount(0);
  await ctx.close();
});

/** Holds the worker's start, and with it the encryption of big files, until it's let go */
async function holdWorker(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/files\.worker/, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

// @feature:attachments.add @feature:onboarding.local-mode
test('local mode: logged out while a file is being encrypted, it is there on Continue', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await addTask(page, 'Survey');
  const open = () => tasks(page).filter({ hasText: 'Survey' }).getByTestId('task-title').click();
  await open();
  await saved(page);
  const release = await holdWorker(page);
  const plan = randomBytes(MB);
  const asked = page.waitForRequest(/files\.worker/);
  await page.getByTestId('attach-input').setInputFiles(bin('plan.bin', plan));
  await asked;
  await page.keyboard.press('Escape');
  await page.getByTestId('sidebar-account').click();
  await page.getByRole('menu').getByTestId('logout').click();
  // (As a big file on a slow phone: longer than a reload waits for the server.)
  await page.waitForTimeout(2500);
  release();
  await page.getByTestId('start-go').click();
  await open();
  expect((await download(page, 'plan.bin')).equals(plan)).toBe(true);
  await ctx.close();
});

for (const [what, attach] of [
  [
    'a task',
    async (page: Page, file: ReturnType<typeof bin>) =>
      page.getByTestId('attach-input').setInputFiles(file),
  ],
  [
    'a comment',
    async (page: Page, file: ReturnType<typeof bin>) => {
      await fromMore(page, 'add-comment');
      const bar = page.getByTestId('comment-bar');
      await bar.getByTestId('comment-attach-input').setInputFiles(file);
      await bar.getByRole('button', { name: 'Send comment' }).click();
    },
  ],
] as const)
  // @feature:attachments.add @feature:comments.add
  test(`a reload the app makes while a file of ${what} is being encrypted waits for it`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await setUp(page, `e2e-files-reload-${Date.now()}`, (s) => s.tasks(s.inbox, ['Survey']));
    const title = tasks(page).filter({ hasText: 'Survey' }).getByTestId('task-title');
    await title.click();
    const release = await holdWorker(page);
    const asked = page.waitForRequest(/files\.worker/);
    const plan = randomBytes(MB);
    await attach(page, bin('plan.bin', plan));
    await asked;
    const reloaded = page.waitForEvent('load');
    // One of the app's own reloads, as in instant-edits.spec.ts.
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })),
    );
    await page.waitForTimeout(300);
    release();
    await reloaded;
    // (The details open again on their own.)
    expect((await download(page, 'plan.bin')).equals(plan)).toBe(true);
    await ctx.close();
  });
