import { expect, type Locator, type Page } from '@playwright/test';
import { addTask, saved, setUp, tasks, test } from './helpers';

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

test('a key held down goes past a folded section, and moves only the task it began with', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keyheld-${Date.now()}`, async (s) => {
    const l = await s.list('House', {
      sections: ['Kitchen', 'Garden'],
      tasks: [
        'Paint wall',
        'Fix door',
        { title: 'Clean oven', section: 'Kitchen' },
        { title: 'Mow lawn', section: 'Garden' },
      ],
    });
    s.open(l);
  });
  await a.getByRole('button', { name: 'Kitchen' }).first().focus();
  await a.keyboard.press('Enter');
  await expect(row(a, 'Clean oven')).toHaveCount(0);
  await tabTo(a, title(a, 'Fix door'));
  // Down once and kept down: the repeats that follow go on with the same task.
  await a.keyboard.down('Alt');
  for (let i = 0; i < 6; i++) {
    await a.keyboard.down('ArrowDown');
    await a.waitForTimeout(150);
  }
  await a.keyboard.up('ArrowDown');
  await a.keyboard.up('Alt');
  await expect(said(a)).toHaveText('Moved to place 2 of 2');
  await expect(title(a, 'Fix door')).toBeFocused();
  await expect
    .poll(() => titles(a.locator('main')))
    .toEqual(['Paint wall', 'Mow lawn', 'Fix door']);
});

// @feature:views.upcoming
test('Upcoming: a key takes a task to the next day shown, never to one out of sight', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keyday-${Date.now()}`);
  await addTask(a, 'Soon tomorrow');
  await addTask(a, 'Later in 3 days');
  await a.goto('/upcoming');
  const groups = a.getByTestId('group');
  await expect(groups).toHaveCount(2);
  const later = title(a, 'Later');
  await tabTo(a, later);
  // Nothing after it: it stays (a drag would show the days still empty).
  await a.keyboard.press('Alt+ArrowDown');
  await a.keyboard.press('Alt+ArrowUp');
  await expect(said(a)).toHaveText(/^Moved to .*, place \d of 2$/);
  await expect(groups).toHaveCount(1);
  await expect(later).toBeFocused();
});

test('one of several selected tasks stays, and it says why', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keymany-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Fix door', 'Sweep yard'] });
    s.open(l);
  });
  for (const t of ['Paint wall', 'Fix door'])
    await title(a, t).click({ modifiers: ['ControlOrMeta'] });
  await expect(a.getByTestId('batch-bar')).toBeVisible();
  await title(a, 'Paint wall').focus();
  await a.keyboard.press('Alt+ArrowDown');
  await expect(said(a)).toContainText('Several tasks are selected');
  expect(await titles(a.locator('main'))).toEqual(['Paint wall', 'Fix door', 'Sweep yard']);
});

