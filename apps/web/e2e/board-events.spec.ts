import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { createCalendar, createHabit } from '@ensydo/kernel';
import { clippedEdges, localDay, reload, settled, setUp, test } from './helpers';
import type { Seeder } from './seed';

// aANPPMy5: on Today's and Upcoming's boards, calendar events are at the top of their day's column
// by date, else in a column of their own before the routines' and the tasks'.

const at = (date: string) => ({ date, time: null });

/** Events over the whole day: today, and in three days */
function ics(): string {
  const day = (n: number) => localDay(n).replaceAll('-', '');
  const event = (title: string, n: number) => [
    'BEGIN:VEVENT',
    `UID:${title}`,
    `SUMMARY:${title}`,
    `DTSTART;VALUE=DATE:${day(n)}`,
    `DTEND;VALUE=DATE:${day(n + 1)}`,
    'END:VEVENT',
  ];
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...event('Offsite', 0),
    ...event('Workshop', 3),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

let server: Server;
let feed = '';
/** The feed answers once this is done */
let answer = Promise.resolve();
test.beforeAll(async () => {
  server = createServer(
    (_, res) =>
      void answer.then(() => res.writeHead(200, { 'content-type': 'text/calendar' }).end(ics())),
  );
  // (Against the Docker image: as in calendars.spec.ts.)
  const host = process.env.E2E_FEED_HOST;
  await new Promise<void>((r) => server.listen(0, host ? '0.0.0.0' : '127.0.0.1', r));
  feed = `http://${host ?? '127.0.0.1'}:${(server.address() as AddressInfo).port}/team.ics`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function open(browser: Browser, phone: boolean, seed: (s: Seeder) => Promise<void>) {
  const ctx = await browser.newContext(
    phone
      ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
      : { viewport: { width: 1600, height: 900 } },
  );
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-events-${phone ? 'p' : 'd'}-${Date.now()}`, async (s) => {
    await createCalendar(s.engine, {
      name: 'Team',
      color: 'blue',
      source: { kind: 'ics', url: feed },
      order: 'a0',
    });
    await seed(s);
  });
  return { ctx, a };
}

/** Today and Upcoming as boards with Cards, grouped so (kept on this device) */
async function asBoards(a: Page, group: 'list' | 'due') {
  await a.evaluate((group) => {
    const view = { group, sort: 'manual', dir: 'asc', cards: true, v: 2 };
    localStorage.setItem('ensydo:view-config', JSON.stringify({ today: view, upcoming: view }));
    const board = { layout: 'board' };
    localStorage.setItem(
      'ensydo:list-looks',
      JSON.stringify({ 'view:today': board, 'view:upcoming': board }),
    );
  }, group);
  await reload(a);
}

const columns = (a: Page) => a.getByTestId('board').locator('[data-board-column]');
const dayColumn = (a: Page, n: number) =>
  a.locator(`[data-testid=column][data-group-drop="${localDay(n)}"]`);
const events = (el: Locator) => el.getByTestId('schedule-event');

// @feature:views.smart-board @feature:calendars.events-in-today @feature:board.habits-column
test('events on a board: a column before the routines and tasks, or by date at the top of their day', async ({
  browser,
}) => {
  const { ctx, a } = await open(browser, false, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Send the invoice', start: at(localDay(0)) },
      { title: 'Book the room', start: at(localDay(1)) },
    ]);
    await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-7) });
    s.open('/today');
  });
  const schedule = a.getByTestId('schedule');

  await asBoards(a, 'list');
  await expect(events(schedule)).toHaveText([/Offsite/]);
  await expect(columns(a)).toHaveCount(3);
  await expect(columns(a).nth(0)).toHaveAttribute('data-testid', 'schedule');
  await expect(columns(a).nth(1)).toHaveAttribute('data-testid', 'today-habits');
  await expect(columns(a).nth(2).getByTestId('task-title')).toHaveText(['Send the invoice']);
  await settled(a);
  expect(await clippedEdges(a, '[data-testid=board]')).toEqual([]);
  await events(schedule).click();
  await expect(a.getByTestId('event-details')).toContainText('Offsite');
  await a.keyboard.press('Escape');

  // By date: above today's tasks, and no column of their own.
  await asBoards(a, 'due');
  await expect(events(dayColumn(a, 0))).toHaveText([/Offsite/]);
  await expect(dayColumn(a, 0).getByTestId('task-title')).toHaveText(['Send the invoice']);
  const [event, task] = await Promise.all([
    events(dayColumn(a, 0)).boundingBox(),
    dayColumn(a, 0).getByTestId('task').boundingBox(),
  ]);
  expect(event!.y + event!.height).toBeLessThanOrEqual(task!.y);
  await expect(schedule).toHaveCount(0);

  // A day with events and no tasks has its column; a card let go on them lands in it.
  await a.goto('/upcoming');
  await expect(columns(a)).toHaveCount(3);
  const third = dayColumn(a, 3);
  await expect(events(third)).toHaveText([/Workshop/]);
  await expect(third.getByTestId('task')).toHaveCount(0);
  const from = (await dayColumn(a, 1).getByTestId('task-title').boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 20, from.y + from.height / 2 + 10, { steps: 3 });
  // (More days come while it's dragged, and the board moves with them.)
  await expect(dayColumn(a, 2)).toBeVisible();
  // The events stay whole while it's dragged, with no task under them.
  await settled(a);
  const [column, last] = await Promise.all([
    third.boundingBox(),
    events(third).last().boundingBox(),
  ]);
  expect(column!.y + column!.height).toBeGreaterThanOrEqual(last!.y + last!.height);
  await expect
    .poll(async () => {
      const on = (await events(third).boundingBox())!;
      await a.mouse.move(on.x + on.width / 2, on.y + on.height / 2, { steps: 5 });
      return third.getByTestId('task').count();
    })
    .toBe(1);
  await a.mouse.up();
  await expect(third.getByTestId('task-title')).toHaveText(['Book the room']);
  await expect(dayColumn(a, 1)).toHaveCount(0);
  await expect(events(third)).toHaveText([/Workshop/]);
  await ctx.close();
});

// @feature:tasks.add-drag-plus @feature:views.smart-board
test('phone: + dropped into a day with only events adds the task on that day', async ({
  browser,
}) => {
  const { ctx, a } = await open(browser, true, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Send the invoice', start: at(localDay(1)) }]);
    s.open('/upcoming');
  });
  await asBoards(a, 'due');
  const third = dayColumn(a, 3);
  await expect(events(third)).toBeAttached();
  await third.evaluate((el) =>
    el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }),
  );
  await expect(events(third)).toBeInViewport({ ratio: 1 });
  await settled(a);

  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  const [x, y] = [fab.x + fab.width / 2, fab.y + fab.height / 2];
  await touch('touchStart', x, y);
  for (let i = 1; i <= 10; i++)
    await touch('touchMove', x + ((195 - x) * i) / 10, y + ((330 - y) * i) / 10);
  // Its outline is under the events.
  const line = a.getByTestId('add-drop-line');
  await expect(line).toBeVisible();
  await expect
    .poll(async () => {
      const [l, e] = [(await line.boundingBox())!, (await events(third).boundingBox())!];
      return l.x >= e.x - 8 && l.x + l.width <= e.x + e.width + 8 && l.y >= e.y + e.height - 2;
    })
    .toBe(true);
  await touch('touchEnd');
  const field = a
    .locator('[data-testid=new-task-sheet], [data-testid=new-task-card]')
    .getByLabel('Title');
  await expect(field).toBeFocused();
  await field.fill('Pack the bag');
  await field.press('Enter');
  await expect(third.getByTestId('task-title')).toHaveText(['Pack the bag']);
  await ctx.close();
});

/** Where a column begins on the board, from the board's own left edge */
const fromLeft = async (a: Page, column: Locator) =>
  Math.round((await column.boundingBox())!.x - (await a.getByTestId('board').boundingBox())!.x);

for (const phone of [true, false])
  // @feature:views.smart-board @feature:calendars.events-in-today
  test(`${phone ? 'phone' : 'desktop'}: a board opens on its first column, also when its events come late; scrolled, it stays where it is`, async ({
    browser,
  }) => {
    for (const scrolled of [false, true]) {
      let arrive = () => {};
      answer = new Promise((r) => (arrive = r));
      const { ctx, a } = await open(browser, phone, async (s) => {
        const lists = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => s.list(n)));
        for (const list of lists)
          await s.tasks(list, [{ title: `Task ${list}`, start: at(localDay(0)) }]);
        await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-7) });
        s.open('/today');
      });
      await asBoards(a, 'list');
      await expect(columns(a)).toHaveCount(6);
      const schedule = a.getByTestId('schedule');
      await expect(schedule).toHaveCount(0);
      const to = phone ? columns(a).nth(1) : columns(a).last();
      if (scrolled) {
        await a.getByTestId('board').hover();
        await to.evaluate((el) =>
          el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }),
        );
      }
      await settled(a);
      const seen = a.getByTestId('board').getByTestId('column').first();
      const before = await fromLeft(a, seen);

      arrive();
      await expect(schedule).toBeAttached();
      await settled(a);
      if (scrolled) expect(Math.abs((await fromLeft(a, seen)) - before)).toBeLessThanOrEqual(1);
      else {
        await expect(schedule).toBeInViewport({ ratio: 1 });
        expect(await a.getByTestId('board').evaluate((el) => el.scrollLeft)).toBe(0);
      }
      await ctx.close();
    }
  });
