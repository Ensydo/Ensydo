import { expect } from '@playwright/test';
import { test, setUp, tasks, localDay, now, openHidden, reload, saved, settled } from './helpers';

// The views of tasks have the filter bar's Completed as a list has (oA7g6iFw: Today and most other views need a Completed filter like any other list): the same chip,
// going round hidden → in their places → in a Completed section at the end. Today's completed
// tasks are those of Today's done today; each view keeps its own choice.

const at = (date: string) => ({ date, time: null });

// @feature:views.completed-toggle @feature:history.completed
test('Today: a task completed today shows only while Completed is on; each view its own', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const day = 24 * 60 * 60 * 1000;
  await setUp(a, `e2e-view-completed-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Water plants', deadline: at(localDay(0)) },
      { title: 'Pay rent', deadline: at(localDay(0)), completedAt: now().toISOString() },
      // Done on an earlier day: that day's, not today's.
      {
        title: 'Call Bob',
        deadline: at(localDay(-1)),
        completedAt: new Date(now().getTime() - day).toISOString(),
      },
      { title: 'Learn piano', someday: true, completedAt: now().toISOString() },
    ]);
    s.open('/today');
  });
  const chip = a.getByTestId('done-filter-chip');
  const titles = tasks(a).getByTestId('task-title');
  const section = a.getByTestId('completed-section');

  // Off: only the open one; the chip counts today's completed one.
  await expect(titles).toHaveText(['Water plants']);
  await expect(chip).toHaveText(/Completed\s*1/);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');

  // In their places, among the open ones.
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'inline');
  await expect(titles).toHaveText(['Water plants', 'Pay rent']);
  await expect(section).toHaveCount(0);

  // In a Completed section at the end.
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await expect(section.getByTestId('task-title')).toHaveText(['Pay rent']);

  // Off again: gone.
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(titles).toHaveText(['Water plants']);

  // Someday has its own, off until chosen there; Today's choice stays Today's.
  await chip.click();
  await expect(titles).toHaveText(['Water plants', 'Pay rent']);
  await openHidden(a, 'someday');
  await expect(chip).toHaveText(/Completed\s*1/);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(titles).toHaveCount(0);
  await chip.click();
  await expect(titles).toHaveText(['Learn piano']);

  // Kept on this device.
  await a.reload();
  await expect(titles).toHaveText(['Learn piano']);
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(chip).toHaveAttribute('data-mode', 'inline');
  await expect(titles).toHaveText(['Water plants', 'Pay rent']);
  await ctx.close();
});

// Anytime's Completed section was always there, folded; now it follows the chip as in a list.
// @feature:views.anytime @feature:views.completed-toggle
test('Anytime: its completed tasks show as the chip says, not before', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-anytime-completed-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      'Water plants',
      { title: 'Pay rent', completedAt: now().toISOString() },
    ]);
  });
  await openHidden(a, 'anytime');
  const chip = a.getByTestId('done-filter-chip');
  const section = a.getByTestId('completed-section');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Water plants']);
  await expect(chip).toHaveText(/Completed\s*1/);
  await expect(section).toHaveCount(0);
  await chip.click();
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await expect(section.getByTestId('task-title')).toHaveText(['Pay rent']);
  await ctx.close();
});

// @feature:views.completed-toggle @feature:tasks.drag-reorder
test('a row dragged in a list that shows completed tasks in place: the rows make room, and it stays where it’s let go (wfgdxuBA)', async ({
  page: a,
}) => {
  await setUp(a, `e2e-completed-drag-${Date.now()}`, async (s) => {
    const done = { completedAt: now().toISOString() };
    const list = await s.list('Moving');
    await s.tasks(list, [
      'Books',
      { title: 'Boxes', ...done },
      'Power',
      { title: 'Bank', ...done },
      'Oven',
      'Keys',
    ]);
    s.open(list);
  });
  const titles = tasks(a).getByTestId('task-title');
  await a.getByTestId('done-filter-chip').click();
  await expect(titles).toHaveText(['Books', 'Boxes', 'Power', 'Bank', 'Oven', 'Keys']);
  await settled(a);

  const row = (title: string) => tasks(a).filter({ hasText: title });
  const middle = async (title: string) => {
    const box = (await row(title).boundingBox())!;
    return { x: box.x + 60, y: box.y + box.height / 2 };
  };
  const drag = async (title: string, onto: string) => {
    const from = await middle(title);
    const to = await middle(onto);
    await a.mouse.move(from.x, from.y);
    await a.mouse.down();
    await a.mouse.move(from.x, from.y + Math.sign(to.y - from.y) * 10, { steps: 3 });
    await expect(row(title).and(a.locator('[data-dragging]'))).toHaveCount(1);
    await a.mouse.move(to.x, to.y, { steps: 10 });
  };

  // Down past Power: held there, the rows have made room; the completed ones keep their places.
  await drag('Books', 'Oven');
  const down = ['Boxes', 'Power', 'Bank', 'Oven', 'Books', 'Keys'];
  await expect(titles).toHaveText(down);
  await a.mouse.up();
  await saved(a);
  await settled(a);
  await expect(titles).toHaveText(down);

  // Up to the top.
  await drag('Keys', 'Boxes');
  const top = await middle('Boxes');
  await a.mouse.move(top.x, top.y - 5);
  const up = ['Keys', 'Boxes', 'Power', 'Bank', 'Oven', 'Books'];
  await expect(titles).toHaveText(up);
  await a.mouse.up();
  await saved(a);
  await settled(a);
  await expect(titles).toHaveText(up);

  // Called off with Escape: every row is back where it was.
  await drag('Keys', 'Oven');
  await expect(titles).not.toHaveText(up);
  await a.keyboard.press('Escape');
  await a.mouse.up();
  await settled(a);
  await expect(titles).toHaveText(up);
  await reload(a);
  await expect(titles).toHaveText(up);
});
