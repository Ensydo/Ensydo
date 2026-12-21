import { expect, type Locator, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { clippedEdges, localDay, reload, settled, setUp, test } from './helpers';

// 3CA8rO8T: on a board (Today's, a list's), the habits are its first column, built as its other
// columns are, and checked in from there ..

/** The board's columns, in order: the habits' first */
const boardColumns = (a: Page) => a.getByTestId('board').locator('[data-board-column]');

for (const phone of [false, true])
  // @feature:board.habits-column
  test(`habits on a board (${phone ? 'phone' : 'desktop'}): their own first column, checked in from there`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } }
        : { viewport: { width: 1280, height: 900 } },
    );
    const a = await ctx.newPage();
    let homePath = '';
    await setUp(a, `e2e-habits-board-${phone ? 'p' : 'd'}-${Date.now()}`, async (s) => {
      const home = await s.list('Home', {
        layout: 'board',
        sections: ['Doing'],
        tasks: [
          { title: 'Pay rent', start: { date: localDay(0), time: null } },
          { title: 'Fix the tap', section: 'Doing' },
        ],
      });
      homePath = home.path;
      await createHabit(s.engine, { name: 'Drink water', order: 'a0', startDate: localDay(-7) });
      await createHabit(
        s.engine,
        { name: 'Water the plants', order: 'a1', startDate: localDay(-7) },
        home.id,
      );
      s.open('/today');
    });
    // Today as a board (kept on this device, Sk7dTdLv).
    await a.evaluate(() =>
      localStorage.setItem(
        'ensydo:list-looks',
        JSON.stringify({ 'view:today': { layout: 'board' } }),
      ),
    );
    await reload(a);
    const tap = (el: Locator) => (phone ? el.tap() : el.click());

    // Today: Habits is the first column, before the tasks' (no block above the board any more).
    const today = a.getByTestId('today-habits');
    await expect(boardColumns(a).first()).toHaveAttribute('data-testid', 'today-habits');
    await expect(today.getByTestId('habits-heading')).toContainText('Routines');
    await expect(today.getByTestId('list-habit-name')).toHaveText([
      'Drink water',
      'Water the plants',
    ]);
    const tasksColumn = a.getByTestId('board').getByTestId('column').first();
    await expect(tasksColumn.getByTestId('task-title')).toHaveText(['Pay rent']);
    if (!phone) {
      // Side by side, as columns: level with the next one, to its left.
      const [h, t] = [(await today.boundingBox())!, (await tasksColumn.boundingBox())!];
      expect(h.x + h.width).toBeLessThanOrEqual(t.x);
      expect(Math.abs(h.y - t.y)).toBeLessThan(2);
    }
    // Checked in from the column.
    const water = today.getByTestId('list-habit').filter({ hasText: 'Drink water' });
    await tap(water.getByTestId('habit-check'));
    await expect(water.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
    await settled(a);
    expect(await clippedEdges(a, '[data-testid=today-habits]')).toEqual([]);

    // A list's board: its habits first, then its sections' columns.
    await a.goto(homePath);
    const listHabits = a.getByTestId('list-habits');
    await expect(boardColumns(a).first()).toHaveAttribute('data-testid', 'list-habits');
    await expect(boardColumns(a).nth(1)).toHaveAttribute('data-testid', 'column');
    const plants = listHabits.getByTestId('list-habit').filter({ hasText: 'Water the plants' });
    await tap(plants.getByTestId('habit-check'));
    await expect(plants.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
    // Its name opens its details, as before.
    await tap(plants.getByTestId('list-habit-name'));
    await expect(plants).toHaveAttribute('data-open', 'true');
    await a.keyboard.press('Escape');
    await settled(a);
    expect(await clippedEdges(a, '[data-testid=list-habits]')).toEqual([]);
    if (process.env.SHOTS)
      await a.screenshot({
        path: `${process.env.SHOTS}/habits-board-${phone ? 'phone' : 'desktop'}.png`,
      });
    if (phone) {
      // A sideways swipe over a habit scrolls the board to the next column, as over a task's
      // card; it checks in or skips nothing there (rows in a list still swipe).
      const board = a.getByTestId('board');
      const cdp = await ctx.newCDPSession(a);
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
        });
      const r = (await plants.boundingBox())!;
      const y = r.y + r.height / 2;
      await touch('touchStart', 320, y);
      for (let i = 1; i <= 10; i++) await touch('touchMove', 320 - 25 * i, y);
      await touch('touchEnd');
      await expect.poll(() => board.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
      await expect(plants).not.toHaveAttribute('data-skipped');
      await expect(plants.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
      await expect(a.getByTestId('habit-swipe-action')).toHaveCount(0);

      // Back at the start, the habits in view: + adds a task, to the list's first tasks column.
      // (After the swipe's own glide and snap have ended: they'd take it over again.)
      await expect(async () => {
        await board.evaluate((el) => el.scrollTo({ left: 0, behavior: 'instant' }));
        await expect(listHabits).toBeInViewport({ ratio: 0.9, timeout: 500 });
        await settled(a);
        await expect(listHabits).toBeInViewport({ ratio: 0.9, timeout: 100 });
      }).toPass();
      await a.getByTestId('fab-add').click();
      const sheet = a.getByTestId('new-task-sheet');
      await expect(sheet.getByTestId('detail-place')).toHaveText(/Home/);
    }
    await ctx.close();
  });
