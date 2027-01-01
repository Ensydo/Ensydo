import { expect, type Page } from '@playwright/test';
import { addTask, localDay, phoneTool, setUp, settled, tasks, test } from './helpers';

// The calendar pass (vIohy5ee): Month on the first start and the last view after, 1 2 3 for the
// ranges, weeks of a month all as tall, pages swiped sideways, Week on phones, the hours zoomed.

const calendar = (a: Page) => a.getByTestId('calendar-page');
/** Desktop: whether the range shown is `name` (View's button says it, also without the switcher) */
const RANGE_IDS = {
  Schedule: 'schedule',
  Day: 'day',
  '4 days': '4day',
  Week: 'week',
  Month: 'month',
};
const shows = (a: Page, name: keyof typeof RANGE_IDS) =>
  expect(a.getByTestId('calendar-view-button')).toHaveAttribute('data-range', RANGE_IDS[name]);
/** Phones: a range from the View sheet */
async function phoneRange(a: Page, id: 'day' | 'week' | 'month') {
  await calendar(a).getByTestId('view-options').click();
  await a.getByTestId(`view-sheet-range:${id}`).click();
}
/** The shown page's hours, how many px an hour */
const hour = async (a: Page) =>
  Number(
    await calendar(a)
      .getByTestId('calendar-hours')
      .locator('[data-hour]')
      .getAttribute('data-hour'),
  );

const addDay = (day: string, by: number) =>
  new Date(Date.parse(day) + by * 86_400_000).toISOString().slice(0, 10);
/** `count` days from `from` as the title says them in en-US: "Jan 4", "Jan 4 – 10", "Dec 28 – Jan 3" */
function daysTitle(from: string, count: number): RegExp {
  const at = (day: string) =>
    new Date(`${day}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const to = addDay(from, count - 1);
  if (count === 1) return new RegExp(`^\\s*${at(from)}\\s*$`);
  const end = from.slice(0, 7) === to.slice(0, 7) ? String(Number(to.slice(8))) : at(to);
  return new RegExp(`^\\s*${at(from)}\\s–\\s${end}\\s*$`);
}

// 3unLT5wV: going into a day (a day tapped in Month) shows Day for that visit only: the calendar
// opens on the range picked last again, Month here, never on Day because a day was looked at.
// @feature:calendar.views
test("the calendar opens on Month the first time, then on the last view; a day opened from Month doesn't become the calendar's view (phone and desktop)", async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-first-${Date.now()}`);
  await test.step("a day opened from Month doesn't become the calendar's view (desktop)", async () => {
    await a.getByTestId('tool-calendar').click();
    await shows(a, 'Month');
    await calendar(a)
      .locator(`[data-testid=calendar-month-date][data-day="${localDay(0)}"]`)
      .click();
    await shows(a, 'Day');
    await a.getByTestId('tool-tasks').click();
    await a.getByTestId('tool-calendar').click();
    await shows(a, 'Month');
  });
  await test.step('the calendar opens on Month the first time, then on the last view (desktop)', async () => {
    await a.getByTestId('calendar-view-button').click();
    await a.getByRole('menuitemradio', { name: 'Week' }).click();
    await shows(a, 'Week');
    await a.reload();
    await shows(a, 'Week');
  });

  const p = await (await browser.newContext({ hasTouch: true })).newPage();
  await setUp(p, `e2e-calpass-first-phone-${Date.now()}`);
  await p.setViewportSize({ width: 390, height: 800 });
  await test.step("a day opened from Month doesn't become the calendar's view (phone)", async () => {
    await phoneTool(p, 'calendar');
    await expect(calendar(p).getByTestId('calendar-month')).toBeVisible();
    await calendar(p)
      .locator(`[data-testid=calendar-month-day][data-day="${localDay(0)}"]`)
      .click();
    await expect(calendar(p).getByTestId('calendar-day')).toHaveCount(1);
    // Away to Habits (Settings is a sheet over the calendar on phones) and back
    await phoneTool(p, 'habits');
    await phoneTool(p, 'calendar');
    await expect(calendar(p).getByTestId('calendar-month')).toBeVisible();
  });
  await test.step('the calendar opens on Month the first time, then on the last view (phone)', async () => {
    // Week is one of the phone's ranges too
    await phoneRange(p, 'week');
    await expect(calendar(p).getByTestId('calendar-day')).toHaveCount(7);
    await p.reload();
    await expect(calendar(p).getByTestId('calendar-day')).toHaveCount(7);
  });
});

