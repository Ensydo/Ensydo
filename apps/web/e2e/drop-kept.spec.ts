import { expect, type Browser, type Page } from '@playwright/test';
import { held, type Held } from './held';
import {
  addTask,
  anotherDevice,
  localRecords,
  saved,
  setUp,
  settled,
  syncNow,
  tasks,
  test,
} from './helpers';
import type { Seeder } from './seed';

// What a drop saves is one write: it's there whole after the page goes away right behind it,
// without a connection, and next to what another device changed in the same tasks meanwhile.

const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });

const TRIP = async (s: Seeder) =>
  s.open(
    await s.list('Trip', {
      sections: ['Before', 'There'],
      tasks: [
        { title: 'Tickets', section: 'Before' },
        { title: 'Passport', section: 'Before' },
        { title: 'Museum', section: 'There' },
        { title: 'Harbour', section: 'There' },
      ],
    }),
  );

/** Drags the row `title` to just above `onto`'s and lets go once it's in that section */
async function drop(page: Page, title: string, onto: string) {
  await settled(page);
  const sectionOf = (t: string, dragged = false) =>
    row(page, t)
      .and(page.locator(dragged ? '[data-dragging]' : '*'))
      .first()
      .evaluate((el) => el.closest('[data-section-id]')?.getAttribute('data-section-id'));
  const goal = await sectionOf(onto);
  const from = (await row(page, title).getByTestId('task-title').boundingBox())!;
  const x = from.x + 10;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y + from.height / 2 + 10, { steps: 3 });
  let steps = 12;
  await expect(async () => {
    const to = (await row(page, onto).first().boundingBox())!;
    await page.mouse.move(x, to.y - to.height * 0.2, { steps });
    steps = 4;
    await settled(page);
    expect(await sectionOf(title, true)).toBe(goal);
  }).toPass();
  await page.mouse.up();
}

/** Each task's section as the core holds it */
const sections = (h: Held) => Object.fromEntries(h.tasks.map((t) => [t.title, t.section]));
/** Each task's section and order, as stored */
const places = async (page: Page) =>
  Object.fromEntries(
    (await localRecords(page)).flatMap((r) => {
      const f = r.payload?.type === 'item' ? (r.payload.fields as Record<string, unknown>) : null;
      return f ? [[String(f.title), [f.section ?? null, f.order]]] : [];
    }),
  );
const titles = (page: Page) => tasks(page).getByTestId('task-title').allTextContents();

async function device(browser: Browser) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  return { ctx, page: await ctx.newPage() };
}

// @feature:tasks.drag-reorder @feature:tasks.instant-edits
test('several tasks dropped into another section, then at once a reload: all of them are there', async ({
  page,
}) => {
  await setUp(page, `e2e-drop-cut-${Date.now()}`, TRIP);
  await expect(tasks(page)).toHaveCount(4);
  await row(page, 'Passport').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'Tickets').click({ modifiers: ['ControlOrMeta'] });
  await drop(page, 'Tickets', 'Harbour');
  await page.reload();
  await expect(tasks(page)).toHaveCount(4);
  expect(sections(await held(page))).toEqual({
    Harbour: 'There',
    Museum: 'There',
    Passport: 'There',
    Tickets: 'There',
  });
  // Together, in the order they had.
  const order = (await titles(page)).map((t) => t.trim());
  expect(order.indexOf('Passport') - order.indexOf('Tickets')).toBe(1);
});

