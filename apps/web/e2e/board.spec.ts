import { expect, type Browser, type Locator } from '@playwright/test';
import { PHONE_MAX_SHARE } from '../src/lib/float-card';
import {
  test,
  clippedEdges,
  frames,
  phoneView,
  setLayout,
  setUp,
  tasks,
  addTask,
  inNewList,
  landed,
  syncNow,
  withMotion,
  headerAdd,
  headerMore,
  viewOptions,
  watchReveal,
  viewChoice,
  NOT_WARM,
  signedInOnly,
  saved,
  unlock,
} from './helpers';

/**
 * On a phone a board's card spans the screen as in a list, not its column,
 * and stays inside it.
 */
async function acrossBoard(card: Locator) {
  await expect
    .poll(async () => {
      const box = (await card.boundingBox())!;
      const width = await card.evaluate(() => innerWidth);
      return box.x >= 0 && box.x + box.width <= width && box.width > 0.9 * width;
    })
    .toBe(true);
}

/** `read` again until it gives the same twice in a row, 100 ms apart (what it measures at rest) */
async function still(read: () => Promise<number>) {
  let last = NaN;
  await expect
    .poll(
      async () => {
        const now = await read();
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [100] },
    )
    .toBe(true);
  return last;
}

/** Where a title's text starts on the screen (a row's, or the text in a card's field), in px */
async function titleAt(title: Locator) {
  return title.evaluate((el) => {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)
      return el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft);
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left;
  });
}

/**
 * A card open in its column sits over its column's rows, reaching a little past them on each side
 * (desktops: FloatTaskCard's BOARD_PAST, the 2c card, XojOEfcW), on a phone as wide as the screen
 * lets it.
 */
async function inColumn(card: Locator, column: Locator) {
  const row = column.getByTestId('task').first();
  await expect
    .poll(async () => {
      const box = (await card.boundingBox())!;
      const r = (await row.boundingBox())!;
      const past = [r.x - box.x, box.x + box.width - r.x - r.width];
      return past.every((n) => n >= 0 && n < 48);
    })
    .toBe(true);
}

