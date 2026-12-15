import { expect, type Locator, type Page } from '@playwright/test';
import { test, setUp, tasks, settled, viewOptions, localDay } from './helpers';
import type { SeedTask } from './seed';

// A list's rows on a desktop: hovered, a grip on the left and ⋯ on the right, both
// outside the row's wash; the right-click menu (and ⋯) has the dates and priorities as rows of
// icons, Custom… opening the date picker; right-clicked inside a selection, it acts on all of it.

const id = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function open(a: Page, seeded: SeedTask[]) {
  await setUp(a, `e2e-row-hover-${id()}`, async (s) =>
    s.open(await s.list('Project', { tasks: seeded })),
  );
  await expect(tasks(a).getByTestId('task-title')).toHaveText(
    seeded.map((t) => (typeof t === 'string' ? t : t.title)),
  );
  await settled(a);
}

const opacity = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).opacity));
/**
 * The hovered row's grip and ⋯ are drawn whole, not cut off by the list's scroller, and the list
 * doesn't scroll sideways for them
 */
async function expectRoom(a: Page, row: Locator) {
  await row.getByTestId('task-title').hover();
  for (const part of ['row-grip', 'row-more']) {
    const box = (await row.getByTestId(part).boundingBox())!;
    for (const [x, y] of [
      [box.x + 1, box.y + box.height / 2],
      [box.x + box.width - 1, box.y + box.height / 2],
    ])
      expect(
        await a.evaluate(
          ([x, y, part]) => !!document.elementFromPoint(x!, y!)?.closest(`[data-testid=${part}]`),
          [x, y, part] as const,
        ),
        part,
      ).toBe(true);
  }
  expect(
    await row.evaluate((el) => {
      let s = el.parentElement;
      while (s && getComputedStyle(s).overflowY !== 'auto') s = s.parentElement;
      return s ? s.scrollWidth - s.clientWidth : 0;
    }),
  ).toBeLessThanOrEqual(0);
}

/** The row's wash: what lights up under the pointer */
const wash = (row: Locator) => row.locator(':scope > div').last();

// @feature:tasks.context-menu
test('a hovered row shows its grip and ⋯ outside its wash; ⋯ opens the menu', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await open(a, ['First', 'Second', 'Third']);
  const row = tasks(a).filter({ hasText: 'Second' });
  const grip = row.getByTestId('row-grip');
  const more = row.getByTestId('row-more');

  await a.mouse.move(1, 1);
  await expect.poll(() => opacity(grip)).toBe(0);
  await expect.poll(() => opacity(more)).toBe(0);

  await row.getByTestId('task-title').hover();
  await expect.poll(() => opacity(grip)).toBe(1);
  await expect.poll(() => opacity(more)).toBe(1);
  // Only the hovered row's.
  await expect.poll(() => opacity(tasks(a).first().getByTestId('row-grip'))).toBe(0);

  const w = (await wash(row).boundingBox())!;
  const g = (await grip.boundingBox())!;
  const m = (await more.boundingBox())!;
  expect(g.x + g.width).toBeLessThanOrEqual(w.x + 1);
  expect(m.x).toBeGreaterThanOrEqual(w.x + w.width - 1);
  await expectRoom(a, row);

  // Moving onto them keeps the row hovered.
  await more.hover();
  await expect.poll(() => opacity(grip)).toBe(1);
  await grip.hover();
  await expect.poll(() => opacity(more)).toBe(1);

  // ⋯ opens the row's menu, not the task; the row stays lit while it's open.
  await more.click();
  const menu = a.getByTestId('task-menu');
  await expect(menu).toBeVisible();
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await a.mouse.move(1, 1);
  await expect.poll(() => opacity(more)).toBe(1);
  await menu.getByTestId('menu-tomorrow').click();
  await expect(row.getByTestId('due')).toHaveText('Tomorrow');
  await ctx.close();
});

