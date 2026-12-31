import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import {
  createArea,
  createHabit,
  createHabitCategory,
  linkCode,
  setCheckin,
  setPlacement,
} from '@ensydo/kernel';
import { test, setUp, tasks, localDay, headerAdd } from './helpers';
import type { Seeder } from './seed';

// xE8ETN9X (dragging the plus into the habit area of a list, e.g. in Today, shows
// a habit drop target and creates a new habit). On a phone, + dragged over the habits above the
// tasks shows the drop outline as one New habit spot among them (Today's stand side by side as
// circles, so it's one of those, g2TSR48S); let go there, a new habit starts there, in that list (Today's: the user's own). Over the tasks it's the usual New task spot.
// Only phones drag +: desktops have no + to drag.

async function phone(browser: Browser, user: string, seed: (s: Seeder) => Promise<void>) {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await a.setViewportSize({ width: 432, height: 936 });
  await setUp(a, `${user}-${Date.now()}`, seed);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  /** + held and moved over `over` (its middle, else `down` its height and `across` its width), in
   * steps; let go with `lift()` */
  const dragTo = async (over: Locator, down = 0.5, across = 0.5) => {
    const fab = (await a.getByTestId('fab-add').boundingBox())!;
    const from = { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 };
    await touch('touchStart', from.x, from.y);
    const r = (await over.boundingBox())!;
    const to = { x: r.x + r.width * across, y: r.y + r.height * down };
    const steps = 14;
    for (let i = 1; i <= steps; i++)
      await touch(
        'touchMove',
        from.x + ((to.x - from.x) * i) / steps,
        from.y + ((to.y - from.y) * i) / steps,
      );
    return to;
  };
  return { ctx, a, touch, dragTo, lift: () => touch('touchEnd') };
}

const habitRow = (a: Page, name: string) => a.getByTestId('list-habit').filter({ hasText: name });

// @feature:tasks.add-drag-plus
test("phone: + dragged over Today's habits shows a New habit spot there, and let go starts a new habit", async ({
  browser,
}) => {
  const { ctx, a, touch, dragTo, lift } = await phone(
    browser,
    'e2e-drop-habit-today',
    async (s) => {
      await s.tasks(s.inbox, [{ title: 'Today one', start: { date: localDay(0), time: null } }]);
      await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-3) });
      s.open('/today');
    },
  );
  const block = a.getByTestId('today-habits');
  await expect(habitRow(a, 'Drink water')).toBeVisible();
  const outline = a.getByTestId('add-drop-line');

  // Over the last circle, New: the outline is one lit New habit spot there, right of the habit and
  // above the tasks, and the circle made room for it.
  const add = block.getByTestId('list-habits-add');
  const before = (await add.boundingBox())!.x;
  const at = await dragTo(add);
  await expect(outline).toBeVisible();
  await expect(outline).toHaveAttribute('data-habit');
  await expect(outline.getByTestId('add-drop-habit')).toHaveText('New');
  await expect(outline.getByTestId('add-drop-habit')).toHaveAttribute('data-on');
  await expect(outline.getByTestId('add-drop-task')).toHaveCount(0);
  await expect.poll(async () => (await add.boundingBox())!.x).toBeGreaterThan(before + 20);
  // (Polled whole: the circle glides aside and the outline scales in.)
  await expect
    .poll(async () => {
      const spot = (await outline.boundingBox())!;
      const water = (await habitRow(a, 'Drink water').boundingBox())!;
      const task = (await tasks(a).first().boundingBox())!;
      const next = (await add.boundingBox())!;
      return (
        spot.x >= water.x + water.width - 1 &&
        spot.x + spot.width <= next.x + 1 &&
        spot.y >= water.y - 1 &&
        spot.y + spot.height <= task.y + 1
      );
    })
    .toBe(true);

  // Down over the tasks: the usual New task spot again (the room moves there).
  const r = (await tasks(a).first().boundingBox())!;
  await touch('touchMove', at.x, r.y + r.height * 0.75);
  await expect(outline.getByTestId('add-drop-task')).toBeVisible();
  await expect(outline).not.toHaveAttribute('data-habit');
  // Back up over the habits, and let go there: a new habit starts, one of the user's own.
  await touch('touchMove', at.x, at.y);
  await expect(outline).toHaveAttribute('data-habit');
  await lift();
  await expect(outline).toHaveCount(0);
  const editor = a.getByTestId('habit-editor');
  await expect(editor).toBeVisible();
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(editor.getByTestId('habit-row-list')).toContainText('Only me');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);
  await expect(block.getByTestId('list-habit').filter({ hasText: 'Stretch' })).toBeVisible();
  // The circles gave their room back.
  await expect
    .poll(() => block.locator('li').evaluateAll((els) => els.map((el) => el.style.marginLeft)))
    .toEqual(['', '', '']);
  await ctx.close();
});