// @feature:board.columns @feature:board.cards @feature:board.completed-column @feature:board.add-card
test('board: columns per section, add in a column, drag between columns, completed column', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-${Date.now()}`, async (s) => {
    const list = await s.list('Project', { layout: 'board', sections: ['Doing'], tasks: ['Idea'] });
    s.open(list);
  });
  const columns = a.getByTestId('column');
  await expect(columns).toHaveCount(2);
  // "No section" is a column with a heading too (KeJ6rqp6).
  await expect(columns.nth(0).getByRole('heading')).toHaveText(/^\s*No section/);
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Idea']);
  await expect(columns.nth(1).getByTestId('section-name')).toHaveText('Doing');

  // Adding in a column puts the task there; quick-add words work.
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  // The new-task card opens at the end of the column, with its title focused.
  // (The card floats over the board, its place held in the column: L2LOsbUH.)
  await expect(columns.nth(1).getByTestId('new-task-place')).toHaveCount(1);
  const newCard = a.getByTestId('new-task-card');
  await expect(newCard).toBeVisible();
  await expect(newCard.getByLabel('Title')).toBeFocused();
  await newCard.getByLabel('Title').fill('Write docs #work');
  await newCard.getByLabel('Title').press('Enter');
  await expect(newCard).toHaveCount(0);
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText(['Write docs']);
  await expect(columns.nth(1).getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: work');
  // The column's count: not in its heading, an info line in its ⋯ menu (3KkysFsI).
  await expect(columns.nth(1).getByTestId('section-count')).toHaveCount(0);
  await columns.nth(1).getByRole('button', { name: 'Section menu' }).click();
  await expect(a.getByRole('menu').getByTestId('section-count')).toHaveText('1 task');
  await a.keyboard.press('Escape');
  // Escape throws a card away; a click outside adds what's typed; the header + and N open one in
  // the first column.
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  await newCard.getByLabel('Title').fill('Thrown away');
  await a.keyboard.press('Escape');
  await expect(newCard).toHaveCount(0);
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText(['Write docs']);
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  await newCard.getByLabel('Title').fill('Clicked away');
  await a.getByRole('heading', { name: 'Doing' }).click();
  await expect(newCard).toHaveCount(0);
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText(['Write docs', 'Clicked away']);
  await tasks(a).filter({ hasText: 'Clicked away' }).click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(tasks(a).filter({ hasText: 'Clicked away' })).toHaveCount(0);
  await headerAdd(a, 'task');
  await expect(columns.nth(0).getByTestId('new-task-place')).toHaveCount(1);
  await expect(a.getByRole('menu')).toHaveCount(0);
  await a.keyboard.press('Escape');
  // (It folds away first: new cards always grow in and fold out.)
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await a.keyboard.press('t');
  await expect(columns.nth(0).getByTestId('new-task-place')).toHaveCount(1);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  // N over a card: a new one right below it, in its column, as in a list.
  await columns.nth(1).getByTestId('task-title').filter({ hasText: 'Write docs' }).hover();
  await a.keyboard.press('t');
  await expect(columns.nth(1).getByTestId('new-task-place')).toHaveCount(1);
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Below it');
  await a.keyboard.press('Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText(['Write docs', 'Below it']);
  // N over a column's heading: at the end of that column (ZxXsCbuv).
  await a.getByRole('heading', { name: 'Doing' }).hover();
  await a.keyboard.press('t');
  await expect(columns.nth(1).getByTestId('new-task-place')).toHaveCount(1);
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await a.keyboard.type('At the end');
  await a.keyboard.press('Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText([
    'Write docs',
    'Below it',
    'At the end',
  ]);
  for (const name of ['At the end', 'Below it']) {
    await tasks(a).filter({ hasText: name }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Delete' }).click();
  }
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText(['Write docs']);
  // Cards keep room inside their column's scroller, so a focus outline isn't cut off at its
  // edges.
  const room = await columns.nth(1).evaluate((col) => {
    const scroll = col.querySelector('[data-column-scroll]')!.getBoundingClientRect();
    const card = col.querySelector('[data-testid=task]')!.getBoundingClientRect();
    return { side: card.left - scroll.left, top: card.top - scroll.top };
  });
  expect(room.side).toBeGreaterThanOrEqual(3);
  expect(room.top).toBeGreaterThanOrEqual(3);

  // Drag a card from one column to the other: cards have no handle, they're dragged whole.
  await expect(tasks(a).getByRole('button', { name: 'Drag to reorder' })).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const target = (await tasks(a).filter({ hasText: 'Write docs' }).boundingBox())!;
  await a.mouse.move(target.x + 30, target.y + target.height - 4, { steps: 15 });
  await a.mouse.up();
  // "No section" is empty now, so it goes: only Doing is left.
  await expect(columns).toHaveCount(1);
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Write docs', 'Idea']);

  // No details pane on a board: a card opens its details in a small card next to it.
  await expect(a.getByTestId('card-detail')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').click();
  await expect(a.getByTestId('card-detail').getByLabel('Title')).toHaveValue('Idea');
  // It fades out rather than vanishing. Sampled once it has opened, and long enough that a busy
  // machine's late Escape still shows the fade (frames once it's gone don't count).
  // (An animation cancelled as another takes its place rejects `finished`: the next one is waited for.)
  await a.getByTestId('card-detail').evaluate(async (el) => {
    const moving = () =>
      el
        .getAnimations({ subtree: true })
        .filter((x) => x.timeline instanceof DocumentTimeline && x.playState !== 'finished');
    for (let now = moving(); now.length; now = moving())
      await Promise.all(now.map((x) => x.finished.catch(() => {})));
  });
  // (The card closing: no longer `card-detail`, the open one's.)
  const out = await frames(a, '[data-float-card]', () => a.keyboard.press('Escape'), 900, {
    until: 'gone',
  });
  expect(out.length).toBeGreaterThan(1);
  // Never brighter again on the way out.
  for (let i = 1; i < out.length; i++)
    expect(out[i]!.opacity).toBeLessThanOrEqual(out[i - 1]!.opacity + 0.01);
  // Its last frame faint: judged when that frame came right before the one it was gone on. A busy
  // runner drew no frame for a while and the last one it drew was mid-fade (0.76, k7TdVTWu);
  // a card that vanished unfaded has its last frame at full opacity a frame before it's gone.
  if (out.end - out.at(-1)!.t <= 34) expect(out.at(-1)!.opacity).toBeLessThan(0.6);
  else expect(out.at(-1)!.opacity).toBeLessThan(1);
  await expect(a.getByTestId('card-detail')).toHaveCount(0);
  // A touchpad tap holds the button ~300 ms without moving: still a click, not a drag.
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').click({ delay: 400 });
  await expect(a.getByTestId('card-detail').getByLabel('Title')).toHaveValue('Idea');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('card-detail')).toHaveCount(0);

  // Or, chosen in the view options (per device), in the side panel like in a list.
  await viewOptions(a);
  await a.getByRole('radio', { name: 'Side panel' }).click();
  await a.keyboard.press('Escape');
  // The panel shows only while a card is open.
  await expect(a.getByText('Select a task to see details.')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').click();
  await expect(a.getByTestId('card-detail')).toHaveCount(0);
  await expect(a.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    'Idea',
  );
  // The side panel closes with Escape too, and with its close button.
  // (The view options popover has finished closing: Escape isn't Escape for a popover on its way out.)
  await expect(a.locator('[data-bits-floating-content-wrapper]')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').click();
  await expect(a.getByTestId('task-detail')).toBeVisible();
  await a.getByTestId('task-detail').getByTestId('detail-close').click();
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  await expect(a.getByText('Select a task to see details.')).toHaveCount(0);
  await viewOptions(a);
  await a.getByRole('radio', { name: 'Floating card' }).click();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  // The menu blocks pointer events on the page until it has closed.
  await expect(a.getByRole('menu')).toHaveCount(0);

  // Completed tasks get a column at the end, which folds.
  const done = a.getByTestId('completed-column');
  await expect(done).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Write docs' }).getByRole('checkbox').click();
  await expect(done.getByTestId('task')).toHaveCount(0); // folded at first
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Idea']);
  // It shares the last column with + Add section, under it (Z1jttm3e).
  const [d, add] = await Promise.all([
    done.boundingBox(),
    a.getByRole('button', { name: 'Add section' }).boundingBox(),
  ]);
  expect(Math.abs(add!.x - d!.x)).toBeLessThan(1);
  expect(add!.y + add!.height).toBeLessThanOrEqual(d!.y);
  await done.getByRole('button', { name: 'Completed' }).click();
  await expect(done.getByTestId('task-title')).toHaveText(['Write docs']);
  await done.getByRole('button', { name: 'Completed' }).click();
  await expect(done.getByTestId('task')).toHaveCount(0);
  // The filter bar's Completed chip unfolds it too, and Reset folds it again.
  const chip = a.getByTestId('done-filter-chip');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(done.getByTestId('task-title')).toHaveText(['Write docs']);
  await a.getByTestId('filter-reset').click();
  await expect(done.getByTestId('task')).toHaveCount(0);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await done.getByRole('button', { name: 'Completed' }).click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await done.getByRole('checkbox').click();
  await expect(done).toHaveCount(0);
  await expect(columns.nth(0).getByTestId('task')).toHaveCount(2);
  // (Its row comes back before the reopening is stored: a click on its box meanwhile reopens it.)
  await expect(
    tasks(a).filter({ hasText: 'Write docs' }).getByRole('checkbox', { checked: false }),
  ).toHaveCount(1);
  // Dragged from Completed into a column, a card is open again.
  await tasks(a).filter({ hasText: 'Write docs' }).getByRole('checkbox').click();
  await expect(done.getByTestId('task-title')).toHaveText(['Write docs']);
  await done.getByTestId('task-title').hover();
  await a.mouse.down();
  const onto = (await tasks(a).filter({ hasText: 'Idea' }).boundingBox())!;
  // Under Idea: the card starts lower (Completed sits under + Add section), so it moves up.
  await a.mouse.move(onto.x + 30, onto.y + onto.height + 12, { steps: 15 });
  await a.mouse.up();
  await expect(done).toHaveCount(0);
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Idea', 'Write docs']);
  await expect(columns.nth(0).getByRole('checkbox', { checked: true })).toHaveCount(0);
  // The same with Move to section: done, then moved, it's open again.
  await expect(tasks(a).filter({ hasText: 'Write docs' })).toHaveCount(1);
  await tasks(a).filter({ hasText: 'Write docs' }).getByRole('checkbox').click();
  await expect(done.getByTestId('task-title')).toHaveText(['Write docs']);
  await done.getByTestId('task').click({ button: 'right' });
  // (Under More since xwLID0Cr)
  await a.getByTestId('more-expand').click();
  await a.getByRole('menuitem', { name: 'Move to section' }).click();
  await a.getByRole('menuitem', { name: 'Doing' }).click();
  await expect(done).toHaveCount(0);
  await expect(columns.nth(0).getByTestId('task')).toHaveCount(2);

  // The empty space below a column takes cards too, at the column's end.
  await headerAdd(a, 'section');
  await a.getByLabel('Section name').fill('Done');
  await a.getByLabel('Section name').press('Enter');
  await expect(columns).toHaveCount(2);
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const below = (await a.getByTestId('column-below').nth(1).boundingBox())!;
  await a.mouse.move(below.x + 40, below.y + below.height / 2, { steps: 15 });
  await a.mouse.up();
  await expect(columns.nth(1).getByTestId('task-title')).toHaveText(['Idea']);

  // Columns are dragged by their header to reorder the sections.
  await landed(a);
  await columns.nth(1).getByTestId('section-name').hover();
  await a.mouse.down();
  const first = (await columns.nth(0).boundingBox())!;
  await a.mouse.move(first.x + 20, first.y + 20, { steps: 15 });
  await a.mouse.up();
  await expect(a.getByTestId('section-name')).toHaveText(['Done', 'Doing']);
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Idea']);

  // The wheel scrolls the board sideways (eased), also on a column with nothing to scroll; not
  // on a column that scrolls itself.
  await a.setViewportSize({ width: 800, height: 700 });
  const boardEl = a.getByTestId('board');
  const scrollLeft = () => boardEl.evaluate((el) => el.scrollLeft);
  const col = (await a.getByTestId('column-below').first().boundingBox())!;
  await a.mouse.move(col.x + 20, col.y + col.height / 2);
  await a.mouse.wheel(0, 200);
  await expect.poll(scrollLeft).toBeGreaterThan(150);
  await boardEl.evaluate((el) => (el.scrollLeft = 0));
  await columns.first().getByTestId('task').first().hover();
  await a.mouse.wheel(0, 200);
  await expect.poll(scrollLeft).toBeGreaterThan(150);
  await boardEl.evaluate((el) => (el.scrollLeft = 0));
  // A trackpad's small steps move it at once, not eased behind the fingers (HnBxEVnm).
  const pad = await columns
    .first()
    .getByTestId('task')
    .first()
    .evaluate((el) => {
      const board = el.closest<HTMLElement>('[data-testid=board]')!;
      for (const deltaY of [6, 8, 10])
        el.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
      return board.scrollLeft;
    });
  expect(pad).toBeGreaterThanOrEqual(23);
  await boardEl.evaluate((el) => (el.scrollLeft = 0));
  await columns
    .first()
    .locator('[data-column-scroll]')
    .evaluate((el) => (el.style.height = '20px'));
  await columns.first().getByTestId('task').first().hover();
  // (Hovering the clipped card may scroll the board a little to bring it into view.)
  const hovered = await scrollLeft();
  await a.mouse.wheel(0, 200);
  await a.waitForTimeout(300);
  expect(await scrollLeft()).toBe(hovered);
  expect(
    await columns
      .first()
      .locator('[data-column-scroll]')
      .evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(0);
  await a.setViewportSize({ width: 1280, height: 720 });

  // The layout is the list's, so it's still a board after a reload; back to the list.
  await a.reload();
  await expect(columns).toHaveCount(2);
  await setLayout(a, 'List');
  await expect(a.getByTestId('board')).toHaveCount(0);
  await expect(a.getByTestId('section-name')).toHaveText(['Done', 'Doing']);

  await ctx.close();
});

// @feature:board.cards @feature:tasks.subtask-fold
test('board: a card shows its subtasks nested, folds them, and takes them along between columns', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-sub-${Date.now()}`, async (s) => {
    const list = await s.list('Project', {
      layout: 'board',
      sections: ['Doing'],
      tasks: ['Clean up'],
    });
    const parent = list.tasks['Clean up'];
    await s.tasks(list, [
      { title: 'Kitchen', parent },
      { title: 'Garage', parent },
    ]);
    s.open(list);
  });
  const columns = a.getByTestId('column');
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Idea');
  // Idea is revealed once written (the board glides to it): a click before that missed its
  // checkbox as the board moved (release 0.615.0: Kitchen not checked off; VKap1GZ5).
  const revealed = await watchReveal(a, 'Idea');
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  const nested = a.getByTestId('subtasks').getByTestId('task-title');
  await expect(columns).toHaveCount(2);
  // Under their parent, in its column, with the count.
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText([
    'Clean up',
    'Kitchen',
    'Garage',
  ]);
  await expect(nested).toHaveText(['Kitchen', 'Garage']);
  await expect(a.getByTestId('subtask-count')).toHaveText('0/2');
  await revealed();
  // Checking one off works as in the list.
  await tasks(a).filter({ hasText: 'Kitchen' }).getByRole('checkbox').click();
  await expect(a.getByTestId('subtask-count')).toHaveText('1/2');
  // The fold hides them.
  await a.getByTestId('subtask-count').click();
  await expect(nested).toHaveCount(0);
  await a.getByTestId('subtask-count').click();
  // (Kitchen is done: hidden while Completed is folded, w09tM9XK.)
  await expect(nested).toHaveText(['Garage']);

  // Dragging the parent to another column takes them along.
  await tasks(a).filter({ hasText: 'Clean up' }).first().getByTestId('task-title').hover();
  await a.mouse.down();
  const to = (await tasks(a).filter({ hasText: 'Idea' }).boundingBox())!;
  await a.mouse.move(to.x + 30, to.y + to.height - 4, { steps: 15 });
  await a.mouse.up();
  // "No section" is empty now, so it goes: only Doing is left, with the parent, its subtasks and Idea.
  await expect(columns).toHaveCount(1);
  await expect(columns.nth(0).getByTestId('task-title')).toHaveText(['Idea', 'Clean up', 'Garage']);

  await ctx.close();
});

