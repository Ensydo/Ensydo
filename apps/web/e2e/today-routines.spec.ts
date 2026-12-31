import { expect, type Locator, type Page } from '@playwright/test';
import { createHabit, setCheckin } from '@ensydo/kernel';
import { clippedEdges, localDay, saved, settled, setUp, test } from './helpers';

// g2TSR48S (the web should show the routines in Today as the Android app does): circles in a row
// above the tasks. A circle's tap is its check, its name opens its details, the heading opens all
// routines, the last circle makes a new one.

const circle = (a: Page, name: string) =>
  a
    .getByTestId('today-habits')
    .getByTestId('list-habit')
    .filter({ has: a.getByRole('button', { name, exact: true }) });

for (const phone of [false, true])
  // @feature:habits.today-strip @feature:habits.check-in
  test(`${phone ? 'phone' : 'desktop'}: Today's routines are circles that check in, open and add`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
        : { viewport: { width: 1280, height: 900 } },
    );
    const a = await ctx.newPage();
    await setUp(a, `e2e-circles-${phone ? 'phone' : 'desktop'}-${Date.now()}`, async (s) => {
      const startDate = localDay(-3);
      await s.tasks(s.inbox, [{ title: 'Pay rent', start: { date: localDay(0), time: null } }]);
      await createHabit(s.engine, {
        name: 'Drink water',
        order: 'a0',
        startDate,
        goal: { per: 'day', count: 3 },
      });
      await createHabit(s.engine, { name: 'Stretch', order: 'a1', startDate });
      const read = await createHabit(s.engine, { name: 'Read', order: 'a2', startDate });
      await setCheckin(s.engine, read, localDay(0), { count: 1 });
      s.open('/today');
    });
    const block = a.getByTestId('today-habits');
    const names = block.getByTestId('list-habit-name');
    await expect(names).toHaveText(['Drink water', 'Stretch', 'Read']);
    // Side by side, above the tasks.
    const boxes = await Promise.all(
      ['Drink water', 'Stretch', 'Read'].map(async (n) => (await circle(a, n).boundingBox())!),
    );
    expect(boxes[1]!.x).toBeGreaterThanOrEqual(boxes[0]!.x + boxes[0]!.width);
    expect(boxes[2]!.x).toBeGreaterThanOrEqual(boxes[1]!.x + boxes[1]!.width);
    const task = (await a.getByTestId('task').first().boundingBox())!;
    expect(boxes[0]!.y + boxes[0]!.height).toBeLessThanOrEqual(task.y + 1);

    // A tap counts one more; the name says how far it is for a moment, then it's the name again.
    const water = circle(a, 'Drink water');
    const check = water.getByTestId('habit-check');
    await expect(check).toHaveAttribute('aria-description', '0/3');
    await check.click();
    await expect(check).toHaveAttribute('aria-description', '1/3');
    await expect(water.getByTestId('list-habit-name')).toHaveText('1/3');
    await expect(water.getByTestId('list-habit-name')).toHaveText('Drink water');

    // Done, it stays where it is.
    await circle(a, 'Stretch').getByTestId('habit-check').click();
    await expect(circle(a, 'Stretch').getByTestId('habit-check')).toHaveAttribute(
      'data-done',
      'true',
    );
    await saved(a);
    await expect(names).toHaveText(['Drink water', 'Stretch', 'Read']);
    await settled(a);
    expect(await clippedEdges(a, '[data-testid=today-habits]')).toEqual([]);
    // Nor does the row cut off the keyboard's focus mark, on a circle, a name or the last one.
    for (const focused of [check, names.first(), block.getByTestId('list-habits-add')]) {
      await focused.focus();
      await a.keyboard.press('Shift+Tab');
      await a.keyboard.press('Tab');
      await expect(focused).toBeFocused();
      await expect(focused).toHaveCSS('outline-style', 'solid');
      expect(await clippedEdges(a, '[data-testid=today-habits]')).toEqual([]);
    }

    // Its name opens its details.
    await water.getByTestId('list-habit-name').click();
    await expect(a.getByTestId('habit-title')).toHaveText('Drink water');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('habit-title')).toHaveCount(0);

    // The last circle starts a new one, the heading opens them all.
    await block.getByRole('button', { name: 'New routine' }).click();
    await expect(a.getByTestId('habit-editor')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('habit-editor')).toHaveCount(0);
    await block.getByRole('button', { name: 'Routines', exact: true }).click();
    await expect(a).toHaveURL(/\/routines$/);
    await expect(a.getByTestId('habit')).toHaveCount(3);
    await ctx.close();
  });