// The routines part where the finger is, and the new one is saved there: Today's one of the user's
// own, whoever's stand beside it. Those done today stand last whatever their order, so a new one
// goes no further along than the first of them.
// @feature:tasks.add-drag-plus @feature:habits.create
test("phone: + let go between two of Today's routines makes the new one there", async ({
  browser,
}) => {
  const { ctx, a, dragTo, lift } = await phone(browser, 'e2e-drop-between-today', async (s) => {
    const home = await s.list('Home');
    const startDate = localDay(-3);
    const done = await createHabit(s.engine, { name: 'Make the bed', order: 'a0', startDate });
    await setCheckin(s.engine, done, localDay(0), { count: 1 });
    await createHabit(s.engine, { name: 'Drink water', order: 'a1', startDate });
    await createHabit(s.engine, { name: 'Feed the cat', order: 'a2', startDate }, home.id);
    s.open('/today');
  });
  const names = a.getByTestId('today-habits').getByTestId('list-habit-name');
  await expect(names).toHaveText(['Drink water', 'Feed the cat', 'Make the bed']);
  const outline = a.getByTestId('add-drop-line');
  const between = (before: string, after: string) =>
    expect
      .poll(async () => {
        const spot = (await outline.boundingBox())!;
        const [p, n] = [
          (await habitRow(a, before).boundingBox())!,
          (await habitRow(a, after).boundingBox())!,
        ];
        return spot.x >= p.x + p.width - 1 && spot.x + spot.width <= n.x + 1;
      })
      .toBe(true);
  const editor = a.getByTestId('habit-editor');
  const create = async (name: string) => {
    await lift();
    await expect(editor.getByTestId('habit-row-list')).toContainText('Only me');
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(editor).toHaveCount(0);
  };

  await dragTo(habitRow(a, 'Feed the cat'));
  await between('Drink water', 'Feed the cat');
  await create('Stretch');
  await expect(names).toHaveText(['Drink water', 'Stretch', 'Feed the cat', 'Make the bed']);

  // Over the one that's done: before it, also at its far edge.
  await dragTo(habitRow(a, 'Make the bed'), 0.5, 0.9);
  await between('Feed the cat', 'Make the bed');
  await create('Read');
  await expect(names).toHaveText([
    'Drink water',
    'Stretch',
    'Feed the cat',
    'Read',
    'Make the bed',
  ]);
  await ctx.close();
});

