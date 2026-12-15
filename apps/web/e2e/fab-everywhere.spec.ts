import { expect, type Page } from '@playwright/test';
import { test, setUp, phoneView, phoneTool, localDay, tasks } from './helpers';

/**
 * Phones: + adds a task in every view and list, every time (oWh9SrKN). A thumb's tap often
 * slides the 10 px that make it a drag; in Today, Upcoming, … (where + has no place to be put)
 * such a press, or + dragged into the view, ended with nothing added.
 */

/**
 * A finger on the screen at (x, y), moved through `path` (offsets from there), then lifted. The
 * press and its first two moves go together (a stall before them reads as a hold); the rest come a
 * frame or two apart, as a finger's do.
 */
async function touch(
  page: Page,
  x: number,
  y: number,
  path: [number, number][] = [],
  beforeLift?: () => Promise<void>,
) {
  const cdp = await page.context().newCDPSession(page);
  let t = Date.now() / 1000;
  const at = (dx: number, dy: number) => [{ x: x + dx, y: y + dy, id: 1 }];
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: { x: number; y: number; id: number }[],
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points, timestamp: (t += 0.016) });
  await Promise.all([
    send('touchStart', at(0, 0)),
    ...path.slice(0, 2).map(([dx, dy]) => send('touchMove', at(dx, dy))),
  ]);
  for (const [dx, dy] of path.slice(2)) {
    await page.waitForTimeout(32);
    await send('touchMove', at(dx, dy));
  }
  await beforeLift?.();
  await send('touchEnd', []);
  await cdp.detach();
}

async function fabCenter(page: Page) {
  const box = (await page.getByTestId('fab-add').boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
}

/** The new task's card (in place or floating) or sheet, open */
const newTask = (page: Page) =>
  page.locator('[data-testid=new-task-card]:visible, [data-testid=new-task-sheet]:visible');

async function closeNew(page: Page) {
  await page.keyboard.press('Escape');
  await expect(newTask(page)).toHaveCount(0);
  // The bar is back (it steps aside while a new task's card is open).
  await expect(page.getByTestId('fab-add')).toBeVisible();
  await expect(page.locator('[data-fabs][data-card-open]')).toHaveCount(0);
}

// @feature:tasks.add
test('phone: + adds a task in every view and list, tapped and with a finger that slides a little', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-fab-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Due today', start: { date: localDay(0), time: null } },
      { title: 'Later on', start: { date: localDay(3), time: null } },
      'Plain',
    ]);
    await s.list('Trip', {
      sections: ['Packing'],
      tasks: ['Passport', { title: 'Socks', section: 'Packing' }],
    });
    await s.list('Plan', {
      layout: 'board',
      sections: ['Now', 'Next'],
      tasks: [{ title: 'Pick', section: 'Now' }],
    });
  });
  await expect(tasks(a).first()).toBeVisible();

  const views: [string, () => Promise<void>][] = [
    ...['Today', 'Upcoming', 'Inbox', 'Trip', 'Plan'].map(
      (v) => [v, () => phoneView(a, v)] as [string, () => Promise<void>],
    ),
    ['Calendar', () => phoneTool(a, 'calendar')],
  ];
  for (const [name, open] of views) {
    await open();
    await expect(a.getByTestId('fab-add')).toBeVisible();
    // Taps the way a thumb does: still, and sliding a little (more than a drag takes, less than
    // + is wide), down and sideways.
    for (const path of [
      [],
      // Short of a drag (Android's WebView sends no click for it)
      [
        [1, -3],
        [2, -6],
        [2, -8],
      ],
      [
        [4, -6],
        [10, -14],
        [14, -20],
      ],
      [
        [-8, 4],
        [-18, 8],
        [-22, 10],
      ],
    ] as [number, number][][]) {
      await test.step(`${name}: ${path.length ? `slid to ${path.at(-1)}` : 'tapped'}`, async () => {
        const [x, y] = await fabCenter(a);
        await touch(a, x, y, path);
        await expect(newTask(a)).toBeVisible();
        await closeNew(a);
      });
    }
  }
});