// @feature:habits.today-strip
test('an amount says how far it is in its short name’s place, and nothing below moves', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-circles-amount-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Pay rent', start: { date: localDay(0), time: null } }]);
    await createHabit(s.engine, {
      name: 'Read',
      order: 'a0',
      startDate: localDay(-3),
      often: { type: 'times', per: 'day', count: 1 },
      amount: { target: 20, unit: 'pages', step: 5 },
    });
    s.open('/today');
  });
  const task = a.getByTestId('task').first();
  await settled(a);
  const before = (await task.boundingBox())!;
  await circle(a, 'Read').getByTestId('habit-check').click();
  await expect(a.getByTestId('list-habit-name')).toHaveText('5 / 20 pages');
  expect((await task.boundingBox())!.y).toBe(before.y);
  await ctx.close();
});

// As on Android: a finger held on a circle opens its details, and lifting it checks nothing in. The
// Add sheet is a hold on the ring there.
// @feature:habits.today-strip @feature:habits.check-in
test('phone: holding a circle opens its details, and holding the ring there adds an amount', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-circles-hold-${Date.now()}`, async (s) => {
    await createHabit(s.engine, { name: 'Stretch', order: 'a0', startDate: localDay(-3) });
    s.open('/today');
  });
  const cdp = await ctx.newCDPSession(a);
  /** A real finger, held on `on` until `opens` shows, then lifted */
  const hold = async (on: Locator, opens: Locator) => {
    await settled(a);
    const r = (await on.boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }],
    });
    await expect(opens).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settled(a);
    await expect(opens).toBeVisible();
  };
  const check = circle(a, 'Stretch').getByTestId('habit-check');
  const sheet = a.getByTestId('habit-sheet');
  await hold(check, sheet);
  await expect(sheet.getByTestId('habit-title')).toHaveText('Stretch');
  await expect(check).toHaveAttribute('data-amount', '0');
  // Also of a plain routine, which has no Add button there.
  await expect(sheet.getByTestId('routine-add-open')).toHaveCount(0);
  await hold(sheet.getByTestId('habit-check'), a.getByTestId('routine-amount'));
  await ctx.close();
});

// More than fit scroll sideways: the page itself never does, and the last one can be reached.
// @feature:habits.today-strip
test('phone: many routines in Today scroll sideways, long names stay in their own room', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  const NAMES = [
    'Zähneputzen',
    'Vitamins',
    'Water the plants on the balcony',
    'Donaudampfschifffahrt',
    'Read',
    'Stretch',
    'Tidy up',
    'Journal',
  ];
  await setUp(a, `e2e-circles-many-${Date.now()}`, async (s) => {
    for (const [i, name] of NAMES.entries())
      await createHabit(s.engine, { name, order: `a${i}`, startDate: localDay(-3) });
    s.open('/today');
  });
  const names = a.getByTestId('today-habits').getByTestId('list-habit-name');
  await expect(names).toHaveCount(NAMES.length);
  // No name's words reach into the next one's room.
  const over = () =>
    names.evaluateAll((els) =>
      els
        .filter((el) => {
          const words = el.firstElementChild!.getBoundingClientRect();
          const room = el.getBoundingClientRect();
          return words.left < room.left - 1 || words.right > room.right + 1;
        })
        .map((el) => el.textContent),
    );
  await expect.poll(over).toEqual([]);
  const add = a.getByTestId('list-habits-add');
  await expect(add).not.toBeInViewport({ ratio: 0.5 });
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeInViewport({ ratio: 0.99 });
  expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await ctx.close();
});