// One ticked while Today is open keeps its place among those still open: the new one lands where the
// outline was, right of it as well, and in a row scrolled sideways (g2TSR48S).
// @feature:tasks.add-drag-plus @feature:habits.today-strip
test("phone: + let go beside one of Today's routines just ticked lands where its outline was", async ({
  browser,
}) => {
  const NAMES = ['Water', 'Cat', 'Bed', 'Read', 'Walk', 'Yoga', 'Tea', 'Vitamins'];
  const { ctx, a, dragTo, lift } = await phone(browser, 'e2e-drop-beside-ticked', async (s) => {
    for (const [i, name] of NAMES.entries())
      await createHabit(s.engine, { name, order: `a${i}`, startDate: localDay(-3) });
    s.open('/today');
  });
  const names = a.getByTestId('today-habits').getByTestId('list-habit-name');
  await expect(names).toHaveText(NAMES);
  const outline = a.getByTestId('add-drop-line');
  const editor = a.getByTestId('habit-editor');
  /** + let go over `over`: the outline stands between `before` and it, and so does the new one */
  const drop = async (over: string, across: number, before: string, name: string) => {
    await dragTo(habitRow(a, over), 0.3, across);
    await expect
      .poll(async () => {
        const spot = (await outline.boundingBox())!;
        const [p, n] = [
          (await habitRow(a, before).boundingBox())!,
          (await habitRow(a, over).boundingBox())!,
        ];
        return spot.x >= p.x + p.width - 1 && spot.x + spot.width <= n.x + 1;
      })
      .toBe(true);
    await lift();
    await editor.getByLabel('Name').fill(name);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    await expect(editor).toHaveCount(0);
  };
  await habitRow(a, 'Cat').getByTestId('habit-check').click();
  await expect(names).toHaveText(NAMES);
  // Right of the one just ticked.
  await drop('Bed', 0.5, 'Cat', 'New A');
  await expect(names).toHaveText(['Water', 'Cat', 'New A', ...NAMES.slice(2)]);
  // Between two, left of the second's middle.
  await drop('Read', 0.2, 'Bed', 'New B');
  await expect(names).toHaveText(['Water', 'Cat', 'New A', 'Bed', 'New B', ...NAMES.slice(3)]);
  // The row scrolled to its end.
  await a.locator('[data-routine-row]').evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await drop('Vitamins', 0.5, 'Tea', 'New C');
  await expect(names).toHaveText([
    ...['Water', 'Cat', 'New A', 'Bed', 'New B', 'Read', 'Walk', 'Yoga', 'Tea', 'New C'],
    'Vitamins',
  ]);
  await ctx.close();
});

// Done when Today opened and unticked since: it stands last though it's stored between (g2TSR48S).
// @feature:tasks.add-drag-plus @feature:habits.today-strip
test("phone: + let go after one of Today's routines just unticked lands after it", async ({
  browser,
}) => {
  const { ctx, a, dragTo, lift } = await phone(browser, 'e2e-drop-after-unticked', async (s) => {
    const startDate = localDay(-3);
    await createHabit(s.engine, { name: 'Water', order: 'a0', startDate });
    const cat = await createHabit(s.engine, { name: 'Cat', order: 'a1', startDate });
    await setCheckin(s.engine, cat, localDay(0), { count: 1 });
    await createHabit(s.engine, { name: 'Bed', order: 'a2', startDate });
    s.open('/today');
  });
  const block = a.getByTestId('today-habits');
  const names = block.getByTestId('list-habit-name');
  await expect(names).toHaveText(['Water', 'Bed', 'Cat']);
  const check = habitRow(a, 'Cat').getByTestId('habit-check');
  await check.click();
  await expect(check).toHaveAttribute('data-amount', '0');
  await expect(names).toHaveText(['Water', 'Bed', 'Cat']);
  await dragTo(block.getByTestId('list-habits-add'), 0.3);
  await expect(a.getByTestId('add-drop-line')).toHaveAttribute('data-habit');
  await lift();
  const editor = a.getByTestId('habit-editor');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(names).toHaveText(['Water', 'Bed', 'Cat', 'Stretch']);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + let go over a list's habits starts a new habit in that list", async ({
  browser,
}) => {
  const { ctx, a, dragTo, lift } = await phone(browser, 'e2e-drop-habit-list', async (s) => {
    const home = await s.list('Home', { tasks: [{ title: 'Pay rent' }] });
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a0', startDate: localDay(-3) },
      home.id,
    );
    s.open(home.path);
  });
  await expect(habitRow(a, 'Water the plants')).toBeVisible();
  // Over the habits' heading: the block's, too.
  await dragTo(a.getByTestId('list-habits').getByTestId('habits-heading'));
  const outline = a.getByTestId('add-drop-line');
  await expect(outline.getByTestId('add-drop-habit')).toBeVisible();
  await lift();
  const editor = a.getByTestId('habit-editor');
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('habit-row-list')).toContainText('Home');
  await editor.getByLabel('Name').fill('Feed the cat');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(
    a.getByTestId('list-habits').getByTestId('list-habit').filter({ hasText: 'Feed the cat' }),
  ).toBeVisible();
  await ctx.close();
});