// @feature:calendar.views @feature:keys.calendar
test('desktop: 1 to 5 pick Day, Week, Month, 4 days and Schedule, as D W M X A do', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-keys-${Date.now()}`);
  await a.getByTestId('tool-calendar').click();
  await shows(a, 'Month');
  for (const [key, name] of [
    ['1', 'Day'],
    ['2', 'Week'],
    ['3', 'Month'],
    ['4', '4 days'],
    ['5', 'Schedule'],
    ['d', 'Day'],
    ['w', 'Week'],
    ['m', 'Month'],
    ['x', '4 days'],
    ['a', 'Schedule'],
  ] as const) {
    await a.keyboard.press(key);
    await shows(a, name);
  }
  await a.keyboard.press('4');
  await expect(calendar(a).getByTestId('calendar-day')).toHaveCount(4);
});

test(
  "a month's weeks are all as tall, however full a day is",
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await (
      await browser.newContext({ viewport: { width: 1400, height: 900 } })
    ).newPage();
    await setUp(a, `e2e-calpass-rows-${Date.now()}`);
    // (More than a day of a 900 px window holds at any text size: 6 fit at 16 px)
    // (Letters: a number before "today" reads as a time)
    for (const x of 'abcdefghij') await addTask(a, `Busy ${x} today`);
    await expect(tasks(a).filter({ hasText: 'Busy j' })).toBeVisible();
    await a.getByTestId('tool-calendar').click();
    const weeks = calendar(a).getByTestId('calendar-month-week');
    await expect(weeks.first()).toBeVisible();
    await settled(a);
    const heights = await weeks.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    );
    expect(Math.max(...heights) - Math.min(...heights), heights.join(' ')).toBeLessThanOrEqual(1);
    // What doesn't fit says so
    await expect(
      calendar(a)
        .locator(`[data-day="${localDay(0)}"]`)
        .getByTestId('calendar-more'),
    ).toBeVisible();
  },
);

test('phone: a swipe pages the month, the next one pulled in under the finger', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-calpass-swipe-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  const title = calendar(a).getByTestId('calendar-title');
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'long' });
  const now = new Date();
  await expect(title).toHaveText(month(now));
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const box = (await calendar(a).getByTestId('calendar-pager').boundingBox())!;
  const y = box.y + box.height / 2;
  const swipe = async (from: number, to: number) => {
    await touch('touchStart', from, y);
    for (let i = 1; i <= 8; i++) await touch('touchMove', from + ((to - from) * i) / 8, y + i);
  };

  // Halfway: the next month is drawn beside this one and the page has moved with the finger
  await swipe(box.x + box.width * 0.85, box.x + box.width * 0.3);
  await expect(calendar(a).getByTestId('calendar-page-beside')).not.toHaveCount(0);
  const moved = await calendar(a)
    .getByTestId('calendar-pager')
    .evaluate((el) => (el.firstElementChild as HTMLElement).style.transform);
  expect(moved).toMatch(/translateX\(-\d/);
  await touch('touchEnd');
  // It slides the rest of the way (an animation, not a jump), then shows the next month
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  await expect(title).toHaveText(month(next));
  await expect(calendar(a).getByTestId('calendar-page-beside')).toHaveCount(0);

  // A short pull springs back
  await swipe(box.x + box.width * 0.6, box.x + box.width * 0.5);
  await touch('touchEnd');
  await settled(a);
  await expect(title).toHaveText(month(next));

  // The other way, back to this month
  await swipe(box.x + box.width * 0.15, box.x + box.width * 0.8);
  await touch('touchEnd');
  await expect(title).toHaveText(month(now));
});

test('phone: a swipe over the hours pages Day, 3 days and Week too, not only Month', async ({
  browser,
}) => {
  // The hours' scroller had the browser's own touch-action: it took a sideways swipe after 10 px
  // and the page sprang back (vIohy5ee)
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-calpass-swipe-hours-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  await phoneRange(a, 'week');
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const hours = calendar(a).getByTestId('calendar-hours');
  const firstDay = () =>
    hours.evaluate((el) => el.querySelector<HTMLElement>('[data-day]')?.dataset.day ?? '');
  const before = await firstDay();
  // Its title is its days, never a year (D6HAZ4RF)
  const title = calendar(a).getByTestId('calendar-title');
  await expect(title).toHaveText(daysTitle(before, 7));
  const box = (await hours.boundingBox())!;
  const y = box.y + box.height / 2;
  const from = box.x + box.width * 0.85;
  const to = box.x + box.width * 0.2;
  await touch('touchStart', from, y);
  for (let i = 1; i <= 8; i++) await touch('touchMove', from + ((to - from) * i) / 8, y + i);
  await touch('touchEnd');
  await expect.poll(firstDay).not.toBe(before);
  expect(await firstDay()).toBe(
    new Date(new Date(`${before}T12:00`).getTime() + 7 * 86_400_000).toLocaleDateString('sv'),
  );
  await expect(title).toHaveText(daysTitle(await firstDay(), 7));
  await phoneRange(a, 'day');
  await expect(title).toHaveText(daysTitle(await firstDay(), 1));
});

// @feature:calendar.views
test('Week and 4 days are titled with their days, over the new year too', async ({ browser }) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-title-${Date.now()}`);
  await a.getByTestId('tool-calendar').click();
  const title = a.getByTestId('calendar-title');
  const firstDay = () =>
    calendar(a)
      .getByTestId('calendar-hours')
      .evaluate((el) => el.querySelector<HTMLElement>('[data-day]')?.dataset.day ?? '');
  await a.keyboard.press('4');
  await shows(a, '4 days');
  await expect(title).toHaveText(daysTitle(await firstDay(), 4));
  await a.keyboard.press('2');
  await shows(a, 'Week');
  await expect(title).toHaveText(daysTitle(await firstDay(), 7));
  // On to the week the year ends in
  const shown = await firstDay();
  const lastDay = `${shown.slice(0, 4)}-12-31`;
  const weeks = Math.floor((Date.parse(lastDay) - Date.parse(shown)) / (7 * 86_400_000));
  for (let i = 0; i < weeks; i++) await a.keyboard.press('ArrowRight');
  await expect.poll(async () => (await firstDay()) > addDay(lastDay, -7)).toBe(true);
  await expect(title).toHaveText(daysTitle(await firstDay(), 7));
  await expect(title).not.toHaveText(/\d{4}/);
  // Month keeps its name and year
  await a.keyboard.press('3');
  await expect(title).toHaveText(/^[A-Z][a-z]+ \d{4}$/);
});