// @feature:board.open-card
test("board with the side panel: a card's title is edited in the card, moved to another column it stays open, dragged there it lands with no error screen, a task added beside it keeps it", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const errors: string[] = [];
  a.on('pageerror', (e) => errors.push(e.message));
  a.on('console', (m) => {
    if (m.type() === 'error' && /TypeError/.test(m.text())) errors.push(m.text());
  });
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"panel"'));
  await setUp(a, `e2e-board-panel-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Projects', {
        layout: 'board',
        sections: ['Todo', 'Doing'],
        tasks: ['Write report', { title: 'Fix it', section: 'Todo' }],
      }),
    ),
  );
  const columns = a.getByTestId('column');
  const detail = a.getByTestId('task-detail');

  // Clicked, the card opens in the panel with the caret in the card's own title (RHudcbpZ);
  // typing with pauses (it saves meanwhile) keeps the caret where it was.
  const title = columns.nth(0).getByTestId('task-title');
  await title.click({ position: { x: 1, y: 8 } });
  await expect(detail.getByLabel('Title')).toHaveValue('Write report');
  await expect(title).toBeFocused();
  await a.keyboard.type('a');
  await a.waitForTimeout(600);
  await a.keyboard.type('b');
  await a.waitForTimeout(600);
  await a.keyboard.type('c ');
  await expect(detail.getByLabel('Title')).toHaveValue('abc Write report');
  await a.keyboard.press('Tab');

  // Moved to another column of its list, it stays open in the panel (yP1ir6Yy).
  await detail.getByTestId('detail-place').click();
  await a.getByTestId('move-near').filter({ hasText: 'Doing' }).click();
  // (No section, empty now, goes.)
  await expect(columns).toHaveCount(2);
  const doing = columns.filter({ hasText: 'Doing' });
  await expect(doing.getByTestId('task-title')).toHaveText(['abc Write report']);
  await expect(detail).toBeVisible();
  await expect(detail.getByLabel('Title')).toHaveValue('abc Write report');

  // The open card dragged to another column lands there, no error screen. The copy following
  // the pointer held the open card's title field; taken down after the drop, it read the dragged
  // task once dnd-kit had let go of it, and the app went to its "500 Internal Error" screen
  // (TcKGcpAc, a long board).
  await columns
    .nth(0)
    .getByTestId('task-title')
    .click({ position: { x: 1, y: 8 } });
  await expect(detail.getByLabel('Title')).toHaveValue('Fix it');
  const card = (await tasks(a).filter({ hasText: 'Fix it' }).boundingBox())!;
  const to = (await doing.boundingBox())!;
  await a.mouse.move(card.x + card.width - 10, card.y + card.height / 2);
  await a.mouse.down();
  await a.mouse.move(to.x + 40, to.y + to.height - 40, { steps: 15 });
  await a.mouse.up();
  await expect(doing.getByTestId('task-title').filter({ hasText: 'Fix it' })).toHaveCount(1);
  await expect(a.locator('[data-dnd-overlay] [data-testid=task]')).toHaveCount(0);
  await expect(detail.getByLabel('Title')).toHaveValue('Fix it');
  await expect(a.getByText('Internal Error')).toHaveCount(0);
  expect(errors).toEqual([]);

  // A new task is written in its column, beside the panel, which stays.
  const panel = a.getByTestId('detail-panel');
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  const added = a.getByTestId('new-task-card');
  await expect(added).toBeVisible();
  await expect(panel.getByLabel('Title')).toHaveValue('Fix it');
  // (Its column makes room for its edge: nothing cut off.)
  expect(await clippedEdges(a, '[data-testid=board]')).toEqual([]);
  await added.getByLabel('Title').fill('Added beside it');
  await added.getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Added beside it' })).toHaveCount(1);
  await expect(panel.getByLabel('Title')).toHaveValue('Fix it');
  await ctx.close();
});

// @feature:board.columns
test('board: the column header menu opens on a click and does not start a drag', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-menu-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { layout: 'board', sections: ['Doing'], tasks: ['Idea'] })),
  );

  const column = a.getByTestId('column').nth(1);
  await column.getByTestId('section-name').hover();
  const button = column.getByTestId('section').getByRole('button', { name: 'Section menu' });
  await button.hover();
  // Pressing the button must not pick the column up.
  await a.mouse.down();
  // A small slip of the hand is no drag either.
  const box = (await button.boundingBox())!;
  await a.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 1);
  await a.waitForTimeout(300);
  await expect(a.locator('[data-dnd-dragging]')).toHaveCount(0);
  await a.mouse.up();
  await expect(a.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByRole('menuitem', { name: 'Rename' })).toHaveCount(0);

  await ctx.close();
});

test('phone board: the first column starts at the edge, the ones between snap to the middle; a card held at the edge slides to the next, animated', async ({
  browser,
}) => {
  // (With motion: the slide is an animation.)
  const ctx = await browser.newContext(withMotion);
  const a = await ctx.newPage();
  await setUp(a, `e2e-ends-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', { layout: 'board', sections: ['Doing', 'Done'], tasks: ['Idea'] }),
    ),
  );
  await a.setViewportSize({ width: 390, height: 800 });
  const board = a.getByTestId('board');
  const columns = a.getByTestId('column');
  await expect(columns).toHaveCount(3);
  // Where a column (or the Add section button) is on the board: from its left edge, from its
  // right edge and its middle from the board's, in px
  const place = (column: Locator) =>
    column.evaluate((el) => {
      const c = (el.closest('[data-board-column]') ?? el).getBoundingClientRect();
      const b = el.closest('[data-testid=board]')!.getBoundingClientRect();
      return {
        left: Math.round(c.left - b.left),
        right: Math.round(b.right - c.right),
        off: Math.round(c.left + c.width / 2 - (b.left + b.width / 2)),
      };
    });
  // The first: at the start, the screen's width but for a peek of the next one (KeJ6rqp6).
  await board.evaluate((el) => (el.scrollLeft = 0));
  await expect.poll(async () => (await place(columns.first())).left).toBeGreaterThanOrEqual(0);
  expect((await place(columns.nth(1))).left).toBeLessThan(390 - 20);
  expect(await clippedEdges(a, '[data-testid=board]')).toEqual([]);
  // One between: in the middle, its neighbours peeking on both sides.
  await columns.nth(1).evaluate((el) => el.scrollIntoView({ inline: 'center' }));
  await expect.poll(async () => (await place(columns.nth(1))).off).toBe(0);
  // The last: at the end.
  await board.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect
    .poll(async () => (await place(a.getByRole('button', { name: 'Add section' }))).right)
    .toBeGreaterThanOrEqual(0);

  // Held at the right edge, a card slides the board to the next column.
  await board.evaluate((el) => (el.scrollLeft = 0));
  const scrollLeft = () => board.evaluate((el) => el.scrollLeft);
  await expect.poll(scrollLeft).toBe(0);

  // Record the scroll position each frame while the card is held at the right edge.
  await board.evaluate((el) => {
    const w = window as unknown as { lefts: number[] };
    w.lefts = [];
    const tick = () => {
      w.lefts.push(el.scrollLeft);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').hover();
  await a.mouse.down();
  const box = (await tasks(a).filter({ hasText: 'Idea' }).boundingBox())!;
  await a.mouse.move(box.x + 40, box.y + 10, { steps: 5 });
  await a.mouse.move(385, box.y + 10, { steps: 10 });
  await expect.poll(scrollLeft).toBeGreaterThan(200);
  await a.mouse.move(200, box.y + 10, { steps: 5 });
  const lefts = await a.evaluate(() => (window as unknown as { lefts: number[] }).lefts);
  const end = Math.max(...lefts);
  // Positions in between: it slid rather than jumped.
  expect(lefts.filter((l) => l > 10 && l < end - 10).length).toBeGreaterThan(2);
  // Dropped into the column now in view.
  const shown = (await scrollLeft()) > 500 ? 'Done' : 'Doing';
  const below = (await a
    .getByTestId('column')
    .filter({ hasText: shown })
    .locator('..')
    .getByTestId('column-below')
    .boundingBox())!;
  await a.mouse.move(200, below.y + 20, { steps: 5 });
  await a.mouse.up();
  await expect(a.getByTestId('column').filter({ hasText: shown })).toContainText('Idea');
  await ctx.close();
});

// @feature:board.add-card
test('phone: new tasks go to the first section, a board column adds in its own, and the new task is scrolled to', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-newsheet-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Doing', 'Later'],
        tasks: Array.from({ length: 14 }, (_, i) => `Old ${14 - i}`),
      }),
    ),
  );
  await a.setViewportSize({ width: 390, height: 700 });
  // The desktop's section + buttons go once the phone layout is in.
  await expect(a.getByTestId('section-add')).toHaveCount(0);
  const sheet = a.getByTestId('new-task-sheet');
  const title = sheet.getByLabel('Title');

  // The + adds to the first section, not to the tasks without one, and scrolls down to it. (By
  // its test ID: on a busy runner the desktop's Add a task rows were still there, xKnVB8aJ.)
  await a.getByTestId('fab-add').click();
  await expect(sheet.getByTestId('detail-place')).toHaveText(/Doing/);
  await sheet.getByLabel('Description').fill('Some notes');
  await title.fill('Fresh one');
  await title.press('Enter');
  await expect(sheet).toHaveCount(0);
  const fresh = tasks(a).filter({ hasText: 'Fresh one' });
  await expect(fresh).toBeInViewport();
  const doing = a.getByTestId('section-tasks').filter({ hasText: 'Fresh one' });
  await expect(doing).toHaveCount(1);
  await expect(doing).not.toContainText('Old 1');
  await fresh.getByTestId('task-title').click();
  await expect(a.getByTestId('task-sheet').getByLabel('Description')).toContainText('Some notes');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);

  // On a board, the bottom + opens the same sheet, set to the column in view (columns have no New
  // task row on phones); the task goes to its end and the board scrolls over to it.
  await a.setViewportSize({ width: 1280, height: 800 });
  // (The desktop header first: on a busy runner the phone's ⋯ was still there, got the click and
  // went with the phone layout, and the click waited for it until the test timed out.)
  await expect(headerMore(a)).toHaveCount(0);
  await setLayout(a, 'Board');
  await a.setViewportSize({ width: 390, height: 700 });
  await expect(a.locator('main [data-column-add]')).toHaveCount(0);
  const later = a.getByTestId('column').filter({ hasText: 'Later' });
  await later.scrollIntoViewIfNeeded();
  await later.evaluate((el) =>
    el.closest('[data-board-column]')!.scrollIntoView({ inline: 'center' }),
  );
  await expect(later).toBeInViewport({ ratio: 0.9 });
  await a.getByTestId('fab-add').click();
  await expect(sheet.getByTestId('detail-place')).toHaveText(/Later/);
  await title.fill('Last of all');
  await title.press('Enter');
  await expect(sheet).toHaveCount(0);
  const column = a.getByTestId('column').filter({ hasText: 'Later' });
  await expect(column.getByTestId('task-title')).toHaveText(['Last of all']);
  await expect(tasks(a).filter({ hasText: 'Last of all' })).toBeInViewport();
  // The view options are the header's View on phones; back to the list from there.
  await viewOptions(a);
  const options = a.getByTestId('view-sheet');
  await expect(options.getByRole('radio', { name: 'Board' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await options.getByRole('radio', { name: 'List' }).click();
  await expect(a.getByTestId('board')).toHaveCount(0);
  await ctx.close();
});

test('phone board: + dragged between two cards has one spot there', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-plus-${Date.now()}`, async (s) => {
    await s.set(s.inbox, { layout: 'board' });
    await s.tasks(s.inbox, [
      {
        title: 'Tall: a long title that wraps over several lines here',
        tags: ['tag'],
        priority: 3,
      },
      'One',
      'Two',
    ]);
  });
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  const add = (await a.getByTestId('fab-add').boundingBox())!;
  const one = (await tasks(a).filter({ hasText: 'One' }).boundingBox())!;
  const two = (await tasks(a).filter({ hasText: 'Two' }).boundingBox())!;
  const ghost = a.getByTestId('add-drop-line');
  await a.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
  await a.mouse.down();
  // The outline goes to the spot where it's nearest the finger: a little above and a little below
  // the middle of the room between the two cards, the same spot.
  const between = (one.y + one.height + two.y) / 2 + one.height / 2;
  await a.mouse.move(one.x + 100, between - 8, { steps: 8 });
  // The cards part and the outline comes in, in about 300 ms.
  await a.waitForTimeout(400);
  const below = (await ghost.boundingBox())!;
  await a.mouse.move(one.x + 100, between + 8, { steps: 8 });
  await a.waitForTimeout(400);
  const above = (await ghost.boundingBox())!;
  // (To the pixel: under load the gap may still be easing its last hundredth of one.)
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(above[k]).toBeCloseTo(below[k], 0);
  await a.mouse.up();
  await title.fill('Between');
  await title.press('Enter');
  // Let go there: between One and Two.
  await expect(tasks(a).getByTestId('task-title')).toHaveText([/^Tall/, 'One', 'Between', 'Two']);
  await ctx.close();
});

// @feature:board.open-card
test('board: a card opens within its column; ⤢ to the side panel and back', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:board-details', '"column"');
    localStorage.setItem('ensydo:board-column-w', '300');
  });
  await setUp(a, `e2e-board-column-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Done'],
        tasks: ['Elsewhere'],
      }),
    ),
  );
  // The last column: its card reaches out to the left, over the one beside it.
  // (The card just added may still be going down into its row: data-closing.)
  const open = a.locator('[data-testid=new-task-card]:not([data-closing])');
  for (const title of ['First', 'Second']) {
    await a.getByRole('button', { name: 'Add a task to Done' }).click();
    await open.getByLabel('Title').fill(title);
    await open.getByLabel('Title').press('Enter');
  }
  await a.keyboard.press('Escape');
  const column = a.getByTestId('column').filter({ hasText: 'Done' });
  // (Its card over the row, 2c: in the board, not inside the column's own element.)
  const card = a.getByTestId('inline-detail');
  const width = async () => (await column.boundingBox())!.width;
  const narrow = await width();

  const doing = a.getByTestId('column').filter({ hasText: 'Doing' });
  // (Once the board has stopped easing over to the new task's column.)
  let left = -1;
  await expect
    .poll(
      async () => {
        const now = await a.getByTestId('board').evaluate((el) => el.scrollLeft);
        const still = now === left;
        left = now;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
  const doingBox = (await doing.boundingBox())!;

  // In place of its card, within its column, which keeps its width (and so do the others); no
  // floating card or panel.
  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect(a.getByTestId('card-detail')).toHaveCount(0);
  await expect(a.getByTestId('detail-panel')).toHaveCount(0);
  await inColumn(card, column);
  expect(await width()).toBe(narrow);
  // (Its width: the board may scroll the card into view, below.)
  expect((await doing.boundingBox())!.width).toBe(doingBox.width);
  await expect(column.getByTestId('task')).toHaveText([/First/, /Second/]);
  expect(Math.round((await column.getByTestId('task').last().boundingBox())!.width)).toBeLessThan(
    300,
  );
  // Scrolled into view in the board, its buttons too.
  await expect
    .poll(async () => {
      const board = (await a.getByTestId('board').boundingBox())!;
      const box = (await card.boundingBox())!;
      return box.x + box.width <= board.x + board.width;
    })
    .toBe(true);
  // Escape folds it back into its card.
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  expect(await width()).toBe(narrow);

  // ⤢ opens it in the task panel apart (the redesign's G2, 1Gbh2nbZ); the panel's ⤡ brings it
  // back into the column.
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('Second');
  await card.getByTestId('detail-expand').click();
  const panel = a.getByTestId('detail-panel');
  await expect(card).toHaveCount(0);
  await expect(panel.getByLabel('Title')).toHaveValue('Second');
  await panel.getByTestId('detail-inline').click();
  await expect(panel).toHaveCount(0);
  await expect(card).toHaveAttribute('data-state', 'card');
  await expect
    .poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  await inColumn(card, column);

  // The view options offer all three.
  await a.keyboard.press('Escape');
  await viewOptions(a);
  await expect(a.getByRole('radiogroup', { name: 'Tasks open' }).getByRole('radio')).toHaveText([
    'In the column',
    'Floating card',
    'Side panel',
  ]);
  await ctx.close();
});

