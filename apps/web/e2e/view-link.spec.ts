import { expect } from '@playwright/test';
import { changeChecklist, createComment } from '@ensydo/kernel';
import { addTask, pulled, setUp, syncNow, test } from './helpers';
import type { SeededList } from './seed';

// A list's live read-only link (task 1i6f9mqd): the owner makes it in the Share dialog, a browser
// without an account opens it and reads the list with the app's own rows and side panel, its task
// and a comment's author by name, live, as a list or a board as the owner picks, with a way into
// the app for members; once the owner turns it off the page says it doesn't work any more and the
// list has a new key.
// @feature:share.view-link
test('read-only link: made, opened without an account, live, turned off', async ({
  page,
  browser,
}) => {
  test.slow(); // two browsers, a key rotation and the re-encryption after it
  const owner = `e2e-link-${Date.now()}`;
  let list!: SeededList;
  await setUp(page, owner, async (s) => {
    list = await s.list('Trip', {
      sections: ['Before'],
      tasks: [
        { title: 'Tickets', checklistMode: true },
        { title: 'Hotel', section: 'Before', tags: ['travel'] },
      ],
    });
    await createComment(s.engine, list.tasks.Tickets!, { body: 'Booked them', author: s.userId });
    const line = (text: string) =>
      changeChecklist(s.engine, list.tasks.Tickets!, { op: 'add', text });
    await line('Compare [the fares](https://example.com/fares)');
    await line('[Not a page](javascript:alert(1))');
    s.open(list);
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trip');
  await expect(page.getByTestId('list-link-mark')).toHaveCount(0);

  // The owner makes it: view only, in 30 days unless chosen otherwise, copied at once.
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  const dialog = page.getByTestId('share-dialog');
  await expect(dialog.getByTestId('share-link-state')).toHaveText(
    'Off. Only the people above can open it.',
  );
  await dialog.getByTestId('share-link-start').click();
  await expect(dialog.getByTestId('share-link-expiry')).toHaveText('In 30 days');
  // Shown as the owner sees the list now, unless picked otherwise.
  await expect(dialog.getByTestId('share-link-layout')).toHaveText('List');
  await dialog.getByTestId('share-link-create').click();
  const field = dialog.getByTestId('share-link-url');
  await expect(field).toHaveValue(/\/s\/[\w-]{43}#[\w-]{43}$/);
  const url = await field.inputValue();
  await expect(dialog.getByTestId('share-link-state')).toHaveText(/^View only · expires /);
  await expect(dialog.getByTestId('share-link-opens')).toHaveText('Not opened yet');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('list-link-mark')).toBeVisible();

  // Anyone with it, no account: the list, its task, the comment's author by name.
  const anon = await browser.newContext();
  const viewer = await anon.newPage();
  await viewer.goto(url);
  const sharedPage = viewer.getByTestId('shared-page');
  await expect(viewer.getByTestId('shared-list-name')).toHaveText('Trip');
  await expect(sharedPage).toHaveAttribute('data-layout', 'list');
  // The app's rows and section headings.
  await expect(viewer.getByTestId('task').getByTestId('task-title')).toHaveText([
    'Tickets',
    'Hotel',
  ]);
  await expect(viewer.getByTestId('section-name')).toHaveText(['Before']);
  await expect(viewer.getByTestId('shared-by')).toHaveText(`Shared by ${owner}`);
  // Nothing to change on it.
  await expect(viewer.getByRole('checkbox')).toHaveCount(0);
  await expect(viewer.getByRole('textbox')).toHaveCount(0);
  // A task opens in the app's side panel, only to read.
  await viewer.getByTestId('task').filter({ hasText: 'Tickets' }).click();
  const panel = viewer.getByTestId('detail-panel');
  await expect(panel.getByTestId('detail-title')).toHaveText('Tickets');
  // On its own sheet on the desk, beside the list's sheet, which ends a gap before it, as in the
  // app's desktop shell (G7HeCWpV); the list stays clear of it.
  await expect(sharedPage).toHaveAttribute('data-desk');
  const edges = () =>
    viewer.evaluate(() => {
      const box = (q: string) => document.querySelector(q)!.getBoundingClientRect();
      return {
        sheet: box('.shared-sheet').right,
        panel: box('[data-testid=detail-panel]').left,
        row: box('[data-testid=task]').right,
      };
    });
  await expect.poll(async () => Math.round((await edges()).panel - (await edges()).sheet)).toBe(10);
  const at = await edges();
  expect(at.row).toBeLessThan(at.sheet);
  // Its checklist's links open in a tab of their own, as a title's do (RVjr348K); only web ones.
  const lines = panel.getByTestId('detail-checklist').getByRole('listitem');
  await expect(lines).toHaveText(['Compare the fares', '[Not a page](javascript:alert(1))']);
  const fares = panel.getByTestId('detail-checklist').getByRole('link');
  await expect(fares).toHaveCount(1);
  await expect(fares).toHaveAttribute('href', 'https://example.com/fares');
  // Only to read: the menu offers to open and copy (T31YgrjM).
  await fares.hover();
  const menu = viewer.getByTestId('link-menu');
  await expect(menu.getByTestId('link-menu-open')).toBeVisible();
  await expect(menu.getByRole('button')).toHaveCount(1);
  await viewer.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(panel.getByTestId('comment-author')).toHaveText(owner);
  await expect(panel.getByTestId('comment')).toContainText('Booked them');
  await expect(panel.getByTestId('detail-facts')).toBeVisible();
  for (const control of ['detail-more', 'comment-bar', 'quick-tags', 'move-button', 'detail-place'])
    await expect(panel.getByTestId(control)).toHaveCount(0);
  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  await expect(panel.locator('[contenteditable=true]')).toHaveCount(0);
  await panel.getByTestId('detail-close').click();
  await expect(panel).toHaveCount(0);
  await viewer.getByTestId('task').filter({ hasText: 'Hotel' }).click();
  await expect(panel.getByTestId('tag')).toHaveText(['travel']);
  // It keeps nothing in the browser.
  expect(
    await viewer.evaluate(async () => ({
      databases: (await indexedDB.databases()).length,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    })),
  ).toEqual({ databases: 0, workers: 0 });

  // Live: what the owner adds shows up while it's open.
  await addTask(page, 'Passports');
  await syncNow(page);
  await expect(viewer.getByTestId('task-title')).toContainText(['Passports'], {
    timeout: 15_000,
  });

  // The owner shows it as a board: the open page follows.
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  await dialog.getByTestId('share-link-layout').click();
  await page.getByRole('option', { name: 'Board' }).click();
  await expect(dialog.getByTestId('share-link-layout')).toHaveText('Board');
  await page.keyboard.press('Escape');
  await expect(sharedPage).toHaveAttribute('data-layout', 'board', { timeout: 15_000 });
  // The app's columns: the tasks without a section, then "Before".
  await expect(viewer.getByTestId('column')).toHaveCount(2);
  await expect(viewer.getByTestId('column').nth(1).getByTestId('section-name')).toHaveText(
    'Before',
  );
  await expect(viewer.getByTestId('column').getByTestId('task-title')).toContainText(['Hotel']);

  // Open in Ensydo: the list in the app, for someone who has it.
  const back = viewer.getByTestId('shared-open-app');
  const href = await back.getAttribute('href');
  expect(href).toMatch(/^\/l\/\w+$/);
  await page.goto(href!);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trip');

  // Without the part after the #: incomplete, not broken.
  const cut = await anon.newPage();
  await cut.goto(url.split('#')[0]!);
  await expect(cut.getByTestId('shared-screen-title')).toHaveText('This link is incomplete');

  // A link from before /s/ (/v/<token>#<secret>) still opens: on to /s/, the secret kept.
  const old = await anon.newPage();
  await old.goto(url.replace('/s/', '/v/'));
  await expect(old).toHaveURL(url);
  await expect(old.getByTestId('shared-list-name')).toHaveText('Trip');
  await old.close();

  // The owner sees it was opened, then turns it off (it asks first).
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(dialog.getByTestId('share-link-opens')).toHaveText(
    /^Opened 2 times, last today at /,
  );
  await dialog.getByTestId('share-link-off').click();
  const ask = page.getByTestId('share-link-off-dialog');
  await expect(ask).toContainText('Ensydo makes a new key for “Trip”');
  await ask.getByTestId('share-link-off-confirm').click();
  await expect(dialog.getByTestId('share-link-state')).toHaveText(
    'Off. Only the people above can open it.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('list-link-mark')).toHaveCount(0);

  // The open page finds out at once; opened again, the same.
  await expect(viewer.getByTestId('shared-screen-title')).toHaveText(
    "This link doesn't work any more",
  );
  await viewer.goto(url);
  await expect(viewer.getByTestId('shared-screen-title')).toHaveText(
    "This link doesn't work any more",
  );

  // The list has a new key, and once its records are under it the old link's keys open nothing.
  const versions = async () => {
    const got = await pulled(page);
    return [...new Set(got.records.filter((r) => r.space_id === list.id).map((r) => r.key_id))].map(
      (k) => k.split(':')[1],
    );
  };
  await expect
    .poll(
      async () => {
        await syncNow(page);
        return versions();
      },
      { timeout: 30_000 },
    )
    .toEqual(['2']);
});
