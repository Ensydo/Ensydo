import { expect, type Page } from '@playwright/test';
import { account, localSealedRow, loginScreen, setUp, tasks, test } from './helpers';

const question = (page: Page) => page.getByRole('alertdialog');
const UNFINISHED = 'Unsent comments, unfinished new tasks';
const kept = (page: Page, key: string) => localSealedRow<{ draft: unknown }>(page, 'drafts', key);

/** Asks, and with Cancel everything stays; told to go ahead, it logs out. */
async function asksFirst(page: Page, stays: () => Promise<unknown>) {
  await account(page, 'Log out');
  await expect(question(page)).toContainText(UNFINISHED);
  await expect(question(page)).not.toContainText('synced');
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(question(page)).toHaveCount(0);
  await stays();
  await account(page, 'Log out');
  await question(page).getByRole('button', { name: 'Log out' }).click();
  await expect(loginScreen(page)).toBeVisible();
}

// @feature:account.logout
test('logging out asks first while a new task given up is kept (tCnzQpJp)', async ({ page }) => {
  await setUp(page, `e2e-out-new-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  await tasks(page).getByTestId('task-title').hover();
  await page.keyboard.press('t');
  const title = page.getByTestId('new-task-card').getByLabel('Title');
  await title.fill('Invoice');
  await title.press('Escape');
  await expect.poll(() => kept(page, 'new')).toBeTruthy();
  await asksFirst(page, async () => {
    await page.mouse.move(5, 5);
    await page.keyboard.press('t');
    await expect(title).toHaveValue('Invoice');
    await title.press('Escape');
    await expect(title).toHaveCount(0);
  });
});

// @feature:account.logout
test('logging out asks first while a comment isn’t sent, and not once it is (tCnzQpJp)', async ({
  page,
}) => {
  await setUp(page, `e2e-out-comment-${Date.now()}`, (s) => s.tasks(s.inbox, ['Groceries']));
  await tasks(page).getByTestId('task-title').click();
  const detail = page.getByTestId('task-detail');
  await detail.getByRole('button', { name: 'More' }).click();
  await page.getByTestId('add-comment').click();
  const field = detail.getByRole('textbox', { name: 'Add a comment' });
  await expect(field).toBeFocused();
  await page.keyboard.type('Oat milk');
  await account(page, 'Log out');
  await expect(question(page)).toContainText(UNFINISHED);
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(field).toHaveText('Oat milk');
  await field.press('Enter');
  await expect(detail.getByTestId('comment')).toHaveText([/Oat milk/]);
  await account(page, 'Log out');
  await expect(loginScreen(page)).toBeVisible();
});

// @feature:account.logout
for (const broken of ['draft', 'records'] as const)
  test(`logging out asks, and goes ahead when told to, while the ${broken} can’t be read (tCnzQpJp)`, async ({
    page,
  }) => {
    await setUp(page, `e2e-out-${broken}-${Date.now()}`, (s) => s.tasks(s.inbox, ['Groceries']));
    await tasks(page).getByTestId('task-title').click();
    const detail = page.getByTestId('task-detail');
    await detail.getByRole('button', { name: 'More' }).click();
    await page.getByTestId('add-comment').click();
    await expect(detail.getByRole('textbox', { name: 'Add a comment' })).toBeFocused();
    await page.keyboard.type('Oat milk');
    const key = () =>
      page.evaluate(async () => {
        const name = (await indexedDB.databases()).find((d) =>
          /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
        )!.name!;
        const db = await new Promise<IDBDatabase>((ok) => {
          const r = indexedDB.open(name);
          r.onsuccess = () => ok(r.result);
        });
        const keys = db.transaction('drafts').objectStore('drafts').getAllKeys();
        await new Promise((ok) => (keys.onsuccess = ok));
        db.close();
        return { name, key: keys.result.map(String).find((k) => k.startsWith('comment:')) };
      });
    await expect.poll(async () => (await key()).key).toBeTruthy();
    const at = await key();
    if (broken === 'draft')
      await page.evaluate(async ({ name, key }) => {
        const db = await new Promise<IDBDatabase>((ok) => {
          const r = indexedDB.open(name);
          r.onsuccess = () => ok(r.result);
        });
        const tx = db.transaction('drafts', 'readwrite');
        tx.objectStore('drafts').put({ key, s: new Uint8Array(40) });
        await new Promise((ok) => (tx.oncomplete = ok));
        db.close();
      }, at);
    else
      await page.evaluate((id) => {
        const get = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (k) {
          if (this.name === 'records' && k === id) throw new DOMException('disk', 'UnknownError');
          return get.call(this, k);
        };
      }, at.key!.slice('comment:'.length));
    await account(page, 'Log out');
    await expect(question(page)).toContainText(UNFINISHED);
    await question(page).getByRole('button', { name: 'Log out' }).click();
    await expect(loginScreen(page)).toBeVisible();
  });