// @feature:tasks.drag-reorder @feature:sync.merge @feature:offline.use
test('a task dropped offline on one device keeps what another device changed in it, on both', async ({
  browser,
}) => {
  const user = `e2e-drop-two-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, TRIP);
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(b.page)).toHaveCount(4);

  await a.ctx.setOffline(true);
  await drop(a.page, 'Tickets', 'Museum');
  await saved(a.page);
  // B, which hasn't seen that: Tickets is urgent, and Harbour moved to the other section.
  await row(b.page, 'Tickets').click({ button: 'right' });
  await b.page.getByRole('menuitemradio', { name: 'High' }).click();
  await drop(b.page, 'Harbour', 'Passport');
  await saved(b.page);
  await syncNow(b.page);

  await a.ctx.setOffline(false);
  await syncNow(a.page);
  await syncNow(b.page);
  for (const { page } of [a, b]) {
    await expect
      .poll(async () => sections(await held(page)))
      .toEqual({ Harbour: 'Before', Museum: 'There', Passport: 'Before', Tickets: 'There' });
    expect((await held(page)).tasks.find((t) => t.title === 'Tickets')?.priority).toBe(3);
  }
  // Both show the same order.
  await expect.poll(async () => (await titles(a.page)).join()).toBe((await titles(b.page)).join());
  for (const { ctx } of [a, b]) await ctx.close();
});

/** Drags `title` by its title to just above `onto`'s row (or below it), until `there` holds */
async function dragTo(
  page: Page,
  title: string,
  onto: string,
  below: boolean,
  there: () => Promise<void>,
  held = async () => {},
) {
  await settled(page);
  const from = (await row(page, title).getByTestId('task-title').boundingBox())!;
  const x = from.x + 10;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y + from.height / 2 + 10, { steps: 3 });
  let steps = 12;
  await expect(async () => {
    const to = (await row(page, onto).first().boundingBox())!;
    // Again from a row further: a pointer that stands still moves nothing.
    if (steps < 12) await page.mouse.move(x, to.y + to.height * (below ? 0.2 : 0.8), { steps });
    await page.mouse.move(x, to.y + to.height * (below ? 1.2 : -0.2), { steps });
    steps = 4;
    await settled(page);
    await there();
  }).toPass();
  await held();
  await page.mouse.up();
}
const select = (page: Page, title: string) =>
  row(page, title).click({ modifiers: ['ControlOrMeta'] });
const PINNED = '2026-12-01T10:00:00.000Z';

// @feature:board.cards @feature:tasks.drag-reorder
test('board: selected cards, a pinned one among them, keep the order they had in their column', async ({
  page,
}) => {
  await setUp(page, `e2e-drop-board-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Trip', {
        layout: 'board',
        tasks: ['Tickets', { title: 'Passport', pinnedAt: PINNED }, 'Museum'],
      }),
    ),
  );
  await expect(tasks(page)).toHaveCount(3);
  await select(page, 'Tickets');
  await select(page, 'Passport');
  await dragTo(page, 'Tickets', 'Museum', true, async () =>
    expect((await titles(page)).map((t) => t.trim()).slice(0, 2)).toEqual(['Museum', 'Tickets']),
  );
  await expect
    .poll(async () => (await titles(page)).map((t) => t.trim()))
    .toEqual(['Museum', 'Tickets', 'Passport']);
  await page.reload();
  await expect(tasks(page).getByTestId('task-title')).toHaveText(['Museum', 'Tickets', 'Passport']);
});

// @feature:tasks.pin @feature:tasks.drag-reorder
test('several dropped between two pinned tasks land there, a pinned subtask selected too', async ({
  page,
}) => {
  await setUp(page, `e2e-drop-pinned-${Date.now()}`, async (s) => {
    const list = await s.list('Trip', {
      sections: ['There'],
      tasks: [
        'Packing',
        { title: 'Museum', pinnedAt: '2026-12-01T10:00:02.000Z' },
        { title: 'Harbour', pinnedAt: '2026-12-01T10:00:01.000Z' },
        'Tickets',
        'Passport',
      ],
    });
    await s.tasks(list, [
      {
        title: 'Socks',
        parent: list.tasks.Packing!,
        section: 'There',
        pinnedAt: '2026-12-01T10:00:00.000Z',
      },
    ]);
    s.open(list);
  });
  const pinned = page.getByTestId('pinned-group').getByTestId('task-title');
  const before = (await pinned.allTextContents()).map((t) => t.trim());
  expect([...before].sort()).toEqual(['Harbour', 'Museum', 'Socks']);
  const [upper, lower] = before.filter((t) => t !== 'Socks');
  for (const t of ['Socks', 'Tickets', 'Passport']) await select(page, t);
  await dragTo(page, 'Tickets', lower!, false, async () =>
    expect((await pinned.allTextContents()).map((t) => t.trim())).toEqual([
      upper,
      'Tickets',
      lower,
    ]),
  );
  await expect
    .poll(async () => {
      const shown = (await pinned.allTextContents()).map((t) => t.trim());
      return shown.filter((t) => t !== 'Socks');
    })
    .toEqual([upper, 'Tickets', 'Passport', lower]);
});

