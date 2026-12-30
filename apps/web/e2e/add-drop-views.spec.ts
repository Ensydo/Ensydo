import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { createArea, linkCode, setPlacement } from '@ensydo/kernel';
import { test, setUp, tasks, localDay, saved } from './helpers';
import type { Seeder } from './seed';

// CvO3DsPp (dragging the plus into the list works everywhere, including all
// views and special sections like pinned, overdue, etc.). + dragged in on a phone and let go beside
// a task writes the new task in the group that task is shown in, with what that group means:
// Today's and Upcoming's days their date (Overdue: today, a new task can't be overdue), Pinned
// pinned, an area's list that list. Before, Today and Upcoming took no drop at all, and in a
// list's Pinned or an area's page the task went elsewhere (unpinned, into the area's first list).

const at = (date: string) => ({ date, time: null });

/** A phone (real touches); `inline`: new tasks written in a card in place, else in the sheet */
async function phone(
  browser: Browser,
  user: string,
  seed: (s: Seeder) => Promise<void>,
  inline = true,
) {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  if (inline)
    await a.addInitScript(() => {
      if (sessionStorage.getItem('e2e-set')) return;
      sessionStorage.setItem('e2e-set', '1');
      localStorage.setItem('ensydo:phone-details', '"inline"');
    });
  await a.setViewportSize({ width: 432, height: 936 });
  await setUp(a, `${user}-${Date.now()}`, seed);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a, drop: dropper(ctx, a) };
}

/** + held, moved over the upper part of `row` (the new task goes above it) and let go there */
function dropper(ctx: BrowserContext, a: Page) {
  const cdp = ctx.newCDPSession(a);
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    (await cdp).send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  return async (row: Locator) => {
    const fab = (await a.getByTestId('fab-add').boundingBox())!;
    const from = { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 };
    await touch('touchStart', from.x, from.y);
    const r = (await row.boundingBox())!;
    const to = { x: r.x + r.width / 2, y: r.y + r.height / 4 };
    const steps = 14;
    for (let i = 1; i <= steps; i++)
      await touch(
        'touchMove',
        from.x + ((to.x - from.x) * i) / steps,
        from.y + ((to.y - from.y) * i) / steps,
      );
    // The outline shows where it goes: the view takes the drop.
    await expect(a.getByTestId('add-drop-line')).toBeVisible();
    await touch('touchEnd');
    await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
  };
}

const row = (a: Page, title: string) =>
  tasks(a).filter({ has: a.getByTestId('task-title').getByText(title, { exact: true }) });

/** Which of the view's groups each task is shown in: its rows' list on the page (-1: not shown) */
const groupsOf = (a: Page, titles: string[]) =>
  a.evaluate((titles) => {
    const lists = [...document.querySelectorAll('main ul')];
    const rows = [...document.querySelectorAll('main [data-testid=task]')];
    return titles.map((t) => {
      const r = rows.find(
        (r) => r.querySelector('[data-testid=task-title]')?.textContent?.trim() === t,
      );
      return r ? lists.indexOf(r.closest('ul')!) : -1;
    });
  }, titles);

/** Writes the new task in the card opened in place (not floating over the view) */
async function writeInPlace(a: Page, title: string) {
  const card = a.getByTestId('new-task-card');
  await expect(card).toBeVisible();
  await expect(card).not.toHaveAttribute('data-floating');
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type(title);
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(row(a, title)).toBeVisible();
}