// @feature:board.open-card
test('phone board: a card opens in its column, Back closes it', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-phone-board-column-${Date.now()}`, (s) => s.tasks(s.inbox, ['Card']));
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  await viewOptions(a);
  await a.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Board' }).click();
  await a.goBack();
  await expect(a.getByTestId('view-options-menu')).toHaveCount(0);
  const card = a.getByTestId('inline-detail');
  const row = tasks(a).filter({ hasText: 'Card' });
  const before = await titleAt(row.getByTestId('task-title'));
  await row.getByTestId('task-title').tap();
  await expect(card.getByLabel('Title')).toHaveValue('Card');
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);
  // Across the screen, as in a list, and so is what it holds: its title (with its checkbox)
  // slides over from its row's place as it opens.
  await acrossBoard(card);
  // No line under the column's heading (W53piEAC).
  expect(
    await a
      .getByTestId('column')
      .first()
      .evaluate((col) =>
        [...col.querySelectorAll('*')]
          .filter((el) => !el.closest('[data-column-scroll]'))
          .some((el) => parseFloat(getComputedStyle(el).borderBottomWidth) > 0),
      ),
  ).toBe(false);
  await expect.poll(() => titleAt(card.getByLabel('Title'))).toBeLessThan(before);
  // Its only card, yet it may grow past the column (not just its scroller's height, which held it
  // to 160 px): as tall as in a list on a phone (lib/float-card.ts, PHONE_MAX_SHARE).
  expect(await card.evaluate((el) => parseFloat(el.style.maxHeight))).toBeGreaterThanOrEqual(
    Math.round(800 * PHONE_MAX_SHARE) - 1,
  );
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(tasks(a)).toHaveText([/Card/]);

  // Completed, it opens in the Completed column too, and Back closes it.
  await row.getByRole('checkbox').tap();
  const done = a.getByTestId('completed-column');
  // (Phones show the column only while completed tasks are shown.)
  await a.getByTestId('done-filter-chip').tap();
  await done.getByTestId('task-title').tap();
  await expect(card.getByLabel('Title')).toHaveValue('Card');
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);
  await acrossBoard(card);
  // Its edge isn't cut off by the column's scroller.
  await expect.poll(() => clippedEdges(a, '[data-testid=completed-column]')).toEqual([]);
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(done.getByTestId('task-title')).toHaveText(['Card']);
  await ctx.close();
});

test('phone board without sections: a real column named after the list, + Add section peeks', async ({
  browser,
}, testInfo) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-phone-board-plain-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Weekend', {
        layout: 'board',
        tasks: [
          'Buy sunscreen',
          'Pack bags',
          { title: 'Book train', completedAt: new Date().toISOString() },
        ],
      }),
    ),
  );
  await a.setViewportSize({ width: 390, height: 800 });
  const board = a.getByTestId('board');
  const columns = a.getByTestId('column');
  await expect(columns).toHaveCount(1);
  const column = columns.first();
  await expect(column.getByTestId('task-title')).toHaveText(['Buy sunscreen', 'Pack bags']);
  // Its heading is the list's name: the list has no sections (with them it's "No section").
  await expect(column.getByTestId('no-section').getByRole('heading')).toHaveText(/^\s*Weekend/);
  // The screen's width but for a peek of the next column, + Add section; not indented.
  const addSection = board.getByRole('button', { name: 'Add section' });
  const [b, c, add] = await Promise.all([
    board.boundingBox(),
    column.boundingBox(),
    addSection.boundingBox(),
  ]);
  expect(c!.x).toBeGreaterThanOrEqual(b!.x);
  expect(add!.x).toBeLessThan(b!.x + b!.width - 16);
  expect(add!.x).toBeGreaterThan(c!.x + c!.width);
  // No Completed column while completed tasks aren't shown (no sliver off the screen's edge).
  const done = a.getByTestId('completed-column');
  await expect(done).toHaveCount(0);
  await testInfo.attach('phone-board-plain', {
    body: await a.screenshot(),
    contentType: 'image/png',
  });
  // The filter bar's Completed chip shows it, unfolded, after the column: under + Add section,
  // the two stacked in the board's last column (Z1jttm3e).
  await a.getByTestId('done-filter-chip').tap();
  await expect(done.getByTestId('task-title')).toHaveText(['Book train']);
  const [d, add2] = await Promise.all([done.boundingBox(), addSection.boundingBox()]);
  expect(d!.x).toBeGreaterThan(c!.x + c!.width);
  expect(Math.abs(add2!.x - d!.x)).toBeLessThan(1);
  expect(Math.abs(add2!.width - d!.width)).toBeLessThan(1);
  expect(add2!.y + add2!.height).toBeLessThanOrEqual(d!.y);
  // Its own heading folds it away again, as the chip does.
  await done.getByRole('button', { name: 'Completed' }).tap();
  await expect(done).toHaveCount(0);
  await expect(a.getByTestId('done-filter-chip')).toHaveAttribute('aria-pressed', 'false');
  // The list view has no "No section" heading.
  await viewOptions(a);
  await a.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'List' }).click();
  await a.goBack();
  await expect(a.getByTestId('view-options-menu')).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(2);
  await expect(a.getByTestId('no-section')).toHaveCount(0);
  await ctx.close();
});

test('board: keys typed right after Escape closed a card no longer go into its title', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 700 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-esc-type-${Date.now()}`, async (s) => {
    await s.set(s.inbox, { layout: 'board' });
    await s.tasks(s.inbox, ['Idea']);
  });
  await tasks(a).filter({ hasText: 'Idea' }).getByTestId('task-title').click();
  await expect(a.locator(`[data-detail-title]${NOT_WARM}`)).toBeFocused();
  await a.keyboard.press('Escape');
  await a.keyboard.press('t');
  await expect(a.getByTestId('new-task-card')).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'Idean' })).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Idea' })).toHaveCount(1);
  await ctx.close();
});