// A routine never goes right in an area (areas-hold-lists): one an older version put there keeps its row,
// + takes no place by it.
// @feature:tasks.add-drag-plus @feature:areas.page
test("phone: + over an area's own habits offers no new one there", async ({ browser }) => {
  const { ctx, a, dragTo, lift } = await phone(browser, 'e2e-drop-habit-area', async (s) => {
    const area = await s.list('Home', { tasks: [{ title: 'Pay rent' }] });
    await s.set(area, { kind: 'area' });
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a0', startDate: localDay(-3) },
      area.id,
    );
    s.open(area.path);
  });
  await dragTo(habitRow(a, 'Water the plants'));
  await expect(a.getByTestId('add-drop-line')).toBeVisible();
  await expect(a.getByTestId('add-drop-habit')).toHaveCount(0);
  await lift();
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  await expect(a.getByTestId('habit-editor')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + let go over a board's habits column starts a new habit in that list (3CA8rO8T)", async ({
  browser,
}) => {
  const { ctx, a, dragTo, lift } = await phone(browser, 'e2e-drop-habit-board', async (s) => {
    const home = await s.list('Home', { layout: 'board', tasks: [{ title: 'Pay rent' }] });
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a0', startDate: localDay(-3) },
      home.id,
    );
    s.open(home.path);
  });
  const column = a.getByTestId('board').getByTestId('list-habits');
  const row = column.getByTestId('list-habit').filter({ hasText: 'Water the plants' });
  await expect(row).toBeVisible();
  // Over the habit's lower half: one New habit spot, below it in the column.
  await dragTo(row, 0.8);
  const outline = a.getByTestId('add-drop-line');
  await expect(outline.getByTestId('add-drop-habit')).toHaveAttribute('data-on');
  await expect
    .poll(async () => {
      const spot = (await outline.boundingBox())!;
      const r = (await row.boundingBox())!;
      const c = (await column.boundingBox())!;
      return (
        spot.y >= r.y + r.height - 1 &&
        spot.x >= c.x - 1 &&
        spot.x + spot.width <= c.x + c.width + 1
      );
    })
    .toBe(true);
  await lift();
  const editor = a.getByTestId('habit-editor');
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('habit-row-list')).toContainText('Home');
  await editor.getByLabel('Name').fill('Feed the cat');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(column.getByTestId('list-habit').filter({ hasText: 'Feed the cat' })).toBeVisible();
  await ctx.close();
});

