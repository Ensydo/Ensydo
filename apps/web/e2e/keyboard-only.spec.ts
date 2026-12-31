import { expect, type Locator, type Page } from '@playwright/test';
import { saved, setUp, tasks, test } from './helpers';

/**
 * Working without a mouse (bOl5nuCD, L22w05x9): the focus is never lost, what a mouse drags moves
 * with Alt and an arrow key, and a screen reader hears where to. Only keys here, no clicks.
 */
const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });
const title = (page: Page, name: string) => row(page, name).getByTestId('task-title');
const said = (page: Page) => page.getByTestId('announcer');
const titles = (within: Locator) =>
  within.getByTestId('task-title').evaluateAll((els) => els.map((el) => el.textContent!.trim()));
const section = (page: Page, id: string) =>
  page.locator(`[data-testid=section-tasks]`).filter({ hasText: id });

const newPage = async (browser: import('@playwright/test').Browser) =>
  (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();

/** Puts the focus on something as Tab does: the keys are in use from here on */
async function tabTo(page: Page, to: Locator) {
  await to.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(to).toBeFocused();
}

// @feature:tasks.drag-reorder
test('a task moves with Alt and the arrows, into the next section too, and says where to', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keymove-${Date.now()}`, async (s) => {
    const l = await s.list('House', {
      sections: ['Kitchen'],
      tasks: ['Paint wall', 'Fix door', { title: 'Clean oven', section: 'Kitchen' }],
    });
    s.open(l);
  });
  const paint = title(a, 'Paint wall');
  await tabTo(a, paint);

  await a.keyboard.press('Alt+ArrowDown');
  await expect(said(a)).toHaveText('Moved to place 2 of 2');
  await expect(paint).toBeFocused();
  await expect
    .poll(() => titles(a.locator('main')))
    .toEqual(['Fix door', 'Paint wall', 'Clean oven']);

  // Past the section's end: into the next one, at its top.
  await a.keyboard.press('Alt+ArrowDown');
  await expect(said(a)).toHaveText('Moved to Kitchen, place 1 of 2');
  await expect(paint).toBeFocused();
  await expect.poll(() => titles(section(a, 'Clean oven'))).toEqual(['Paint wall', 'Clean oven']);

  // …and back up out of it.
  await a.keyboard.press('Alt+ArrowUp');
  await expect(said(a)).toHaveText('Moved to No section, place 2 of 2');
  await expect(paint).toBeFocused();

  // It was saved, not only shown.
  await saved(a);
  await a.reload();
  await expect
    .poll(() => titles(a.locator('main')))
    .toEqual(['Fix door', 'Paint wall', 'Clean oven']);
});

// @feature:board.cards
test("a board's card goes to the next column with Alt, Shift and an arrow", async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keyboard-${Date.now()}`, async (s) => {
    const l = await s.list('Board', {
      layout: 'board',
      sections: ['Todo', 'Doing'],
      tasks: [
        { title: 'Card one', section: 'Todo' },
        { title: 'Card two', section: 'Todo' },
      ],
    });
    s.open(l);
  });
  const card = title(a, 'Card two');
  await tabTo(a, card);
  await a.keyboard.press('Alt+Shift+ArrowRight');
  await expect(said(a)).toHaveText('Moved to Doing, place 1 of 1');
  await expect(card).toBeFocused();
  await expect(a.getByTestId('column').filter({ hasText: 'Doing' })).toContainText('Card two');
  // At the last column: nothing happens.
  await a.keyboard.press('Alt+Shift+ArrowRight');
  await a.keyboard.press('Alt+Shift+ArrowLeft');
  await expect(said(a)).toHaveText('Moved to Todo, place 1 of 2');
});

test('a row is a list item with a named checkbox and a title, not a button around them', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-rowrole-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Fix door'] });
    s.open(l);
  });
  await expect(
    a.locator('main').getByRole('listitem').filter({ hasText: 'Paint wall' }),
  ).toHaveCount(1);
  await expect(a.getByRole('checkbox', { name: 'Mark as done: Paint wall' })).toBeVisible();
  await expect(a.locator('[aria-roledescription=draggable]')).toHaveCount(0);
  // Two stops for each task (and its menu's, when it shows): the row itself is none.
  await tabTo(a, row(a, 'Paint wall').getByRole('checkbox'));
  await a.keyboard.press('Tab');
  await expect(title(a, 'Paint wall')).toBeFocused();
});

test('the focus goes into an opened task, back to its row, and on when the row is gone', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-focuskept-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Fix door', 'Sweep yard'] });
    s.open(l);
  });
  const inTask = () =>
    a.evaluate(() => !!document.activeElement?.closest('[data-testid=task-detail]'));
  await tabTo(a, title(a, 'Fix door'));
  await a.keyboard.press('Enter');
  await expect.poll(inTask).toBe(true);
  await a.keyboard.press('Escape');
  await expect(title(a, 'Fix door')).toBeFocused();

  // Checked off: the row leaves, the focus goes to the next task's title (not its box: Space
  // pressed once more would check that one off too).
  await a.keyboard.press('Shift+Tab');
  await a.keyboard.press('Space');
  await expect(row(a, 'Fix door')).toHaveCount(0);
  await expect(title(a, 'Sweep yard')).toBeFocused();

  // Deleted while open: the last one's neighbour is the one before it.
  await a.keyboard.press('Enter');
  await expect.poll(inTask).toBe(true);
  await a.keyboard.press('Delete');
  await expect(row(a, 'Sweep yard')).toHaveCount(0);
  await expect(title(a, 'Paint wall')).toBeFocused();
});

