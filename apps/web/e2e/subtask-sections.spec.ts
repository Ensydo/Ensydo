import { expect, type Page } from '@playwright/test';
import {
  formatHlc,
  parseHlc,
  setFields,
  SUBTASK_SECTIONS_SINCE,
  type SyncEngine,
} from '@ensydo/kernel';
import { test, setUp, tasks, settled, saved, reload, toast, touchAgain } from './helpers';
import type { SeededList } from './seed';

// A subtask in another section than its parent (3sjHeZGe, option D): a row (a card) of its own
// there, "↰ <parent>" first on its details line; under the parent only the ones in its section,
// and a line saying where the others are ("1 in Doing"); the parent counts them all. Moving the
// parent takes the ones with it along. Move to section and a drag into another section keep the
// link alike. Before, a subtask always showed under its parent, whatever its own section said.

/**
 * Projects: Todo (Kitchen with Cabinets and Worktop; `keys`: Handles under Worktop), Doing
 * (Idea), Review; opened.
 */
async function seedList(
  a: Page,
  name: string,
  layout: 'list' | 'board' = 'list',
  { keys = false } = {},
) {
  let list!: SeededList;
  let engine!: SyncEngine;
  await setUp(
    a,
    `e2e-subsec-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    async (s) => {
      engine = s.engine;
      list = await s.list('Projects', {
        layout,
        sections: ['Todo', 'Doing', 'Review'],
        tasks: [
          { title: 'Kitchen', section: 'Todo' },
          { title: 'Idea', section: 'Doing' },
          // (A card to drop onto: an empty column's middle takes no drop)
          ...(layout === 'board' ? [{ title: 'Notes', section: 'Review' }] : []),
        ],
      });
      const parent = list.tasks['Kitchen'];
      await s.tasks(list, [
        { title: 'Cabinets', parent, section: 'Todo' },
        { title: 'Worktop', parent, section: 'Todo' },
      ]);
      if (keys)
        await s.tasks(list, [{ title: 'Handles', parent: list.tasks['Worktop'], section: 'Todo' }]);
      s.open(list);
    },
  );
  return { list, engine };
}

/** A section's part of the list (or its column on a board) */
const part = (a: Page, list: SeededList, section: string) =>
  a.locator(`main [data-add-group][data-section-id="${list.sections[section]}"]`);
const column = (a: Page, list: SeededList, section: string) =>
  a.locator(`main [data-testid=column][data-column-section="${list.sections[section]}"]`);
const titles = (where: ReturnType<Page['locator']>) => where.getByTestId('task-title');
const row = (a: Page, title: string) => tasks(a).filter({ hasText: title }).first();

/** Right-click → Move to section → `section` */
async function moveToSection(a: Page, title: string, section: string) {
  await row(a, title).getByTestId('task-title').click({ button: 'right' });
  // (Under More since xwLID0Cr)
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: section, exact: true }).click();
}

/** Presses on a row's title with the mouse, moves to `to` in steps, lets go. */
async function mouseDrag(a: Page, title: string, to: { x?: number; y: number }) {
  await expect(a.getByRole('menu')).toHaveCount(0);
  await settled(a);
  const from = (await row(a, title).getByTestId('task-title').boundingBox())!;
  const x = from.x + 10;
  const y = from.y + from.height / 2;
  await a.mouse.move(x, y);
  await a.mouse.down();
  await a.mouse.move(x, y + 8, { steps: 3 });
  await a.mouse.move(to.x ?? x, to.y, { steps: 12 });
  await settled(a);
  await a.mouse.up();
}

// @feature:tasks.subtasks
test('a subtask moved to another section shows there, its parent named on it, and stays its subtask', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'menu');
  const todo = part(a, list, 'Todo');
  const doing = part(a, list, 'Doing');
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets', 'Worktop']);

  await moveToSection(a, 'Worktop', 'Doing');
  // A row of its own in Doing, its parent first on its details line.
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveText('↰ Kitchen');
  await expect(row(a, 'Idea').getByTestId('task-up')).toHaveCount(0);
  // Under its parent only Cabinets, and where the other one is; the count is still of both.
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(todo.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await expect(row(a, 'Kitchen').getByTestId('subtask-count')).toHaveText('0/2');
  // Said so, with Undo and Make it a task.
  const said = toast(a, 'Moved to Doing');
  await expect(said.getByTestId('feedback-action')).toHaveText('Make it a task');
  await said.getByRole('button', { name: /Undo/ }).click();
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets', 'Worktop']);
  await expect(a.getByTestId('subtasks-away')).toHaveCount(0);

  await moveToSection(a, 'Worktop', 'Doing');
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  // The open parent lists both, the one elsewhere with its section's name.
  await row(a, 'Kitchen').getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  await expect(detail.getByTestId('detail-subtasks').locator('li')).toHaveText([
    'Cabinets',
    /Worktop\s*Doing/,
  ]);
  await expect(detail.getByTestId('detail-subtask-section')).toHaveText(['Doing']);
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // The parent into Review: Cabinets, with it, goes along; Worktop stays in Doing.
  await moveToSection(a, 'Kitchen', 'Review');
  const review = part(a, list, 'Review');
  await expect(titles(review)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(titles(todo)).toHaveCount(0);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(review.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await reload(a);
  await expect(titles(review)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveText('↰ Kitchen');

  // Made a task of its own, it stays where it is, and its parent no longer counts it.
  await row(a, 'Worktop').getByTestId('task-title').click({ button: 'right' });
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Make it a normal task' }).click();
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveCount(0);
  await expect(row(a, 'Kitchen').getByTestId('subtask-count')).toHaveText('0/1');
  await expect(a.getByTestId('subtasks-away')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.subtasks
test('several tasks moved at once take their subtasks along; Undo puts back only those', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'batch');
  const todo = part(a, list, 'Todo');
  const doing = part(a, list, 'Doing');
  await moveToSection(a, 'Worktop', 'Doing');
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  // (Its menu gone: under load it was still fading out, its "Doing" beside the batch menu's.)
  await expect(a.getByRole('menu')).toHaveCount(0);

  // Kitchen picked and moved to Doing from the batch bar: Cabinets goes along, and
  // Worktop, there already, is under it again.
  await row(a, 'Kitchen')
    .getByTestId('task-title')
    .click({ modifiers: ['ControlOrMeta'] });
  await a.getByTestId('batch-bar').getByTestId('batch-move').click();
  await a.getByRole('menuitem', { name: 'Doing', exact: true }).click();
  await expect(titles(todo)).toHaveCount(0);
  await expect(doing.getByTestId('subtasks').getByTestId('task-title')).toHaveText([
    'Cabinets',
    'Worktop',
  ]);
  await expect(a.getByTestId('task-up')).toHaveCount(0);

  // Undo: Kitchen and Cabinets back in Todo; Worktop stays in Doing, where it was.
  await toast(a, '1 task moved to Doing').getByRole('button', { name: /Undo/ }).click();
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveText('↰ Kitchen');
  await reload(a);
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await ctx.close();
});

// @feature:tasks.subtasks
test('a task and its subtask’s subtask moved at once to another list are back in place after Undo', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'undo', 'list', { keys: true });
  const todo = part(a, list, 'Todo');
  const all = ['Kitchen', 'Cabinets', 'Worktop', 'Handles'];
  await expect(titles(todo)).toHaveText(all);
  for (const title of ['Kitchen', 'Handles'])
    await row(a, title)
      .getByTestId('task-title')
      .click({ modifiers: ['ControlOrMeta'] });
  await a.getByTestId('batch-bar').getByTestId('batch-move').click();
  await a.getByRole('menuitem', { name: 'Inbox', exact: true }).click();
  await expect(titles(todo)).toHaveCount(0);

  await toast(a, 'moved to Inbox').getByRole('button', { name: /Undo/ }).click();
  await expect(titles(todo)).toHaveText(all);
  // Handles is Worktop's again: it goes to another section with it.
  await moveToSection(a, 'Worktop', 'Doing');
  await expect(titles(part(a, list, 'Doing'))).toHaveText(['Idea', 'Worktop', 'Handles']);
  await saved(a);
  await reload(a);
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(titles(part(a, list, 'Doing'))).toHaveText(['Idea', 'Worktop', 'Handles']);
  await ctx.close();
});

// @feature:tasks.subtasks
test('a subtask’s subtask made a normal task goes where it shows: below the subtask in another section', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'deep', 'list', { keys: true });
  const doing = part(a, list, 'Doing');
  await moveToSection(a, 'Worktop', 'Doing');
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop', 'Handles']);

  await row(a, 'Handles').getByTestId('task-title').click({ button: 'right' });
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Make it a normal task' }).click();
  // Right below Worktop, in Doing (not below Kitchen in Todo).
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop', 'Handles']);
  await expect(doing.getByTestId('subtasks')).toHaveCount(0);
  await expect(titles(part(a, list, 'Todo'))).toHaveText(['Kitchen', 'Cabinets']);
  await reload(a);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop', 'Handles']);
  await expect(doing.getByTestId('subtasks')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.subtasks
test('a subtask dragged out of its parent into another section stays its subtask there', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'drag');
  const todo = part(a, list, 'Todo');
  const doing = part(a, list, 'Doing');
  const idea = (await row(a, 'Idea').boundingBox())!;
  await mouseDrag(a, 'Worktop', { y: idea.y + idea.height * 0.8 });
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveText('↰ Kitchen');
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(todo.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await expect(toast(a, 'Moved to Doing')).toBeVisible();
  await saved(a);
  await reload(a);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Kitchen').getByTestId('subtask-count')).toHaveText('0/2');

  // Dragged like any row there, onto its parent's section it's under its parent again.
  const parent = (await row(a, 'Kitchen').boundingBox())!;
  await mouseDrag(a, 'Worktop', { y: parent.y + parent.height * 0.8, x: parent.x + 120 });
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets', 'Worktop']);
  await expect(titles(doing)).toHaveText(['Idea']);
  await ctx.close();
});

// @feature:tasks.subtasks
test('board: a subtask card in another column is a card there, its parent card says where', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'board', 'board');
  const todo = column(a, list, 'Todo');
  const doing = column(a, list, 'Doing');
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets', 'Worktop']);
  await moveToSection(a, 'Worktop', 'Doing');
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveText('↰ Kitchen');
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(todo.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await expect(row(a, 'Kitchen').getByTestId('subtask-count')).toHaveText('0/2');

  // The parent card into Review takes Cabinets along, not Worktop. (Dragged between columns as
  // in board.spec.ts; the menu here, so the drop's place is the test's, not the pointer's.)
  const review = column(a, list, 'Review');
  await moveToSection(a, 'Kitchen', 'Review');
  const inReview = async () => (await titles(review).allTextContents()).sort();
  await expect.poll(inReview).toEqual(['Cabinets', 'Kitchen', 'Notes']);
  await expect(review.getByTestId('subtasks').getByTestId('task-title')).toHaveText(['Cabinets']);
  await expect(titles(todo)).toHaveCount(0);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(review.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await saved(a);
  await reload(a);
  await expect.poll(inReview).toEqual(['Cabinets', 'Kitchen', 'Notes']);
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await ctx.close();
});

// @feature:tasks.subtasks
test('phone: a subtask held and dragged into another section stays its subtask', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  const { list } = await seedList(a, 'phone');
  await touchAgain(a);
  const todo = part(a, list, 'Todo');
  const doing = part(a, list, 'Doing');
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets', 'Worktop']);
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: string, points: { x: number; y: number }[] = []) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });

  await settled(a);
  const box = (await row(a, 'Worktop').getByTestId('task-title').boundingBox())!;
  const from = { x: box.x + 20, y: box.y + box.height / 2 };
  const idea = (await row(a, 'Idea').boundingBox())!;
  const to = { x: from.x, y: idea.y + idea.height * 0.8 };
  await touch('touchStart', [from]);
  await a.waitForTimeout(450);
  for (let i = 1; i <= 16; i++) {
    await touch('touchMove', [{ x: from.x, y: from.y + ((to.y - from.y) * i) / 16 }]);
    await a.waitForTimeout(16);
  }
  await settled(a);
  await touch('touchEnd');
  await expect(titles(doing)).toHaveText(['Idea', 'Worktop']);
  await expect(row(a, 'Worktop').getByTestId('task-up')).toHaveText('↰ Kitchen');
  await expect(todo.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await expect(row(a, 'Kitchen').getByTestId('subtask-count')).toHaveText('0/2');

  await ctx.close();
});

// @feature:tasks.subtasks
test('phone board: a subtask in another column is a card there with its parent named', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  let list!: SeededList;
  await setUp(
    a,
    `e2e-subsec-phoneboard-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    async (s) => {
      list = await s.list('Projects', {
        layout: 'board',
        sections: ['Todo', 'Doing'],
        tasks: [{ title: 'Kitchen', section: 'Todo' }],
      });
      const parent = list.tasks['Kitchen'];
      await s.tasks(list, [
        { title: 'Cabinets', parent, section: 'Todo' },
        { title: 'Worktop', parent, section: 'Doing' },
      ]);
      s.open(list);
    },
  );
  const todo = column(a, list, 'Todo');
  await expect(titles(todo)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(todo.getByTestId('subtasks-away')).toHaveText('1 in Doing');
  await expect(row(a, 'Kitchen').getByTestId('subtask-count')).toHaveText('0/2');
  const doing = column(a, list, 'Doing');
  await expect(titles(doing)).toHaveText(['Worktop']);
  await expect(doing.getByTestId('task-up')).toHaveText('↰ Kitchen');
  await ctx.close();
});

