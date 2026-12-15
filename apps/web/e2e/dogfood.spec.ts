import { expect, type Browser, type Page } from '@playwright/test';
import { test, setUp, anotherDevice, tasks, syncNow, saved, addTask } from './helpers';

// The maintainers' dogfooding by hand (0bbpfLH6), as specs: what a person does with two devices
// and with someone they share a list with, on and off line. They run on every stack the suite
// runs on, the full Rust one included (rNnIhgCz). That the data survives a restart of the server
// is server-restart.spec.ts.

/**
 * A device of its own, with service workers blocked: Playwright's offline mode doesn't apply to
 * requests that pass through one.
 */
async function device(browser: Browser) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  return { ctx, page: await ctx.newPage() };
}

const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });

/** Opens the task's card and sets its description */
async function writeDescription(page: Page, title: string, text: string) {
  await row(page, title).getByTestId('task-title').click();
  const description = page.getByTestId('task-detail').getByLabel('Description');
  await description.fill(text);
  await description.blur();
  await page.keyboard.press('Escape');
  await saved(page);
}

/** Opens the task's card and renames it */
async function rename(page: Page, title: string, to: string) {
  await row(page, title).getByTestId('task-title').click();
  const field = page.getByTestId('task-detail').getByLabel('Title');
  await field.fill(to);
  await field.blur();
  await page.keyboard.press('Escape');
  await expect(row(page, to)).toHaveCount(1);
  await saved(page);
}

/** The list's tasks are exactly `titles` (once each), and the named one has `description` */
async function holds(page: Page, titles: string[], described?: [string, string]) {
  await expect(tasks(page)).toHaveCount(titles.length);
  for (const title of titles) await expect(row(page, title)).toHaveCount(1);
  if (!described) return;
  await row(page, described[0]).getByTestId('task-title').click();
  await expect(page.getByTestId('task-detail').getByLabel('Description')).toContainText(
    described[1],
  );
  await page.keyboard.press('Escape');
}

// @feature:sync.merge
test('two devices of one account: what each adds and edits reaches the other, once (0bbpfLH6)', async ({
  browser,
}) => {
  const user = `e2e-dog-devices-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    s.open(await s.list('Home', { tasks: ['Water plants'] }));
  });
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Home' }).click();
  await expect(row(b.page, 'Water plants')).toBeVisible();

  await addTask(a.page, 'Call the bank');
  await addTask(b.page, 'Book the dentist');
  // The same task, other fields, before either has seen the other's change.
  await rename(a.page, 'Water plants', 'Water the plants');
  await writeDescription(b.page, 'Water plants', 'The ferns too');
  await syncNow(a.page);
  await syncNow(b.page);
  await syncNow(a.page);

  const want = ['Water the plants', 'Call the bank', 'Book the dentist'];
  for (const { page } of [a, b]) await holds(page, want, ['Water the plants', 'The ferns too']);
});

// @feature:offline.queue @feature:sync.merge
test('both devices offline, then back: nothing is lost and nothing comes twice (0bbpfLH6)', async ({
  browser,
}) => {
  const user = `e2e-dog-offline-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) => {
    s.open(await s.list('Trip', { tasks: ['Pack bags', 'Print tickets'] }));
  });
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(row(b.page, 'Print tickets')).toBeVisible();

  // Both in the train: each writes on its own.
  await a.ctx.setOffline(true);
  await b.ctx.setOffline(true);
  await addTask(a.page, 'Charge the camera');
  await addTask(a.page, 'Buy sunscreen');
  await rename(a.page, 'Pack bags', 'Pack the bags');
  await addTask(b.page, 'Water the plants before');
  await writeDescription(b.page, 'Pack bags', 'Passports in the front pocket');
  await b.page.getByTestId('task-detail').waitFor({ state: 'detached' });
  await row(b.page, 'Print tickets').getByRole('checkbox', { name: 'Mark as done' }).click();
  await expect(row(b.page, 'Print tickets')).toHaveCount(0);
  await saved(b.page);

  // Back online, one after the other, then a round so each has the other's.
  await a.ctx.setOffline(false);
  await syncNow(a.page);
  await b.ctx.setOffline(false);
  await syncNow(b.page);
  await syncNow(a.page);

  const want = ['Pack the bags', 'Charge the camera', 'Buy sunscreen', 'Water the plants before'];
  for (const { page } of [a, b])
    await holds(page, want, ['Pack the bags', 'Passports in the front pocket']);
  // And a reload brings the same from the device's own storage.
  await a.page.reload();
  await holds(a.page, want);
});

// @feature:offline.queue @feature:sync.merge
test('a shared list: both people write in it, offline too, and see each other’s work (0bbpfLH6)', async ({
  browser,
}) => {
  const stamp = Date.now();
  const bob = await device(browser);
  await setUp(bob.page, `e2e-dog-shareb-${stamp}`);
  const ann = await device(browser);
  await setUp(ann.page, `e2e-dog-sharea-${stamp}`, async (s) => {
    const list = await s.list('Groceries', { tasks: ['Milk', 'Bread'] });
    await s.share(list, bob.page);
    s.open(list);
  });
  await syncNow(bob.page);
  await bob.page.getByTestId('list').filter({ hasText: 'Groceries' }).click();
  await expect(row(bob.page, 'Bread')).toBeVisible();

  // Online: each adds one, and sees the other's.
  await addTask(ann.page, 'Apples');
  await addTask(bob.page, 'Coffee');
  await syncNow(ann.page);
  await syncNow(bob.page);
  await syncNow(ann.page);
  for (const { page } of [ann, bob]) await holds(page, ['Milk', 'Bread', 'Apples', 'Coffee']);

  // Bob in the shop without signal; Ann at home renames what he describes.
  await bob.ctx.setOffline(true);
  await writeDescription(bob.page, 'Milk', 'Oat, two cartons');
  await addTask(bob.page, 'Eggs');
  await rename(ann.page, 'Milk', 'Oat milk');
  await addTask(ann.page, 'Rice');
  await syncNow(ann.page);
  await bob.ctx.setOffline(false);
  await syncNow(bob.page);
  await syncNow(ann.page);

  const want = ['Oat milk', 'Bread', 'Apples', 'Coffee', 'Eggs', 'Rice'];
  for (const { page } of [ann, bob]) await holds(page, want, ['Oat milk', 'Oat, two cartons']);
});