// @feature:board.open-card
test('board: the floating card opens on the side with more room and keeps the width it was dragged to', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"card"'));
  await setUp(a, `e2e-floating-card-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', { layout: 'board', sections: ['Doing', 'Done'], tasks: ['First'] }),
    ),
  );
  await a.getByRole('button', { name: 'Add a task to Done' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Last');
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await a.keyboard.press('Escape');
  const card = a.getByTestId('card-detail');
  const row = (title: string) => tasks(a).filter({ hasText: title });

  // The first column's card: to its right.
  await row('First').getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect(card).toHaveAttribute('data-side-of-card', 'right');
  expect((await card.boundingBox())!.x).toBeGreaterThan((await row('First').boundingBox())!.x);
  const first = await still(async () => Math.round((await card.boundingBox())!.width));

  // Its outer edge dragged 80 px out: that much wider, from then on.
  const grip = (await card.getByTestId('card-resize').boundingBox())!;
  await a.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await a.mouse.down();
  await a.mouse.move(grip.x + grip.width / 2 + 80, grip.y + grip.height / 2, { steps: 5 });
  await a.mouse.up();
  await expect.poll(async () => Math.round((await card.boundingBox())!.width)).toBe(first + 80);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  // The last column's card: to its left, where there's more room; as wide.
  await row('Last').getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('Last');
  await expect(card).toHaveAttribute('data-side-of-card', 'left');
  await expect.poll(async () => Math.round((await card.boundingBox())!.width)).toBe(first + 80);
  const box = (await card.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual((await row('Last').boundingBox())!.x);

  // Another card clicked while it's open: the same card turns into that one, it doesn't close.
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  const switched = await frames(
    a,
    '[data-testid=card-detail]',
    () => row('First').getByTestId('task-title').click(),
    500,
  );
  expect(switched.filter((f) => !f || f.opacity !== 1)).toEqual([]);
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect(card).toHaveAttribute('data-side-of-card', 'right');
  await ctx.close();
});

// @feature:board.open-card
test('board: the floating card is resized by its four edges, never over its task (ASjd9HR9)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"card"'));
  await setUp(a, `e2e-card-edges-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Done'],
        tasks: ['First', 'Second'],
      }),
    ),
  );
  const card = a.getByTestId('card-detail');
  const row = (title: string) => tasks(a).filter({ hasText: title });
  await row('Second').getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('Second');
  await expect(card).toHaveAttribute('data-side-of-card', 'right');
  const box = async () => (await card.boundingBox())!;
  /** Its box once it's still */
  const rest = async () => {
    await still(async () => {
      const b = await box();
      return Math.round(b.x) * 1e8 + Math.round(b.y) * 1e4 + Math.round(b.width + b.height);
    });
    return box();
  };
  /** Drags the edge `id` by dx, dy with the mouse */
  const drag = async (id: string, dx: number, dy: number) => {
    const g = (await card.getByTestId(id).boundingBox())!;
    const [x, y] = [g.x + g.width / 2, g.y + g.height / 2];
    await a.mouse.move(x, y);
    await a.mouse.down();
    await a.mouse.move(x + dx, y + dy, { steps: 6 });
    await a.mouse.up();
    return rest();
  };
  const task = (await row('Second').boundingBox())!;
  const at = await rest();

  // The bottom edge down: taller, its top where it was.
  let now = await drag('card-resize-bottom', 0, 120);
  expect(now.y).toBeCloseTo(at.y, 0);
  expect(now.height).toBeGreaterThan(at.height + 100);

  // The top edge up: its top goes up, its bottom stays.
  const before = now;
  now = await drag('card-resize-top', 0, -60);
  expect(now.y).toBeLessThan(before.y - 50);
  expect(now.y + now.height).toBeCloseTo(before.y + before.height, 0);

  // The side towards its task, dragged towards it: wider, but on its other side; it never covers
  // the task.
  const side = now;
  now = await drag('card-resize-in', -80, 0);
  expect(now.width).toBeGreaterThan(side.width + 60);
  expect(now.x).toBeCloseTo(side.x, 0);
  expect(now.x).toBeGreaterThanOrEqual(task.x + task.width);

  // As high for another task's card; a double-click on an edge: as high as what it holds again.
  await row('First').getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('First');
  expect((await rest()).height).toBeCloseTo(now.height, 0);
  await card.getByTestId('card-resize-bottom').dblclick();
  await expect.poll(async () => (await box()).height).toBeLessThan(now.height - 100);
  // (Its buttons at its bottom, nothing empty under them.)
  const foot = (await card.locator('[data-detail-foot]').boundingBox())!;
  const back = await rest();
  expect(back.y + back.height - (foot.y + foot.height)).toBeLessThan(24);
  // Still beside its task, by it.
  expect(back.y).toBeLessThanOrEqual((await row('First').boundingBox())!.y + 24);
  await ctx.close();
});

// @feature:board.open-card
test('board: the floating card opened from a link finds its card once the board has it (9ccISHqt)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"card"'));
  await setUp(a, `e2e-floating-beside-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Review', 'Done'],
        tasks: ['First'],
      }),
    ),
  );
  const card = a.getByTestId('card-detail');
  /** The open card is right beside its task's card on the board (8 px off, either side) */
  const beside = () =>
    a.evaluate(() => {
      const c = document.querySelector('[data-testid=card-detail]')?.getBoundingClientRect();
      const rows = [...document.querySelectorAll('main [data-testid=task]')].filter(
        (el) => el.textContent?.includes('First') && el.getClientRects().length,
      );
      const r = rows.length === 1 ? rows[0]!.getBoundingClientRect() : null;
      if (!c || !r) return null;
      const gap = Math.min(Math.abs(c.left - r.right), Math.abs(r.left - c.right));
      return gap < 16 && Math.abs(c.top - r.top) < 4 ? Math.round(r.left) : null;
    });
  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect(a).toHaveURL(/\/t\/[^/?#]+/);
  const link = new URL(a.url()).pathname;
  await expect.poll(beside).not.toBeNull();
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  // Opened from its link, the page loading: the card comes before the board's cards do, and
  // finds its task's once it's there (a selector looked up once left it unplaced, unseen).
  await a.goto(link);
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect.poll(beside).not.toBeNull();
  // Back to it from another list, within the app: the board's cards are all new elements.
  // (Still at its link when leaving: once on a runner Back came to the list without it,
  // k7TdVTWu; this says whether its entry had been rewritten before.)
  await expect(a).toHaveURL(new RegExp(`${link.split('/').at(-1)}$`));
  // (By its icon: with the board slid under the sidebar, only the icons' strip shows, the rest of
  // the row under the board.)
  await a.getByRole('link', { name: 'Inbox', exact: true }).click({ position: { x: 18, y: 12 } });
  await expect(card).toHaveCount(0);
  await a.goBack();
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect.poll(beside).not.toBeNull();
  await expect(card).toBeInViewport();
  await ctx.close();
});

// @feature:board.open-card
test('board: the floating card stays open beside its task after Move to › section of its list (jVuFd6hK)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"card"'));
  await setUp(a, `e2e-floating-move-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Review', 'Done'],
        tasks: ['First'],
      }),
    ),
  );
  const card = a.getByTestId('card-detail');
  await tasks(a).filter({ hasText: 'First' }).getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('First');
  // A slow device: the menu's close and the task's move land in other frames than at full speed.
  await (await ctx.newCDPSession(a)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await card.getByRole('button', { name: 'More' }).click();
  await a.getByRole('menuitem', { name: /^Move to/ }).click();
  await a.getByTestId('move-list').filter({ hasText: 'Project' }).click();
  await a.getByTestId('move-section').filter({ hasText: 'Done' }).click();
  const done = a.getByTestId('column').filter({ hasText: 'Done' });
  await expect(done.getByTestId('task').filter({ hasText: 'First' })).toHaveCount(1);
  // Still open (it once closed: only the side panel counted as staying open), and it stays so,
  // beside the task in its new column.
  for (let i = 0; i < 6; i++) {
    await a.waitForTimeout(250);
    await expect(card).toHaveCount(1);
    await expect(card.locator('xpath=ancestor-or-self::*[@data-state="closed"]')).toHaveCount(0);
  }
  await expect(card.getByLabel('Title')).toHaveValue('First');
  await expect(a).toHaveURL(/\/t\/[^/?#]+/);
  const doneLeft = await done.evaluate((c) => Math.round(c.getBoundingClientRect().left));
  await expect
    .poll(() =>
      a.evaluate(() => {
        const c = document.querySelector('[data-testid=card-detail]')?.getBoundingClientRect();
        const r = [...document.querySelectorAll('main [data-testid=task]')]
          .find((el) => el.textContent?.includes('First') && el.getClientRects().length)
          ?.getBoundingClientRect();
        if (!c || !r) return null;
        const gap = Math.min(Math.abs(c.left - r.right), Math.abs(r.left - c.right));
        return gap < 16 && Math.abs(c.top - r.top) < 4 ? Math.round(r.left) : null;
      }),
    )
    .toBeGreaterThanOrEqual(doneLeft);
  await ctx.close();
});

// @feature:board.open-card
test('board: ticking off the task of the open floating card just closes the card (5h0vsA85)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"card"'));
  await setUp(a, `e2e-floating-tick-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Review'],
        tasks: ['First', 'Second', 'Third'],
      }),
    ),
  );
  const card = a.getByTestId('card-detail');
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').click();
  await expect(card.getByLabel('Title')).toHaveValue('Second');
  await card.getByRole('checkbox', { name: 'Mark as done' }).click();
  // It closes where it is, rather than following its task down to Completed.
  await expect(card).toHaveCount(0);
  await expect(a).not.toHaveURL(/\/t\/[^/?#]+/);
  await expect(tasks(a).filter({ hasText: 'Second' }).getByRole('checkbox')).toBeChecked();
  await ctx.close();
});

test(
  'phone board with columns beside it: an opened card stays in its column and the board stays where it was',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await setUp(a, `e2e-phone-board-stays-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Project', {
          layout: 'board',
          sections: ['Doing', 'Review', 'Done'],
          tasks: ['Loose'],
        }),
      ),
    );
    await a.setViewportSize({ width: 390, height: 800 });
    await phoneView(a, 'Project');
    const board = a.getByTestId('board');
    await board.evaluate((b) => (b.scrollLeft = 0));
    await tasks(a).filter({ hasText: 'Loose' }).getByTestId('task-title').tap();
    const card = a.getByTestId('inline-detail');
    await expect(card.getByLabel('Title')).toHaveValue('Loose');
    // Long enough for it to have grown and been shown (it once scrolled the board on and on).
    await a.waitForTimeout(1200);
    expect(await board.evaluate((b) => b.scrollLeft)).toBe(0);
    await acrossBoard(card);
    await ctx.close();
  },
);