// YwdvASCZ (Routines on a phone: + dragged showed no outline and did nothing where it was let go;
// it should work as in a list, adding a routine wherever it's let go). Among the routines the
// outline is one New routine spot; they part for it, and the new routine is saved there.
// @feature:tasks.add-drag-plus
test("phone: + dragged among the Routines page's routines adds one where it was let go", async ({
  browser,
}) => {
  const { ctx, a, touch, lift } = await phone(browser, 'e2e-drop-routines', async (s) => {
    const morning = await createHabitCategory(s.engine, { name: 'Morning', order: 'a0' });
    for (const [name, order] of [
      ['Drink water', 'a0'],
      ['Stretch', 'a1'],
      ['Read', 'a2'],
    ] as const)
      await createHabit(s.engine, { name, order, startDate: localDay(-3), category: morning });
    s.open('/routines');
  });
  const names = a.getByTestId('habits').getByTestId('habit-name');
  await expect(names).toHaveText(['Drink water', 'Stretch', 'Read']);
  const row = (name: string) =>
    a.getByTestId('habits').locator('[data-habit-id]').filter({ hasText: name });
  const outline = a.getByTestId('add-drop-line');

  // Between Drink water and Stretch: the outline there, one lit New routine spot, the rows apart.
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  const from = { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 };
  const water = (await row('Drink water').boundingBox())!;
  const stretch = (await row('Stretch').boundingBox())!;
  // (Its outline as it'll show, half the room under the gap it opens, as in a list: at Stretch's top.)
  const to = { x: water.x + water.width / 2, y: stretch.y + stretch.height * 0.3 };
  await touch('touchStart', from.x, from.y);
  for (let i = 1; i <= 14; i++)
    await touch(
      'touchMove',
      from.x + ((to.x - from.x) * i) / 14,
      from.y + ((to.y - from.y) * i) / 14,
    );
  await expect(outline).toBeVisible();
  await expect(outline).toHaveAttribute('data-habit');
  await expect(outline.getByTestId('add-drop-habit')).toHaveText('New routine');
  await expect(outline.getByTestId('add-drop-task')).toHaveCount(0);
  await expect
    .poll(async () => {
      const spot = (await outline.boundingBox())!;
      const w = (await row('Drink water').boundingBox())!;
      const s = (await row('Stretch').boundingBox())!;
      return spot.y >= w.y + w.height - 1 && spot.y + spot.height <= s.y + 1;
    })
    .toBe(true);

  // Let go: the new routine starts in that category, and is saved between the two.
  await lift();
  await expect(outline).toHaveCount(0);
  const editor = a.getByTestId('habit-editor');
  await expect(editor).toBeVisible();
  await editor.getByLabel('Name').fill('Meditate');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);
  await expect(names).toHaveText(['Drink water', 'Meditate', 'Stretch', 'Read']);
  // The rows gave their room back.
  await expect
    .poll(() => row('Stretch').evaluate((el) => (el as HTMLElement).style.marginTop))
    .toBe('');

  // Under the last one: at the group's end.
  const read = (await row('Read').boundingBox())!;
  await touch('touchStart', from.x, from.y);
  const end = { x: read.x + read.width / 2, y: read.y + read.height + 12 };
  for (let i = 1; i <= 14; i++)
    await touch(
      'touchMove',
      from.x + ((end.x - from.x) * i) / 14,
      from.y + ((end.y - from.y) * i) / 14,
    );
  await expect(outline.getByTestId('add-drop-habit')).toBeVisible();
  await lift();
  await expect(editor).toBeVisible();
  await editor.getByLabel('Name').fill('Journal');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(names).toHaveText(['Drink water', 'Meditate', 'Stretch', 'Read', 'Journal']);
  await ctx.close();
});

// YwdvASCZ: Month on a phone is a grid of two cards a row. The room above a card moves its whole
// row down, so the card beside it keeps its height (it stretched into the room).
test(
  "phone: + dragged among Month's two columns of cards doesn't stretch the one beside",
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a, touch, lift } = await phone(browser, 'e2e-drop-routines-month', async (s) => {
      for (const [name, order] of [
        ['Drink water', 'a0'],
        ['Stretch', 'a1'],
        ['Read', 'a2'],
        ['Walk', 'a3'],
      ] as const)
        await createHabit(s.engine, { name, order, startDate: localDay(-3) });
      s.open('/routines');
    });
    await a.evaluate(() =>
      localStorage.setItem('ensydo:habits-view-phone', JSON.stringify('month')),
    );
    await a.goto('/routines');
    const card = (name: string) =>
      a.getByTestId('habits').locator('[data-habit-id]').filter({ hasText: name });
    await expect(card('Walk')).toBeVisible();
    const [read, walk] = [(await card('Read').boundingBox())!, (await card('Walk').boundingBox())!];
    // Read and Walk side by side, under Drink water and Stretch.
    expect(Math.abs(read.y - walk.y)).toBeLessThan(1);
    const fab = (await a.getByTestId('fab-add').boundingBox())!;
    const from = { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 };
    const to = { x: read.x + read.width / 2, y: read.y + 4 };
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 14; i++)
      await touch(
        'touchMove',
        from.x + ((to.x - from.x) * i) / 14,
        from.y + ((to.y - from.y) * i) / 14,
      );
    const outline = a.getByTestId('add-drop-line');
    await expect(outline.getByTestId('add-drop-habit')).toBeVisible();
    // Both moved down together, neither taller than it was.
    await expect
      .poll(async () => {
        const [r, w] = [(await card('Read').boundingBox())!, (await card('Walk').boundingBox())!];
        return (
          r.y > read.y + 20 &&
          Math.abs(r.y - w.y) < 1 &&
          Math.abs(w.height - walk.height) < 1 &&
          Math.abs(r.height - read.height) < 1
        );
      })
      .toBe(true);
    await lift();
    await expect(a.getByTestId('habit-editor')).toBeVisible();
    await ctx.close();
  },
);