// @feature:tasks.drag-reorder @feature:sync.merge
test('several dropped land where they were let go, whatever another device changed during the drag', async ({
  browser,
}) => {
  const user = `e2e-drop-during-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) =>
    s.open(await s.list('Trip', { tasks: ['Tickets', 'Passport', 'Museum', 'Harbour', 'Dinner'] })),
  );
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(b.page)).toHaveCount(5);
  await select(a.page, 'Tickets');
  await select(a.page, 'Passport');
  await dragTo(
    a.page,
    'Tickets',
    'Dinner',
    false,
    async () =>
      expect((await titles(a.page)).map((t) => t.trim())).toEqual([
        'Museum',
        'Harbour',
        'Tickets',
        'Dinner',
      ]),
    async () => {
      // One above the place goes, one below comes.
      await row(b.page, 'Museum').click({ button: 'right' });
      await b.page.getByRole('menuitem', { name: 'Delete' }).click();
      await addTask(b.page, 'Visa');
      await syncNow(b.page);
      // (What comes in shows once the drag is over.)
      await expect.poll(async () => Object.keys(await places(a.page))).toContain('Visa');
      await expect
        .poll(async () => (await titles(a.page)).map((t) => t.trim()))
        .toEqual(['Harbour', 'Tickets', 'Dinner']);
    },
  );
  await expect
    .poll(async () => (await titles(a.page)).map((t) => t.trim()))
    .toEqual(['Harbour', 'Tickets', 'Passport', 'Dinner', 'Visa']);
  for (const { ctx } of [a, b]) await ctx.close();
});

// @feature:tasks.drag-reorder @feature:sync.merge
test('a task let go where it was stays there, whatever another device moved beside it', async ({
  browser,
}) => {
  const user = `e2e-drop-back-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, async (s) =>
    s.open(await s.list('Trip', { tasks: ['Tickets', 'Passport', 'Museum', 'Harbour'] })),
  );
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(b.page)).toHaveCount(4);
  const order = async (page: Page) => (await titles(page)).map((t) => t.trim());
  const start = ['Tickets', 'Passport', 'Museum', 'Harbour'];
  const moved = ['Tickets', 'Passport', 'Harbour', 'Museum'];
  let before: Awaited<ReturnType<typeof places>> = {};
  await dragTo(
    a.page,
    'Passport',
    'Tickets',
    true,
    async () => expect(await order(a.page)).toEqual(start),
    async () => {
      await dragTo(b.page, 'Harbour', 'Museum', false, async () =>
        expect(await order(b.page)).toEqual(moved),
      );
      await saved(b.page);
      await syncNow(b.page);
      const harbour = (await places(b.page)).Harbour;
      await expect.poll(async () => (await places(a.page)).Harbour).toEqual(harbour);
      before = await places(a.page);
    },
  );
  await expect.poll(() => order(a.page)).toEqual(moved);
  await saved(a.page);
  expect(await places(a.page)).toEqual(before);
  for (const { ctx } of [a, b]) await ctx.close();
});

// @feature:tasks.drag-reorder @feature:sections.manage
test('several dropped into a section another device deleted during the drag stay as they were', async ({
  browser,
}) => {
  const user = `e2e-drop-gone-${Date.now()}`;
  const a = await device(browser);
  await setUp(a.page, user, TRIP);
  const b = await device(browser);
  await anotherDevice(b.page, user);
  await b.page.getByTestId('list').filter({ hasText: 'Trip' }).click();
  await expect(tasks(b.page)).toHaveCount(4);
  const was = await places(a.page);
  await select(a.page, 'Tickets');
  await select(a.page, 'Passport');
  await dragTo(
    a.page,
    'Tickets',
    'Harbour',
    false,
    async () =>
      expect((await titles(a.page)).map((t) => t.trim())).toEqual(['Museum', 'Tickets', 'Harbour']),
    async () => {
      await b.page.getByRole('button', { name: 'Section menu' }).last().click();
      await b.page.getByRole('menuitem', { name: 'Delete section' }).click();
      await syncNow(b.page);
      await expect(a.page.getByTestId('section-name')).toHaveText(['Before']);
    },
  );
  await expect(tasks(a.page)).toHaveCount(4);
  await saved(a.page);
  const now = await places(a.page);
  for (const t of ['Tickets', 'Passport']) expect(now[t], t).toEqual(was[t]);
  for (const { ctx } of [a, b]) await ctx.close();
});

// @feature:tasks.drag-reorder @feature:views.sort-group
test('in a sorted list, a selected subtask under its parent goes into the section with the others', async ({
  page,
}) => {
  await setUp(page, `e2e-drop-sorted-${Date.now()}`, async (s) => {
    const list = await s.list('Trip', {
      sections: ['Before', 'There'],
      tasks: [
        { title: 'Packing', section: 'Before' },
        { title: 'Tickets', section: 'Before' },
        { title: 'Museum', section: 'There' },
      ],
    });
    await s.tasks(list, [{ title: 'Socks', parent: list.tasks.Packing!, section: 'Before' }]);
    await s.set(list, { view: { group: 'section', sort: 'priority', dir: 'asc' } });
    s.open(list);
  });
  await expect(tasks(page)).toHaveCount(4);
  await select(page, 'Tickets');
  await select(page, 'Socks');
  await drop(page, 'Tickets', 'Museum');
  await expect
    .poll(async () => sections(await held(page)))
    .toEqual({ Museum: 'There', Packing: 'Before', Socks: 'There', Tickets: 'There' });
});