test('phone board, Inline: + dropped between two cards opens the new card there, in its column', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-board-plus-inline-${Date.now()}`, async (s) => {
    await s.set(s.inbox, { layout: 'board' });
    await s.tasks(s.inbox, ['One', 'Two']);
  });
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  const add = (await a.getByTestId('fab-add').boundingBox())!;
  const one = (await tasks(a).filter({ hasText: 'One' }).boundingBox())!;
  await a.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
  await a.mouse.down();
  // Where the outline between the two cards is (it goes where it's nearest the finger).
  await a.mouse.move(one.x + 100, one.y + one.height * 1.5, { steps: 8 });
  await a.waitForTimeout(400);
  await a.mouse.up();
  // (The card floats over the board, its place held in the column: L2LOsbUH.)
  await expect(a.getByTestId('column').getByTestId('new-task-place')).toHaveCount(1);
  const card = a.getByTestId('new-task-card');
  await expect(card).toBeVisible();
  await expect(card).not.toHaveAttribute('data-floating');
  await expect(a.getByTestId('new-task-scrim')).toHaveCount(0);
  // Between the two cards: its title over the line it's written at (the card's top edge may reach
  // a little over One). It's written over the board (L2LOsbUH): Two stays where the drop left it.
  const title = (await card.getByLabel('Title').boundingBox())!;
  expect(title.y).toBeGreaterThan(one.y + one.height - 2);
  const two = tasks(a).filter({ hasText: 'Two' });
  const twoY = (await two.boundingBox())!.y;
  await a.waitForTimeout(400);
  expect(Math.abs((await two.boundingBox())!.y - twoY)).toBeLessThan(1);
  await card.getByLabel('Title').fill('Between');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['One', 'Between', 'Two']);
  await ctx.close();
});

test('board: the header above it scrolls it sideways (wheel, trackpad, swipe); the chips keep their own scroll', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-header-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { layout: 'board', sections: ['Doing', 'Done', 'Later'] })),
  );
  // A touch screen is the primary pointer here, so the page opens in touch sizes and takes the
  // mouse's (a lower header, everything under it moves up) at the first mouse move: Playwright
  // presses right after that move, where the button no longer is by the release (AGvzrtMO).
  await a.mouse.move(640, 400);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
  // Tags, for filter chips.
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Idea #work #home #errands');
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await a.setViewportSize({ width: 800, height: 700 });
  const board = a.getByTestId('board');
  const scrollLeft = () => board.evaluate((el) => el.scrollLeft);
  const title = (await a.locator('header h1').boundingBox())!;

  // The wheel over the title, eased like over the board.
  await a.mouse.move(title.x + title.width - 20, title.y + title.height / 2);
  await a.mouse.wheel(0, 200);
  await expect.poll(scrollLeft).toBeGreaterThan(150);
  // A trackpad's sideways scroll, back.
  await a.mouse.wheel(-100, 0);
  await expect.poll(scrollLeft).toBeLessThan(150);
  await a.mouse.wheel(-500, 0);
  await expect.poll(scrollLeft).toBe(0);

  // The chips scroll on their own while they can.
  const chips = a.getByTestId('tag-filter').locator('[data-probe=tag-chips]');
  await chips.evaluate((el) => {
    el.style.maxWidth = '30px';
  });
  const box = (await chips.boundingBox())!;
  await a.mouse.move(box.x + 20, box.y + box.height / 2);
  await a.mouse.wheel(30, 0);
  await expect.poll(() => chips.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(await scrollLeft()).toBe(0);
  await chips.evaluate((el) => (el.style.maxWidth = ''));

  // A swipe on a phone lands on the next column.
  await a.setViewportSize({ width: 390, height: 800 });
  await expect.poll(scrollLeft).toBe(0);
  const cdp = await ctx.newCDPSession(a);
  // Each event with its own time, 16 ms apart: dispatched one after the other they reach a busy
  // page up to 100s of ms apart, the finger read as stopped before it lifted, and the board
  // snapped back to the first column (k7TdVTWu; touch flicks are timed from the events' own timestamps, not frames).
  let t0 = Date.now() / 1000;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0, i = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      timestamp: t0 + i * 0.016,
    });
  const y = (await a.locator('header h1').boundingBox())!.y + 10;
  const column = (await a.getByTestId('column').first().boundingBox())!;
  await touch('touchStart', 300, y);
  for (let i = 1; i <= 6; i++) {
    await touch('touchMove', 300 - i * 25, y, i);
    await a.waitForTimeout(16);
  }
  await touch('touchEnd', 0, 0, 7);
  // One column and the gap further, centred.
  await expect
    .poll(async () => {
      const c = (await a.getByTestId('column').nth(1).boundingBox())!;
      return Math.abs(c.x + c.width / 2 - 195);
    })
    .toBeLessThan(3);
  expect(await scrollLeft()).toBeGreaterThan(column.width / 2);

  // A vertical swipe doesn't move it.
  const at = await scrollLeft();
  t0 = Date.now() / 1000;
  await touch('touchStart', 200, y);
  for (let i = 1; i <= 6; i++) await touch('touchMove', 205, y + i * 15, i);
  await touch('touchEnd', 0, 0, 7);
  await a.waitForTimeout(400);
  expect(await scrollLeft()).toBe(at);
  await ctx.close();
});

/** A phone's board, its first column longer than the screen. */
async function longBoard(browser: Browser) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-ends-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Todo', 'Doing', 'Review', 'Later'],
        tasks: [
          ...Array.from({ length: 30 }, (_, i) => ({ title: `Todo ${i + 1}`, section: 'Todo' })),
          { title: 'One', section: 'Doing' },
        ],
      }),
    ),
  );
  await expect(a.getByTestId('column').first()).toBeInViewport();
  return { ctx, a };
}

// XGaGiSrD: a long column's last card stayed behind the bar.
// @feature:board.cards
test('phone board: a long column runs on under the bar, and its last card comes clear of it', async ({
  browser,
}) => {
  const { ctx, a } = await longBoard(browser);
  const todo = a.getByTestId('column').filter({ hasText: 'Todo 1' });
  const doing = a.getByTestId('column').filter({ hasText: 'One' });

  // Down to the screen's end, however little is scrolled; a short column ends with its cards.
  const bottom = (l: Locator) => l.evaluate((el) => el.getBoundingClientRect().bottom);
  await expect.poll(() => bottom(todo)).toBe(800);
  expect(await bottom(doing)).toBeLessThan(300);
  await expect(doing).not.toHaveAttribute('data-under-bar');
  // Its end: the last card is clear of the bar and of the + over it.
  const last = tasks(a).filter({ hasText: 'Todo 30' });
  await expect(async () => {
    await todo.locator('[data-column-scroll]').evaluate((el) => (el.scrollTop = el.scrollHeight));
    const bar = await a.getByTestId('fab-add').evaluate((el) => el.getBoundingClientRect().top);
    expect(await bottom(last)).toBeLessThanOrEqual(bar);
  }).toPass();
  await ctx.close();
});

// XGaGiSrD: it ran past a column.
// @feature:board.phone-swipe-columns
test('phone board: a quick flick turns one column', async ({ browser }) => {
  const { ctx, a } = await longBoard(browser);
  const board = a.getByTestId('board');
  // A flick across 40% of the screen in 40 ms (its events' own times, k7TdVTWu above).
  const middle = () =>
    board.evaluate((el) => {
      const off = [...el.querySelectorAll('[data-testid=column]')].map((c) => {
        const r = c.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - 195);
      });
      return off.findIndex((d) => d < 3);
    });
  const cdp = await ctx.newCDPSession(a);
  // (More than one: without snap-always about two in three ran on.)
  for (let n = 0; n < 6; n++) {
    await board.evaluate((el) => (el.scrollLeft = 0));
    await a.waitForTimeout(300);
    const t0 = Date.now() / 1000;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, i: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: 500 }],
        timestamp: t0 + i * 0.008,
      });
    await touch('touchStart', 351, 0);
    for (let i = 1; i <= 5; i++) {
      await touch('touchMove', 351 - i * 31, i);
      await a.waitForTimeout(8);
    }
    await touch('touchEnd', 0, 5);
    await expect.poll(middle, `flick ${n + 1}`).toBe(1);
    // (And it stays: not on its way past it.)
    await a.waitForTimeout(500);
    expect(await middle(), `flick ${n + 1}`).toBe(1);
  }
  await ctx.close();
});

// XGaGiSrD: as in the Android app, from the first column and from one between.
// @feature:board.phone-swipe-columns
test('phone board: a gentle flick turns one column, a small slow nudge none', async ({
  browser,
}) => {
  const { ctx, a } = await longBoard(browser);
  const board = a.getByTestId('board');
  const middle = () =>
    board.evaluate((el) => {
      const off = [...el.querySelectorAll('[data-testid=column]')].map((c) => {
        const r = c.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - 195);
      });
      return off.indexOf(Math.min(...off));
    });
  const cdp = await ctx.newCDPSession(a);
  /** A finger to the left over this part of the screen (its events' own times, k7TdVTWu above); then where the board rests. */
  const flick = async (part: number, ms: number) => {
    const t0 = Date.now() / 1000;
    const moves = ms / 10;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', i: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: 340 - (390 * part * i) / moves, y: 500 }],
        timestamp: t0 + i * 0.01,
      });
    await touch('touchStart', 0);
    for (let i = 1; i <= moves; i++) {
      await touch('touchMove', i);
      await a.waitForTimeout(10);
    }
    await touch('touchEnd', moves);
    await a.waitForTimeout(900);
    return middle();
  };
  expect(await flick(0.05, 500), 'a nudge').toBe(0);
  expect(await flick(0.15, 200), 'gentle').toBe(1);
  expect(await flick(0.05, 500), 'a nudge between').toBe(1);
  expect(await flick(0.25, 120), 'short and quick').toBe(2);
  await ctx.close();
});

test("phone board: a task's link scrolls the board to its column (far right, and in Completed)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(
    a,
    `e2e-phone-board-link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    async (s) =>
      s.open(
        await s.list('Project', {
          layout: 'board',
          sections: ['Doing', 'Review', 'Waiting', 'Done'],
          tasks: ['Loose'],
        }),
      ),
  );
  const columns = a.getByTestId('column');
  for (const [i, title] of [
    [4, 'Far right'],
    [3, 'Finished'],
  ] as const) {
    await a
      .getByRole('button', {
        name: `Add a task to ${['', 'Doing', 'Review', 'Waiting', 'Done'][i]}`,
      })
      .click();
    // (The card floats over the board, its place held in the column: L2LOsbUH.)
    await expect(columns.nth(i).getByTestId('new-task-place')).toHaveCount(1);
    const card = a.getByTestId('new-task-card');
    await card.getByLabel('Title').fill(title);
    await card.getByLabel('Title').press('Enter');
    await expect(card).toHaveCount(0);
  }
  // The link's code: from the URL with the task open.
  const idOf = async (title: string) => {
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await expect(a).toHaveURL(/\/t\/[^/?#]+/);
    const code = /\/t\/([^/?#]+)/.exec(a.url())![1];
    await a.keyboard.press('Escape');
    await expect(a).not.toHaveURL(/\/t\//);
    return code;
  };
  const far = await idOf('Far right');
  const finished = await idOf('Finished');
  await tasks(a).filter({ hasText: 'Finished' }).getByRole('checkbox').click();
  await expect(tasks(a).filter({ hasText: 'Finished' })).toHaveCount(0);
  // Stored before the links reload the page (it shows before it's stored): else the tick-off was
  // lost and the task wasn't in Completed (7FKXpMS3).
  await saved(a);
  await a.setViewportSize({ width: 390, height: 800 });
  const board = a.getByTestId('board');

  /** The task's column fills the screen: the board was scrolled to it. */
  const inSight = async (column: Locator, mode: string) => {
    if (mode === 'inline') await expect(a.getByTestId('inline-detail')).toBeVisible();
    else await expect(a.getByTestId('task-sheet')).toBeVisible();
    await expect
      .poll(async () => {
        const box = (await column.boundingBox())!;
        return box.x >= -1 && box.x + box.width <= 391;
      })
      .toBe(true);
  };
  // Opened from a link (start), with the task in the column or in a sheet over the board.
  for (const mode of ['sheet', 'inline']) {
    await a.evaluate((m) => localStorage.setItem('ensydo:phone-details', JSON.stringify(m)), mode);
    for (const [id, column, done] of [
      [far, columns.nth(4), false],
      [finished, a.getByTestId('completed-column'), true],
    ] as const) {
      await a.goto(`/t/${id}`);
      await inSight(column, mode);
      if (done && mode === 'sheet') await expect(column).toContainText('Finished');
      // From the board scrolled to its start, a link opened within the app (Back/Forward).
      await a.goBack();
      await board.evaluate((b) => (b.scrollLeft = 0));
      await a.goForward();
      await inSight(column, mode);
    }
  }
  await ctx.close();
});

// @feature:board.add-card
test('phone board: + adds the task to the column in view', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-phone-board-plus-column-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Review', 'Done'],
        tasks: ['Loose'],
      }),
    ),
  );
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Project');
  const column = (name: string) =>
    a.getByTestId('column').filter({ has: a.getByTestId('section-name').getByText(name) });
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  // "No section" has a heading, level with the sections' (whose ⋯ makes theirs taller).
  const nameY = (heading: Locator) =>
    heading.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  expect(await nameY(a.getByTestId('no-section').getByText('No section'))).toBe(
    await nameY(column('Doing').getByTestId('section-name')),
  );
  // The column + adds to: the one nearest the board's middle (sectionInSight), '' for No section.
  // Pressed once the scroll got there: under load 300 ms wasn't always enough.
  const inSight = () =>
    a.evaluate(() => {
      const b = document.querySelector('main [data-testid=board]')!.getBoundingClientRect();
      const off = (el: Element) => {
        const r = el.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - (b.left + b.width / 2));
      };
      const columns = [...document.querySelectorAll<HTMLElement>('main [data-column-section]')];
      columns.sort((x, y) => off(x) - off(y));
      return columns[0]?.querySelector('[data-testid=section-name]')?.textContent?.trim() ?? '';
    });
  for (const [name, task] of [
    ['Review', 'Check the copy'],
    ['Done', 'Shipped'],
  ] as const) {
    await column(name).evaluate((c) => c.scrollIntoView({ inline: 'center', block: 'nearest' }));
    await expect.poll(inSight).toBe(name);
    await a.getByTestId('fab-add').click();
    await title.fill(task);
    // Revealed (lit, scrolled to if out of sight) once it's written: scrolled away before that,
    // the board came back to it and the next + added there (k7TdVTWu: 'Unsorted' in Done).
    const revealed = await watchReveal(a, task);
    await title.press('Enter');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
    await expect(column(name).getByTestId('task-title')).toHaveText([task]);
    await revealed();
  }
  // "No section" is a column too.
  await a
    .getByTestId('column')
    .first()
    .evaluate((c) => c.scrollIntoView({ inline: 'center' }));
  await expect.poll(inSight).toBe('');
  await a.getByTestId('fab-add').click();
  await title.fill('Unsorted');
  await title.press('Enter');
  await expect(a.getByTestId('column').first().getByTestId('task-title')).toHaveText([
    'Loose',
    'Unsorted',
  ]);
  await ctx.close();
});