test('with a mouse the focus is left alone: closing a task focuses nothing', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-focusmouse-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall'] });
    s.open(l);
  });
  await tabTo(a, title(a, 'Paint wall'));
  await title(a, 'Paint wall').click();
  await expect(a.getByTestId('task-detail')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await expect.poll(() => a.evaluate(() => document.activeElement === document.body)).toBe(true);
});

// @feature:tasks.checklist @feature:lists.reorder
test('checklist lines and sidebar lists move with Alt and the arrows', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keylines-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Pack'] });
    await s.list('Garden');
    s.open(l);
  });
  await tabTo(a, title(a, 'Pack'));
  await a.keyboard.press('Enter');
  const detail = a.getByTestId('task-detail');
  await detail.getByTestId('checklist-toggle').focus();
  await a.keyboard.press('Enter');
  await expect(detail.getByTestId('checklist-add')).toBeFocused();
  for (const line of ['Socks', 'Shoes']) {
    await a.keyboard.type(line);
    await a.keyboard.press('Enter');
  }
  const lines = detail.getByTestId('checklist-item');
  await expect(lines).toHaveCount(2);
  await lines.nth(1).getByRole('textbox').focus();
  await a.keyboard.press('Alt+ArrowUp');
  await expect(said(a)).toHaveText('Moved to place 1 of 2');
  const first = lines.first().getByRole('textbox');
  await expect(first).toHaveValue('Shoes');
  await expect(first).toBeFocused();

  await a.keyboard.press('Escape');
  const lists = a.getByTestId('areas').getByTestId('list');
  const house = lists.filter({ hasText: 'House' }).getByRole('link');
  const before = await lists.count();
  const place = (await lists.allInnerTexts()).findIndex((t) => t.includes('House'));
  await house.focus();
  await a.keyboard.press(place ? 'Alt+ArrowUp' : 'Alt+ArrowDown');
  await expect(said(a)).toHaveText(`Moved to place ${place ? place : 2} of ${before}`);
  await expect(lists.nth(place ? place - 1 : 1)).toContainText('House');
  await expect(house).toBeFocused();
});

// @feature:search.search
test('search says how many it found, and which result the arrows are on', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-searchsay-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Paint door'] });
    s.open(l);
  });
  await a.keyboard.press('Control+k');
  const field = a.getByTestId('search-input');
  await expect(field).toBeFocused();
  await a.keyboard.type('Paint');
  await expect(a.getByTestId('search-status')).toHaveText(/^Results: [2-9]$/);
  const active = () =>
    field.evaluate((el) => {
      const list = document.getElementById(el.getAttribute('aria-controls') ?? '');
      const option = document.getElementById(el.getAttribute('aria-activedescendant') ?? '');
      return list?.contains(option) ? option!.textContent : null;
    });
  await expect.poll(active).toContain('Paint');
  const first = await active();
  await a.keyboard.press('ArrowDown');
  await expect.poll(active).not.toBe(first);
  await a.keyboard.type('zzqq');
  await expect(a.getByTestId('search-status')).toHaveText('No tasks found.');
});

test('tabs and choices are one Tab stop each, the arrows go through them, Space chooses', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-choices-${Date.now()}`, async (s) => {
    s.open(await s.list('House', { tasks: ['Paint wall'] }));
  });
  await a.goto('/settings');
  const appearance = a.getByRole('tab', { name: 'Appearance' });
  // (The first Tab loads what makes a group one stop: from then on Tab leaves the group at once,
  // to the next one of Settings.)
  await expect(async () => {
    await appearance.focus();
    await a.keyboard.press('Tab');
    await expect(a.getByRole('tab', { name: 'Calendars' })).toBeFocused({ timeout: 200 });
  }).toPass();
  await appearance.focus();
  await a.keyboard.press('ArrowDown');
  await expect(a.getByRole('tab', { name: 'Notifications' })).toBeFocused();
  await a.keyboard.press('ArrowUp');
  await expect(appearance).toBeFocused();
  // Only looked at so far: Space opens it.
  await expect(appearance).toHaveAttribute('aria-selected', 'false');
  await a.keyboard.press('Space');
  await expect(appearance).toHaveAttribute('aria-selected', 'true');

  // Out of the tabs at once, and through a group of choices: only its chosen one is stopped at.
  const at = () =>
    a.evaluate(() => {
      const el = document.activeElement!;
      return el.matches('[role=radio]') ? el.getAttribute('aria-checked') : 'other';
    });
  await a.keyboard.press('Tab');
  await expect(appearance).not.toBeFocused();
  const stops: (string | null)[] = [];
  for (let i = 0; i < 12; i++) {
    stops.push(await at());
    await a.keyboard.press('Tab');
  }
  expect(stops).toContain('true');
  expect(stops).not.toContain('false');
});