test(
  'the slide to another month plays as an animation',
  { tag: '@visual' },
  async ({ browser }) => {
    // With motion (the suite runs reduced: helpers.ts)
    const a = await (
      await browser.newContext({
        viewport: { width: 1400, height: 900 },
        reducedMotion: 'no-preference',
      })
    ).newPage();
    await setUp(a, `e2e-calpass-anim-${Date.now()}`);
    await a.getByTestId('tool-calendar').click();
    await shows(a, 'Month');
    // Watched in the page, every frame from before the key on: asked from here, the slide (240 ms)
    // was over between two questions on a busy machine (AGvzrtMO).
    await a.evaluate(() => {
      const w = window as unknown as { slide_: { title: string; mini: string }[]; over_: boolean };
      w.slide_ = [];
      w.over_ = false;
      const text = (id: string) =>
        document.querySelector(`[data-testid=${id}]`)?.textContent ?? '(gone)';
      const look = () => {
        const moving = document
          .querySelector('[data-testid=calendar-page] [data-testid=calendar-pager] > div')
          ?.getAnimations().length;
        if (moving) w.slide_.push({ title: text('calendar-title'), mini: text('calendar-mini') });
        else if (w.slide_.length) return void (w.over_ = true);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await a.keyboard.press('ArrowRight');
    await a.waitForFunction(() => (window as unknown as { over_: boolean }).over_);
    // The title and the column's small month show the next month while it slides, not after
    const seen = await a.evaluate(
      () => (window as unknown as { slide_: { title: string; mini: string }[] }).slide_,
    );
    const d = new Date(`${localDay(0)}T12:00`);
    const nextMonth = new Date(d.getFullYear(), d.getMonth() + 1, 15).toLocaleDateString('en-US', {
      month: 'long',
    });
    for (const frame of seen) {
      expect(frame.title).toContain(nextMonth);
      expect(frame.mini).toContain(nextMonth);
    }
  },
);

test('the hours zoom: Ctrl+scroll (a trackpad pinch) out to the whole day, kept on the device', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-zoom-${Date.now()}`);
  await a.getByTestId('tool-calendar').click();
  await a.keyboard.press('2');
  const hours = calendar(a).getByTestId('calendar-hours');
  await expect(hours).toBeVisible();
  const before = await hour(a);
  const b = (await hours.boundingBox())!;
  await a.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await a.keyboard.down('Control');
  for (let i = 0; i < 20; i++) await a.mouse.wheel(0, 100);
  await a.keyboard.up('Control');
  await expect.poll(() => hour(a)).toBeLessThan(before);
  // All 24 hours fit, and no further
  await expect
    .poll(() => hours.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
  const out = await hour(a);
  await a.reload();
  await expect.poll(() => hour(a)).toBeCloseTo(out, 0);

  // In again, past the start
  await a.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await a.keyboard.down('Control');
  for (let i = 0; i < 20; i++) await a.mouse.wheel(0, -100);
  await a.keyboard.up('Control');
  await expect.poll(() => hour(a)).toBeGreaterThan(before);
});

test('phone: two fingers pinch the hours closer and further apart', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-calpass-pinch-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  await phoneRange(a, 'day');
  const hours = calendar(a).getByTestId('calendar-hours');
  await expect(hours).toBeVisible();
  const before = await hour(a);
  const cdp = await ctx.newCDPSession(a);
  const b = (await hours.boundingBox())!;
  const x = b.x + b.width / 2;
  const mid = b.y + b.height / 2;
  const pinch = async (from: number, to: number) => {
    const at = (d: number) => [
      { x, y: mid - d / 2, id: 1 },
      { x, y: mid + d / 2, id: 2 },
    ];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
    for (let i = 1; i <= 8; i++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: at(from + ((to - from) * i) / 8),
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  // Apart: bigger hours
  await pinch(80, 200);
  await expect.poll(() => hour(a)).toBeGreaterThan(before * 1.5);
  // Together: smaller, down to the whole day on screen
  await pinch(300, 40);
  await expect
    .poll(() => hours.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
});

test('Show completed off: done tasks leave the calendar, and come back', async ({ browser }) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-done-${Date.now()}`);
  await addTask(a, 'Finished today');
  await addTask(a, 'Still open today');
  const done = tasks(a).filter({ hasText: 'Finished' });
  await expect(done).toBeVisible();
  await done.getByRole('checkbox').click();
  await a.getByTestId('tool-calendar').click();
  const cell = calendar(a).locator(`[data-testid=calendar-month-day][data-day="${localDay(0)}"]`);
  await expect(cell.getByText('Finished', { exact: true })).toBeVisible();
  await expect(cell.getByText('Still open', { exact: true })).toBeVisible();
  await calendar(a).getByTestId('calendar-view-button').click();
  await a.getByTestId('calendar-show-completed').click();
  await a.keyboard.press('Escape');
  await expect(cell.getByText('Finished', { exact: true })).toHaveCount(0);
  await expect(cell.getByText('Still open', { exact: true })).toBeVisible();
  await calendar(a).getByTestId('calendar-view-button').click();
  await a.getByTestId('calendar-show-completed').click();
  await a.keyboard.press('Escape');
  await expect(cell.getByText('Finished', { exact: true })).toBeVisible();
});

test(
  'desktop: Search sits in the sidebar’s head, above New task, in the calendar too (brA9mCfX)',
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await (
      await browser.newContext({ viewport: { width: 1400, height: 900 } })
    ).newPage();
    await setUp(a, `e2e-calpass-search-${Date.now()}`);
    await a.getByTestId('tool-calendar').click();
    const add = (await a.getByTestId('sidebar-add').boundingBox())!;
    const search = a.getByTestId('sidebar-search');
    expect((await search.boundingBox())!.y).toBeLessThan(add.y);
    await search.click();
    await expect(a.getByTestId('search-dialog').getByTestId('search-input')).toBeFocused();
  },
);