test('an open subtask an old build left in another section than its parent joins it, once', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  let list!: SeededList;
  let engine!: SyncEngine;
  await setUp(
    a,
    `e2e-subsec-old-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    async (s) => {
      engine = s.engine;
      list = await s.list('Projects', {
        sections: ['Todo', 'Doing'],
        tasks: [{ title: 'Kitchen', section: 'Doing' }],
      });
      const parent = list.tasks['Kitchen'];
      await s.tasks(list, [{ title: 'Cabinets', parent, section: 'Doing' }]);
      // Put into Todo by a build from before, which showed it under its parent all the same.
      const id = list.tasks['Cabinets']!;
      const r = (await engine.storage.get(id))!;
      const device = parseHlc(engine.now()).device;
      const before = formatHlc({ wall: SUBTASK_SECTIONS_SINCE - 86_400_000, counter: 0, device });
      await engine.write({ spaceId: r.spaceId, id, keyId: r.keyId }, (cur) => {
        if (cur?.type !== 'item') throw new Error('No item');
        return setFields(cur, { section: list.sections['Todo']! }, () => before);
      });
      s.open(list);
    },
  );
  // With its parent in Doing, not on its own in Todo.
  const doing = part(a, list, 'Doing');
  await expect(titles(doing)).toHaveText(['Kitchen', 'Cabinets']);
  await expect(a.getByTestId('task-up')).toHaveCount(0);
  // Written so: another device reads it in Doing.
  await saved(a);
  await expect
    .poll(
      async () => {
        await engine.sync();
        const p = (await engine.storage.get(list.tasks['Cabinets']!))?.payload;
        return p?.type === 'item' ? p.fields.section : null;
      },
      { timeout: 15_000 },
    )
    .toBe(list.sections['Doing']);
  await ctx.close();
});