// @feature:board.columns
test('board: S and the header + add a section at the end; adding a card far right keeps the board where it is', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-sections-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { layout: 'board' })),
  );
  const columns = a.getByTestId('column');
  const name = a.getByLabel('Section name');
  // S (nothing open) and the header's Section (on a board too, H1Rbjg8x): a new column at the
  // end, its name to type.
  await a.keyboard.press('s');
  await expect(name).toBeFocused();
  await a.keyboard.type('One');
  await a.keyboard.press('Enter');
  await a.getByTestId('header-add-more').click();
  await expect(a.getByTestId('header-add-section')).toHaveText(/Section\s*S/);
  await a.getByTestId('header-add-section').click();
  await expect(name).toBeFocused();
  await a.keyboard.type('Two');
  await a.keyboard.press('Enter');
  for (const n of ['Three', 'Four', 'Five']) {
    await a.mouse.move(1, 1);
    await a.keyboard.press('s');
    await expect(name).toBeFocused();
    await a.keyboard.type(n);
    await a.keyboard.press('Enter');
    await expect(name).toHaveCount(0);
  }
  await expect(columns.getByTestId('section-name')).toHaveText([
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
  ]);
  const four = columns.nth(4);
  for (const title of ['Alpha', 'Bravo', 'Charlie']) {
    await four.getByTestId('section-name').hover();
    await a.keyboard.press('t');
    await a.keyboard.type(title);
    await a.keyboard.press('Enter');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  }
  // Sorted by last change, the new one goes to the column's top and the cards glide down: the
  // column's scrollbar is quiet meanwhile, and the card closing took the board for its list,
  // throwing it back to its first column for half a second (HyfOBvnR).
  await viewOptions(a);
  await viewChoice(a, 'Sort', 'Last changed');
  await a.keyboard.press('Escape');
  const board = a.getByTestId('board');
  // The last card's column slid into sight, smoothly: on a busy box that glide was still running
  // and took the board back from the end set here, so wait until it's still (fZUOjIPZ).
  await expect
    .poll(() =>
      board.evaluate(
        (b) =>
          new Promise<boolean>((done) => {
            const at = b.scrollLeft;
            setTimeout(() => done(b.scrollLeft === at), 300);
          }),
      ),
    )
    .toBe(true);
  const end = await board.evaluate((b) => (b.scrollLeft = b.scrollWidth - b.clientWidth));
  expect(end).toBeGreaterThan(100);
  await four.getByTestId('task-title').filter({ hasText: 'Bravo' }).hover();
  await a.keyboard.press('t');
  await expect(four.getByTestId('new-task-place')).toHaveCount(1);
  await expect(a.getByTestId('new-task-card').getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Delta');
  const lefts = a.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const b = document.querySelector<HTMLElement>('[data-testid=board]')!;
        const out: number[] = [];
        const t0 = performance.now();
        const frame = () => {
          out.push(b.scrollLeft);
          if (performance.now() - t0 < 1200) requestAnimationFrame(frame);
          else done(out);
        };
        frame();
      }),
  );
  await a.keyboard.press('Enter');
  expect(Math.min(...(await lefts))).toBeGreaterThan(end - 2);
  await expect(four.getByTestId('task-title')).toHaveText(['Delta', 'Charlie', 'Bravo', 'Alpha']);
  await ctx.close();
});