test('phone: a tap anywhere on an hour block opens its task, not only on its title', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ hasTouch: true })).newPage();
  // Seeded, not typed: "today at 11:00" typed after 11:00 is 23:00 (the next 11 o'clock, as quick
  // add reads an hour), a point under the phone's + button; and "for 2 hours" isn't read at all.
  await setUp(a, `e2e-calpass-tap-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Long meeting', start: { date: localDay(0), time: '11:00' }, duration: 120 },
    ]);
  });
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  await phoneRange(a, 'day');
  const block = calendar(a).getByTestId('calendar-hours').getByTestId('calendar-task');
  await expect(block).toHaveCount(1);
  await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const b = (await block.boundingBox())!;
  // Its lower right, away from the title and the checkbox
  await a.touchscreen.tap(b.x + b.width - 12, b.y + b.height - 12);
  await expect(a).toHaveURL(/\/calendar\/t\//);
});

test('desktop month: dragged over days, a new task starts on the first and is due on the last, one bar across', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-span-${Date.now()}`);
  await a.getByTestId('tool-calendar').click();
  await shows(a, 'Month');
  // Days in the grid's second week, whatever the date (near a month's end today + 3 can be
  // past its last row)
  const days = calendar(a).getByTestId('calendar-month-day');
  const [from, to] = [
    (await days.nth(8).getAttribute('data-day'))!,
    (await days.nth(10).getAttribute('data-day'))!,
  ];
  const cell = (d: string) =>
    calendar(a).locator(`[data-testid=calendar-month-day][data-day="${d}"]`);
  const s = (await cell(from).boundingBox())!;
  const e = (await cell(to).boundingBox())!;
  await a.mouse.move(s.x + s.width / 2, s.y + s.height - 8);
  await a.mouse.down();
  await a.mouse.move(e.x + e.width / 2, e.y + e.height - 8, { steps: 8 });
  await a.mouse.up();
  const card = a.getByTestId('calendar-new-card');
  await expect(card).toBeVisible();
  await a.keyboard.type('Trip planning');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  const bar = calendar(a).getByTestId('calendar-span').filter({ hasText: 'Trip planning' });
  // One bar (two when the days run into the next week), not a chip on each day
  await expect(bar.first()).toBeVisible();
  const n = await bar.count();
  expect(n).toBeGreaterThanOrEqual(1);
  expect(n).toBeLessThanOrEqual(2);
  await bar.first().locator('[data-open]').click();
  await expect(a).toHaveURL(/\/calendar\/t\//);
});

