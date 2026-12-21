import { expect, type Page } from '@playwright/test';
import { isSealedRow, localCrypto, type LocalRecord } from '@ensydo/kernel';
import { addTask, emailOf, saved, setUp, tasks, test, withServiceWorker } from './helpers';

// The device's storage is sealed with its storage key (P2OTtf8o, docs/crypto-details.md "The device's
// storage"): a copy of it shows no content, and a database from before sealing still opens,
// offline, and is sealed in place.

const SECRET = 'Kumquat';

type Raw = Record<string, unknown>;

/** Every row of the page's local database, bytes as `{ u8: [...] }` */
const dump = (page: Page) =>
  page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((d) =>
      /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
    )!.name!;
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    const stores = [...db.objectStoreNames];
    const tx = db.transaction(stores, 'readonly');
    const got = stores.map((s) => tx.objectStore(s).getAll());
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
    const plain = (v: unknown): unknown =>
      v instanceof Uint8Array
        ? { u8: [...v] }
        : Array.isArray(v)
          ? v.map(plain)
          : v && typeof v === 'object' && !(v instanceof Blob)
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]))
            : v;
    return Object.fromEntries(stores.map((s, i) => [s, plain(got[i]!.result) as Raw[]]));
  });

/** What a copy of the database would show, as text */
const asText = (stores: Record<string, Raw[]>) =>
  JSON.stringify(stores, (_k, v: unknown) =>
    v && typeof v === 'object' && 'u8' in v
      ? Buffer.from((v as { u8: number[] }).u8).toString('latin1')
      : v,
  );

const bytes = (v: unknown) => new Uint8Array((v as { u8: number[] }).u8);

/**
 * Turns the page's database back into what a version from before sealing kept: every record and
 * meta value in the clear, no storage key. (IndexedDB's version stays: the schema upgrade itself
 * is storage.test.ts's.)
 */
async function unseal(page: Page) {
  const { records, meta } = await dump(page);
  const c = await localCrypto();
  const k = c.key(meta!.find((m) => m.key === 'localKey')!.value as string);
  const plainRecords = records!.map((raw) => {
    const row = { ...raw, n: raw.n && bytes(raw.n), ct: raw.ct && bytes(raw.ct) };
    if (!isSealedRow(row)) return raw;
    const r: LocalRecord = c.openRecord(k, row);
    // As version 10 stored it: the record with its index flags
    return {
      ...r,
      ...(r.dirty && r.payload ? { d: 1 } : {}),
      ...(r.pending ? { p: 1 } : {}),
    };
  });
  const plainMeta = meta!
    .filter((m) => !['localKey', 'localKeyMk', 'atRest'].includes(m.key as string))
    .map((m) => {
      const v = m.value as string;
      return {
        key: m.key,
        value: c.isSealedString(v) ? c.openString(k, 'meta', m.key as string, v) : v,
      };
    });
  expect(asText({ records: plainRecords as Raw[] })).toContain(SECRET);
  await page.evaluate(
    async ({ records, meta }) => {
      const name = (await indexedDB.databases()).find((d) =>
        /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
      )!.name!;
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
      const tx = db.transaction(['records', 'meta'], 'readwrite');
      tx.objectStore('records').clear();
      tx.objectStore('meta').clear();
      for (const r of records) tx.objectStore('records').put(r);
      for (const m of meta) tx.objectStore('meta').put(m);
      await new Promise((ok, fail) => ((tx.oncomplete = ok), (tx.onerror = fail)));
      db.close();
    },
    { records: plainRecords as Raw[], meta: plainMeta },
  );
}