// @feature:tasks.add-drag-plus
test("phone: + dropped into Today's Overdue, Pinned and day adds the task there, with today's date and Pinned's pin", async ({
  browser,
}) => {
  const { ctx, a, drop } = await phone(browser, 'e2e-drop-today', async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Pinned one', start: at(localDay(0)), pinnedAt: '2026-01-01T00:00:00.000Z' },
      { title: 'Late one', deadline: at(localDay(-2)) },
      { title: 'Today one', start: at(localDay(0)) },
      { title: 'Today two', start: at(localDay(0)) },
    ]);
    s.open('/today');
  });
  await expect(row(a, 'Today two')).toBeVisible();
  const [pinned, overdue, day] = await groupsOf(a, ['Pinned one', 'Late one', 'Today one']);
  expect(new Set([pinned, overdue, day]).size).toBe(3);

  // Into Overdue: a new task can't be overdue, so it's today's (as T there gives), in the day.
  await drop(row(a, 'Late one'));
  await writeInPlace(a, 'From overdue');
  // Into Pinned: pinned, and today's (Today's date).
  await drop(row(a, 'Pinned one'));
  await writeInPlace(a, 'Pin me');
  // Into the day.
  await drop(row(a, 'Today two'));
  await writeInPlace(a, 'Between');

  const check = async () => {
    const [p, o, d] = await groupsOf(a, ['Pinned one', 'Late one', 'Today one']);
    expect(await groupsOf(a, ['From overdue', 'Pin me', 'Between'])).toEqual([d, p, d]);
    expect(new Set([p, o, d]).size).toBe(3);
  };
  await check();
  // Stored so, not only shown.
  await saved(a);
  await a.reload();
  await expect(row(a, 'Between')).toBeVisible();
  await check();
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + dropped into one of Upcoming's days adds the task on that day (in the sheet too)", async ({
  browser,
}) => {
  const { ctx, a, drop } = await phone(
    browser,
    'e2e-drop-upcoming',
    async (s) => {
      await s.tasks(s.inbox, [
        { title: 'In two days', start: at(localDay(2)) },
        { title: 'In four days', start: at(localDay(4)) },
        { title: 'Much later', start: at(localDay(12)) },
      ]);
      s.open('/upcoming');
    },
    false,
  );
  await expect(row(a, 'In four days')).toBeVisible();
  // Written in the quick-add sheet (the phone's default), starting on the day let go on.
  await drop(row(a, 'In four days'));
  const sheet = a.getByTestId('new-task-sheet');
  await expect(sheet.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Dropped on day four');
  await a.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(row(a, 'Dropped on day four')).toBeVisible();
  const [two, four, mine] = await groupsOf(a, [
    'In two days',
    'In four days',
    'Dropped on day four',
  ]);
  expect(mine).toBe(four);
  expect(two).not.toBe(four);

  // Into Later: it starts on the first day Later holds (a week from today), so it's there too.
  await drop(row(a, 'Much later'));
  await expect(sheet.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Dropped later');
  await a.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(row(a, 'Dropped later')).toBeVisible();
  const [later, mine2, four2] = await groupsOf(a, ['Much later', 'Dropped later', 'In four days']);
  expect(mine2).toBe(later);
  expect(later).not.toBe(four2);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + dropped into a list's Pinned adds a pinned task there", async ({ browser }) => {
  const { ctx, a, drop } = await phone(browser, 'e2e-drop-pinned', async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: [
          { title: 'Packing list', pinnedAt: '2026-01-01T00:00:00.000Z' },
          'Loose end',
          { title: 'Book flights', section: 'Trip' },
        ],
      }),
    ),
  );
  const pinnedTitles = a.getByTestId('pinned-group').getByTestId('task-title');
  await expect(pinnedTitles).toHaveText(['Packing list']);
  await drop(row(a, 'Packing list'));
  await writeInPlace(a, 'Pin this');
  // Pinned (at Pinned's end: it's in the order things were pinned, as its Add a task adds).
  await expect(pinnedTitles).toHaveText(['Packing list', 'Pin this']);
  await saved(a);
  await a.reload();
  await expect(pinnedTitles).toHaveText(['Packing list', 'Pin this']);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + dropped among an area's list's tasks adds the task to that list", async ({
  browser,
}) => {
  const { ctx, a, drop } = await phone(browser, 'e2e-drop-area', async (s) => {
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    for (const [name, titles] of [
      ['Chores', ['Vacuum', 'Dust']],
      ['Garden', ['Mow', 'Weed']],
    ] as const) {
      const list = await s.list(name, { tasks: [...titles] });
      await setPlacement(s.engine, list.id, home);
    }
    s.open(`/l/${linkCode(home)}`);
  });
  await expect(a.getByTestId('sublist-section')).toHaveText([/Chores/, /Garden/]);
  await drop(row(a, 'Weed'));
  await writeInPlace(a, 'Rake');
  const check = async () => {
    const [chores, garden, mine] = await groupsOf(a, ['Vacuum', 'Mow', 'Rake']);
    expect(mine).toBe(garden);
    expect(chores).not.toBe(garden);
  };
  await check();
  await saved(a);
  await a.reload();
  await expect(row(a, 'Rake')).toBeVisible();
  await check();
  await ctx.close();
});

// @feature:tasks.add-drag-plus
for (const [view, path] of [
  ['an empty Today', '/today'],
  ['a tag with no tasks', '/tag/home'],
] as const)
  test(`phone: + dropped into ${view} shows its outline and adds the task there`, async ({
    browser,
  }) => {
    const { ctx, a, drop } = await phone(browser, 'e2e-drop-empty-view', async (s) => s.open(path));
    await expect(a.getByTestId('empty-view')).toBeVisible();
    await drop(a.getByTestId('empty-view'));
    await writeInPlace(a, 'The first one');
    await saved(a);
    await a.reload();
    await expect(row(a, 'The first one')).toBeVisible();
    await ctx.close();
  });