test('with the page filtered, a task moves past the ones shown', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-keyfilter-${Date.now()}`, async (s) => {
    const l = await s.list('House', {
      tasks: ['Paint wall', 'Fix door', 'Sweep yard', 'Paint fence'],
    });
    s.open(l);
  });
  await a.keyboard.press('f');
  await a.getByTestId('filter-input').fill('paint');
  await expect(row(a, 'Fix door')).toBeHidden();
  await tabTo(a, title(a, 'Paint wall'));
  await a.keyboard.press('Alt+ArrowDown');
  await expect(said(a)).toHaveText('Moved to place 2 of 2');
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

test('a row that goes while another task is open hands the focus to its neighbour', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-focusother-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Fix door', 'Sweep yard'] });
    s.open(l);
  });
  await tabTo(a, title(a, 'Paint wall'));
  await a.keyboard.press('Enter');
  const inTask = () =>
    a.evaluate(() => !!document.activeElement?.closest('[data-testid=task-detail]'));
  await expect.poll(inTask).toBe(true);
  await row(a, 'Fix door').getByRole('checkbox').focus();
  await a.keyboard.press('Space');
  await expect(row(a, 'Fix door')).toHaveCount(0);
  await expect(title(a, 'Sweep yard')).toBeFocused();
});

test('a field left with Escape: Tab goes on from there, not back to where it was', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-fieldleft-${Date.now()}`, async (s) => {
    const l = await s.list('House', { tasks: ['Paint wall', 'Fix door'] });
    s.open(l);
  });
  await tabTo(a, title(a, 'Paint wall'));
  await title(a, 'Paint wall').evaluate((el) => (el as HTMLElement).blur());
  await a.keyboard.press('Tab');
  await expect
    .poll(() =>
      a.evaluate(() => document.activeElement?.closest('[data-testid=task]')?.textContent),
    )
    .toContain('Fix door');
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
  // Down and up at once, both before the next frame: back where it was, nothing lost on the way.
  const { pressed, orders } = await a.evaluate(async () => {
    const on: string[] = [];
    const list = document.querySelector('[data-checklist] ul')!;
    const order = () => [...list.querySelectorAll('textarea')].map((t) => t.value).join();
    const orders = [order()];
    const seen = new MutationObserver(() => {
      if (order() !== orders.at(-1)) orders.push(order());
    });
    seen.observe(list, { childList: true });
    for (const key of ['ArrowDown', 'ArrowUp']) {
      on.push(document.activeElement!.tagName);
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true }),
      );
      await new Promise((r) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = r;
        port2.postMessage(null);
      });
    }
    // (Both writes come back within this.)
    await new Promise((r) => setTimeout(r, 500));
    seen.disconnect();
    return { pressed: on, orders };
  });
  // Each press moved it once: it didn't jump again as the writes came back.
  expect(orders).toEqual(['Shoes,Socks', 'Socks,Shoes', 'Shoes,Socks']);
  expect(pressed).toEqual(['TEXTAREA', 'TEXTAREA']);
  await expect(first).toHaveValue('Shoes');
  await expect(first).toBeFocused();
  // An empty line is moved, not taken for one left empty (which goes).
  await a.keyboard.press('Enter');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(1).getByRole('textbox')).toBeFocused();
  await a.keyboard.press('Alt+ArrowDown');
  await expect(said(a)).toHaveText('Moved to place 3 of 3');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(2).getByRole('textbox')).toBeFocused();
  await a.keyboard.type('Hat');
  await expect(lines.nth(2).getByRole('textbox')).toHaveValue('Hat');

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
  // Twice at once: both count.
  await a.keyboard.press(place ? 'Alt+ArrowDown' : 'Alt+ArrowUp');
  await a.keyboard.press(place ? 'Alt+ArrowUp' : 'Alt+ArrowDown');
  await expect(lists.nth(place ? place - 1 : 1)).toContainText('House');
  await expect(said(a)).toHaveText(`Moved to place ${place ? place : 2} of ${before}`);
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
      if (list?.getAttribute('role') !== 'listbox') return null;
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

// @feature:search.search
test('search keeps a result chosen when the chosen one goes with the next letter (AGvzrtMO)', async ({
  browser,
}) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-searchgone-${Date.now()}`, async (s) => {
    await s.list('Pain relief');
    s.open(await s.list('House', { tasks: ['Paint wall', 'Paint door'] }));
  });
  await a.keyboard.press('Control+k');
  await expect(a.getByTestId('search-input')).toBeFocused();
  await a.keyboard.type('Pain');
  await expect(a.locator('[data-command-item]').first()).toContainText('Pain relief');
  await a.keyboard.press('Home');
  const chosen = a.locator('[data-command-item][data-selected]');
  await expect(chosen).toContainText('Pain relief');
  // The list doesn't match any more, the tasks do: the first of them is chosen.
  await a.keyboard.type('t');
  await expect(chosen).toContainText('Paint');
  await expect(a.locator('[data-command-item]').first()).toHaveAttribute('data-selected');
});

// @feature:tasks.due-date
test('a set date and a menu item that is on say so', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-saysvalue-${Date.now()}`, async (s) => {
    s.open(await s.list('House', { tasks: ['Paint wall'] }));
  });
  await title(a, 'Paint wall').press('Enter');
  const detail = a.getByTestId('task-detail');
  const when = detail.getByRole('button', { name: /^When\b/ });
  await when.press('Enter');
  await a.getByTestId('pick-tomorrow').press('Enter');
  await expect(when).toHaveAccessibleName(/^When: Tomorrow/);

  const checklist = a.getByRole('menuitem', { name: /^Checklist/ });
  await detail.getByTestId('detail-more').press('Enter');
  await expect(checklist).toHaveAccessibleName(/^Checklist(?! ?On)/);
  await checklist.press('Enter');
  await detail.getByTestId('detail-more').press('Enter');
  await expect(checklist).toHaveAccessibleName(/^Checklist ?On/);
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

test('the list of shortcuts names the keys that move things', async ({ browser }) => {
  const a = await newPage(browser);
  await setUp(a, `e2e-movekeys-${Date.now()}`, async (s) => {
    s.open(await s.list('House', { tasks: ['Paint wall'] }));
  });
  await a.keyboard.press('Shift+?');
  const rows = a.getByTestId('shortcuts').getByRole('listitem');
  await expect(rows.filter({ hasText: 'Move up or down' })).toContainText(/(Alt|⌥)↑↓/);
  await expect(rows.filter({ hasText: 'Move a card to the next column' })).toContainText(
    /(Alt|⌥)Shift←→/,
  );
});
