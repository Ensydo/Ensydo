import { expect } from '@playwright/test';
import { test, addTask, setLayout, setUp, tasks, headerAdd, viewOptions } from './helpers';

// @feature:board.open-card @feature:tasks.open-details
test('details card: floats over the board, keeps the open card in sight, resizes at its edge', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-detail-card-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  for (const name of ['Backlog', 'Todo', 'Doing', 'Review']) {
    await headerAdd(a, 'section');
    await a.getByLabel('Section name').fill(name);
    await a.getByLabel('Section name').press('Enter');
  }
  await setLayout(a, 'Board');
  for (const name of ['Backlog', 'Todo', 'Doing', 'Review']) {
    await a.getByRole('button', { name: `Add a task to ${name}` }).click();
    await a.getByTestId('new-task-card').getByLabel('Title').fill(`In ${name}`);
    await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
    await a.keyboard.press('Escape');
    // Gone (it folds away into its card first).
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  }
  await viewOptions(a);
  await a.getByRole('radio', { name: 'Side panel' }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByRole('menu')).toHaveCount(0);

  // Opened, the card floats over the board's right side; the opened card's column slides out
  // from under it.
  await tasks(a).filter({ hasText: 'In Review' }).getByTestId('task-title').click();
  const panel = a.getByTestId('detail-panel');
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('In Review');
  // (Once it has slid in. Its edge at the pane's, by the window's: the redesign's panel apart,
  // 10 px in, like the list's sheet.)
  const pane = (await a.locator('[data-slot=sidebar-inset]').boundingBox())!;
  await expect
    .poll(async () => {
      const b = (await panel.boundingBox())!;
      return b.x + b.width;
    })
    .toBeLessThanOrEqual(pane.x + pane.width);
  const card = (await panel.boundingBox())!;
  const review = a.getByTestId('column').filter({ hasText: 'In Review' });
  await expect
    .poll(async () => {
      const c = (await review.boundingBox())!;
      return c.x + c.width;
    })
    .toBeLessThan(card.x);
  // The columns still run on underneath it: the board spans the whole pane.
  const board = (await a.getByTestId('board').boundingBox())!;
  expect(board.x + board.width).toBeGreaterThanOrEqual(card.x + card.width);
  // The header's buttons stay clear of it.
  const menu = (await a
    .getByRole('main')
    .getByRole('button', { name: 'List menu' })
    .boundingBox())!;
  expect(menu.x + menu.width).toBeLessThan(card.x);

  // The grip on its left edge shows near the pointer and resizes the card (kept on reload).
  const grip = panel.getByTestId('detail-resize');
  const at = (await grip.boundingBox())!;
  await a.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await a.mouse.down();
  await a.mouse.move(at.x - 100, at.y + at.height / 2, { steps: 5 });
  await a.mouse.up();
  const width = async () => (await panel.boundingBox())!.width;
  await expect.poll(width).toBeGreaterThan(card.width + 90);
  await a.reload();
  await tasks(a).filter({ hasText: 'In Doing' }).getByTestId('task-title').click();
  await expect.poll(width).toBeGreaterThan(card.width + 90);
  // Double-click goes back to the usual width; the keyboard moves it too.
  await grip.dblclick();
  await expect.poll(width).toBeLessThan(card.width + 2);
  await grip.focus();
  await a.keyboard.press('ArrowLeft');
  await expect.poll(width).toBeGreaterThan(card.width + 10);
  await a.keyboard.press('Home');
  // (Its narrowest)
  await expect.poll(width).toBeLessThanOrEqual(card.width + 1);

  // In a list it floats beside the list, which ends before it.
  await setLayout(a, 'List');
  await viewOptions(a);
  await a.getByRole('radio', { name: 'Side panel' }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByRole('menu')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'In Doing' }).getByTestId('task-title').click();
  const beside = (await panel.boundingBox())!;
  const row = (await tasks(a).filter({ hasText: 'In Doing' }).boundingBox())!;
  expect(row.x + row.width).toBeLessThan(beside.x);
  if (process.env.SHOTS) {
    await a.screenshot({ path: `${process.env.SHOTS}/list.png` });
    await setLayout(a, 'Board');
    await tasks(a).filter({ hasText: 'In Doing' }).getByTestId('task-title').click();
    await a.getByTestId('detail-resize').hover();
    await a.screenshot({ path: `${process.env.SHOTS}/board.png` });
    await a.emulateMedia({ colorScheme: 'dark' });
    await a.screenshot({ path: `${process.env.SHOTS}/board-dark.png` });
  }

  // Enter in the title of a task being edited saves it and closes the details.
  await tasks(a).filter({ hasText: 'In Todo' }).getByTestId('task-title').click();
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('In Todo');
  await panel.getByLabel('Title', { exact: true }).fill('In Todo, renamed');
  await panel.getByLabel('Title', { exact: true }).press('Enter');
  await expect(panel.getByLabel('Title', { exact: true })).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'In Todo, renamed' })).toHaveCount(1);
  await ctx.close();
});

test(
  'side panel: a wrapped title sits on tight lines, its first line on the checkbox',
  { tag: '@visual' },
  async ({ browser }) => {
    // Y2XIVXLl: 15 px on 24 px lines spread a wrapped title out more than the text under it.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-detail-title-${Date.now()}`);
    const long =
      'Sort the garage shelves by season: give away tools that are now unused, then label the boxes and put winter things on their own shelf';
    await addTask(a, long);
    await viewOptions(a);
    await a
      .getByRole('radiogroup', { name: 'Tasks open' })
      .getByRole('radio', { name: 'Side panel' })
      .click();
    await a.keyboard.press('Escape');
    await tasks(a).first().getByTestId('task-title').click();
    const panel = a.getByTestId('detail-panel');
    const title = panel.getByLabel('Title', { exact: true });
    await expect(title).toHaveValue(long);
    const check = (await panel.getByRole('checkbox', { name: 'Mark as done' }).boundingBox())!;
    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      const m = await title.evaluate((el) => {
        const s = getComputedStyle(el);
        const lh = parseFloat(s.lineHeight);
        const t = el.getBoundingClientRect();
        const top = t.top + parseFloat(s.paddingTop);
        return {
          lh,
          size: parseFloat(s.fontSize),
          lines: Math.round((t.bottom - parseFloat(s.paddingBottom) - top) / lh),
          firstMid: top + lh / 2,
        };
      });
      expect(m.lines).toBeGreaterThan(1);
      // The first line's middle is the checkbox's, as before (and as in a row).
      expect(Math.abs(m.firstMid - (check.y + check.height / 2))).toBeLessThanOrEqual(1);
    }
    if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/panel-title.png` });
    await ctx.close();
  },
);