test('a press on the calendar while a task is open only closes it, no new task there', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-outside-${Date.now()}`);
  await addTask(a, 'Water the plants today');
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toBeVisible();
  await a.getByTestId('tool-calendar').click();
  await shows(a, 'Month');
  await calendar(a).getByText('Water the plants').click();
  await expect(a).toHaveURL(/\/calendar\/t\//);
  // A week away, in another row: not under the task's card, which floats beside today
  const away = Number(localDay(0).slice(8)) > 8 ? -7 : 7;
  const empty = calendar(a).locator(
    `[data-testid=calendar-month-day][data-day="${localDay(away)}"]`,
  );
  const b = (await empty.boundingBox())!;
  await a.mouse.click(b.x + b.width / 2, b.y + b.height - 8);
  await expect(a).toHaveURL(/\/calendar$/);
  await expect(a.getByTestId('calendar-new-card')).toHaveCount(0);
  // The next press makes one
  await a.mouse.click(b.x + b.width / 2, b.y + b.height - 8);
  await expect(a.getByTestId('calendar-new-card')).toBeVisible();
});

test('phones: checkboxes on tasks only in Schedule and Day', async ({ browser }) => {
  const a = await (await browser.newContext({ hasTouch: true })).newPage();
  // Seeded: typed, "today at 11:00" moves with the clock (above)
  await setUp(a, `e2e-calpass-checks-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Meeting', start: { date: localDay(0), time: '11:00' }, duration: 60 },
    ]);
  });
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'calendar');
  const block = calendar(a).getByTestId('calendar-hours').getByTestId('calendar-task');
  await phoneRange(a, 'week');
  await expect(block).toHaveCount(1);
  await expect(block.getByRole('checkbox')).toHaveCount(0);
  await phoneRange(a, 'day');
  await expect(block.getByRole('checkbox')).toHaveCount(1);
});

test('desktop month: the wheel pages it, down to the next month, up to the one before', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calpass-wheel-${Date.now()}`);
  await a.getByTestId('tool-calendar').click();
  await shows(a, 'Month');
  const title = a.getByTestId('calendar-title');
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const today = new Date(`${localDay(0)}T12:00`);
  await expect(title).toHaveText(month(today));
  const b = (await calendar(a).getByTestId('calendar-pager').boundingBox())!;
  await a.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await a.mouse.wheel(0, 120);
  await expect(title).toHaveText(month(new Date(today.getFullYear(), today.getMonth() + 1, 1)));
  // One page a turn: a turn in its tail is let pass, so turn until it pages back
  await expect
    .poll(
      async () => {
        await a.mouse.wheel(0, -120);
        return title.textContent();
      },
      { intervals: [400] },
    )
    .toBe(month(today));
});
