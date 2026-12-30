import { expect, type Browser, type Page } from '@playwright/test';
import { createArea, linkCode, setPlacement, updateList } from '@ensydo/kernel';
import { setUp, test } from './helpers';
import type { Seeder } from './seed';

// + dragged into a board on a phone: into the column shown (an empty one too), and held at the
// screen's side it turns the board by one column.

async function phone(browser: Browser, name: string, seed: (s: Seeder) => Promise<void>) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-add-drop-board-${name}-${Date.now()}`, seed);
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  let at = { x: 0, y: 0 };
  /** The finger to (x, y), step by step */
  const move = async (x: number, y: number) => {
    const from = at;
    for (let i = 1; i <= 10; i++)
      await touch('touchMove', from.x + ((x - from.x) * i) / 10, from.y + ((y - from.y) * i) / 10);
    at = { x, y };
  };
  const press = async () => {
    const fab = (await a.getByTestId('fab-add').boundingBox())!;
    at = { x: fab.x + fab.width / 2, y: fab.y + fab.height / 2 };
    await touch('touchStart', at.x, at.y);
  };
  const letGo = () => touch('touchEnd');
  /** The task written in the new task's card or sheet, whichever opened */
  const write = async (text: string) => {
    const field = a
      .locator('[data-testid=new-task-sheet], [data-testid=new-task-card]')
      .getByLabel('Title');
    await field.fill(text);
    await field.press('Enter');
    await expect(a.locator('main').getByTestId('task-title').getByText(text)).toBeVisible();
  };
  return { ctx, a, move, press, letGo, write };
}

/** The column in the middle of the screen, and the one the outline is in */
const middle = (a: Page) =>
  a.evaluate(() => {
    const over = (x: number) =>
      [...document.querySelectorAll<HTMLElement>('main [data-board-column]')].findIndex((c) => {
        const r = c.getBoundingClientRect();
        return r.left <= x && r.right >= x;
      });
    const line = document.querySelector('[data-testid=add-drop-line]')?.getBoundingClientRect();
    return { shown: over(innerWidth / 2), line: line ? over(line.left + line.width / 2) : null };
  });

// @feature:tasks.add-drag-plus
test("+ held at the screen's side turns the board by one column, and goes into an empty one", async ({
  browser,
}) => {
  const { ctx, a, move, press, letGo, write } = await phone(browser, 'turn', async (s) => {
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Todo', 'Doing', 'Done'],
        tasks: [
          { title: 'Idea', section: 'Todo' },
          { title: 'Ship it', section: 'Done' },
        ],
      }),
    );
  });
  const column = (name: string) =>
    a
      .getByTestId('column')
      .filter({ has: a.locator('[data-section-heading]', { hasText: name }) })
      .getByTestId('task-title');
  const start = (await middle(a)).shown;
  await expect(column('Doing')).toHaveCount(0);
  await press();
  await move(195, 330);
  expect(await middle(a)).toEqual({ shown: start, line: start });
  // At the side: for the column shown until the board turns, by one.
  await move(384, 330);
  await expect
    .poll(() => middle(a), { intervals: [50] })
    .toEqual({ shown: start + 1, line: start + 1 });
  // Back inside, it stays there: let go in that column, which has no card.
  await move(200, 330);
  await a.waitForTimeout(1200);
  expect(await middle(a)).toEqual({ shown: start + 1, line: start + 1 });
  // Held on: up to the last column with tasks, not to Add section's after it.
  await move(384, 330);
  await expect
    .poll(() => middle(a), { intervals: [50] })
    .toEqual({ shown: start + 2, line: start + 2 });
  await a.waitForTimeout(1500);
  expect(await middle(a)).toEqual({ shown: start + 2, line: start + 2 });
  await move(6, 330);
  await expect
    .poll(() => middle(a), { intervals: [50] })
    .toEqual({ shown: start + 1, line: start + 1 });
  await move(200, 330);
  await letGo();
  await write('Second');
  await expect(column('Doing')).toHaveText(['Second']);
  await expect(column('Todo')).toHaveText(['Idea']);
  await expect(column('Done')).toHaveText(['Ship it']);
  await ctx.close();
});

test('+ goes into the only column of an empty list', async ({ browser }) => {
  const { ctx, a, move, press, letGo, write } = await phone(browser, 'empty', async (s) => {
    s.open(await s.list('Project', { layout: 'board' }));
  });
  await press();
  await move(195, 330);
  await expect.poll(() => middle(a)).toEqual({ shown: 0, line: 0 });
  await letGo();
  await write('First');
  await expect(a.getByTestId('column').getByTestId('task-title')).toHaveText(['First']);
  await ctx.close();
});

test("+ goes into an area's board: an empty list, and a list's empty section", async ({
  browser,
}) => {
  const { ctx, a, move, press, letGo, write } = await phone(browser, 'area', async (s) => {
    const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
    await updateList(s.engine, work, { layout: 'board' });
    const ops = await s.list('Ops');
    const site = await s.list('Website', {
      sections: ['Doing', 'Later'],
      tasks: [{ title: 'Moodboard', section: 'Doing' }],
    });
    for (const list of [ops, site]) await setPlacement(s.engine, list.id, work);
    s.open(`/l/${linkCode(work)}`);
  });
  const column = (name: string) =>
    a.getByTestId('area-column').filter({ has: a.getByTestId('area-column-open').getByText(name) });
  const show = async (name: string) => {
    await column(name).evaluate((c) => c.scrollIntoView({ inline: 'center', block: 'nearest' }));
    await expect
      .poll(async () => {
        const b = (await column(name).boundingBox())!;
        return b.x >= 0 && b.x + b.width <= 390;
      })
      .toBe(true);
  };
  await show('Ops');
  await press();
  await move(195, 330);
  await expect
    .poll(async () => {
      const m = await middle(a);
      return m.line === m.shown;
    })
    .toBe(true);
  await letGo();
  await write('Renew certificate');
  await expect(column('Ops').getByTestId('task-title')).toHaveText(['Renew certificate']);
  await expect(column('Website').getByTestId('task-title')).toHaveText(['Moodboard']);

  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await show('Website');
  const later = column('Website').getByTestId('area-column-section').nth(1);
  await expect(later).toContainText('Later');
  await press();
  await move(195, (await later.boundingBox())!.y + 30);
  await expect(a.getByTestId('add-drop-line')).toBeVisible();
  await letGo();
  await write('Imprint');
  await expect(later.getByTestId('task-title')).toHaveText(['Imprint']);
  await ctx.close();
});