// @feature:offline.sealed-data
test('the device keeps its data sealed; data from before sealing opens offline and gets sealed (local mode)', async ({
  browser,
}) => {
  // Offline reloads come from the service worker's copy of the app
  const ctx = await browser.newContext(withServiceWorker);
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect(page.getByTestId('list')).toHaveText([/Inbox/]);
  for (const title of [`${SECRET} jam`, `${SECRET} tart`]) await addTask(page, title);
  await tasks(page)
    .filter({ hasText: `${SECRET} tart` })
    .getByRole('checkbox')
    .click();
  await expect(page.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);
  await saved(page);

  // Sealed as written: nothing of the tasks in the database.
  await expect.poll(async () => asText(await dump(page))).not.toContain(SECRET);
  expect(asText(await dump(page))).toContain('"v":1');

  // A database as the version before left it, opened offline: everything there, then sealed.
  await unseal(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await page.reload();
  await expect(tasks(page).filter({ hasText: `${SECRET} jam` })).toBeVisible();
  await expect(page.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);
  await expect
    .poll(async () => asText(await dump(page)), { timeout: 20_000 })
    .not.toContain(SECRET);

  // And still opens from there, offline, as it was.
  await page.reload();
  await expect(tasks(page).filter({ hasText: `${SECRET} jam` })).toBeVisible();
  await expect(page.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);
  await addTask(page, `${SECRET} pie`);
  await page.reload();
  await expect(tasks(page).filter({ hasText: `${SECRET} pie` })).toBeVisible();
  expect(asText(await dump(page))).not.toContain(SECRET);
  await ctx.close();
});

// @feature:offline.sealed-data
test("drafts and the names of people aren't readable in the browser's storage either", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const user = `e2e-rest-${Date.now()}`;
  const email = emailOf(user);
  await setUp(page, user, (s) => s.tasks(s.inbox, ['Plain one']));
  const detail = page.getByTestId('task-detail');
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  // An unsent comment, kept on the device (comment-drafts.ts)
  await tasks(page).filter({ hasText: 'Plain one' }).getByTestId('task-title').click();
  await detail.getByTestId('detail-more').click();
  await page.getByTestId('add-comment').click();
  await expect(input).toBeFocused();
  await page.keyboard.type(`${SECRET} comment`);
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  // A new task given up with Escape, kept too (kept-draft.svelte.ts)
  await page.mouse.move(5, 5);
  await page.keyboard.press('t');
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill(`${SECRET} given up`);
  await card.getByLabel('Title').press('Escape');
  await expect(card).toHaveCount(0);
  const storage = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  const shown = new RegExp(`${SECRET}|${email.replace(/[.]/g, '\\.')}`);
  await expect
    .poll(async () => asText(await dump(page)) + (await storage()), { timeout: 15_000 })
    .not.toMatch(shown);
  expect(await storage()).toContain('lk1:');
  // Still there for the app, after a reload
  await page.reload();
  await tasks(page).filter({ hasText: 'Plain one' }).getByTestId('task-title').click();
  await expect(input).toHaveText(`${SECRET} comment`);
  await ctx.close();
});

// @feature:offline.sealed-data
test("a tag's name isn't kept in the browser's storage by the views and filters that show it (tb3cyt05)", async ({
  browser,
}) => {
  // A tag's view isn't remembered at all, so after a restart
  // the app opens on the Inbox; its name would otherwise sit unsealed in localStorage and in the
  // service worker's remembered addresses.
  const ctx = await browser.newContext({
    ...withServiceWorker,
    viewport: { width: 1280, height: 800 },
  });
  const page = await ctx.newPage();
  await setUp(page, `e2e-rest-tag-${Date.now()}`);
  const tag = SECRET.toLowerCase();
  await addTask(page, `Buy jam #${tag}`);
  await expect(tasks(page).filter({ hasText: 'Buy jam' })).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  // The tag's view, then away and back by the Tasks tool: it's still where Tasks goes in this page.
  await page.goto(`/tag/${tag}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(tag);
  await page.getByTestId('tool-calendar').click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.getByTestId('tool-tasks').click();
  await expect(page).toHaveURL(new RegExp(`/tag/${tag}$`));

  // To schedule narrowed down by the tag.
  await page.getByTestId('tool-calendar').click();
  await page.keyboard.press('p');
  const tray = page.getByTestId('calendar-tray');
  await tray.getByTestId('tray-filters').click();
  // (The filter's toggle: the task's tag in To schedule is a button too.)
  const toggle = page.locator('button[aria-pressed]', { hasText: `#${tag}` });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(tray.getByTestId('tray-task')).toHaveText([/Buy jam/]);

  // Back on the tag's view, the tab goes to the background: the page hands its address to the
  // service worker (update.ts), which remembers the app's other addresses for the next start.
  await page.getByTestId('tool-tasks').click();
  await expect(page).toHaveURL(new RegExp(`/tag/${tag}$`));
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  // A plain view's address is remembered, so the worker had time for the one before it.
  await page.getByTestId('tool-calendar').click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  const remembered = () =>
    page.evaluate(async () => {
      const paths: string[] = [];
      for (const name of await caches.keys())
        for (const req of await (await caches.open(name)).keys())
          paths.push(new URL(req.url).pathname);
      return paths;
    });
  await expect.poll(remembered).toContain('/calendar');
  expect((await remembered()).filter((p) => p.includes(tag))).toEqual([]);
  const storage = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(storage.toLowerCase()).not.toContain(tag);

  // The next start at the app's own address: the Inbox, not the tag.
  await page.getByTestId('tool-tasks').click();
  await expect(page).toHaveURL(new RegExp(`/tag/${tag}$`));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inbox');
  await ctx.close();
});