test("board: dragging the board's empty space scrolls it sideways, with a hand", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"column"'));
  await setUp(a, `e2e-board-pan-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Done', 'Later'],
        tasks: ['A card'],
      }),
    ),
  );
  const board = a.getByTestId('board');
  const left = () => board.evaluate((el) => el.scrollLeft);
  const below = (await a.getByTestId('column-below').first().boundingBox())!;
  const [x, y] = [below.x + below.width / 2, below.y + below.height - 30];
  await a.mouse.move(x, y);
  await expect(board).toHaveCSS('cursor', 'grab');
  await a.mouse.down();
  await a.mouse.move(x - 50, y, { steps: 3 });
  await expect(board).toHaveCSS('cursor', 'grabbing');
  await a.mouse.move(x - 150, y, { steps: 3 });
  await a.mouse.up();
  expect(await left()).toBe(150);
  // A card isn't empty space: pressing it doesn't pan (it opens, or drags the card).
  await expect(board).not.toHaveAttribute('data-panning');
  await tasks(a).filter({ hasText: 'A card' }).hover();
  await expect(board).not.toHaveCSS('cursor', 'grab');
});

// @feature:views.layout-sync
test("a list's view type follows the user to another device, its view options stay per device (EhRyMYps, 6zRmgfRH)", async ({
  browser,
}) => {
  const user = `e2e-looks-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await setUp(a, user);
  await inNewList(a);
  await addTask(a, 'Plain one');
  await addTask(a, 'High one !high');
  await setLayout(a, 'Board');
  await syncNow(a);

  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await signedInOnly(b, user);
  await unlock(b);
  await b.getByTestId('list').filter({ hasText: 'Project' }).click();
  await expect(tasks(b)).toHaveCount(2);
  // The board picked on the first device is one here too.
  await expect(b.getByTestId('board')).toHaveCount(1);
  // Back to a list here, grouped: the list goes there, the grouping doesn't.
  await setLayout(b, 'List');
  await expect(b.getByTestId('board')).toHaveCount(0);
  await viewOptions(b);
  await viewChoice(b, 'Group', 'Priority');
  await b.keyboard.press('Escape');
  await expect(b.getByTestId('group')).toHaveText([/^\s*High/, /^\s*No priority/]);
  await syncNow(b);

  await syncNow(a);
  await a.reload();
  await expect(tasks(a)).toHaveCount(2);
  await expect(a.getByTestId('board')).toHaveCount(0);
  await viewOptions(a);
  await expect(a.getByRole('combobox', { name: 'Group', exact: true })).toHaveText('Section');
  await a.keyboard.press('Escape');
  await ctxA.close();
  await ctxB.close();
});

test('board: the wheel over a card open in its column scrolls the card, never the board (VuAcoFf5)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"column"'));
  const body = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of a long description.`).join(
    '\n\n',
  );
  await setUp(a, `e2e-card-wheel-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
        tasks: [{ title: 'Long', section: 'Two', body }, 'Short'],
      }),
    ),
  );
  const board = a.getByTestId('board');
  // Somewhere in the middle, so the board could go either way.
  await board.evaluate((el) => (el.scrollLeft = 120));
  const left = () => board.evaluate((el) => el.scrollLeft);
  const before = await left();
  expect(before).toBeGreaterThan(100);
  await tasks(a).filter({ hasText: 'Long' }).getByTestId('task-title').click();
  const card = a.locator('[data-float-card]');
  const scroll = card.getByTestId('inline-scroll');
  await expect(card.getByLabel('Title')).toHaveValue('Long');
  // In its column: in the board's scroller, scrolling with it (FloatTaskCard's `scroller`).
  await expect(board.locator('[data-float-card]')).toHaveCount(1);
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(200);
  await a.waitForTimeout(600);
  const box = (await scroll.boundingBox())!;
  await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'mouse');
  const top = () => scroll.evaluate((el) => el.scrollTop);

  // Down: the card's content scrolls, the board stays.
  await a.mouse.wheel(0, 300);
  await expect.poll(top).toBeGreaterThan(100);
  await a.waitForTimeout(300);
  expect(await left()).toBe(before);
  // A trackpad's small steps, slightly sideways now and then.
  for (let i = 0; i < 10; i++) await a.mouse.wheel(i % 3 ? 0 : 2, 12);
  await a.waitForTimeout(300);
  expect(await left()).toBe(before);
  // Sideways over the card: the board stays too.
  await a.mouse.wheel(200, 0);
  await a.waitForTimeout(300);
  expect(await left()).toBe(before);
  // At the card's end, going on: still the card's, as over a column that scrolls.
  await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await a.mouse.wheel(0, 300);
  await a.waitForTimeout(300);
  expect(await left()).toBe(before);
  // Up again: the card.
  const end = await top();
  await a.mouse.wheel(0, -300);
  await expect.poll(top).toBeLessThan(end - 100);
  expect(await left()).toBe(before);

  // Outside the card, over the page above the board, the wheel still moves the board.
  const heading = (await a.getByRole('heading', { name: 'Project' }).first().boundingBox())!;
  await a.mouse.move(heading.x + 10, heading.y + heading.height / 2);
  await a.mouse.wheel(0, 200);
  await expect.poll(left).toBeGreaterThan(before + 50);
  await ctx.close();
});

// @feature:board.open-card
test('a board opens its cards in a floating card by default; a device that picked another way keeps it (kRmk1IQE, ASjd9HR9)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  // A device that never chose (the tests' own default chooses the floating card too).
  await a.addInitScript(() => {
    if (!sessionStorage.getItem('chosen')) localStorage.removeItem('ensydo:board-details');
  });
  await setUp(a, `e2e-board-default-${Date.now()}`, async (s) =>
    s.open(await s.list('Board', { layout: 'board', tasks: ['Write report'] })),
  );
  const title = a.getByTestId('column').getByTestId('task-title');
  await title.click();
  await expect(a.getByTestId('card-detail').getByLabel('Title')).toHaveValue('Write report');
  await expect(a.getByTestId('inline-detail')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // Picked In the column, it stays so after a reload.
  await viewOptions(a);
  await a.getByRole('radio', { name: 'In the column' }).click();
  await a.keyboard.press('Escape');
  await a.evaluate(() => sessionStorage.setItem('chosen', '1'));
  await a.reload();
  await title.click();
  await expect(a.getByTestId('inline-detail')).toBeVisible();
});

// @feature:board.cards
test('board: View options › Cards shows each task as a card, its subtasks inside it, kept for the list (CjQ89f1j)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-cards-${Date.now()}`, async (s) => {
    const list = await s.list('Project', {
      layout: 'board',
      sections: ['Doing'],
      tasks: [
        { title: 'Clean up', section: 'Doing' },
        { title: 'Pack', section: 'Doing' },
      ],
    });
    // (In its parent's section, as one added there is: in another one it'd be a card there, 3sjHeZGe.)
    await s.tasks(list, [{ title: 'Kitchen', parent: list.tasks['Clean up'], section: 'Doing' }]);
    s.open(list);
  });
  const card = (title: string) => tasks(a).filter({ has: a.getByText(title, { exact: true }) });
  const look = (el: Locator) =>
    el.evaluate((e) => {
      const s = getComputedStyle(e);
      return { bg: s.backgroundColor, edge: s.boxShadow };
    });
  const bare = (s: { bg: string; edge: string }) =>
    /^(rgba\(0, 0, 0, 0\)|transparent)$/.test(s.bg) && s.edge === 'none';
  await expect(card('Pack')).toBeVisible();
  // Off at first: plain rows, as before.
  expect(bare(await look(card('Pack')))).toBe(true);

  await viewOptions(a);
  const menu = a.getByTestId('view-options-menu');
  await expect(menu.getByTestId('view-cards')).toHaveAttribute('aria-checked', 'false');
  await menu.getByTestId('view-cards').click();
  await expect(menu.getByTestId('view-cards')).toHaveAttribute('aria-checked', 'true');
  await a.keyboard.press('Escape');

  // A tint and an edge, and room between the cards.
  await expect.poll(async () => bare(await look(card('Pack')))).toBe(false);
  const pack = (await card('Pack').boundingBox())!;
  const above = (await a.getByTestId('subtasks').boundingBox())!;
  const parent = (await card('Clean up').first().boundingBox())!;
  // Clean up's card runs on around Kitchen: no gap between them, and Kitchen has no card of its own.
  const holder = a.locator('li:has(> [data-testid="subtasks"])');
  const held = (await holder.boundingBox())!;
  expect(Math.abs(parent.y + parent.height - held.y)).toBeLessThan(1);
  expect(bare(await look(holder))).toBe(false);
  expect(bare(await look(card('Kitchen')))).toBe(true);
  expect(above.y + above.height).toBeLessThanOrEqual(held.y + held.height);
  expect(pack.y).toBeGreaterThan(held.y + held.height + 2);
  expect(await clippedEdges(a, 'main')).toEqual([]);

  // The copy a dragged card leaves behind it is solid, over whatever it passes.
  await card('Pack').getByTestId('task-title').hover();
  await a.mouse.down();
  await a.mouse.move(pack.x + 200, pack.y + 150, { steps: 10 });
  const copy = a.locator('.drag-lift [data-board-card]');
  await expect(copy).toBeVisible();
  const { bg } = await look(copy);
  expect(bg, 'opaque').not.toMatch(/\/|rgba/);
  await a.keyboard.press('Escape');
  await a.mouse.up();

  // Kept for the list: still cards after a reload.
  await a.reload();
  await expect(card('Pack')).toBeVisible();
  await expect.poll(async () => bare(await look(card('Pack')))).toBe(false);
  await ctx.close();
});

test(
  'desktop: a board slid under the sidebar draws it to its strip; back to a list, the sidebar is whole again',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-board-under-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Wide', {
          layout: 'board',
          sections: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
          tasks: [{ title: 'A card', section: 'One' }],
        }),
      ),
    );
    const html = a.locator('html');
    const board = a.getByTestId('board');
    await expect(board).toBeVisible();
    await expect(html).not.toHaveAttribute('data-redesign-under');
    // Slid sideways under the sidebar: the sidebar draws back to its icons
    await board.evaluate((el) => el.scrollBy({ left: 400 }));
    await expect(html).toHaveAttribute('data-redesign-under', '');
    // The same list as a list: no board under the sidebar any more (it stayed a strip, the account
    // button out of reach, while the board was gone with no scroll to tell)
    await setLayout(a, 'List');
    await expect(board).toHaveCount(0);
    await expect(html).not.toHaveAttribute('data-redesign-under');
    await a.getByTestId('sidebar-account').click();
    await expect(a.getByRole('menu')).toBeVisible();
    await ctx.close();
  },
);