// @feature:tasks.drag-reorder
test('the grip drags its row', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await open(a, ['First', 'Second', 'Third']);
  const first = tasks(a).filter({ hasText: 'First' });
  await first.getByTestId('task-title').hover();
  const g = (await first.getByTestId('row-grip').boundingBox())!;
  await a.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await a.mouse.down();
  // Straight down from the grip: moved right, a dragged task becomes a subtask.
  await expect(async () => {
    await settled(a);
    const to = (await tasks(a).filter({ hasText: 'Third' }).boundingBox())!;
    await a.mouse.move(g.x + g.width / 2, to.y + 2, { steps: 4 });
    await a.mouse.move(g.x + g.width / 2, to.y + to.height - 2, { steps: 6 });
    await settled(a);
    const [d, o] = [
      (await tasks(a).filter({ hasText: 'First' }).boundingBox())!,
      (await tasks(a).filter({ hasText: 'Third' }).boundingBox())!,
    ];
    expect(d.y).toBeGreaterThan(o.y);
  }).toPass();
  await a.mouse.up();
  await settled(a);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Second', 'Third', 'First']);
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.context-menu
test("the right-click menu sets dates and priority in place; a menu's icons say their names under the mouse", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await open(a, ['Write the report']);
  await test.step("a menu's icons say their names under the mouse", async () => {
    const t = (await tasks(a).first().getByTestId('task-title').boundingBox())!;
    await a.mouse.move(t.x + 20, t.y + t.height / 2);
    await a.mouse.down({ button: 'right' });
    await a.mouse.up({ button: 'right' });
    const item = a.getByTestId('task-menu').getByTestId('menu-tomorrow');
    await expect(item).toBeVisible();
    // Across the menu's items to it, as a hand does (the menu's focus follows the pointer).
    const b = (await item.boundingBox())!;
    // (Beside its icon: a pointerover on the icon would ask for the tooltip anew and hide the bug.)
    await a.mouse.move(b.x + 3, b.y + b.height / 2, { steps: 12 });
    await expect(a.getByTestId('tip')).toHaveText(/^Tomorrow\b/);
  });
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-menu')).toHaveCount(0);
  await test.step('the right-click menu sets dates and priority in place', async () => {
    const row = tasks(a).first();
    const menu = a.getByTestId('task-menu');
    const rightClick = () => row.getByTestId('task-title').click({ button: 'right' });

    // No submenu for either.
    await rightClick();
    await expect(menu.getByRole('menuitem', { name: 'Priority' })).toHaveCount(0);
    await menu.getByRole('menuitemradio', { name: 'High' }).click();
    await expect(row.getByRole('checkbox')).toHaveAttribute('data-priority', '3');

    await rightClick();
    await expect(menu.getByRole('menuitemradio', { name: 'High' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await menu.getByTestId('menu-evening').click();
    await rightClick();
    await expect(menu.getByTestId('menu-evening')).toHaveAttribute('aria-checked', 'true');
    await expect(menu.getByTestId('menu-today')).toHaveAttribute('aria-checked', 'false');
    // Today on an evening task: the day, not its evening.
    await menu.getByTestId('menu-today').click();
    await rightClick();
    await expect(menu.getByTestId('menu-today')).toHaveAttribute('aria-checked', 'true');
    await expect(menu.getByTestId('menu-evening')).toHaveAttribute('aria-checked', 'false');

    // Custom…: the row's date picker, where the menu was; Clear takes the date away.
    await menu.getByTestId('more-due').click();
    const when = a.getByTestId('due-editor');
    await expect(when).toBeVisible();
    await expect(menu).toHaveCount(0);
    await when.getByRole('button', { name: 'Clear dates' }).click();
    await expect(row.getByTestId('due')).toHaveCount(0);
  });
  await ctx.close();
});

// @feature:tasks.context-menu @feature:tasks.selection
test('right-clicked inside a selection, the menu acts on all of it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await open(a, ['First', 'Second', 'Third', 'Fourth']);
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  for (const title of ['First', 'Second', 'Third'])
    await tasks(a)
      .filter({ hasText: title })
      .getByTestId('task-title')
      .click({ modifiers: [mod] });
  await expect(a.getByTestId('batch-bar')).toBeVisible();

  const menu = a.getByTestId('task-menu');
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click({ button: 'right' });
  await expect(menu.getByTestId('menu-count')).toHaveText('3 selected');
  await menu.getByTestId('menu-tomorrow').click();
  for (const title of ['First', 'Second', 'Third'])
    await expect(tasks(a).filter({ hasText: title }).getByTestId('due')).toHaveText('Tomorrow');
  await expect(tasks(a).filter({ hasText: 'Fourth' }).getByTestId('due')).toHaveCount(0);

  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click({ button: 'right' });
  await menu.getByRole('menuitemradio', { name: 'Medium' }).click();
  for (const title of ['First', 'Second', 'Third'])
    await expect(tasks(a).filter({ hasText: title }).getByRole('checkbox')).toHaveAttribute(
      'data-priority',
      '2',
    );

  // Outside the selection: that task's own menu.
  await tasks(a).filter({ hasText: 'Fourth' }).getByTestId('task-title').click({ button: 'right' });
  await expect(menu.getByTestId('menu-count')).toHaveCount(0);
  await expect(menu.getByTestId('duplicate')).toBeVisible();
  await ctx.close();
});

test(
  'the grip and ⋯ have room in a full-width list and beside an open task',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctx.newPage();
    await open(a, ['First', 'Second', 'Third']);
    await viewOptions(a);
    await a.getByTestId('view-width').getByRole('radio', { name: 'Full' }).click();
    await a.keyboard.press('Escape');
    await expect(a.locator('[data-list-pane]')).toHaveAttribute('data-list-width', 'full');
    await expectRoom(a, tasks(a).filter({ hasText: 'Second' }));

    // The task's details beside the list.
    await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
    await expect(a.getByTestId('task-detail')).toBeVisible();
    await settled(a);
    await expectRoom(a, tasks(a).filter({ hasText: 'Third' }));
    await ctx.close();
  },
);

// @feature:tasks.selection
test('Custom… for a selection dates all of it, each keeping its own time', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  const today = localDay(0);
  await open(a, [
    { title: 'Call Ann', start: { date: today, time: '09:00' } },
    { title: 'Call Bob', start: { date: today, time: '17:00' } },
    'Plan',
  ]);
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  for (const title of ['Call Ann', 'Call Bob'])
    await tasks(a)
      .filter({ hasText: title })
      .getByTestId('task-title')
      .click({ modifiers: [mod] });
  await tasks(a)
    .filter({ hasText: 'Call Ann' })
    .getByTestId('task-title')
    .click({ button: 'right' });
  await a.getByTestId('task-menu').getByTestId('more-due').click();
  const when = a.getByTestId('due-editor');
  await expect(when).toBeVisible();
  await when.getByTestId('pick-tomorrow').click();
  await expect(when).toBeHidden();
  await expect(tasks(a).filter({ hasText: 'Call Ann' }).getByTestId('due')).toHaveText(
    /Tomorrow.*9/,
  );
  await expect(tasks(a).filter({ hasText: 'Call Bob' }).getByTestId('due')).toHaveText(
    /Tomorrow.*(5|17)/,
  );
  await expect(tasks(a).filter({ hasText: 'Plan' }).getByTestId('due')).toHaveCount(0);
  await ctx.close();
});
