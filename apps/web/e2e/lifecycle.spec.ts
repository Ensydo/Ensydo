import { expect } from '@playwright/test';
import { loginScreen, test, account, localRecords, saved, setUp, tasks } from './helpers';

// @feature:account.logout
test('logging out in one tab logs out the others, and the local data stays deleted', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-tabs-${Date.now()}`, (s) => s.tasks(s.inbox, ['Before logout']));
  const b = await ctx.newPage();
  await b.goto('/');
  await expect(tasks(b).filter({ hasText: 'Before logout' })).toBeVisible();

  /** What plain storage keeps under the account's ID */
  const notes = () =>
    b.evaluate(
      (id) => Object.keys(localStorage).filter((k) => k.startsWith('ensydo:') && k.endsWith(id)),
      me,
    );
  const me = await b.evaluate(
    () => `:${(JSON.parse(localStorage.getItem('ensydo:me')!) as { id: string }).id}`,
  );
  expect(await notes()).toContain(`ensydo:last-sync${me}`);
  await account(a, 'Log out');
  await expect(loginScreen(a)).toBeVisible();
  // B started over (it didn't re-create the database to keep writing into it).
  await expect(loginScreen(b)).toBeVisible();
  const dbs = await b.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs.filter((n) => n?.startsWith('ensydo-'))).toEqual([]);
  expect(await notes()).toEqual([]);
  await ctx.close();
});

test('text typed just before the page is hidden is saved', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-hidden-${Date.now()}`, (s) => s.tasks(s.inbox, ['Groceries']));
  await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await detail.getByLabel('Title', { exact: true }).click({ position: { x: 6, y: 8 } });
  await a.keyboard.press('End');
  await a.keyboard.type(' and more');
  // Hidden (switching apps), then gone before the save's debounce ran out.
  await a.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await a.waitForTimeout(100);
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Groceries and more' })).toBeVisible();
  await ctx.close();
});

test('text typed right before a reload or before the tab is closed is kept (en3EsuCf)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  let page = await ctx.newPage();
  await setUp(page, `e2e-typed-${Date.now()}`, (s) => s.tasks(s.inbox, ['Groceries']));
  const detail = () => page.getByTestId('task-detail');
  await tasks(page).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  await detail().getByLabel('Title', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await page.reload();
  await expect(tasks(page).filter({ hasText: 'Groceries and more' })).toBeVisible();

  await detail().getByLabel('Description', { exact: true }).click();
  await page.keyboard.type('Milk and bread');
  const closed = page.waitForEvent('close');
  await page.close({ runBeforeUnload: true });
  await closed;
  page = await ctx.newPage();
  await page.goto('/');
  await tasks(page).filter({ hasText: 'Groceries and more' }).getByTestId('task-title').click();
  await expect(detail()).toContainText('Milk and bread');
  // Stored for good: nothing left waiting for the next start.
  await saved(page);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('ensydo:typed:')),
    ),
  ).toEqual([]);
  await ctx.close();
});

test('an older version opened after a newer one keeps the data and asks for an update (0pTdpHbX)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await setUp(page, `e2e-newer-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Made with the newer version']),
  );
  await saved(page);
  /** Sets the local data's payload schema; returns it with the tasks' titles kept there */
  const local = async (schema?: string) => {
    const stored = await page.evaluate(async (schema) => {
      const name = (await indexedDB.databases()).find((d) =>
        /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
      )!.name!;
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
      const tx = db.transaction(['meta'], 'readwrite');
      // Written as a newer version would, in the clear (a value from before sealing reads too)
      if (schema) tx.objectStore('meta').put({ key: 'payloadSchema', value: schema });
      const got = tx.objectStore('meta').get('payloadSchema');
      await new Promise((ok) => (tx.oncomplete = ok));
      db.close();
      return (got.result as { value: string }).value;
    }, schema);
    return {
      schema: stored,
      titles: (await localRecords(page)).flatMap((r) =>
        r.payload?.type === 'item' ? [(r.payload.fields as { title?: string }).title] : [],
      ),
    };
  };
  // A newer version left its data here (a schema this one can't read), then this one opens.
  expect((await local('99')).titles).toContain('Made with the newer version');
  await page.reload();
  await expect(
    page.getByText('The data on this device is from a newer version of the app.'),
  ).toBeVisible();
  // Nothing was deleted or rewritten: the newer version finds it as it left it.
  const after = await local();
  expect(after.schema).toBe('99');
  expect(after.titles).toContain('Made with the newer version');
  await ctx.close();
});
