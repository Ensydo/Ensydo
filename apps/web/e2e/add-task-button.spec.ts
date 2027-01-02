import { expect, type Page } from '@playwright/test';
import { test, setUp, localDay, setLayout, tasks } from './helpers';
import type { SeededList } from './seed';

/**
 * (2JC2PLrP) Desktop: "+ Task" in the header adds a task in one click, in Today for today, and the
 * line at a part's end is one wide target; neither moves or covers anything.
 */
test.use({ viewport: { width: 1280, height: 900 } });

const card = (a: Page) => a.getByTestId('new-task-card');
const add = (a: Page) => a.getByTestId('header-add');
async function write(a: Page, title: string) {
  await expect(card(a).getByLabel('Title')).toBeFocused();
  await a.keyboard.type(title);
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(card(a)).toHaveCount(0);
}

// @feature:tasks.add @feature:views.today
test('Today: one click on + Task, and the new task is for today', async ({ page: a }) => {
  await setUp(a, `e2e-add-button-today-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'There before', start: { date: localDay(0), time: null } }]);
    s.open('/today');
  });
  await expect(tasks(a)).toHaveCount(1);
  await add(a).click();
  await write(a, 'Water the plants');
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toHaveCount(1);
  // For today: in the Inbox its date says so.
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toContainText('Today');
});

// @feature:tasks.add
test('a list: the line at a section’s end is one button as wide as a row, and nothing moves for it', async ({
  page: a,
}) => {
  await setUp(a, `e2e-add-button-list-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Work', {
        sections: ['Website', 'Later'],
        tasks: [{ title: 'Loose' }, { title: 'Landing page', section: 'Website' }],
      }),
    ),
  );
  const row = tasks(a).filter({ hasText: 'Landing page' });
  const line = a.getByRole('button', { name: 'Add a task to Website', exact: true });
  const later = a.getByTestId('section').filter({ hasText: 'Later' });
  await a.getByTestId('sidebar-history').hover();
  const before = (await later.boundingBox())!;
  await row.hover();
  const end = a.locator('[data-add-row]').filter({ has: line });
  await expect(end).toHaveCSS('opacity', '1');
  expect(await later.boundingBox()).toEqual(before);

  // As wide as the task's row, and its room between the words and Note adds a task too.
  const [r, l, note] = await Promise.all([
    row.boundingBox(),
    end.boundingBox(),
    end.getByTestId('add-row-note').boundingBox(),
  ]);
  expect(Math.abs(r!.width - l!.width)).toBeLessThanOrEqual(1);
  await a.mouse.click(note!.x - 30, l!.y + l!.height / 2);
  await write(a, 'Footer');
  const website = a.getByTestId('section-tasks').filter({ hasText: 'Landing page' });
  await expect(website.getByTestId('task-title')).toHaveText(['Landing page', 'Footer']);

  // With the keyboard it shows too.
  await a.getByTestId('sidebar-history').hover();
  await expect(end).toHaveCSS('opacity', '0');
  await line.focus();
  await a.keyboard.press('Shift+Tab');
  await a.keyboard.press('Tab');
  await expect(line).toBeFocused();
  await expect(end).toHaveCSS('opacity', '1');
  // The list's own says the list.
  await expect(a.getByRole('button', { name: 'Add a task to Work', exact: true })).toBeAttached();
});

// @feature:tasks.add
test('a board: + Task writes in its first column', async ({ page: a }) => {
  let work!: SeededList;
  await setUp(a, `e2e-add-button-board-${Date.now()}`, async (s) => {
    work = await s.list('Work', {
      layout: 'board',
      sections: ['Now', 'Then'],
      tasks: [{ title: 'Card', section: 'Now' }],
    });
    s.open(work);
  });
  await expect(a.getByTestId('board')).toBeVisible();
  await add(a).click();
  await write(a, 'Second card');
  await expect(tasks(a).filter({ hasText: 'Second card' })).toBeVisible();
  await setLayout(a, 'List');
  await expect(
    a.getByTestId('section-tasks').filter({ hasText: 'Second card' }).getByTestId('task-title'),
  ).toContainText(['Card', 'Second card']);
});

// @feature:tasks.add
test('a narrow pane keeps the title whole: a plain + with everything in its menu', async ({
  page: a,
}) => {
  await a.setViewportSize({ width: 800, height: 900 });
  await setUp(a, `e2e-add-button-narrow-${Date.now()}`, async (s) =>
    s.open(await s.list('Things for the garden', { tasks: ['Seeds'] })),
  );
  await expect(a.getByTestId('header-add-more')).toHaveCount(0);
  await expect(add(a)).toHaveAccessibleName('Add');
  await add(a).click();
  await expect(a.getByRole('menuitem')).toHaveText([/Task/, /Note/, /Routine/, /Section/]);
  await a.getByTestId('header-add-task').click();
  await write(a, 'Spade');
  await expect(tasks(a).filter({ hasText: 'Spade' })).toBeVisible();
  // Wide again: in words.
  await a.setViewportSize({ width: 1280, height: 900 });
  await expect(add(a)).toHaveText('Task');
  await expect(a.getByTestId('header-add-more')).toBeVisible();
});

// @feature:tasks.add
test('touch, a wide screen: a tap on the room under a section adds nothing', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1280, height: 900 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-add-button-touch-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Work', {
        sections: ['Website', 'Later'],
        tasks: [{ title: 'Footer', section: 'Website' }],
      }),
    ),
  );
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const line = a.getByRole('button', { name: 'Add a task to Website', exact: true });
  await expect(line).toBeAttached();
  const box = (await line.boundingBox())!;
  await a.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  // Nothing comes: + Task is what a finger uses, and it does.
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await add(a).tap();
  await write(a, 'Header');
  await expect(tasks(a).filter({ hasText: 'Header' })).toBeVisible();
  await ctx.close();
});

// @feature:tasks.add @feature:views.upcoming
test('Upcoming: a day is named on its line, Later only to screen readers', async ({ page: a }) => {
  await setUp(a, `e2e-add-button-date-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Soon', start: { date: localDay(1), time: null } },
      { title: 'Some time', start: { date: localDay(30), time: null } },
    ]);
    s.open('/upcoming');
  });
  const line = (name: string) =>
    a.getByRole('button', { name: `Add a task to ${name}`, exact: true });
  await expect(line('Tomorrow')).toContainText('Add a task to Tomorrow');
  await expect(line('Later')).toContainText('Add a task');
  await expect(line('Later')).not.toContainText('Later');
});
