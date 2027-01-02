import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Browser, type Page } from '@playwright/test';
import { createCalendar, createHabit } from '@ensydo/kernel';
import {
  localDay,
  now,
  setLayout,
  setUp,
  settled,
  tasks,
  test,
  touchAgain,
  viewChoice,
  viewOptions,
} from './helpers';

// I5wEEUt3: Today's headings, whatever stands above them (events, the routines' circles, a group
// with or without its Add a task, one folded away), have the same room above and an icon each.

/** A calendar file with two events today */
function ics(): string {
  const d = now();
  const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const event = (uid: string, title: string, from: string, to: string) => [
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SUMMARY:${title}`,
    `DTSTART:${day}T${from}`,
    `DTEND:${day}T${to}`,
    'END:VEVENT',
  ];
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Team',
    ...event('one', 'Design review', '090000', '093000'),
    ...event('two', 'Planning', '230000', '233000'),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

let server: Server;
let feed: string;
test.beforeAll(async () => {
  server = createServer((_, res) =>
    res.writeHead(200, { 'content-type': 'text/calendar' }).end(ics()),
  );
  // (As in calendars.spec: the server may fetch it from a container.)
  const host = process.env.E2E_FEED_HOST;
  await new Promise<void>((r) => server.listen(0, host ? '0.0.0.0' : '127.0.0.1', r));
  feed = `http://${host ?? '127.0.0.1'}:${(server.address() as AddressInfo).port}/team.ics`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

const SHOTS = process.env.TODAY_SHOTS;

async function open(browser: Browser, name: string, phone: boolean): Promise<Page> {
  const ctx = await browser.newContext(
    phone
      ? {
          viewport: { width: 390, height: 1400 },
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: SHOTS ? 2 : 1,
        }
      : { viewport: { width: 1280, height: 1100 }, deviceScaleFactor: SHOTS ? 2 : 1 },
  );
  const a = await ctx.newPage();
  const at = (days: number) => ({ date: localDay(days), time: null });
  await setUp(a, `e2e-today-headings-${name}-${Date.now()}`, async (s) => {
    const source = { kind: 'ics' as const, url: feed };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
    for (const [i, habit] of ['Read', 'Drink water', 'Stretch'].entries())
      await createHabit(s.engine, { name: habit, order: `a${i}`, startDate: localDay(-7) });
    await s.tasks(s.inbox, [
      { title: 'Renew the passport', start: at(0), pinnedAt: '2026-01-01T00:00:00.000Z' },
      { title: 'Send the invoice', start: at(-2) },
      { title: 'Plan the day', start: at(0) },
      { title: 'Buy bread', start: at(0) },
      { title: 'Cook dinner', start: at(0), evening: true },
      { title: 'Call the bank', start: at(0), completedAt: new Date().toISOString() },
    ]);
    s.open('/today');
  });
  // (setUp's clicks moved a mouse; on a phone the finger decides.)
  if (phone) await touchAgain(a);
  await expect(a.getByTestId('schedule-event')).toHaveCount(2);
  await expect(a.getByTestId('today-habits')).toContainText('Stretch');
  await settled(a);
  return a;
}

interface Head {
  name: string;
  /** From the end of the part above to its top; null: it's the first */
  room: number | null;
  /** Its icon: how wide, in which colour, how far from its name */
  icon: { size: number; colour: string; gap: number } | null;
}

/** Today's headings from the top down. A part ends with its last row, its circles or, folded, its heading. */
const heads = (a: Page) =>
  a.getByTestId('smart-view').evaluate((view): Head[] => {
    const box = (el: Element) => el.getBoundingClientRect();
    const found = [...view.querySelectorAll('[data-section-heading]')];
    const ends = [
      ...view.querySelectorAll(
        '[data-testid=task], [data-testid=schedule-event], [data-testid=today-habits]',
      ),
      ...found,
    ].map((el) => box(el).bottom);
    return found.map((h) => {
      const top = box(h).top;
      const above = ends.filter((y) => y <= top + 1);
      const label = h.querySelector('[data-section-label]')!;
      const icon = [...h.querySelectorAll('svg')].find(
        (i) => box(i).width > 0 && box(i).right <= box(label).left && box(i).left >= box(h).left,
      );
      return {
        name: label.textContent.trim(),
        room: above.length ? Math.round(top - Math.max(...above)) : null,
        icon: icon
          ? {
              size: box(icon).width,
              colour: getComputedStyle(icon).color,
              gap: Math.round(box(label).left - box(icon).right),
            }
          : null,
      };
    });
  });

/** The headings stand in this order, each but the first with the same room above it */
async function evenly(a: Page, names: string[]) {
  await expect.poll(async () => (await heads(a)).map((h) => h.name)).toEqual(names);
  await settled(a);
  const [first, ...rest] = await heads(a);
  expect(first!.room).toBeNull();
  const room = rest[0]!.room!;
  expect(room).toBeGreaterThan(0);
  expect(rest.map((h) => [h.name, h.room])).toEqual(rest.map((h) => [h.name, room]));
}

const choose = async (a: Page, name: Parameters<typeof viewChoice>[1], option: string) => {
  await viewOptions(a);
  await viewChoice(a, name, option);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('view-options-menu')).toHaveCount(0);
};

for (const phone of [false, true])
  // @feature:views.today @feature:habits.today-strip @feature:calendars.events-in-today
  test(
    `${phone ? 'phone: ' : ''}Today’s headings have an icon each and the same room above, whatever stands there`,
    { tag: '@visual' },
    async ({ browser }) => {
      const a = await open(browser, phone ? 'phone' : 'desk', phone);
      await evenly(a, ['Schedule', 'Routines', 'Pinned', 'Overdue', 'Today', 'This Evening']);
      // The routines' names end in their part, close to its end: its room looks like the others'.
      const circles = (await a.getByTestId('today-habits').boundingBox())!;
      const name = (await a
        .getByTestId('list-habit-name')
        .first()
        .locator('span')
        .first()
        .boundingBox())!;
      const under = circles.y + circles.height - name.y - name.height;
      expect(Math.abs(under)).toBeLessThan(10);
      if (SHOTS)
        for (const scheme of ['light', 'dark'] as const) {
          await a.emulateMedia({ colorScheme: scheme });
          await settled(a);
          await a.screenshot({ path: `${SHOTS}/${phone ? 'phone' : 'desk'}-${scheme}.png` });
        }

      // Completed at the end, Overdue in its other places.
      const chip = a.getByTestId('done-filter-chip');
      await chip.click();
      await expect(chip).toHaveAttribute('data-mode', 'inline');
      await chip.click();
      await expect(chip).toHaveAttribute('data-mode', 'section');
      const end = ['This Evening', 'Completed'];
      await evenly(a, ['Schedule', 'Routines', 'Pinned', 'Overdue', 'Today', ...end]);
      const all = await heads(a);
      const quiet = all[0]!.icon!;
      for (const h of all) {
        expect(h.icon, h.name).toMatchObject({ size: quiet.size, gap: quiet.gap });
        // (Overdue is red, Pinned has its own colour.)
        if (!['Overdue', 'Pinned'].includes(h.name)) expect(h.icon!.colour).toBe(quiet.colour);
      }
      await choose(a, 'Overdue', 'Top, above routines');
      await evenly(a, ['Schedule', 'Pinned', 'Overdue', 'Routines', 'Today', ...end]);
      await choose(a, 'Overdue', 'Bottom');
      await evenly(a, [
        'Schedule',
        'Routines',
        'Pinned',
        'Today',
        'This Evening',
        'Overdue',
        'Completed',
      ]);

      // A group folded away, and the Schedule; an Add a task line of another height.
      for (const name of ['Schedule', 'Today'])
        await a
          .getByTestId('smart-view')
          .getByRole('button', { name: `Show or hide ${name}`, exact: true })
          .click();
      await evenly(a, [
        'Schedule',
        'Routines',
        'Pinned',
        'Today',
        'This Evening',
        'Overdue',
        'Completed',
      ]);
      await a.addStyleTag({
        content: '[data-add-row] { height: 44px } [data-add-row] > * { height: 40px }',
      });
      await evenly(a, [
        'Schedule',
        'Routines',
        'Pinned',
        'Today',
        'This Evening',
        'Overdue',
        'Completed',
      ]);
      await a.context().close();
    },
  );

// @feature:views.today @feature:tasks.drag-reorder
test('Today: a task dropped into the empty day leaves what stands below where it is', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1100 } });
  const a = await ctx.newPage();
  const at = (days: number) => ({ date: localDay(days), time: null });
  await setUp(a, `e2e-today-headings-drop-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Send the invoice', start: at(-2) },
      { title: 'Call the bank', start: at(-1) },
      { title: 'Cook dinner', start: at(0), evening: true },
    ]);
    s.open('/today');
  });
  const names = async () => (await heads(a)).map((h) => h.name);
  await expect.poll(names).toEqual(['Overdue', 'This Evening']);
  const from = (await tasks(a)
    .filter({ hasText: 'Call the bank' })
    .getByTestId('task-title')
    .boundingBox())!;
  await a.mouse.move(from.x + 10, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + 10, from.y + from.height / 2 + 10, { steps: 3 });
  // The day has no task, and shows while one is dragged.
  const day = a.locator(`[data-group-drop="${localDay(0)}"]`);
  await expect(day).toBeVisible();
  await settled(a);
  const heading = (await day.locator('[data-section-heading]').boundingBox())!;
  await a.mouse.move(from.x + 10, heading.y + heading.height + 4, { steps: 10 });
  await expect(day.getByTestId('task')).toHaveText(/Call the bank/);
  await expect(day.locator('[data-add-row]')).toHaveCount(1);
  await settled(a);
  // The day's height with its Add a task line, every frame until the drop has landed: the data
  // arriving moves nothing below it (the line lost its room then, in one frame).
  const during = await day.evaluate((el) => el.getBoundingClientRect().height);
  await day.evaluate((el) => {
    const heights: number[] = [];
    (window as unknown as { heights: number[] }).heights = heights;
    const frame = () => {
      heights.push(el.isConnected ? el.getBoundingClientRect().height : -1);
      if (heights.length < 60) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await a.mouse.up();
  await expect.poll(names).toEqual(['Overdue', 'Today', 'This Evening']);
  await a.waitForFunction(() => (window as unknown as { heights: number[] }).heights.length >= 60);
  const heights = await a.evaluate(() => (window as unknown as { heights: number[] }).heights);
  expect([...new Set(heights)]).toEqual([during]);
  await ctx.close();
});

// @feature:views.today @feature:views.smart-board
test('Today as a board: every column’s heading has the list’s icon', async ({ browser }) => {
  const a = await open(browser, 'board', false);
  await setLayout(a, 'Board');
  const icons = () =>
    a
      .getByTestId('board')
      .locator('[data-section-heading]')
      .evaluateAll((els) =>
        els.map((h) => {
          const icon = h.querySelector('svg');
          return [
            h.querySelector('[data-section-label]')?.textContent.trim(),
            /lucide-(?!icon)[\w-]+/.exec(icon?.getAttribute('class') ?? '')?.[0],
          ];
        }),
      );
  // By list the events have a column of their own; by date they're in their days'.
  await expect.poll(async () => (await icons())[0]).toEqual(['Schedule', 'lucide-calendar-days']);
  await choose(a, 'Group', 'Date');
  await expect.poll(icons).toEqual([
    ['Routines', 'lucide-repeat'],
    ['Pinned', 'lucide-pin'],
    ['Overdue', 'lucide-clock-exclamation-point'],
    ['Today', 'lucide-calendar-check'],
    ['This Evening', 'lucide-moon'],
  ]);
  await a.context().close();
});

// @feature:views.today
test('Today without groups: Pinned’s Add a task keeps its room above the next task', async ({
  browser,
}) => {
  const a = await open(browser, 'none', false);
  await choose(a, 'Group', 'None');
  const pinned = a.locator('[data-group-key=pinned]');
  const line = pinned.locator('[data-add-row]');
  await expect(line).toHaveCount(1);
  await settled(a);
  const box = (await line.boundingBox())!;
  // The rows before and after the line both keep clear of it.
  const rows = await a
    .getByTestId('smart-view')
    .getByTestId('task')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.bottom]));
  expect(rows.length).toBeGreaterThan(2);
  for (const [top, bottom] of rows)
    expect(bottom! <= box.y + 1 || top! >= box.y + box.height - 1).toBe(true);
});
