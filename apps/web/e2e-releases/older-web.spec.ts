import { expect, type Browser, type Page } from '@playwright/test';
import {
  addTask,
  downloadText,
  emailOf,
  login,
  newList,
  saved,
  setUp,
  syncNow,
  tasks,
  test,
} from '../e2e/helpers';
import { start, stop } from './server';

// The installed app and a tab left open are older than the server they talk to (LvfQ3dSJ): the
// release before's web build against this release's server, through the screens.

test.afterEach(stop);

const row = (page: Page, title: string) =>
  tasks(page).filter({ has: page.getByTestId('task-title').getByText(title, { exact: true }) });

const newPage = async (browser: Browser) =>
  (await browser.newContext({ acceptDownloads: true })).newPage();

async function openCard(page: Page, title: string) {
  await row(page, title).getByTestId('task-title').click();
  return page.getByTestId('task-detail');
}

async function closeCard(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('task-detail')).toHaveCount(0);
  await saved(page);
}

test("the release before's app on this release's server: signs in, edits, syncs, shares and attaches (LvfQ3dSJ)", async ({
  browser,
}) => {
  await start('new', undefined, 'old');
  const [annName, bobName] = [`rel-ann-${Date.now()}`, `rel-bob-${Date.now()}`];
  const [ann, bob] = [await newPage(browser), await newPage(browser)];
  await setUp(ann, annName);
  await setUp(bob, bobName);

  await newList(ann);
  const name = ann.getByRole('dialog').getByLabel('Name', { exact: true });
  await name.fill('Groceries');
  await name.press('Enter');
  await expect(ann.getByRole('heading', { level: 1 })).toHaveText('Groceries');
  await addTask(ann, 'Milk');
  const card = await openCard(ann, 'Milk');
  await card.getByLabel('Description').fill('Two bottles');
  await card.getByLabel('Description').blur();
  await card
    .getByTestId('attach-input')
    .setInputFiles({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('Oat milk') });
  await expect(card.getByTestId('attachment')).toHaveCount(1);
  await closeCard(ann);
  await syncNow(ann);

  await ann.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await ann.getByRole('menuitem', { name: 'Share…' }).click();
  await ann.getByLabel('Email of the person to share with').fill(emailOf(bobName));
  await ann.getByTestId('share-dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(ann.getByTestId('invited')).toContainText(emailOf(bobName));
  await ann.keyboard.press('Escape');

  // Another person, on the invitation, and the same one on a new device, through its login screen.
  await syncNow(bob);
  await bob.getByTestId('invitation').getByRole('button', { name: 'Accept' }).click();
  const second = await newPage(browser);
  await login(second, annName);
  for (const page of [bob, second]) {
    await page.getByTestId('list').filter({ hasText: 'Groceries' }).click();
    const there = await openCard(page, 'Milk');
    await expect(there.getByLabel('Description')).toHaveText('Two bottles');
    const file = await downloadText(page, there, 'list.txt');
    expect(file.suggestedFilename()).toBe('list.txt');
    await closeCard(page);
  }

  // Edits both ways.
  await row(bob, 'Milk').getByRole('checkbox').click();
  await addTask(bob, 'Bread');
  await syncNow(bob);
  for (const page of [ann, second]) {
    await expect(row(page, 'Bread')).toHaveCount(1, { timeout: 60_000 });
    await expect(row(page, 'Milk')).toHaveCount(0);
  }
  await addTask(second, 'Butter');
  await syncNow(second);
  await expect(row(bob, 'Butter')).toHaveCount(1, { timeout: 60_000 });
});
