import { expect, type Page } from '@playwright/test';
import {
  firstFrame,
  holdWrites,
  localDay,
  localRecords,
  newList,
  reload,
  saved,
  settled,
  setUp,
  tasks,
  test,
  toast,
} from './helpers';
import type { SeededList, Seeder } from './seed';

/*
 * Every change made in the app shows in the frame of the tap (gMAtEoIl): not once its write, the
 * read-back and the view rebuilt after it are done. Each test holds the app's local writes back
 * (firstFrame, holdWrites) and looks at the first frame after the input, then lets the write go
 * and checks it was stored.
 */

const user = (name: string) =>
  `e2e-instant-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function open(page: Page, name: string, seed: (s: Seeder) => Promise<SeededList>) {
  let list!: SeededList;
  await setUp(page, user(name), async (s) => {
    list = await seed(s);
    s.open(list);
  });
  await settled(page);
  return list;
}

const project = (s: Seeder) =>
  s.list('Project', {
    sections: ['Later'],
    tasks: [
      { title: 'Plan trip', tags: ['home'] },
      { title: 'Fix bike', tags: ['work', 'errand'] },
    ],
  });
const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });
const rowOf = (list: SeededList, title: string) => `[data-task-id="${list.tasks[title]}"]`;

test.use({ viewport: { width: 1280, height: 800 } });

// @feature:tasks.instant-edits
test(
  'a priority picked from a task’s menu shows in the frame of the tap (gMAtEoIl)',
  { tag: '@visual' },
  async ({ page }) => {
    const list = await open(page, 'priority', project);
    await row(page, 'Plan trip').click({ button: 'right' });
    const shot = await firstFrame(
      page,
      () => page.getByRole('menuitemradio', { name: 'High' }).click(),
      `${rowOf(list, 'Plan trip')} [data-priority="3"]`,
    );
    expect(shot.count).toBe(1);
    await saved(page);
    await reload(page);
    await expect(row(page, 'Plan trip').locator('[data-priority="3"]')).toHaveCount(1);
  },
);

// @feature:tasks.instant-edits
test(
  'a date picked from a task’s menu shows in the frame of the tap (gMAtEoIl)',
  { tag: '@visual' },
  async ({ page }) => {
    const list = await open(page, 'date', project);
    await row(page, 'Plan trip').click({ button: 'right' });
    const shot = await firstFrame(
      page,
      () => page.getByRole('menuitemradio', { name: 'Tomorrow' }).click(),
      `${rowOf(list, 'Plan trip')} [data-testid=due]`,
    );
    expect(shot).toMatchObject({ count: 1, text: 'Tomorrow' });
    await saved(page);
    await reload(page);
    await expect(row(page, 'Plan trip').getByTestId('due')).toHaveText('Tomorrow');
  },
);

// @feature:tasks.instant-edits
test('two tags picked before the first is stored are both kept (the lost update, gMAtEoIl)', async ({
  page,
}) => {
  await open(page, 'tags', project);
  await row(page, 'Plan trip').getByTestId('task-tags').click();
  const menu = page.getByTestId('tag-popover');
  const option = (tag: string) =>
    menu.getByTestId('tag-option').filter({ has: page.getByText(tag, { exact: true }) });
  // Both picks while the first one's write waits: the second starts from what shows.
  const release = await holdWrites(page);
  await option('work').click();
  await expect(option('work')).toHaveAttribute('data-applied', 'all');
  await option('errand').click();
  await expect(option('errand')).toHaveAttribute('data-applied', 'all');
  await expect(option('work')).toHaveAttribute('data-applied', 'all');
  await release();
  await saved(page);
  await page.keyboard.press('Escape');
  const names = async () =>
    (
      (await row(page, 'Plan trip').getByTestId('task-tags').getAttribute('aria-label')) ?? ''
    ).replace(/^Tags: /, '');
  await expect.poll(names).toBe('home, work, errand');
  await reload(page);
  await expect.poll(names).toBe('home, work, errand');
});

// @feature:tasks.instant-edits
test(
  'a move to another section shows in the frame of the tap (gMAtEoIl)',
  { tag: '@visual' },
  async ({ page }) => {
    const list = await open(page, 'section', project);
    const inLater = `[data-section-id="${list.sections.Later}"] ${rowOf(list, 'Plan trip')}`;
    await row(page, 'Plan trip').click({ button: 'right' });
    // (Under More since xwLID0Cr)
    await page.getByTestId('more-expand').click();
    await page.getByRole('menuitem', { name: 'Move to section' }).click();
    const shot = await firstFrame(
      page,
      () => page.getByRole('menuitem', { name: 'Later' }).click(),
      inLater,
    );
    expect(shot.count).toBe(1);
    await saved(page);
    await reload(page);
    await expect(page.locator(inLater)).toHaveCount(1);
  },
);

// @feature:tasks.instant-edits
test(
  'Undo of a delete brings the task back in the frame of the tap (gMAtEoIl)',
  { tag: '@visual' },
  async ({ page }) => {
    const list = await open(page, 'undo', project);
    await row(page, 'Plan trip').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(row(page, 'Plan trip')).toHaveCount(0);
    await saved(page);
    const undo = toast(page, 'Task moved to the trash').getByRole('button', { name: 'Undo' });
    await expect(undo).toBeVisible();
    const shot = await firstFrame(page, () => undo.click(), rowOf(list, 'Plan trip'));
    expect(shot.count).toBe(1);
    await saved(page);
    await reload(page);
    await expect(row(page, 'Plan trip')).toBeVisible();
  },
);

// @feature:tasks.instant-edits
test(
  'a section renamed shows its new name in the frame of the Enter, not the old one (gMAtEoIl)',
  { tag: '@visual' },
  async ({ page }) => {
    await open(page, 'rename', project);
    const header = page.getByTestId('section').filter({ hasText: 'Later' });
    await header.hover();
    await header.getByRole('button', { name: 'Section menu' }).click();
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    await page.getByLabel('Section name').fill('Soon');
    const shot = await firstFrame(
      page,
      () => page.keyboard.press('Enter'),
      '[data-testid=section-name]',
      { on: 'keydown' },
    );
    expect(shot.text).toBe('Soon');
    await saved(page);
    await reload(page);
    await expect(page.getByTestId('section-name')).toHaveText('Soon');
  },
);

// @feature:tasks.instant-edits
test('a calendar task’s box ticks in the frame of the tap (gMAtEoIl)', async ({ page }) => {
  await setUp(page, user('calendar'), async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Water the plants', start: { date: localDay(0), time: null } },
    ]);
  });
  await page.getByTestId('tool-calendar').click();
  await expect(page).toHaveURL(/\/calendar$/);
  await settled(page);
  const task = page.getByTestId('calendar-task').filter({ hasText: 'Water the plants' });
  await expect(task).toBeVisible();
  const shot = await firstFrame(
    page,
    () => task.getByRole('checkbox').click(),
    '[data-testid=calendar-task] [role=checkbox]',
    { attrs: ['aria-checked'] },
  );
  expect(shot.attrs['aria-checked']).toBe('true');
  // Stored once its pause is over (it's checked first, in place, then written).
  await expect
    .poll(async () => {
      const rec = (await localRecords(page)).find(
        (r) => r.payload?.type === 'item' && r.payload.fields.title === 'Water the plants',
      );
      return rec?.payload?.type === 'item' && !!rec.payload.fields.completedAt;
    })
    .toBe(true);
});

// @feature:tasks.instant-edits
test(
  'a new list is in the sidebar and open in the frame of the Enter (gMAtEoIl)',
  { tag: '@visual' },
  async ({ page }) => {
    await open(page, 'list', project);
    await newList(page);
    const editor = page.getByTestId('list-editor');
    await editor.getByLabel('Name', { exact: true }).fill('Errands');
    const shot = await firstFrame(
      page,
      () => editor.getByLabel('Name', { exact: true }).press('Enter'),
      'h1',
      { on: 'keydown' },
    );
    expect(shot.text).toBe('Errands');
    await saved(page);
    await expect(page.getByTestId('list').filter({ hasText: 'Errands' })).toBeVisible();
    await reload(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Errands');
  },
);

// @feature:tasks.instant-edits
test('a reload the app makes right after a tap keeps the edit still being stored (9iibZyYQ)', async ({
  page,
}) => {
  await open(page, 'reload', project);
  await row(page, 'Plan trip').click({ button: 'right' });
  const release = await holdWrites(page);
  await page.getByRole('menuitemradio', { name: 'High' }).click();
  // Shown at once (gMAtEoIl), still in the edit queue: its write waits for the held database.
  await expect(row(page, 'Plan trip').locator('[data-priority="3"]')).toHaveCount(1);
  const reloaded = page.waitForEvent('load');
  // One of the app's own reloads (update.ts: a file of this version is gone). The update, a 426
  // and a logout go through the same reloadPage.
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })),
  );
  // The write stays held a moment (well inside the reload's wait), then goes on.
  await page.waitForTimeout(300);
  await release().catch(() => {});
  await reloaded;
  await settled(page);
  await expect(row(page, 'Plan trip').locator('[data-priority="3"]')).toHaveCount(1);
});