// YwdvASCZ: on a phone, Add category gave the new category's name field the focus only after it
// was saved, past the tap, so no keyboard came. A field has the focus by the tap's end now.
test('phone: Add category on the Routines page focuses a field within the tap', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-category-keyboard', async (s) => {
    await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-3) });
    s.open('/routines');
  });
  const add = a.getByTestId('add-habit-category');
  await expect(add).toBeVisible();
  // What has the focus as the tap's click has run (a listener on the window runs last).
  await a.evaluate(() =>
    addEventListener(
      'click',
      () => ((window as { focusedInTap?: string }).focusedInTap = document.activeElement?.tagName),
      { once: true },
    ),
  );
  await add.tap();
  await expect
    .poll(() => a.evaluate(() => (window as { focusedInTap?: string }).focusedInTap))
    .toBe('INPUT');
  const name = a.getByLabel('Category name');
  await expect(name).toBeFocused();
  await name.fill('Evening');
  await name.press('Enter');
  await expect(a.getByTestId('section').getByTestId('section-name')).toHaveText(['Evening']);
  await ctx.close();
});

// An area holds lists alone (docs/decisions/areas-hold-lists-lists-don-t-nest.md): a routine added
// on its page is the user's own, however it's added. One that's in it from before stays and opens.
// @feature:habits.create
test("on an area's page a new routine is the user's own, and one already in it stays", async ({
  browser,
}) => {
  const { ctx, a, touch } = await phone(browser, 'e2e-routine-area', async (s) => {
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    const site = await s.list('Website', { tasks: ['Moodboard'] });
    await setPlacement(s.engine, site.id, work);
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a0', startDate: localDay(-3) },
      work,
    );
    s.open(`/l/${linkCode(work)}`);
  });
  const block = a.getByTestId('list-habits');
  await expect(block.getByTestId('list-habit-name')).toHaveText(['Water the plants']);
  await expect(block.getByTestId('habits-heading')).toBeVisible();
  await expect(block.getByTestId('list-habits-add')).toHaveCount(0);

  // Held +, Routine
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  await touch('touchStart', fab.x + fab.width / 2, fab.y + fab.height / 2);
  await expect(a.getByTestId('hold-habit')).toBeVisible();
  await touch('touchEnd');
  await a.getByTestId('hold-habit').tap();
  const editor = a.getByTestId('habit-editor');
  await expect(editor.getByTestId('habit-row-list')).toContainText('Only me');
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);

  // The page's ⋯, Routine: the same
  await headerAdd(a, 'habit');
  await expect(editor.getByTestId('habit-row-list')).toContainText('Only me');
  await a.goBack();
  await expect(editor).toHaveCount(0);

  // It's the user's own, not in the area; the one there stays and still opens.
  await expect(block.getByTestId('list-habit-name')).toHaveText(['Water the plants']);
  await block.getByTestId('list-habit-name').tap();
  await expect(a.getByTestId('habit-sheet')).toContainText('Water the plants');
  await a.goto('/routines');
  await expect(a.getByTestId('habit').filter({ hasText: 'Stretch' })).toBeVisible();
  await ctx.close();
});