// @feature:tasks.add-drag-plus
test('phone: + dragged into Today and let go adds a task; brought back onto Cancel, nothing', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-fab-drag-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Due today', start: { date: localDay(0), time: null } },
      { title: 'Also today', start: { date: localDay(0), time: null } },
    ]);
  });
  await phoneView(a, 'Today');
  await expect(tasks(a)).toHaveCount(2);

  // Up into the view: added at the spot nearest the finger (CvO3DsPp). (Up and to the left: +
  // sits at the right, straight above it is the outline's New note spot.)
  let [x, y] = await fabCenter(a);
  await touch(a, x, y, [
    [0, -30],
    [-60, -120],
    [-150, -260],
    [-150, -300],
  ]);
  await expect(newTask(a)).toBeVisible();
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Dragged in');
  await card.getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Dragged in' })).toBeVisible();
  await expect(card).toHaveCount(0);

  // Away and back onto its Cancel target: nothing added, nothing opened.
  [x, y] = await fabCenter(a);
  await touch(a, x, y, [
    [0, -40],
    [0, -200],
    [0, -100],
    [0, -2],
  ]);
  await a.waitForTimeout(600);
  await expect(newTask(a)).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(3);
});

// @feature:tasks.add-drag-plus
test('phone: + dragged by a finger into a list adds the task where it is let go', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-fab-list-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['One', 'Two', 'Three']);
  });
  await expect(tasks(a)).toHaveCount(3);
  const three = (await tasks(a).filter({ hasText: 'Three' }).boundingBox())!;
  const [x, y] = await fabCenter(a);
  const to = three.y + three.height / 2 - y;
  /** Where the outline shows, as the finger lifts: among the rows (titles above it) */
  let above: string[] = [];
  await touch(
    a,
    x,
    y,
    [
      [0, -30],
      [0, to / 3],
      [0, (2 * to) / 3],
      [0, to],
      [0, to],
    ],
    async () => {
      const line = (await a.getByTestId('add-drop-line').boundingBox())!;
      above = [];
      for (const row of await tasks(a).all()) {
        const r = (await row.boundingBox())!;
        if (r.y + r.height / 2 < line.y + line.height / 2)
          above.push((await row.getByTestId('task-title').textContent())!.trim());
      }
    },
  );
  const card = a.getByTestId('new-task-card');
  await expect(card).toBeVisible();
  await card.getByLabel('Title').fill('Dropped');
  await card.getByLabel('Title').press('Enter');
  const all = ['One', 'Two', 'Three'];
  // Between two of the rows, not added the way a tap adds (at the list's top).
  expect(above.length).toBeGreaterThan(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    ...above,
    'Dropped',
    ...all.filter((t) => !above.includes(t)),
  ]);
});

// @feature:tasks.add
test('phone: a tap on + opens the new task as the finger lifts, so what is typed next goes into it (nrAz3rgy)', async ({
  browser,
}) => {
  // + added on a timer after the finger lifted: typed in that moment, the words went
  // into the sheet still leaving from the last add, and the new one opening then emptied it. Tests
  // that tap + and type at once lost every second or third task on busy runners.
  // Held timers make that moment as long as it takes: the sheet must be open without them.
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-fab-lift-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const sheet = a.locator('[data-testid=new-task-sheet][data-state=open]');
  for (const [i, title] of ['One', 'Two'].entries()) {
    await a.clock.install();
    await a.clock.pauseAt(Date.now() + 1000);
    // With the mouse in a touch context (as phone.spec's + ticks test) and with a finger.
    if (i === 0) await a.getByTestId('fab-add').click();
    else await a.getByTestId('fab-add').tap();
    await expect(sheet).toHaveCount(1);
    await expect(sheet.getByLabel('Title')).toBeFocused();
    await a.clock.resume();
    await sheet.getByLabel('Title').fill(title);
    await sheet.getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
    await expect(sheet).toHaveCount(0);
  }
});
