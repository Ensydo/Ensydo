import { expect, type Locator, type Page } from '@playwright/test';
import {
  test,
  account,
  holdToSelect,
  stillPoint,
  fromMore,
  layers,
  phoneTool,
  allLists,
  phoneView,
  openNavMenu,
  openViewSheet,
  openAccount,
  setUp,
  saved,
  settled,
  settingsTab,
  tasks,
  toast,
  touchAgain,
  addTask,
  clippedEdges,
  landed,
  withMotion,
  reload,
  headerAdd,
  viewOptions,
  steppedBack,
  swipeCard,
  swipeFull,
  viewChoice,
} from './helpers';

/**
 * Phones: Search pressed and slid up at once (held still, it'd pick its place), onto
 * `item` (a test ID in its card, or the row's text) and let go there: the fast way, in one motion.
 */
async function slideUpSearch(page: Page, item: string, text?: string) {
  const b = (await page.getByTestId('fab-go').boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 24, { steps: 3 });
  const rows = page.getByTestId('nav-menu-go').getByTestId(item);
  const el = text ? rows.filter({ hasText: text }) : rows;
  await expect(el).toBeVisible();
  await settled(page);
  const at = (await el.boundingBox())!;
  await page.mouse.move(at.x + 12, at.y + at.height / 2, { steps: 6 });
  await page.mouse.up();
}

// @feature:tasks.swipe-actions @feature:settings.swipe-actions
test('swipe actions on touch: complete, select, delete, dates, menu, configurable', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-swipe-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const add = async (title: string) => {
    await a.getByRole('button', { name: 'Add a task' }).click();
    await a.getByTestId('new-task-sheet').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
  };
  /** A touch swipe across the row, as pointer events. */
  const swipe = async (title: string, dx: number) => {
    const row = tasks(a).filter({ hasText: title });
    // The row may be re-rendered (e.g. after a resize): read its place once it's settled.
    let box: { x: number; y: number; width: number; height: number } | null = null;
    await expect(async () => {
      box = await row.boundingBox();
      expect(box).not.toBeNull();
    }).toPass();
    box = box!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const ev = (type: string, cx: number) =>
      row.dispatchEvent(type, {
        pointerType: 'touch',
        pointerId: 7,
        isPrimary: true,
        clientX: cx,
        clientY: y,
        bubbles: true,
      });
    await ev('pointerdown', x);
    for (let i = 1; i <= 5; i++) await ev('pointermove', x + (dx * i) / 5);
    await ev('pointerup', x + dx);
  };

  await add('Water plants');
  await add('Old idea');
  await add('Call back');
  // Swiping left selects (by default, U7GCY2G4): the first starts a selection, the next ones toggle.
  const bar = a.getByTestId('batch-bar');
  await swipe('Water plants', -160);
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  await swipe('Old idea', -160);
  await expect(bar.getByTestId('batch-count')).toHaveText('2');
  await swipe('Water plants', -160);
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  await swipe('Old idea', -160);
  await expect(bar).toHaveCount(0);
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  // Swiping right marks it as done (by default).
  await swipe('Water plants', 160);
  await expect(a.getByTestId('done-filter-chip')).toHaveText(/Completed\s*1/);
  await a.getByTestId('done-filter-chip').click();
  await expect(
    tasks(a)
      .filter({ hasText: 'Water plants' })
      .getByRole('checkbox', { name: 'Mark as not done' }),
  ).toBeChecked();
  /** Settings › Appearance: what a swipe that way does */
  const setSwipe = async (side: 'right' | 'left', action: string) => {
    await a.setViewportSize({ width: 1280, height: 800 });
    await account(a, 'Settings');
    await settingsTab(a, 'Appearance');
    await a.getByLabel(`Swipe ${side}`).click();
    await a.getByRole('option', { name: action }).click();
    await a.keyboard.press('Escape');
    await expect(a.getByRole('dialog')).toHaveCount(0);
    await a.setViewportSize({ width: 390, height: 800 });
    // The phone layout is back (its bottom bar).
    await expect(a.getByTestId('fab-places')).toBeVisible();
  };
  // Swipe right can be switched to "Delete".
  await setSwipe('right', 'Delete');
  await swipe('Old idea', 160);
  await expect(toast(a, 'Task moved to the trash')).toBeVisible();
  await expect(tasks(a).filter({ hasText: 'Old idea' })).toHaveCount(0);
  // A short swipe does nothing and doesn't open the task.
  await swipe('Call back', 40);
  await expect(tasks(a).filter({ hasText: 'Call back' })).toBeVisible();
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // Swipe left can be switched to "Tomorrow".
  await setSwipe('left', 'Tomorrow');
  await swipe('Call back', -160);
  await expect(tasks(a).filter({ hasText: 'Call back' }).getByTestId('due')).toHaveText('Tomorrow');

  // "Pick date…": the task's date picker, as its menu's date entry opens it on a phone.
  await setSwipe('left', 'Pick date…');
  await swipe('Call back', -160);
  await expect(a.getByTestId('due-editor')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('due-editor')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);

  // "Menu": the task's menu, as a long press opens it, its actions one tap away.
  await setSwipe('right', 'Menu');
  await swipe('Call back', 160);
  const menu = a.getByTestId('task-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Call back');
  // Back closes it, the list stays.
  await a.goBack();
  await expect(menu).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Call back' })).toBeVisible();

  await ctx.close();
});

test("phone: while a card is open in place, rows and the card don't swipe", async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-swipe-open-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['First', 'Second', 'Third']) {
    await a.getByRole('button', { name: 'Add a task' }).click();
    await a.getByTestId('new-task-card').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-card').getByLabel('Title').press('Control+Enter');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  }
  const cdp = await ctx.newCDPSession(a);
  /** A real touch swipe (touch events, so pointer events and scrolling as on a phone). */
  const swipe = async (target: Locator, dx: number) => {
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + (dx * i) / 8, y }],
      });
      await a.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const row = (title: string) => tasks(a).filter({ hasText: title });
  const bar = a.getByTestId('batch-bar');

  await row('Second').getByTestId('task-title').tap();
  const card = a.getByTestId('inline-detail');
  await expect(card).toBeVisible();
  // The rows around it: neither way does anything, the card stays open.
  for (const title of ['First', 'Third'])
    for (const dx of [160, -160]) {
      await swipe(row(title), dx);
      await a.waitForTimeout(300);
      await expect(bar).toHaveCount(0);
      await expect(card).toBeVisible();
      await expect(row(title)).toBeVisible();
      await expect(a.locator('[data-testid=swipe-action]')).toHaveCount(0);
    }
  // The card itself.
  await swipe(card.getByLabel('Title'), 160);
  await swipe(card.getByLabel('Title'), -160);
  await a.waitForTimeout(300);
  await expect(bar).toHaveCount(0);
  await expect(card).toBeVisible();
  // (Its row too, under the card.)
  await expect(tasks(a)).toHaveCount(3);

  // Closed again: swipes work (left selects by default).
  await card.getByLabel('Title').press('Control+Enter');
  await expect(card).toHaveCount(0);
  await swipe(row('First'), -160);
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  await ctx.close();
});

// An open task's description and comments take the phone's width: they start at the checkbox's
// edge, not under the title (Tv8GwbVg; an audit had moved them under the title once). In the
// card in place and in the sheet.
for (const details of ['inline', 'sheet'] as const) {
  test(
    `phone: an open task's description and comments start at its checkbox (${details})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
      const a = await ctx.newPage();
      await a.addInitScript(
        (v) => localStorage.setItem('ensydo:phone-details', JSON.stringify(v)),
        details,
      );
      await setUp(a, `e2e-body-width-${details}-${Date.now()}`);
      await a.setViewportSize({ width: 390, height: 800 });
      const draft = a.getByTestId(details === 'inline' ? 'new-task-card' : 'new-task-sheet');
      await a.getByRole('button', { name: 'Add a task' }).click();
      await draft.getByLabel('Title').fill('Wide');
      await draft.getByLabel('Title').press('Enter');
      await expect(tasks(a).filter({ hasText: 'Wide' })).toBeVisible();
      await a.keyboard.press('Escape');
      await expect(draft).toHaveCount(0);
      await tasks(a).filter({ hasText: 'Wide' }).getByTestId('task-title').tap();
      const card = a.getByTestId(details === 'inline' ? 'inline-detail' : 'task-sheet');
      await expect(card.getByLabel('Title')).toHaveValue('Wide');
      await settled(a);
      const box = async (l: Locator) => (await l.boundingBox())!;
      const head = card.getByTestId(details === 'inline' ? 'inline-title' : 'detail-title-row');
      const check = await box(head.getByRole('checkbox', { name: 'Mark as done' }));
      const title = await box(card.getByLabel('Title'));
      // A comment, as in a phone screenshot (the field is behind ⋯ → Add a comment).
      await fromMore(a, 'add-comment');
      const input = card.getByRole('textbox', { name: 'Add a comment' });
      await input.fill('Looks good');
      await card.getByRole('button', { name: 'Send comment' }).click();
      await input.blur();
      await expect(card.getByTestId('comment')).toHaveCount(1);
      for (const part of [
        card.getByLabel('Description'),
        card.getByTestId('description-rest'),
        card.getByTestId('comments'),
      ]) {
        const b = await box(part);
        // From the checkbox's left edge (a few pixels in at most), well left of the title.
        expect(b.x).toBeGreaterThanOrEqual(check.x - 2);
        expect(b.x).toBeLessThan(check.x + check.width / 2);
        expect(b.x).toBeLessThan(title.x - check.width / 2);
      }
      await ctx.close();
    },
  );
}

// @feature:tasks.open-details
test('phone task sheet: swipe up to full, down to half, away (slow or flicked), and open again', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-sheet-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['First', 'Second']) {
    await a.getByRole('button', { name: 'Add a task' }).click();
    await a.getByTestId('new-task-sheet').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }
  // Real touches, as a finger makes them.
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const sheet = a.getByTestId('task-sheet');
  const top = async () => (await sheet.boundingBox())!.y;
  /** Waits until the sheet stops moving, and returns where its top is. */
  const settled = async () => {
    let last = -1;
    for (;;) {
      const now = Math.round(await top());
      if (now === last) return now;
      last = now;
      await a.waitForTimeout(150);
    }
  };
  /**
   * From the handle (or `below` it, in the content), slowly; `steps` 3 is a quick flick. `hold`:
   * held still before letting go, so it goes to the nearest place, however fast the moves came.
   */
  const drag = async (to: number, { below = 10, steps = 12, hold = false } = {}) => {
    const from = (await top()) + below;
    await touch('touchStart', 200, from);
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', 200, from + ((to - from) * i) / steps);
      await a.waitForTimeout(steps > 3 ? 20 : 8);
    }
    if (hold) await a.waitForTimeout(150);
    await touch('touchEnd');
  };
  const tap = async (title: string) => {
    const box = (await tasks(a)
      .filter({ hasText: title })
      .getByTestId('task-title')
      .boundingBox())!;
    await touch('touchStart', box.x + 10, box.y + 5);
    await touch('touchEnd');
  };

  await tap('First');
  await expect(sheet.getByLabel('Title')).toHaveValue('First');
  const half = await settled();
  expect(half).toBeGreaterThan(250);
  await expect(sheet.getByTestId('detail-more')).toBeInViewport();
  // A busy page sends one move for several: let go there, it counts how far the finger went (that
  // first move was lost, and a flick fell short of closing: fyo3RSDk).
  await touch('touchStart', 200, half + 10);
  await touch('touchMove', 200, 790);
  await a.waitForTimeout(150);
  await touch('touchEnd');
  await expect(sheet).toHaveCount(0);
  await a.waitForTimeout(300);
  await tap('First');
  expect(Math.abs((await settled()) - half)).toBeLessThan(4);
  // Up: the whole screen, and it stays there.
  await drag(40);
  expect(await settled()).toBeLessThan(80);
  // Full screen, pulling further up doesn't lift it off the bottom: nothing shows under it.
  const full = await settled();
  await touch('touchStart', 200, full + 10);
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', 200, full + 10 - i * 20);
    await a.waitForTimeout(20);
  }
  expect(Math.round(await top())).toBe(full);
  await touch('touchEnd');
  // Down: half way first (let go near it: timing jitter made a quick drag a flick past it),
  // then away.
  await drag(half - 40, { hold: true });
  expect(Math.abs((await settled()) - half)).toBeLessThan(4);
  await drag(780);
  await expect(sheet).toHaveCount(0);
  await a.waitForTimeout(300);
  // Another task opens it again, half way.
  await tap('Second');
  await expect(sheet.getByLabel('Title')).toHaveValue('Second');
  expect(Math.abs((await settled()) - half)).toBeLessThan(4);
  // A quick flick down closes it (it must not snap back), also one started in the content.
  await drag(half + 120, { steps: 3 });
  await expect(sheet).toHaveCount(0);
  await a.waitForTimeout(300);
  await tap('First');
  await settled();
  await expect
    .poll(() =>
      a.evaluate(
        (y) => !!document.elementFromPoint(200, y)?.closest('[data-sheet-scroll]'),
        half + 80,
      ),
    )
    .toBe(true);
  await drag(790, { below: 80, steps: 3 });
  await expect(sheet).toHaveCount(0);
  await a.waitForTimeout(300);
  // A slow pull a third of the way down closes it too (half way: the slop eats some of it).
  await tap('First');
  await settled();
  await drag(half + (800 - half) * 0.5);
  await expect(sheet).toHaveCount(0);
  await a.waitForTimeout(300);

  // Typing fills the screen; the bottom row stays on the screen with room below it.
  await tap('First');
  await settled();
  await sheet.getByLabel('Title').tap({ position: { x: 6, y: 8 } });
  expect(await settled()).toBeLessThan(5);
  const bottom = (await sheet.getByTestId('detail-more').boundingBox())!;
  expect(800 - (bottom.y + bottom.height)).toBeGreaterThanOrEqual(10);
  // Priority: flags in ⋯ itself (xwLID0Cr).
  await sheet.getByTestId('detail-more').tap();
  // Its flags carry the priority colours, like the desktop menu and the rows' checkboxes.
  const flag = (name: string) =>
    a
      .getByTestId('more-sheet')
      .getByRole('menuitemradio', { name })
      .locator('svg')
      .first()
      .evaluate((svg) => getComputedStyle(svg).color);
  expect(await flag('High')).not.toBe(await flag('No priority'));
  expect(await flag('High')).not.toBe(await flag('Low'));
  await a.getByTestId('more-sheet').getByRole('menuitemradio', { name: 'High' }).tap();
  await expect(a.getByTestId('more-sheet')).toHaveCount(0);
  await expect(sheet.getByTestId('priority')).toHaveAccessibleName('Priority: High');

  await ctx.close();
});

test('phone: Search floats by the thumb with the cursor in its field, choosing opens the task', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-phone-search-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const search = a.getByTestId('fs-float');
  const field = search.getByTestId('fs-input');
  // Search is the Search card's field, slid to in one motion: it comes loose from the bar as the
  // floating search (e2e/float-search.spec.ts), the cursor in its field.
  await slideUpSearch(a, 'nav-search');
  await expect(search).toBeVisible();
  await expect(field).toBeFocused();
  await expect(a.getByTestId('sidebar-search')).toBeHidden();
  // A comfortable touch target: a tall field, text-base so iOS doesn't zoom.
  expect(
    (await field.locator('xpath=ancestor::label[1]').boundingBox())!.height,
  ).toBeGreaterThanOrEqual(44);
  expect(
    await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThanOrEqual(16);
  await field.fill('zzz nothing');
  await expect(search.getByText('No tasks found.')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(search).toBeHidden();
  // The header has no sync state (5SmQWt3w): only the title and ⋯.
  await expect(a.locator('header').getByTestId('sync-status')).toHaveCount(0);
  // Choosing a result closes the search and opens the task, the way a tap on its row does.
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-sheet').getByLabel('Title').fill('Buy milk');
  await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Buy milk' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  // From the Search card tapped open too.
  await a.getByTestId('fab-go').tap();
  await a.getByTestId('nav-search').tap();
  await field.fill('milk');
  await search
    .locator('[data-testid="fs-result"][data-fs-kind="task"]', { hasText: 'Buy milk' })
    .tap();
  await expect(search).toBeHidden();
  await expect(a.getByTestId('task-sheet')).toBeVisible();
  await expect(a.getByTestId('task-sheet').getByLabel('Title')).toHaveValue('Buy milk');
  await expect(a).toHaveURL(/\/t\//);
  await ctx.close();
});

// @feature:tasks.add @feature:tasks.add-drag-plus
test('phone: round buttons: + adds, dragged in it adds where it is let go; the bar opens menus', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-fabs-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const heading = a.getByRole('heading', { level: 1 });
  await phoneView(a, 'Inbox');
  await expect(heading).toHaveText('Inbox');
  // No empty notes line on phones; the list menu adds notes.
  await expect(a.getByTestId('list-notes')).toBeHidden();
  await a.getByRole('button', { name: 'List menu' }).last().tap();
  await a.getByTestId('list-sheet-notes').tap();
  await expect(a.getByTestId('list-notes').getByRole('textbox')).toBeFocused();
  await a.keyboard.press('Escape');
  await a.getByTestId('list-notes').getByRole('textbox').blur();
  await expect(a.getByTestId('list-notes')).toBeHidden();
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  for (const t of ['Three', 'Two', 'One']) {
    await a.getByTestId('fab-add').click();
    await title.fill(t);
    await title.press('Enter');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Three', 'Two', 'One']);

  // Dragged onto the upper half of a row: a new task shows where, and it goes right above it.
  const add = (await a.getByTestId('fab-add').boundingBox())!;
  const row = (await tasks(a).filter({ hasText: 'Two' }).boundingBox())!;
  await a.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
  await a.mouse.down();
  await a.mouse.move(row.x + row.width / 2, row.y + row.height / 2 + 40, { steps: 5 });
  await a.mouse.move(row.x + row.width / 2, row.y + row.height / 4, { steps: 5 });
  await expect(a.getByTestId('add-drop-line')).toBeVisible();
  // The rows part and the outline comes in, in about 300 ms.
  await a.waitForTimeout(400);
  // In a gap the rows make for it: between Three and Two, covering neither.
  const line = (await a.getByTestId('add-drop-line').boundingBox())!;
  const three = (await tasks(a).filter({ hasText: 'Three' }).boundingBox())!;
  const two = (await tasks(a).filter({ hasText: 'Two' }).boundingBox())!;
  expect(two.y).toBeGreaterThan(row.y + 30);
  expect(line.y).toBeGreaterThanOrEqual(three.y + three.height - 1);
  expect(line.y + line.height).toBeLessThanOrEqual(two.y + 1);
  // One row high, whatever the rows around it hold.
  expect(Math.abs(line.height - two.height)).toBeLessThan(2);
  await a.mouse.up();
  await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
  await title.fill('Between');
  await title.press('Enter');
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Three', 'Between', 'Two', 'One']);

  // A real tap (touch) opens the sheet, and it stays open: the tap's click doesn't close it.
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await a.getByTestId('fab-add').tap();
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  await a.waitForTimeout(400);
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  await title.fill('Tapped');
  await title.press('Enter');
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    'Three',
    'Between',
    'Two',
    'One',
    'Tapped',
  ]);

  // Where it started, a Cancel target of the same shape: let go there, nothing is added.
  {
    const from = (await a.getByTestId('fab-add').boundingBox())!;
    const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
    await a.mouse.move(x, y);
    await a.mouse.down();
    await a.mouse.move(x - 150, y - 200, { steps: 5 });
    await expect(a.getByTestId('add-drop-inbox')).toBeVisible();
    const cancel = a.getByTestId('add-drop-cancel');
    // (The button's own: at the top of a list + is a wide pill, which it shrinks from.)
    const spot = (await cancel.boundingBox())!;
    expect(spot.width).toBeCloseTo(from.width, 0);
    expect(spot.height).toBeCloseTo(from.height, 0);
    expect(spot.x + spot.width).toBeCloseTo(from.x + from.width, 0);
    await expect(cancel).not.toHaveAttribute('data-active');
    await a.mouse.move(spot.x + spot.width / 2 - 5, spot.y + spot.height / 2 - 5, { steps: 5 });
    await expect(cancel).toHaveAttribute('data-active');
    await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
    await a.mouse.up();
    await a.waitForTimeout(300);
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }

  // Held near the bottom of a list that's longer than the screen, it scrolls; near the top, back.
  await a.setViewportSize({ width: 390, height: 260 });
  // (From the top: new tasks went to the end, and the list followed them there.)
  await tasks(a).filter({ hasText: 'Three' }).scrollIntoViewIfNeeded();
  const last = tasks(a).filter({ hasText: 'Tapped' });
  await expect(last).not.toBeInViewport({ ratio: 1 });
  const list = (await last.evaluate((el) => {
    for (let p = el.parentElement; p; p = p.parentElement)
      if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) {
        const r = p.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      }
    return null;
  }))!;
  {
    const from = (await a.getByTestId('fab-add').boundingBox())!;
    await a.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await a.mouse.down();
    // (Left of the middle: + has its own spot on the right, the Inbox target is in the middle.)
    await a.mouse.move(80, list.bottom - 10, { steps: 5 });
    await expect(last).toBeInViewport({ ratio: 1 });
    await a.mouse.move(120, list.top + 10, { steps: 5 });
    await expect(tasks(a).filter({ hasText: 'Three' })).toBeInViewport({ ratio: 1 });
    // Back by the Cancel target (at the bottom edge too), it doesn't scroll.
    await a.mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 5 });
    // (Once the room it had opened has closed.)
    await a.waitForTimeout(300);
    const still = await last.evaluate((el) => el.getBoundingClientRect().top);
    await a.waitForTimeout(500);
    expect(await last.evaluate((el) => el.getBoundingClientRect().top)).toBe(still);
    await a.mouse.up();
  }
  await a.setViewportSize({ width: 390, height: 800 });

  // While dragged, the Inbox waits by the other corner, from any view.
  const dragTo = async (testid: string) => {
    const from = (await a.getByTestId('fab-add').boundingBox())!;
    await a.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await a.mouse.down();
    await a.mouse.move(from.x - 40, from.y - 40, { steps: 4 });
    const to = (await a.getByTestId(testid).boundingBox())!;
    await a.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
    await a.mouse.up();
  };
  await phoneView(a, 'Today');
  await dragTo('add-drop-inbox');
  await expect(a.getByTestId('new-task-sheet').getByTestId('detail-place')).toHaveText(/Inbox/);
  await title.fill('To the Inbox');
  await title.press('Enter');
  await phoneView(a, 'Inbox');
  await expect(tasks(a).getByTestId('task-title').last()).toHaveText('To the Inbox');

  // Your name at the top of Browse opens the account sheet: the account card with the sync state
  // and the theme, then the desktop menu's rows (lib/account-menu.ts): Settings,
  // Get started, Send feedback, Help, Log out (KC1gRcmG; it was the old bar's Me).
  await openAccount(a);
  const me = a.getByTestId('account-sheet');
  await expect(me.getByTestId('account-card')).toBeVisible();
  await expect(me.getByTestId('sync-card')).toHaveAttribute('data-state', 'synced');
  await expect(me.getByTestId('sync-card')).toContainText('Last synced');
  await expect(
    me.locator(
      ':is(button, [role=menuitem])[data-testid]:is([data-testid^=menu-], [data-testid=open-settings], [data-testid=logout])',
    ),
  ).toHaveText([/Settings/, /Get started \d+ of \d+/, /Send feedback/, /Help/, /Log out/]);
  // Help: its rows in a sheet of their own, as the desktop's submenu (no keyboard shortcuts)
  await me.getByTestId('menu-help-more').click();
  const help = a.getByTestId('account-help-sheet');
  await expect(help.locator('[data-testid^=menu-], [data-testid^=app-menu-]')).toHaveText([
    /Help & tips/,
    /Get the apps/,
    /Website/,
    /Reload page/,
  ]);
  await a.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await openAccount(a);
  // The sync dot on Browse only when sync fails.
  await expect(a.getByTestId('fab-places').getByTestId('browse-sync-dot')).toHaveCount(0);
  await me.getByRole('radio', { name: 'Dark' }).click();
  await expect(a.locator('html')).toHaveClass(/dark/);
  await me.getByRole('radio', { name: 'Light' }).click();
  await expect(a.locator('html')).not.toHaveClass(/dark/);
  await a.keyboard.press('Escape');
  await expect(me).toBeHidden();
  // Tapped, Browse opens its card (the bar grows up into it) and stays open; its button again
  // closes it.
  await a.getByTestId('fab-places').click();
  const browse = a.getByTestId('nav-menu-places');
  await expect(browse).toBeVisible();
  await expect(a.getByTestId('fab-places')).toHaveAttribute('aria-expanded', 'true');
  await a.getByTestId('fab-places').click();
  await expect(browse).toHaveCount(0);
  // Tapped open, only an item itself picks: a tap above it just closes.
  await a.getByTestId('fab-places').click();
  await expect(browse).toBeVisible();
  await settled(a);
  const menuBox = (await browse.boundingBox())!;
  await a.mouse.click(menuBox.x + menuBox.width / 2, menuBox.y - 40);
  await expect(browse).toHaveCount(0);
  await expect(heading).toHaveText('Inbox');
  // Settings in Browse's head: the settings sheet.
  await phoneTool(a, 'settings');
  await expect(a.getByTestId('settings-sheet')).toBeVisible();
  // Theme lives only in Appearance (and the account card), not on Settings' list (2q5Zvvqh).
  const settingsList = a.getByTestId('settings-sheet').locator('nav');
  await expect(settingsList.getByRole('tab', { name: 'Appearance' })).toBeVisible();
  await expect(settingsList.getByRole('radio')).toHaveCount(0);
  await a.goBack();
  await expect(a.getByTestId('settings-sheet')).toBeHidden();

  // Browse: Tasks' places (the Inbox and the views) over the lists, Updates and History in its
  // head, the three tools in a switcher by the thumb, the one shown marked (rhh8wZLk).
  const places = await openNavMenu(a, 'places');
  await expect(places.getByTestId('all-lists-box')).toBeVisible();
  await expect(
    places.getByTestId('all-lists-box').getByRole('list', { name: 'Views' }).getByRole('link'),
  ).toHaveText([/Inbox/, /Today/, /Upcoming/, /Notes/]);
  await expect(places.getByTestId('tools').getByTestId(/^tool-/)).toHaveText(['Calendar']);
  await expect(places.getByTestId('browse-updates')).toBeVisible();
  await expect(places.getByTestId('browse-history')).toBeVisible();
  // No Help here: it lives in the account sheet (vY8oHJ7K).
  await expect(places.getByTestId('menu-help')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(places).toHaveCount(0);

  // View: how the list is shown, in a sheet (from the list's header).
  const view = await openViewSheet(a);
  await expect(view.getByTestId('view-card-options')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(view).toHaveCount(0);

  // Browse: New (a list, an area or a filter) as the lists' last row, as the sidebar's New, in a
  // sheet.
  const switcher = await allLists(a);
  await switcher.getByTestId('sidebar-new').click();
  await a.getByTestId('new-sheet').getByTestId('new-list').click();
  await expect(switcher).toHaveCount(0);
  await expect(a.getByTestId('list-editor').getByLabel('Name', { exact: true })).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('list-editor')).toHaveCount(0);
  // Routines, in the bar.
  await phoneTool(a, 'habits');
  await expect(heading).toHaveText('Routines');
  // In Habits, + makes a habit.
  await a.getByTestId('fab-add').click();
  await expect(a.getByRole('dialog', { name: /routine/i })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByRole('dialog')).toHaveCount(0);
  // The Search card's search bar, pressed and slid up to in one motion.
  await slideUpSearch(a, 'nav-search');
  await expect(a.getByTestId('fs-float')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('fs-float')).toBeHidden();
  await a.getByTestId('fab-slot-0').click();
  await expect(heading).toHaveText('Inbox');
  await ctx.close();
});

test('phone: the jump menu jumps to a section of the list, Go to has none', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  // (Enough below Delta for the list to scroll its heading to the top.)
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
  await setUp(a, `e2e-phone-sections-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Launch', {
        sections: names,
        tasks: names.flatMap((section) =>
          [1, 2, 3].map((n) => ({ title: `${section} ${n}`, section })),
        ),
      }),
    ),
  );
  await a.setViewportSize({ width: 390, height: 640 });
  await expect(a.getByTestId('fab-go')).toBeVisible();
  const scroller = a.locator('main [data-fade]').first();
  await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
  const go = a.getByTestId('nav-menu-go');
  /** The jump menu (Te60Nzzu): the list's sections in it, Go to has none */
  const menu = a.getByTestId('jump-menu');
  const openJump = async () => {
    await a.getByTestId('jump-menu-button').click();
    await expect(menu).toBeVisible();
  };

  // Go to in a list: no sections, they're in the jump menu.
  await openNavMenu(a, 'go');
  await expect(go.getByTestId('fs-sections')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(go).toHaveCount(0);

  // The jump menu: the list's sections.
  await openJump();
  const rows = menu.getByTestId('jump-section');
  await expect(rows).toHaveText(names.map((n) => new RegExp(`^\\s*${n}\\b`)));
  // A tap scrolls the list to it: its heading at the top, under the list's header.
  await rows.filter({ hasText: 'Delta' }).click();
  await expect(menu).toHaveCount(0);
  const heading = a.getByTestId('section').filter({ hasText: 'Delta' });
  // (Once the list has stopped.)
  let last = -1;
  await expect
    .poll(async () => {
      const now = await scroller.evaluate((el) => el.scrollTop);
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
  await expect
    .poll(async () => {
      const [h, top] = [(await heading.boundingBox())!, (await scroller.boundingBox())!];
      return Math.abs(h.y - top.y) < 120;
    })
    .toBe(true);

  // Completed shown as a section at the end (the filter bar's chip, twice): it's one to jump to.
  await tasks(a).filter({ hasText: 'Alpha 1' }).getByRole('checkbox').click();
  const chip = a.getByTestId('done-filter-chip');
  await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
  await chip.click();
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');
  await openJump();
  await expect(rows.last()).toHaveText(/^\s*Completed\b/);
  await rows.last().click();
  await expect(menu).toHaveCount(0);
  await expect(a.getByTestId('completed-section')).toBeInViewport();

  // Not in a list (a view): no sections at all. Search, then the lists opened last (the newest
  // first); one of them opens it.
  await phoneView(a, 'Today');
  await a.getByTestId('fab-go').click();
  await expect(go).toBeVisible();
  await expect(go.getByTestId('fs-sections')).toHaveCount(0);
  await expect(go.getByText('Recent lists', { exact: true })).toBeVisible();
  const recent = go.getByTestId('nav-recent');
  await expect(recent.first()).toHaveText('Launch');
  await expect(go.getByTestId('nav-search')).toHaveText('Search');
  await recent.first().click();
  await expect(go).toHaveCount(0);
  await expect(a.getByRole('heading', { name: 'Launch', level: 1 })).toBeVisible();
  // In it, it isn't offered again.
  await a.getByTestId('fab-go').click();
  await expect(recent.filter({ hasText: 'Launch' })).toHaveCount(0);
  // Views count as places too: Today, opened just before, is the newest.
  await expect(recent.first()).toHaveText('Today');
  await a.keyboard.press('Escape');
  await expect(go).toHaveCount(0);

  // The tasks opened last on top (the newest first; their list when it isn't the one shown), not
  // the one open; one of them opens it in its list.
  for (const title of ['Bravo 2', 'Echo 1']) {
    await tasks(a).filter({ hasText: title }).click();
    await expect(a.getByTestId('task-sheet').getByLabel('Title')).toHaveValue(title);
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('task-sheet')).toHaveCount(0);
  }
  await phoneView(a, 'Today');
  await a.getByTestId('fab-go').click();
  await expect(go.getByText('Recent tasks')).toBeVisible();
  const recentTasks = go.getByTestId('nav-recent-task');
  await expect(recentTasks).toHaveCount(3);
  // (The one opened last is marked so; the others say their list.)
  await expect(recentTasks.nth(0)).toHaveText(/Echo 1\s*Last open/);
  await expect(recentTasks.nth(1)).toHaveText(/Bravo 2\s*Launch/);
  // Inside the screen.
  const goBox = (await go.boundingBox())!;
  expect(goBox.y).toBeGreaterThanOrEqual(0);
  expect(goBox.x).toBeGreaterThanOrEqual(0);
  expect(goBox.width).toBeGreaterThan(280);
  await recentTasks.nth(1).click();
  await expect(a.getByTestId('task-sheet').getByLabel('Title')).toHaveValue('Bravo 2');
  await expect(a.getByRole('heading', { name: 'Launch', level: 1 })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);

  // A task just added is one of them too, on top, without ever being opened (KESLTCry); the one
  // opened last is still marked so.
  await a.getByTestId('fab-add').click();
  const title = a.getByLabel('Title').last();
  await title.fill('Foxtrot new');
  await title.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Foxtrot new' })).toBeVisible();
  await a.keyboard.press('Escape');
  await a.getByTestId('fab-go').click();
  await expect(recentTasks.nth(0)).toHaveText(/^\s*Foxtrot new/);
  await expect(recentTasks.nth(1)).toHaveText(/Bravo 2\s*Last open/);
  await ctx.close();
});

test('phone: a slide from Search up onto a recent list picks it', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-phone-go-slide-${Date.now()}`, async (s) => {
    await s.list('Errands');
    s.open(await s.list('Launch', { tasks: ['Alpha 1'] }));
  });
  await a.setViewportSize({ width: 390, height: 640 });

  // Errands opened from Browse, then Launch again from Search: Errands is a recent list.
  const browse = await openNavMenu(a, 'places');
  await browse.getByTestId('list-name').filter({ hasText: 'Errands' }).click();
  await expect(a.getByRole('heading', { name: 'Errands', level: 1 })).toBeVisible();
  const search = await openNavMenu(a, 'go');
  await search.getByTestId('nav-recent').filter({ hasText: 'Launch' }).click();
  await expect(a.getByRole('heading', { name: 'Launch', level: 1 })).toBeVisible();
  // Search slid up onto it, let go there: it opens.
  await slideUpSearch(a, 'nav-recent', 'Errands');
  await expect(a.getByTestId('nav-menu-go')).toHaveCount(0);
  await expect(a.getByRole('heading', { name: 'Errands', level: 1 })).toBeVisible();
  await ctx.close();
});

/**
 * A busy phone hears of a finger's lift late: after the row's 250 ms hold had begun a drag, so a
 * quick tap opened nothing (IkdPATd9). The lift's own time says it was a tap.
 */
// @feature:tasks.open-details
test('phone: a quick tap opens the task when its lift is heard of late', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-late-lift-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Second', 'First']);
  });
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const cdp = await ctx.newCDPSession(a);
  /** A press whose lift the page hears of once the hold's drag began, made `ms` after its start */
  const press = async (title: string, ms: number) => {
    const row = tasks(a).filter({ hasText: title });
    const box = (await row.getByTestId('task-title').boundingBox())!;
    const t0 = Date.now() / 1000;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + 20, y: box.y + box.height / 2 }],
      timestamp: t0,
    });
    await expect(a.locator('[data-dragging]')).not.toHaveCount(0);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
      timestamp: t0 + ms / 1000,
    });
  };
  // Held for real, then let go: nothing opens (it was lifted, not tapped).
  await press('First', 400);
  await landed(a);
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);
  // 50 ms by its own time: a tap.
  await press('First', 50);
  await expect(a.getByTestId('task-sheet').getByLabel('Title')).toHaveValue('First');
  await expect(a.locator('[data-dragging]')).toHaveCount(0);
  // Nothing moved.
  await expect(tasks(a)).toHaveText([/Second/, /First/]);
  await ctx.close();
});

test('phone: a long press selects a task (no menu), taps add or remove, the bar acts', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-hold-${Date.now()}`);
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['Second', 'First']) {
    await a.getByRole('button', { name: 'Add a task' }).tap();
    await a.getByTestId('new-task-sheet').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }
  const cdp = await ctx.newCDPSession(a);
  const press = async (title: string, ms: number) => {
    const box = (await tasks(a)
      .filter({ hasText: title })
      .getByTestId('task-title')
      .boundingBox())!;
    const point = [{ x: box.x + 20, y: box.y + box.height / 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
    await a.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const bar = a.getByTestId('batch-bar');
  // Held still for 1.5 s and let go: selected (the drag it started moves nothing).
  await holdToSelect(a, tasks(a).filter({ hasText: 'First' }).getByTestId('task-title'));
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  // (Its drop lands first: no new drag starts while it does.)
  await landed(a);
  await expect(tasks(a)).toHaveText([/Second/, /First/]);
  await expect(a.getByRole('menu')).toHaveCount(0);
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);
  await press('Second', 50);
  await expect(bar.getByTestId('batch-count')).toHaveText('2');
  await press('First', 50);
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  // Back deselects instead of navigating; clearing it otherwise leaves no entry behind.
  const url = a.url();
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await expect(bar).toHaveCount(0);
  await expect(a).toHaveURL(url);
  await expect(tasks(a)).toHaveCount(2);
  await expect.poll(() => layers(a)).toBe(0);
  await holdToSelect(a, tasks(a).filter({ hasText: 'First' }).getByTestId('task-title'));
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  await expect.poll(() => layers(a)).toBe(1);
  // Into a note from ⋯: the selection (and its Back entry) stays; Undo makes it a task again.
  const notes = tasks(a).filter({ has: a.getByTestId('note-icon') });
  await bar.getByTestId('batch-more').tap();
  await a.getByRole('menuitem', { name: 'Turn into a note' }).tap();
  await expect(notes).toHaveText(['First']);
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  await expect.poll(() => layers(a)).toBe(1);
  await toast(a, 'Turned into a note').getByRole('button', { name: 'Undo' }).tap();
  await expect(notes).toHaveCount(0);
  await bar.getByTestId('batch-more').tap();
  await a.getByRole('menuitem', { name: 'Mark as done' }).tap();
  await expect(tasks(a)).toHaveText(['Second']);
  await expect(bar).toHaveCount(0);
  await expect.poll(() => layers(a)).toBe(0);
  await ctx.close();
});

test('phone: rows that move under a finger held still don’t buzz as if held long enough', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-hold-moved-${Date.now()}`, async (s) =>
    s.open(await s.list('Work', { tasks: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'] })),
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const row = tasks(a).filter({ hasText: 'Five' });
  await stillPoint(row.getByTestId('task-title'));
  await a.evaluate(() => {
    const w = window as unknown as { __buzzedAt: number[] };
    w.__buzzedAt = [];
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => (w.__buzzedAt.push(performance.now()), true),
    });
    // As a banner coming in above the list once the finger is down, before the drag starts: the
    // row two above is under it then.
    const rows = document.querySelectorAll<HTMLElement>('main [data-testid=task]');
    const [to, from] = [rows[2]!, rows[4]!].map((r) => r.getBoundingClientRect().top);
    addEventListener(
      'touchstart',
      () => (rows[0]!.parentElement!.style.marginTop = `${from! - to! - 12}px`),
      { capture: true, once: true },
    );
  });
  const buzzedAt = () =>
    a.evaluate(() => (window as unknown as { __buzzedAt: number[] }).__buzzedAt);
  const cdp = await ctx.newCDPSession(a);
  const point = await stillPoint(row.getByTestId('task-title'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  // Let go at the second buzz: it says "now it's selected".
  await expect
    .poll(async () => (await buzzedAt()).length, { intervals: [20] })
    .toBeGreaterThanOrEqual(2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(a.getByTestId('batch-count')).toHaveText('1');
  await expect(row).toHaveAttribute('data-selected', 'true');
  await ctx.close();
});

test('phone: a section’s heading held still and let go neither folds it nor says it’s selected', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-hold-heading-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Work', { sections: ['Later'], tasks: [{ title: 'Milk', section: 'Later' }] }),
    ),
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  await a.evaluate(() => {
    const w = window as unknown as { __buzzes: number };
    w.__buzzes = 0;
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => (w.__buzzes++, true),
    });
  });
  const heading = a.getByRole('button', { name: 'Show or hide Later' });
  const cdp = await ctx.newCDPSession(a);
  const point = await stillPoint(heading);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  // (Longer than a task is held to select it)
  await a.waitForTimeout(1900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await landed(a);
  expect(await a.evaluate(() => (window as unknown as { __buzzes: number }).__buzzes)).toBe(1);
  // A tap still folds it, so the first one's click has come and gone.
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await heading.tap();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await ctx.close();
});

test(
  'phone: the batch bar has 44 px buttons within the screen, Move to among them',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-batchbar-${Date.now()}`, async (s) => s.open(await s.list('Elsewhere')));
    await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
    for (const title of ['Third', 'Second', 'First']) await addTask(a, title);
    await touchAgain(a);
    await a.setViewportSize({ width: 360, height: 760 });
    const cdp = await ctx.newCDPSession(a);
    const press = async (title: string, ms: number) => {
      const box = (await tasks(a)
        .filter({ hasText: title })
        .getByTestId('task-title')
        .boundingBox())!;
      const point = [{ x: box.x + 20, y: box.y + box.height / 2 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
      await a.waitForTimeout(ms);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await holdToSelect(a, tasks(a).filter({ hasText: 'First' }).getByTestId('task-title'));
    await press('Second', 50);
    const bar = a.getByTestId('batch-bar');
    await expect(bar.getByTestId('batch-count')).toHaveText('2');
    await settled(a);
    const barBox = (await bar.boundingBox())!;
    expect(barBox.x).toBeGreaterThanOrEqual(0);
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(360);
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    for (const button of await bar.getByRole('button').all()) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    expect(await clippedEdges(a, '[data-testid="batch-bar"]')).toEqual([]);
    if (process.env.BAR_SHOT) await a.screenshot({ path: process.env.BAR_SHOT });
    // Move to is on the bar (a sheet of the lists), not in ⋯.
    await bar.getByTestId('batch-move').tap();
    const sheet = a.getByTestId('batch-move-sheet');
    await expect(sheet).toBeVisible();
    if (process.env.SHEET_SHOT) await a.screenshot({ path: process.env.SHEET_SHOT });
    await sheet.getByText('Elsewhere').tap();
    await expect(sheet).toHaveCount(0);
    await expect(tasks(a)).toHaveText(['Third']);
    await expect(bar).toHaveCount(0);
    await expect.poll(() => layers(a)).toBe(0);
    await holdToSelect(a, tasks(a).filter({ hasText: 'Third' }).getByTestId('task-title'));
    await bar.getByTestId('batch-more').tap();
    await expect(a.getByRole('menuitem', { name: 'Mark as done' })).toBeVisible();
    await expect(a.getByRole('menuitem', { name: 'Move to' })).toHaveCount(0);
    // Back and Escape close only ⋯, the selection stays.
    await expect.poll(() => layers(a)).toBe(2);
    await a.goBack();
    await expect(a.getByRole('menu')).toHaveCount(0);
    await expect(bar.getByTestId('batch-count')).toHaveText('1');
    await expect.poll(() => layers(a)).toBe(1);
    await bar.getByTestId('batch-more').tap();
    await expect(a.getByRole('menu')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByRole('menu')).toHaveCount(0);
    await expect(bar.getByTestId('batch-count')).toHaveText('1');
    await expect.poll(() => layers(a)).toBe(1);
    // An item: the menu's entry and the selection's both go.
    await bar.getByTestId('batch-more').tap();
    await a.getByRole('menuitem', { name: 'Mark as done' }).tap();
    await expect(bar).toHaveCount(0);
    await expect.poll(() => layers(a)).toBe(0);
    await ctx.close();
  },
);

test("phone: holding a task that can't be dragged selects it, not its text, and moving on says why", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-nodrag-${Date.now()}`);
  for (const title of ['Low one !low', 'High one !high']) await addTask(a, title);
  // Sorted by title with no groups: a drop could change nothing, so there's no dragging.
  await viewOptions(a);
  await viewChoice(a, 'Group', 'None');
  await viewChoice(a, 'Sort', 'Title');
  await a.keyboard.press('Escape');
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 800 });
  const cdp = await ctx.newCDPSession(a);
  const row = tasks(a).filter({ hasText: 'High one' });
  const { x, y } = await stillPoint(row.getByTestId('task-title'));
  const at = (dy: number) => [{ x, y: y + dy }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  // Held: Chromium's long press is a contextmenu (headless sends none by itself). It selects the
  // task, as a drag would start elsewhere; the browser selects no text (none can be).
  await row
    .getByTestId('task-title')
    .dispatchEvent('contextmenu', { bubbles: true, cancelable: true });
  await expect(a.getByTestId('batch-bar').getByTestId('batch-count')).toHaveText('1');
  await expect(row).toHaveCSS('user-select', 'none');
  await expect(toast(a, 'Dragging is disabled here')).toHaveCount(0);
  for (const dy of [10, 25, 40])
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(dy) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(toast(a, 'Dragging is disabled here: the tasks are sorted by title')).toBeVisible();
  // All of it shows, on two lines (one cut off the reason).
  const words = toast(a, 'Dragging is disabled here').locator('.line-clamp-2');
  expect(await words.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  if (process.env.NOTE_SHOT) await a.screenshot({ path: process.env.NOTE_SHOT });
  await ctx.close();
});

test(
  'phone details: a long description pushes the comments down instead of running into them',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-longdesc-${Date.now()}`, (s) => s.tasks(s.inbox, ['Long one']));
    await a.setViewportSize({ width: 390, height: 800 });
    await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
    const detail = a.getByTestId('task-detail');
    const description = detail.getByLabel('Description');
    await description.fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n'));
    // No comments yet: the field is behind ⋯ → Add a comment.
    await expect(detail.getByTestId('comments')).toHaveCount(0);
    await fromMore(a, 'add-comment');
    const comments = detail.getByTestId('comments');
    // Back up to the top (the title row stays in sight: sticky).
    const toTop = () =>
      detail.locator('[data-sheet-scroll]').evaluate((el) => el.scrollTo({ top: 0 }));
    const below = async () => {
      const d = (await description.boundingBox())!;
      const c = (await comments.boundingBox())!;
      return c.y - (d.y + d.height);
    };
    await expect.poll(below).toBeGreaterThanOrEqual(0);
    // The comment field can be reached and typed into.
    const input = detail.getByRole('textbox', { name: 'Add a comment' });
    await input.scrollIntoViewIfNeeded();
    await input.fill('Looks good');
    await expect(input).toHaveText('Looks good');
    await detail.getByRole('button', { name: 'Send comment' }).click();
    // Done writing (while writing, the field sticks to the bottom instead: comment-bar.spec).
    await input.blur();
    // A chip says there's a comment; nothing new, a tap goes down to it and the reply field
    // (dz8wcSxX).
    const jump = detail.getByTestId('comments-jump');
    await expect(jump).toHaveText('1');
    await toTop();
    await jump.click();
    await expect(input).toBeFocused();
    await expect(detail.getByTestId('comment')).toBeInViewport();
    await input.blur();
    // Scrolled up, the latest comment sticks to the bottom; a tap shows it.
    await toTop();
    const latest = detail.getByTestId('comments-latest');
    await expect(latest).toBeVisible();
    await expect(latest).toContainText('Looks good');
    await latest.click();
    await expect(detail.getByTestId('comment')).toBeInViewport();
    await expect(latest).toHaveCount(0);

    // Open in place in the list, the comments are just below in the card: nothing sticks to the
    // bottom of the list (it floated over the description there).
    await a.goBack();
    await a.evaluate(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await a.reload();
    await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
    const card = a.getByTestId('inline-detail');
    await expect(card.getByTestId('comments')).toHaveCount(1);
    await card.getByLabel('Title').scrollIntoViewIfNeeded();
    await expect(card.getByTestId('comment')).not.toBeInViewport();
    await expect(a.getByTestId('comments-latest')).toHaveCount(0);
    await ctx.close();
  },
);

test("phone: a long press doesn't open the browser's menu, except in fields", async ({
  browser,
}) => {
  const fire = (l: Locator) =>
    l.evaluate(
      (el) => !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    );
  for (const touch of [true, false]) {
    const ctx = await browser.newContext(touch ? { hasTouch: true, isMobile: true } : {});
    const a = await ctx.newPage();
    await setUp(a, `e2e-ctxmenu-${touch}-${Date.now()}`);
    if (touch) await touchAgain(a);
    const field = touch
      ? a.getByTestId('new-task-sheet').getByLabel('Title')
      : a.getByTestId('new-task-card').getByLabel('Title');
    if (touch) {
      await a.setViewportSize({ width: 390, height: 800 });
      // Tapped: a click moves a mouse, and then it's no touch-only device any more.
      await a.getByRole('button', { name: 'Add a task' }).tap();
    } else await a.getByTestId('empty-new-task').click();
    await field.fill('Hold me');
    // Never in a field; elsewhere prevented on touch screens only.
    expect(await fire(field)).toBe(false);
    await field.press('Enter');
    if (touch) await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
    // (Tasks have the app's own menu on desktop, so there it's prevented anyway.)
    if (touch)
      expect(await fire(tasks(a).filter({ hasText: 'Hold me' }).getByTestId('task-title'))).toBe(
        true,
      );
    expect(await fire(a.locator('main h1').first())).toBe(touch);
    await ctx.close();
  }
});

test('phone task sheet: the title shows above a long description; a tap in the empty room below writes on in it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-sheet-title-${Date.now()}`, (s) => s.tasks(s.inbox, ['Long one', 'Roomy']));
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('task-sheet');

  // The title above a long description.
  await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
  await sheet
    .getByLabel('Description')
    .fill(Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n'));
  await sheet.getByLabel('Description').blur();
  await a.waitForTimeout(1000);
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0, { timeout: 3000 });
  // Opened again, half high: the title is there, not squeezed away by the description.
  await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
  const title = sheet.getByLabel('Title');
  await expect(title).toHaveValue('Long one');
  await a.waitForTimeout(500);
  expect((await title.boundingBox())!.height).toBeGreaterThan(20);
  // Full height, the footer (Done) is inside the screen, not under its bottom edge.
  await sheet.getByLabel('Description').focus();
  await a.waitForTimeout(600);
  const bottom = (await sheet.locator('[data-sheet-footer]').boundingBox())!;
  expect(bottom.y + bottom.height).toBeLessThanOrEqual(800.5);
  await sheet.getByLabel('Description').blur();
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0, { timeout: 3000 });

  // A tap in the empty room below the details writes on in the description.
  await tasks(a).filter({ hasText: 'Roomy' }).getByTestId('task-title').click();
  const description = sheet.getByLabel('Description');
  await description.fill('Some words');
  await sheet.getByLabel('Title').focus();
  await a.waitForTimeout(600);
  // Full height now: well below the text is empty room of the sheet.
  const d = (await description.boundingBox())!;
  const footer = (await sheet.locator('[data-sheet-footer]').boundingBox())!;
  expect(footer.y - (d.y + d.height)).toBeGreaterThan(200);
  await a.touchscreen.tap(200, footer.y - 60);
  await expect(description).toBeFocused();
  await a.keyboard.type(' and more');
  await expect(description).toHaveText('Some words and more');
  // The title still takes its own taps.
  await sheet.getByLabel('Title').tap({ position: { x: 6, y: 8 } });
  await expect(sheet.getByLabel('Title')).toBeFocused();
  // Opened again half high, a tap beside the sheet still closes it.
  await sheet.getByLabel('Title').blur();
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0, { timeout: 3000 });
  await tasks(a).filter({ hasText: 'Roomy' }).getByTestId('task-title').tap();
  await expect(sheet.getByLabel('Title')).toHaveValue('Roomy');
  let top = -1;
  for (let last = -2; top !== last; await a.waitForTimeout(150)) {
    last = top;
    top = Math.round((await sheet.boundingBox())!.y);
  }
  expect(top).toBeGreaterThan(250);
  await a.touchscreen.tap(200, top / 2);
  await expect(sheet).toHaveCount(0, { timeout: 3000 });
  await ctx.close();
});

test(
  'phone task sheet, half open: nothing of the details shows through the bottom row over them',
  { tag: '@visual' },
  async ({ browser }) => {
    // jnl3cJF3: half open, the bottom row stays at the screen's bottom over the details, which ran
    // under its buttons, in the sheet's glass.
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, colorScheme: 'dark' });
    const a = await ctx.newPage();
    const body = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} with some words in it`).join(
      '\n\n',
    );
    await setUp(a, `e2e-sheet-foot-${Date.now()}`, (s) =>
      s.tasks(s.inbox, [{ title: 'Long one', body }]),
    );
    await a.setViewportSize({ width: 390, height: 800 });
    await touchAgain(a);
    const sheet = a.locator('[data-sheet]').filter({ has: a.getByTestId('detail-title-row') });
    await tasks(a).filter({ hasText: 'Long one' }).first().tap();
    await expect(a.getByText('Line 30 with').first()).toBeAttached();
    await expect(sheet).toHaveAttribute('data-half');
    await settled(a);
    const footer = sheet.locator('[data-sheet-footer]');
    const scroller = sheet.locator('[data-sheet-scroll]');
    // The details reach under the bottom row
    const f = (await footer.boundingBox())!;
    const s = (await scroller.boundingBox())!;
    expect(s.y + s.height).toBeGreaterThan(f.y + f.height / 2);
    // (From its band down: above it, what scrolls fades out under the row, fIfRS3I6.)
    const band = footer.locator('[data-place-band]');
    const shot = () => band.screenshot({ animations: 'disabled', caret: 'hide' });
    const over = await shot();
    await scroller.evaluate((el) => (el.style.visibility = 'hidden'));
    const bare = await shot();
    expect(over.equals(bare), 'the details show through the bottom row').toBe(true);
    await ctx.close();
  },
);

test('phone: a search result in another list, or a list from Go to, leaves no entry of the sheet behind', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-back-search-${Date.now()}`, async (s) =>
    s.open(await s.list('Projects', { tasks: ['Paint job'] })),
  );
  await a.setViewportSize({ width: 390, height: 800 });
  const heading = a.getByRole('heading', { level: 1 });
  // Go to's sheet closes as it shows the Inbox: one entry, the Inbox's.
  await phoneView(a, 'Inbox');
  await expect(heading).toHaveText('Inbox');
  await a.getByTestId('fab-go').tap();
  await a.getByTestId('nav-search').tap();
  const search = a.getByTestId('fs-float');
  await search.getByTestId('fs-input').fill('Paint job');
  await search
    .locator('[data-testid="fs-result"][data-fs-kind="task"]', { hasText: 'Paint job' })
    .tap();
  await expect(search).toBeHidden();
  await expect(heading).toHaveText('Projects');
  await expect(a).toHaveURL(/\/t\//);
  // Back: the Inbox, where the search was (not its sheet's entry, the Inbox under the URL).
  await a.goBack();
  await expect(heading).toHaveText('Inbox');
  await expect(a).toHaveURL(/\/$/);
  await expect(tasks(a)).toHaveCount(0);
  // Back again: Projects, the list before.
  await a.goBack();
  await expect(heading).toHaveText('Projects');
  await expect(tasks(a)).toHaveText([/Paint job/]);
  await ctx.close();
});

test('phone: Back closes any open sheet or dialog first, the top one; closed in the app, Back navigates', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-backany-${Date.now()}`, (s) => s.tasks(s.inbox, ['Sheets']));
  await a.setViewportSize({ width: 390, height: 800 });
  const heading = a.getByRole('heading', { level: 1 });
  await phoneView(a, 'Today');
  await phoneView(a, 'Inbox');
  await expect(heading).toHaveText('Inbox');

  // The new-task sheet, the bar's cards: Back closes them and stays in the Inbox.
  await a.getByRole('button', { name: 'Add a task' }).click();
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await expect(heading).toHaveText('Inbox');
  await a.getByTestId('fab-places').click();
  await expect(a.getByTestId('nav-menu-places')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  await expect(heading).toHaveText('Inbox');

  // A picker over the task sheet: Back closes the picker, then the sheet, then goes to Today.
  await tasks(a).filter({ hasText: 'Sheets' }).getByTestId('task-title').click();
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('detail-more').click();
  await expect(a.getByTestId('more-sheet')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('more-sheet')).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await a.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(heading).toHaveText('Inbox');
  await expect(a).not.toHaveURL(/\/t\//);

  // Closed in the app, its entry is left: the task sheet (Escape) and Browse's card, then Back
  // goes to Today right away, not to the task again.
  await tasks(a).filter({ hasText: 'Sheets' }).getByTestId('task-title').click();
  await expect(sheet).toBeVisible();
  await expect(a).toHaveURL(/\/t\//);
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(a).not.toHaveURL(/\/t\//);
  await a.getByTestId('fab-places').click();
  await expect(a.getByTestId('nav-menu-places')).toBeVisible();
  // (The probe sees the open one, so its 0 below means something.)
  await expect.poll(() => layers(a)).toBe(1);
  await a.getByTestId('fab-places').click();
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  await expect.poll(() => layers(a)).toBe(0);
  await a.goBack();
  await expect(heading).toHaveText('Today');
  await expect(sheet).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.open-details
test('phone: a task opens in place in the list, Back or a tap beside it closes it, a swipe up full screen', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `e2e-inline-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['First', 'Second', 'Third']) {
    await a.getByRole('button', { name: 'Add a task' }).tap();
    await a.getByTestId('new-task-card').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  }
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['First', 'Second', 'Third']);
  const card = a.getByTestId('inline-detail');
  const sheet = a.getByTestId('task-sheet');
  const open = async (title: string) => {
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').tap();
    await expect(card.getByLabel('Title')).toHaveValue(title);
    // Its entry: the URL follows a moment after the card shows (Back before it leaves the list).
    await expect(a).toHaveURL(/\/t\//);
  };

  // A tap opens it as a card over its row, no sheet; the rows around it step back.
  await open('Second');
  await expect(sheet).toHaveCount(0);
  await expect(a).toHaveURL(/\/t\//);
  // The page's header stays: the card fits under it (it steps aside only for one that needs its
  // room, DgFuMRL1; e2e-motion/card-room.spec.ts). Where it is is said at the start of its bottom
  // row (fIfRS3I6), not on a line above its title (TcqLlDZh).
  const pageTop = a.locator('[data-page-top]');
  await a.waitForTimeout(600);
  await expect(pageTop).not.toHaveAttribute('data-away');
  await expect(card.getByTestId('detail-place')).toHaveText(/Inbox/);
  // Its title where its row's is (2c: the card over its row, below the one above it).
  const over = async () => {
    const above = (await tasks(a).filter({ hasText: 'First' }).boundingBox())!;
    const title = (await tasks(a)
      .filter({ hasText: 'Second' })
      .getByTestId('task-title')
      .boundingBox())!;
    const field = (await card.getByLabel('Title').boundingBox())!;
    const box = (await card.boundingBox())!;
    return box.y > above.y + above.height / 2 && Math.abs(field.y - title.y) < 12;
  };
  await expect.poll(over).toBe(true);
  await a.waitForTimeout(800);
  await a.screenshot({ path: test.info().outputPath('inline.png') });
  await expect.poll(() => steppedBack(tasks(a).filter({ hasText: 'First' }))).toBe(true);
  // Touch sizes: the bottom row's buttons are big. The card holds all of them, ⊕ too, and the
  // bottom bar has stepped aside (iDcuiHdM). No enlarge button: a swipe up does that (VBFnoNnj).
  expect((await card.getByTestId('detail-more').boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await expect(card.getByTestId('detail-expand')).toHaveCount(0);
  await expect(a.getByTestId('nav-bar')).toBeHidden();
  await card.getByTestId('detail-more').tap();
  await expect(a.getByTestId('more-move')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('more-move')).toHaveCount(0);
  await expect(card).toBeVisible();
  // Also while typing in it (the keyboard up): the tap keeps the field until it has done its part.
  const typing = card.locator('[data-detail-title]');
  await typing.focus();
  await card.getByTestId('detail-more').tap();
  await expect(a.getByTestId('more-move')).toBeVisible();
  await expect(typing).not.toBeFocused();
  await a.goBack();
  await expect(a.getByTestId('more-move')).toHaveCount(0);
  await expect(card).toBeVisible();

  // Back closes it, and the rows come back, the header too (back in the layout once it's in).
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(a).not.toHaveURL(/\/t\//);
  await expect(pageTop).not.toHaveAttribute('data-away');
  await expect(pageTop).not.toHaveAttribute('data-back');
  await expect(a.getByRole('heading', { level: 1 })).toBeInViewport();
  await expect.poll(() => steppedBack(tasks(a).filter({ hasText: 'First' }))).toBe(false);
  // So does a tap beside the tasks, or on another row (which doesn't open).
  await open('Third');
  await a.touchscreen.tap(200, 700);
  await expect(card).toHaveCount(0);
  await open('Third');
  // (Where the row shows, under the scrim: the tap is the scrim's.)
  const first = (await tasks(a)
    .filter({ hasText: 'First' })
    .getByTestId('task-title')
    .boundingBox())!;
  await a.touchscreen.tap(first.x + 10, first.y + first.height / 2);
  await expect(card).toHaveCount(0);
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);

  // A swipe up makes the card full screen (no sheet), one down a card again; closed, it opens as
  // a card next time.
  await open('First');
  await swipeFull(a, card);
  await expect.poll(async () => (await card.boundingBox())!.y).toBeLessThan(5);
  await expect(sheet).toHaveCount(0);
  await expect(card.getByTestId('detail-expand')).toHaveCount(0);
  await swipeCard(a, card);
  await a.goBack();
  await expect(card).toHaveCount(0);
  await open('Second');
  await expect(card).toHaveAttribute('data-state', 'card');

  // The empty space beside a short title opens it too.
  await a.goBack();
  await expect(card).toHaveCount(0);
  const row = (await tasks(a).filter({ hasText: 'Third' }).boundingBox())!;
  await a.touchscreen.tap(row.x + row.width - 20, row.y + row.height / 2);
  await expect(card.getByLabel('Title')).toHaveValue('Third');
  // Long, it's no taller than half the screen (2c; a swipe up makes it full screen): what it
  // holds scrolls, its bottom row stays in view.
  await card
    .getByLabel('Description')
    .fill(Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n'));
  // Closed while typing: what was typed is kept.
  await a.goBack();
  await expect(card).toHaveCount(0);
  await open('Third');
  await expect(card.getByLabel('Description')).toContainText('Line 60');
  await expect
    .poll(async () => {
      const more = (await card.getByTestId('detail-more').boundingBox())!;
      const box = (await card.boundingBox())!;
      return more.y + more.height <= box.y + box.height && more.y > 0;
    })
    .toBe(true);
  expect(
    await card
      .getByTestId('inline-scroll')
      .evaluate((el) => el.scrollHeight > el.clientHeight + 10),
  ).toBe(true);
  // Scrolled, its title sticks at the top; a tap on it writes in it where it is, not scrolled
  // back up to it (fIfRS3I6).
  const scroller = card.getByTestId('inline-scroll');
  const title = card.getByTestId('inline-title');
  await expect(title).not.toHaveAttribute('data-stuck');
  await scroller.evaluate((el) => (el.scrollTop = 400));
  await expect(title).toHaveAttribute('data-stuck', '');
  await settled(a);
  const field = card.getByLabel('Title');
  await field.tap({ position: { x: 20, y: 8 } });
  await expect(field).toBeFocused();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  // Written in, it shows whole.
  await expect(title).not.toHaveAttribute('data-stuck');
  await field.blur();
  // Scrolled away, starting to type brings the whole card back into view.
  await a.evaluate(() => {
    const el = document.querySelector('[data-testid=inline-detail]')!;
    for (let p = el.parentElement; p; p = p.parentElement)
      if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return void (p.scrollTop += 300);
  });
  await card.getByLabel('Title').focus();
  await expect
    .poll(async () => {
      const box = (await card.boundingBox())!;
      return box.y >= 0 && box.y + box.height <= 800;
    })
    .toBe(true);

  // View options (the header's View): Sheet, and a tap opens the sheet as before.
  await a.goBack();
  await openViewSheet(a);
  await a
    .getByRole('radiogroup', { name: 'Tasks open' })
    .getByRole('radio', { name: 'Sheet' })
    .tap();
  await a.goBack();
  await tasks(a).filter({ hasText: 'Second' }).getByTestId('task-title').tap();
  await expect(sheet.getByLabel('Title')).toHaveValue('Second');
  await expect(card).toHaveCount(0);
  await ctx.close();
});

test('phone: Copy link in the task sheet copies a link that opens the task', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-copylink-${Date.now()}`, (s) => s.tasks(s.inbox, ['Share me']));
  await a.setViewportSize({ width: 390, height: 800 });
  await tasks(a).filter({ hasText: 'Share me' }).getByTestId('task-title').click();
  const sheet = a.getByTestId('task-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('detail-more').click();
  await a.getByTestId('more-copy-link').click();
  await expect(a.getByTestId('more-copy-link')).toHaveText(/Copied/);
  await expect(a.getByTestId('more-copy-link')).toHaveCount(0);
  const link = await a.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/t\/[0-9A-Za-z]{8}$/);
  await a.goto(link);
  await expect(a.getByTestId('task-sheet').getByLabel('Title')).toHaveValue('Share me');
  await ctx.close();
});

test('phone: New has the desktop’s rows in its order, no hairlines; Board in New list starts a board (8eC7tjR2, zmhqYSSn)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-new-sheet-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const box = await allLists(a);
  await box.getByTestId('sidebar-new').click();
  const sheet = a.getByTestId('new-sheet');
  await expect
    .poll(() =>
      sheet
        .locator('[data-sheet-scroll] > *')
        .evaluateAll((els) =>
          els.map((e) =>
            e.getAttribute('role') === 'separator' ? '—' : e.getAttribute('data-testid'),
          ),
        ),
    )
    .toEqual(['new-area', 'new-list', 'new-filter']);
  await sheet.getByTestId('new-list').click();
  const editor = a.getByRole('dialog', { name: 'New list' });
  await expect(editor).toBeVisible();
  await editor.getByTestId('list-kind-board').click();
  await expect(editor.getByTestId('list-icon-button').locator('[data-list-icon]')).toHaveAttribute(
    'data-list-icon',
    'square-kanban',
  );
  await ctx.close();
});

test('phone: a new list is a sheet, name first; the icon and colour in a sheet over it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-new-list-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const box = await allLists(a);
  await box.getByTestId('sidebar-new').click();
  await a.getByTestId('new-sheet').getByTestId('new-list').click();
  const sheet = a.getByTestId('list-editor');
  await expect(sheet.getByLabel('Name', { exact: true })).toBeFocused();
  await a.keyboard.type('Lisbon trip');
  await sheet.getByRole('button', { name: 'Icon and colour' }).click();
  // Over the editor, which stays (Xt2CW60h); Back is back at it
  const picker = a.getByTestId('list-icon-sheet');
  await picker
    .getByRole('radiogroup', { name: 'Colour' })
    .getByRole('radio', { name: 'Green' })
    .click();
  // Browsing shows the everyday groups only; search finds every icon, and one in no group is still
  // there, picked, when the picker opens again
  await picker.getByTestId('icon-search').fill('biohazard');
  await picker.getByRole('radio', { name: 'biohazard' }).click();
  await a.goBack();
  await expect(picker).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Icon and colour' }).click();
  await expect(picker.getByRole('radio', { name: 'biohazard' })).toBeChecked();
  await picker.getByRole('button', { name: 'Travel' }).click();
  await expect(picker.getByRole('radio', { name: 'biohazard' })).toHaveCount(0);
  await picker.getByRole('radio', { name: 'plane' }).click();
  await expect(sheet).toBeVisible();
  await a.goBack();
  await expect(picker).toHaveCount(0);
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Lisbon trip');
  const create = sheet.getByRole('button', { name: 'Create list' });
  await expect(create).toBeInViewport();
  await create.click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText(/Lisbon trip/);
  await ctx.close();
});

// @feature:tasks.add
test('phone, Inline: + writes the new task in a card where it goes, floating when that is far (scrolled to once added)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  // Once: a reload keeps what the test sets later.
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `e2e-new-card-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  const card = a.getByTestId('new-task-card');
  const title = card.getByLabel('Title');

  // In the list, at its end: no sheet; typing, the round buttons step aside; Enter adds.
  await a.getByTestId('fab-add').click();
  await expect(card).toBeVisible();
  await expect(card).not.toHaveAttribute('data-floating');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await expect(title).toBeFocused();
  await expect(a.getByTestId('fab-add')).toBeHidden();
  // Where it goes: its bottom row's place, as an open task's (fIfRS3I6).
  await expect(card.getByTestId('detail-place')).toBeVisible();
  // As a task open in place (iDcuiHdM): the list recedes under its veil (no shade over the whole page,
  // O9icEPVO), the card holds its own buttons with a round ✓ at the end, and the bottom bar steps
  // aside.
  await expect(a.locator('main[data-dim-rows]')).toHaveCount(1);
  await expect(a.locator('html')).not.toHaveAttribute('data-shade');
  await expect(card.getByTestId('detail-save')).toBeVisible();
  await expect(card.getByTestId('detail-more')).toBeVisible();
  await expect(a.getByTestId('nav-bar')).toBeHidden();
  // The ✓ adds it, and the bar comes back (Enter does too: the tests below).
  await title.fill('First');
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['First']);
  await expect(a.getByTestId('nav-bar')).toBeVisible();
  await expect(a.locator('main[data-dim-rows]')).toHaveCount(0);
  await expect(a.getByTestId('fab-add')).toBeVisible();

  // Back closes it, adding what's written, and stays in the view.
  await a.getByTestId('fab-add').click();
  await title.fill('Second');
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['First', 'Second']);
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');

  // A tap beside it does too; without a title, nothing is added. (The header steps aside while
  // it's open, qqQIPupP: beside it is the list's empty room.)
  await a.getByTestId('fab-add').click();
  await title.fill('Third');
  // Its last row is in the card, the ✓ at its end, on screen (CwhG3ZVR).
  const chips = (await card.getByTestId('detail-chips').boundingBox())!;
  const save = (await card.getByTestId('detail-save').boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(844);
  expect(chips.y).toBeLessThanOrEqual(save.y + save.height);
  await a.touchscreen.tap(200, 600);
  await expect(card).toHaveCount(0);
  await a.getByTestId('fab-add').click();
  await expect(card).toBeVisible();
  await a.touchscreen.tap(200, 600);
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['First', 'Second', 'Third']);

  // The + dragged above Second: let go, the card takes the room made for it and grows on from
  // there; Second never jumps back up in between.
  const plus = (await a.getByTestId('fab-add').boundingBox())!;
  const second = tasks(a).filter({ hasText: 'Second' });
  const row = (await second.boundingBox())!;
  await a.mouse.move(plus.x + plus.width / 2, plus.y + plus.height / 2);
  await a.mouse.down();
  await a.mouse.move(row.x + row.width / 2, row.y + row.height / 2 + 40, { steps: 5 });
  await a.mouse.move(row.x + row.width / 2, row.y + row.height / 4, { steps: 5 });
  await expect(a.getByTestId('add-drop-line')).toBeVisible();
  const gapped = (await second.boundingBox())!.y;
  const watch = a.evaluate(
    () =>
      new Promise<number>((done) => {
        let lowest = Infinity;
        const end = performance.now() + 600;
        const look = () => {
          const el = [...document.querySelectorAll('[data-testid=task]')].find((t) =>
            t.textContent?.includes('Second'),
          );
          if (el) lowest = Math.min(lowest, el.getBoundingClientRect().y);
          if (performance.now() < end) requestAnimationFrame(look);
          else done(lowest);
        };
        look();
      }),
  );
  await a.mouse.up();
  expect(await watch).toBeGreaterThanOrEqual(gapped - 1);
  await expect(card).toBeVisible();
  await expect(card).not.toHaveAttribute('data-floating');
  // Empty, a tap beside it closes it without adding anything.
  await a.touchscreen.tap(200, 600);
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['First', 'Second', 'Third']);
  // (The Back above didn't leave its entry behind: Back now leaves for the view before.)
  for (const t of ['4', '5', '6', '7', '8', '9']) {
    await a.getByTestId('fab-add').click();
    await title.fill(`Task ${t}`);
    await title.press('Enter');
    await expect(card).toHaveCount(0);
  }

  // At the top of a long list, its end is far: the card floats over the page and the list stays
  // where it is; once added, the list is scrolled to it at the end, where it goes (ZxXsCbuv,
  // HsQVRTru).
  await a.setViewportSize({ width: 390, height: 300 });
  await tasks(a).filter({ hasText: 'First' }).scrollIntoViewIfNeeded();
  await expect(tasks(a).filter({ hasText: 'Task 9' })).not.toBeInViewport();
  await a.getByTestId('fab-add').click();
  await expect(card).toHaveAttribute('data-floating');
  await expect(card).toBeInViewport();
  await expect(tasks(a).filter({ hasText: 'First' })).toBeInViewport();
  await title.fill('At the end');
  await title.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title').last()).toHaveText('At the end');
  await expect(tasks(a).getByTestId('task-title').last()).toBeInViewport();
  await a.setViewportSize({ width: 390, height: 800 });

  // In a view that isn't a list: in place too (an empty Today: at its top), into the Inbox.
  await phoneView(a, 'Today');
  await a.getByTestId('fab-add').click();
  await expect(card).not.toHaveAttribute('data-floating');
  await expect(a.getByTestId('smart-view').getByTestId('new-task-place')).toHaveCount(1);
  await expect(a.getByTestId('new-task-scrim')).toHaveCount(0);
  await title.fill('Water plants');
  await title.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Water plants']);

  // The Sheet setting keeps the sheet.
  await a.evaluate(() => localStorage.setItem('ensydo:phone-details', '"sheet"'));
  await a.reload();
  await a.getByTestId('fab-add').click();
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  await expect(card).toHaveCount(0);
  await ctx.close();
});

test('phone: dragging tasks by touch: held still selects, Cancel in the corner, several go as one', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-touch-drag-${Date.now()}`);
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['One', 'Two', 'Three', 'Four']) {
    await a.getByRole('button', { name: 'Add a task' }).tap();
    await a.getByTestId('new-task-sheet').getByLabel('Title').fill(title);
    await a.getByTestId('new-task-sheet').getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
  }
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['One', 'Two', 'Three', 'Four']);
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const at = async (title: string) => {
    // The list's row: the copy of one just let go may still be landing on it.
    const box = (await tasks(a)
      .and(a.locator('[data-testid=task]:not([data-dnd-overlay] *)'))
      .filter({ hasText: title })
      .getByTestId('task-title')
      .boundingBox())!;
    return { x: box.x + 20, y: box.y + box.height / 2 };
  };
  /** Holds a task until it's lifted, then moves the finger to `to` in steps (no let go). */
  const lift = async (title: string) => {
    await landed(a);
    const p = await at(title);
    await touch('touchStart', p.x, p.y);
    await expect(a.getByTestId('drag-cancel')).toBeVisible();
    return p;
  };
  /** Moves the finger in steps, then rests there a moment (moves are taken once a frame). */
  const moveTo = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    for (let i = 1; i <= 8; i++)
      await touch(
        'touchMove',
        from.x + ((to.x - from.x) * i) / 8,
        from.y + ((to.y - from.y) * i) / 8,
      );
    for (const d of [1, 0]) {
      await a.waitForTimeout(50);
      await touch('touchMove', to.x + d, to.y);
    }
  };

  // The list's rows, not the copy that follows the finger
  const titles = () =>
    a.locator('[data-testid=task]:not([data-dnd-overlay] *) [data-testid=task-title]');
  const bar = a.getByTestId('batch-bar');

  // Lifted, nothing else moves: the rows stay where they were.
  const ys = () => titles().evaluateAll((els) => els.map((e) => e.getBoundingClientRect().y));
  await settled(a);
  const before = await ys();
  const p = await lift('Two');
  expect(await ys()).toEqual(before);
  // Let go at once: nothing, not even a selection (it takes 1.5 s held still).
  await touch('touchEnd');
  await expect(a.getByTestId('drag-cancel')).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await lift('Two');
  await a.waitForTimeout(1400);
  // Let go without moving after that: selected, nothing moved, no details opened.
  await touch('touchEnd');
  await expect(bar.getByTestId('batch-count')).toHaveText('1');
  await expect(a.getByTestId('drag-cancel')).toHaveCount(0);
  await expect(titles()).toHaveText(['One', 'Two', 'Three', 'Four']);
  await expect(a.getByTestId('task-sheet')).toHaveCount(0);
  await a.goBack();
  await expect(bar).toHaveCount(0);

  // Moved: a drag, and no selection.
  const end = await at('Four');
  await lift('One');
  await moveTo(p, { x: end.x, y: end.y + 12 });
  await touch('touchEnd');
  await expect(titles()).toHaveText(['Two', 'Three', 'Four', 'One']);
  await expect(bar).toHaveCount(0);

  // Over Cancel: everything shows where it was, and stays there.
  const start = await lift('Two');
  await moveTo(start, await at('Four'));
  const cancel = a.getByTestId('drag-cancel');
  const c = (await cancel.boundingBox())!;
  await moveTo(await at('Four'), { x: c.x + c.width / 2, y: c.y + c.height / 2 });
  await expect(cancel).toHaveAttribute('data-active');
  await expect(titles()).toHaveText(['Two', 'Three', 'Four', 'One']);
  await touch('touchEnd');
  await expect(cancel).toHaveCount(0);
  await expect(titles()).toHaveText(['Two', 'Three', 'Four', 'One']);
  await expect(bar).toHaveCount(0);

  // Several selected: dragged as one ("2 tasks"), the other hides meanwhile.
  await lift('Two');
  await a.waitForTimeout(1400);
  await touch('touchEnd');
  await tasks(a).filter({ hasText: 'Four' }).getByTestId('task-title').tap();
  await expect(bar.getByTestId('batch-count')).toHaveText('2');
  const from = await lift('Two');
  await moveTo(from, { x: from.x, y: from.y + 6 });
  await expect(a.getByTestId('drag-many')).toContainText('2 tasks');
  await expect(tasks(a).filter({ hasText: 'Four' })).toBeHidden();
  const last = await at('One');
  await moveTo({ x: from.x, y: from.y + 6 }, { x: last.x, y: last.y + 12 });
  await touch('touchEnd');
  await expect(titles()).toHaveText(['Three', 'One', 'Two', 'Four']);
  await ctx.close();
});

test('phone: Ctrl+Enter adds a new task, the Move button opens the place sheet, Undo grows out of the pill', async ({
  browser,
}) => {
  // (With motion: it checks an animation.)
  const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `e2e-phone-move-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Sweep');
  await a.getByTestId('new-task-card').getByLabel('Title').press('Control+Enter');
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Sweep']);

  await tasks(a).filter({ hasText: 'Sweep' }).getByTestId('task-title').tap();
  const card = a.getByTestId('inline-detail');
  await card.getByTestId('detail-place').tap();
  await expect(a.getByTestId('place-sheet')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('place-sheet')).toHaveCount(0);
  await card.getByLabel('Title').press('Control+Enter');
  await expect(card).toHaveCount(0);

  // Deleting: Undo shows over the bar (the 5C pill grows no ends); the pill doesn't move.
  // (Where the bar rests: it slides back in as the card closes, still on its way once the card
  // is gone.)
  const fabTools = a.getByTestId('fab-slot-0');
  await expect
    .poll(async () => {
      const y = (await fabTools.boundingBox())!.y;
      await a.waitForTimeout(150);
      return Math.abs((await fabTools.boundingBox())!.y - y);
    })
    .toBeLessThan(0.5);
  const tools = (await fabTools.boundingBox())!;
  await tasks(a).filter({ hasText: 'Sweep' }).getByTestId('task-title').tap();
  await card.getByTestId('detail-more').tap();
  await a.getByTestId('more-sheet').getByTestId('detail-delete').tap();
  await expect(toast(a, 'moved to the trash').getByRole('button', { name: 'Undo' })).toBeVisible();
  const undo = a.getByTestId('undo-dock').getByTestId('undo');
  const bar = a.getByTestId('nav-bar');
  await expect
    .poll(async () => {
      const [box, pill] = [(await undo.boundingBox())!, (await bar.boundingBox())!];
      return box.y + box.height <= pill.y;
    })
    .toBe(true);
  // (Once the bar's own buttons are back: they come in as the card closes.)
  await expect
    .poll(async () => Math.round((await fabTools.boundingBox())!.x))
    .toBe(Math.round(tools.x));
  // Nothing to show elsewhere: no end on the right.
  await expect(a.getByTestId('undo-show')).toHaveCount(0);
  await a.screenshot({ path: test.info().outputPath('toast-phone.png') });
  await ctx.close();
});

test(
  'phone: + dragged from a section heading onto its first task keeps the same room',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-fab-heading-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Project', {
          sections: ['Doing'],
          tasks: ['Idea', { title: 'First', section: 'Doing' }],
        }),
      ),
    );
    await expect(tasks(a).filter({ hasText: 'First' })).toBeVisible();
    await a.setViewportSize({ width: 390, height: 800 });
    await phoneView(a, 'Project');

    const heading = (await a.getByTestId('section').boundingBox())!;
    const first = (await tasks(a).filter({ hasText: 'First' }).boundingBox())!;
    const add = (await a.getByTestId('fab-add').boundingBox())!;
    await a.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
    await a.mouse.down();
    await a.mouse.move(200, heading.y + heading.height / 2, { steps: 8 });
    const ghost = a.getByTestId('add-drop-line');
    await expect(ghost).toBeVisible();
    await a.waitForTimeout(400);
    // Marked, to see whether it's still the same outline (not taken away and brought in again).
    await ghost.evaluate((el) => (el.dataset.mark = '1'));
    const at = (await ghost.boundingBox())!;
    // Onto the top of where the section's first task was (the outline's now): the same room,
    // nothing moves.
    await a.mouse.move(200, first.y + first.height / 4, { steps: 4 });
    await a.waitForTimeout(100);
    await expect(ghost).toHaveAttribute('data-mark', '1');
    expect((await ghost.boundingBox())!.y).toBeCloseTo(at.y, 0);
    await a.mouse.move(200, heading.y + heading.height / 2, { steps: 4 });
    await a.waitForTimeout(100);
    await expect(ghost).toHaveAttribute('data-mark', '1');
    expect((await ghost.boundingBox())!.y).toBeCloseTo(at.y, 0);
    await a.mouse.up();
    await ctx.close();
  },
);

test(
  'debug: Animation speed slows every animation down (a new task card unfolding)',
  { tag: '@visual' },
  async ({ browser }) => {
    // (With motion: it checks an animation.)
    const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await a.addInitScript(() => {
      localStorage.setItem('ensydo:animation-speed', '"0.25"');
      localStorage.setItem('ensydo:phone-details', '"inline"');
    });
    await setUp(a, `e2e-anim-speed-${Date.now()}`);
    await a.setViewportSize({ width: 390, height: 800 });
    await phoneView(a, 'Inbox');
    // How long the card keeps growing after + is tapped (normally 360 ms; four times that here).
    // Its height, or what's cut off it: the compositor variant (on by default now) lays
    // the card out whole at once and unfolds it with a clip-path.
    const grown = a.evaluate(
      () =>
        new Promise<number>((done) => {
          const t0 = performance.now();
          let last = '';
          let since = t0;
          const step = () => {
            const card = document.querySelector<HTMLElement>('[data-testid=new-task-card]');
            const h = card && `${card.offsetHeight} ${getComputedStyle(card).clipPath}`;
            if (h && h !== last) {
              last = h;
              since = performance.now();
            }
            if (performance.now() - since > 400 && last) done(since - t0);
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }),
    );
    await a.getByTestId('fab-add').click();
    expect(await grown).toBeGreaterThan(1000);
    await ctx.close();
  },
);

test('phone: + dragged down a list ticks once for each spot the new task can go', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    const w = window as unknown as { ticks: number };
    w.ticks = 0;
    Object.defineProperty(navigator, 'vibrate', { value: () => (w.ticks++, true) });
  });
  await setUp(a, `e2e-fab-ticks-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  // (Added at the end: One ends up on top.)
  for (const t of ['One', 'Two', 'Three', 'Four']) {
    await a.getByTestId('fab-add').click();
    const title = a.getByLabel('Title').last();
    await title.fill(t);
    await title.press('Enter');
    await expect(tasks(a).filter({ hasText: t })).toBeVisible();
  }
  await a.keyboard.press('Escape');
  await a.waitForTimeout(500);
  const one = (await tasks(a).filter({ hasText: 'One' }).boundingBox())!;
  const add = (await a.getByTestId('fab-add').boundingBox())!;
  await a.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
  await a.mouse.down();
  await a.mouse.move(200, one.y + 4, { steps: 10 });
  await expect(a.getByTestId('add-drop-line')).toBeVisible();
  await a.waitForTimeout(400);
  // From here: count the ticks, and the spots the outline goes to.
  await a.evaluate(() => ((window as unknown as { ticks: number }).ticks = 0));
  const ghost = a.getByTestId('add-drop-line');
  let spots = 0;
  let last = await ghost.evaluate((el) => el.style.top);
  // Slowly down over all four rows.
  for (let y = one.y + 4; y < one.y + one.height * 4; y += 6) {
    await a.mouse.move(200, y);
    const top = await ghost.evaluate((el) => el.style.top);
    if (top !== last) spots++;
    last = top;
  }
  await a.waitForTimeout(300);
  const ticks = await a.evaluate(() => (window as unknown as { ticks: number }).ticks);
  expect(spots).toBeGreaterThanOrEqual(3);
  expect(ticks).toBe(spots);
  await a.mouse.up();
  await ctx.close();
});

test('phone: + dragged to the Inbox target never targets the list on the way, and buzzes only for the press, the start and the target (pWfhCYJt)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    const w = window as unknown as { ticks: number };
    w.ticks = 0;
    Object.defineProperty(navigator, 'vibrate', { value: () => (w.ticks++, true) });
  });
  await setUp(a, `e2e-fab-inbox-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        tasks: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }, { title: 'Four' }],
      }),
    ),
  );
  await a.setViewportSize({ width: 390, height: 800 });
  await expect(tasks(a)).toHaveCount(4);
  await a.waitForTimeout(500);
  const add = (await a.getByTestId('fab-add').boundingBox())!;
  const x0 = add.x + add.width / 2;
  const y0 = add.y + add.height / 2;
  await a.evaluate(() => ((window as unknown as { ticks: number }).ticks = 0));
  await a.mouse.move(x0, y0);
  await a.mouse.down();
  await a.mouse.move(x0 - 4, y0 - 12, { steps: 3 });
  const inbox = a.getByTestId('add-drop-inbox');
  await expect(inbox).toBeVisible();
  const box = (await inbox.boundingBox())!;
  const x1 = box.x + box.width / 2;
  const y1 = box.y + box.height / 2;
  // Along the way (a slightly bent path, as a thumb goes): the list's outline never shows.
  let line = 0;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    await a.mouse.move(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - 20 * Math.sin(Math.PI * t));
    line += await a.getByTestId('add-drop-line').count();
  }
  expect(line, 'the list was targeted on the way').toBe(0);
  await a.waitForTimeout(200);
  const ticks = await a.evaluate(() => (window as unknown as { ticks: number }).ticks);
  expect(ticks, 'press, drag start, Inbox').toBe(3);
  await a.mouse.up();
  await ctx.close();
});

test("phone: Search and Browse are felt as the bar's buttons are", async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  // Each buzz's length: a browser's stand-in for the phone's effects (lib/haptics.ts: `press`
  // 14 ms, the virtual-key effect; `tick` 8 ms, the keyboard's, often not felt on the phone).
  await a.addInitScript(() => {
    const w = window as unknown as { buzzes: number[] };
    w.buzzes = [];
    Object.defineProperty(navigator, 'vibrate', {
      value: (ms: number) => (w.buzzes.push(ms), true),
    });
  });
  await setUp(a, `e2e-bar-buzzes-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  const buzzes = () => a.evaluate(() => (window as unknown as { buzzes: number[] }).buzzes);
  const none = () => a.evaluate(() => ((window as unknown as { buzzes: number[] }).buzzes = []));

  await test.step('phone: Search tapped again (for the keyboard) ticks once, as the first tap did (mjX6FMyu)', async () => {
    const ticks = async () => (await buzzes()).length;
    const go = a.getByTestId('fab-go');
    await none();
    await go.tap();
    await expect(a.getByTestId('nav-menu-go')).toBeVisible();
    expect(await ticks(), 'the first tap: one tick').toBe(1);
    await go.tap();
    // (Search itself, its field taking the keyboard.)
    await expect(a.getByTestId('fs-input')).toBeFocused();
    expect(await ticks(), 'the second tap: one more tick, not two').toBe(2);
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('nav-menu-go')).toHaveCount(0);
  });

  await test.step("phone: Inbox and Today picked in Browse are felt as the bar's own buttons are (5xveSMrt)", async () => {
    for (const [name, url] of [
      ['Today', /\/today$/],
      ['Inbox', /\/$/],
    ] as const) {
      await none();
      await a.getByTestId('fab-places').tap();
      const browse = a.getByTestId('nav-menu-places');
      await expect(browse).toBeVisible();
      await browse
        .getByRole('link', { name: new RegExp(`^${name}`) })
        .first()
        .tap();
      await expect(a).toHaveURL(url);
      await expect(browse).toHaveCount(0);
      expect(await buzzes(), `Browse, then ${name}: two presses`).toEqual([14, 14]);
    }
  });
  await ctx.close();
});

test('phone: a tap beside a task open in place only closes it (not a heading, not Back), the round buttons still work', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-inline-beside-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', { sections: ['Todo'], tasks: [{ title: 'Sweep', section: 'Todo' }] }),
    ),
  );
  await expect(tasks(a)).toHaveCount(1);
  await a.evaluate(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await a.setViewportSize({ width: 390, height: 800 });
  // Touch only from here (setUp's clicks moved a mouse).
  await a.reload();
  await expect(tasks(a)).toHaveCount(1);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const card = a.getByTestId('inline-detail');
  const heading = a.getByTestId('section').locator('[data-section-toggle]');
  /** A tap where `el` shows: while a card is open, under the scrim (the tap is the scrim's) */
  const tapAt = async (el: Locator) => {
    const box = (await el.boundingBox())!;
    await a.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };

  await tasks(a).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  // A touch the system takes over (Android's Back gesture, in from the edge) doesn't close it,
  // nor does one that moves (a scroll): only a tap.
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchStart' || type === 'touchMove' ? [{ x, y }] : [],
    });
  await touch('touchStart', 2, 600);
  await touch('touchMove', 30, 600);
  await touch('touchCancel');
  await touch('touchStart', 200, 650);
  await touch('touchMove', 200, 600);
  await touch('touchEnd');
  await a.waitForTimeout(300);
  await expect(card).toBeVisible();
  await tapAt(heading);
  await expect(card).toHaveCount(0);
  // The section stays open.
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await expect(tasks(a)).toHaveCount(1);
  // (A short card leaves the header where it is, DgFuMRL1.)
  await tasks(a).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  // Its entry comes a moment after the card shows: goBack waits for it (`data-writing`).
  await a.goBack();
  await expect(card).toHaveCount(0);
  // Nor a menu's ⋯ (they open as the finger lifts, before the click): the section's (the list's
  // is in the header, which steps aside). Once it's closed, it opens again.
  await expect(a.getByRole('dialog')).toHaveCount(0);
  for (const menu of [a.getByRole('button', { name: 'Section menu' })]) {
    await tasks(a).getByTestId('task-title').tap();
    await expect(card).toBeVisible();
    await tapAt(menu);
    await expect(card).toHaveCount(0);
    await a.waitForTimeout(300);
    await expect(a.getByRole('menu')).toHaveCount(0);
    await menu.tap();
    await expect(a.getByRole('menu')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByRole('menu')).toHaveCount(0);
  }
  // The same on the board: a column's ⋯ beside the card open in it.
  await openViewSheet(a);
  await a.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Board' }).tap();
  await a.goBack();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  const column = a.getByTestId('column').filter({ hasText: 'Todo' });
  await column.getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await tapAt(column.getByRole('button', { name: 'Section menu', exact: true }));
  await expect(card).toHaveCount(0);
  await a.waitForTimeout(300);
  await expect(a.getByRole('menu')).toHaveCount(0);
  await column.getByRole('button', { name: 'Section menu', exact: true }).tap();
  await expect(a.getByRole('menu')).toBeVisible();
  await a.keyboard.press('Escape');
  await openViewSheet(a);
  await a.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'List' }).tap();
  await a.goBack();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  // The bar steps aside meanwhile (lib/card-bar): the card's ✓ closes it, and the bar comes back
  // (+ starts a new task).
  await tasks(a).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await expect(a.getByRole('button', { name: 'Add a task' })).toBeHidden();
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  await a.getByRole('button', { name: 'Add a task' }).tap();
  await expect(a.getByTestId('new-task-card')).toBeVisible();
  await ctx.close();
});

test('phone: a task open in place moved to another list closes, the rows step forward again; the filter chips step back with them', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  // From the Inbox, as it was found (jq7iMcos).
  const errands = { path: '' };
  await setUp(a, `e2e-inline-move-${Date.now()}`, async (s) => {
    errands.path = (await s.list('Errands', { tasks: ['Shop', 'Mop'] })).path;
    await s.tasks(s.inbox, ['Sweep', 'Dust']);
  });
  await expect(tasks(a)).toHaveCount(2);
  await a.setViewportSize({ width: 390, height: 800 });
  await a.reload();
  await expect(tasks(a)).toHaveCount(2);

  const card = a.getByTestId('inline-detail');
  await tasks(a).filter({ hasText: 'Sweep' }).getByTestId('task-title').tap();
  await expect(card.getByLabel('Title')).toHaveValue('Sweep');
  const dust = tasks(a).filter({ hasText: 'Dust' });
  await expect.poll(() => steppedBack(dust)).toBe(true);
  await card.getByTestId('detail-place').tap();
  await a.getByTestId('place-sheet').getByRole('button', { name: 'Errands' }).tap();
  // Gone from the list, the card with it, and nothing left dimmed for it (jq7iMcos).
  await expect(tasks(a)).toHaveCount(1);
  await expect(card).toHaveCount(0);
  await expect.poll(() => steppedBack(dust)).toBe(false);
  await expect
    .poll(() => a.locator('[data-list-pane] > main').evaluate((el) => getComputedStyle(el).scale))
    .toBe('none');
  // (The scrim is clear: no longer taking taps, O9icEPVO.)
  await expect(a.getByTestId('float-scrim')).toHaveCSS('pointer-events', 'none');

  // In Errands, Completed chosen: the chips' ground isn't the page's, so the shade alone left it
  // bright (W85ZGiUk). (Once the move is stored: the page loads anew.)
  await saved(a);
  await a.goto(errands.path);
  await expect(tasks(a)).toHaveCount(3);
  await tasks(a).filter({ hasText: 'Shop' }).getByRole('checkbox').tap();
  const chip = a.getByTestId('done-filter-chip');
  await chip.tap();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  const bar = a.getByTestId('tag-filter');
  await tasks(a).filter({ hasText: 'Mop' }).getByTestId('task-title').tap();
  await expect(card.getByLabel('Title')).toHaveValue('Mop');
  // (Under the veil, as the rows are: MainPane.)
  await expect.poll(() => steppedBack(bar)).toBe(true);
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect.poll(() => steppedBack(bar)).toBe(false);
  await ctx.close();
});

test('phone: a sheet opened while a closed one is still leaving its entry gets its own (Back closes it)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  const errors: string[] = [];
  a.on('pageerror', (e) => errors.push(e.message));
  await setUp(a, `e2e-backrace-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  await a.getByTestId('fab-add').click();
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  await title.fill('One');
  await title.press('Enter');
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);

  await tasks(a).filter({ hasText: 'One' }).tap();
  await expect(a.getByRole('dialog')).toHaveCount(1);
  // The task sheet closes (Back leaves its entry); the new-task sheet opens before that Back
  // lands. Its entry waits for it: else SvelteKit's history gets out of step.
  await a.evaluate(() => {
    const back = history.back.bind(history);
    history.back = () => {
      history.back = back;
      back();
      document.querySelector<HTMLElement>('[data-testid="fab-add"]')!.click();
    };
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
  });
  await expect(a.getByTestId('new-task-sheet')).toBeVisible();
  // Its entry comes once that Back has landed: a Back before it left the app (UvCJHbIa).
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'One' })).toBeVisible();
  await tasks(a).filter({ hasText: 'One' }).tap();
  await expect(a.getByRole('dialog')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test(
  'phone: + over a section heading has the spot above its first task, lined up with its rows; Completed as a section is inset like them',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-fab-heading-drop-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Project', {
          sections: ['Todo'],
          tasks: ['Loose', ...['Sweep', 'Mop'].map((title) => ({ title, section: 'Todo' }))],
        }),
      ),
    );
    await expect(tasks(a)).toHaveCount(3);
    await a.setViewportSize({ width: 390, height: 800 });
    await a.reload();
    await expect(tasks(a)).toHaveCount(3);
    await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
    const ghost = a.getByTestId('add-drop-line');
    const sweep = (await tasks(a).filter({ hasText: 'Sweep' }).boundingBox())!;
    const heading = (await a.getByTestId('section').boundingBox())!;
    const add = (await a.getByTestId('fab-add').boundingBox())!;
    // Touch (a mouse would make it a mouse page).
    const cdp = await ctx.newCDPSession(a);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    let at = { x: add.x + add.width / 2, y: add.y + add.height / 2 };
    const slide = async (x: number, y: number, steps: number) => {
      const from = at;
      for (let i = 1; i <= steps; i++)
        await touch(
          'touchMove',
          from.x + ((x - from.x) * i) / steps,
          from.y + ((y - from.y) * i) / steps,
        );
      at = { x, y };
    };
    await touch('touchStart', at.x, at.y);
    // Over the heading, then over the top of where its first task was (the outline is there now):
    // one and the same spot, inset as the section's rows are.
    await slide(200, heading.y + heading.height / 2, 10);
    await expect(ghost).toBeVisible();
    await a.waitForTimeout(500);
    const onHeading = (await ghost.boundingBox())!;
    const row = (await tasks(a).filter({ hasText: 'Sweep' }).boundingBox())!;
    await slide(200, sweep.y + 4, 4);
    await a.waitForTimeout(500);
    const onRow = (await ghost.boundingBox())!;
    expect(row.x).toBe(sweep.x);
    expect(Math.abs(onHeading.x - sweep.x)).toBeLessThan(1);
    expect(Math.abs(onHeading.width - sweep.width)).toBeLessThan(1);
    expect(Math.abs(onRow.x - onHeading.x)).toBeLessThan(1);
    expect(Math.abs(onRow.y - onHeading.y)).toBeLessThan(1);
    // Let go there: the new task's sheet; closed empty, no task.
    await touch('touchEnd');
    await expect(a.getByTestId('new-task-sheet')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
    await expect(tasks(a)).toHaveCount(3);

    // Completed as a section is inset like the other sections.
    await tasks(a).filter({ hasText: 'Mop' }).getByRole('checkbox').tap();
    await expect(tasks(a)).toHaveCount(2);
    // Completed: in their places, then a section of its own.
    await a.getByTestId('done-filter-chip').tap();
    await expect(tasks(a)).toHaveCount(3);
    await a.getByTestId('done-filter-chip').tap();
    const done = a.getByTestId('completed-list').getByTestId('task');
    await expect(done).toHaveCount(1);
    const open = (await tasks(a).filter({ hasText: 'Sweep' }).boundingBox())!;
    await expect(async () => {
      const box = (await done.boundingBox())!;
      expect(Math.abs(box.x - open.x)).toBeLessThan(1);
      expect(Math.abs(box.width - open.width)).toBeLessThan(1);
    }).toPass();
    await ctx.close();
  },
);

test(
  "phone: an open card's checkbox sits on its title's first line as the row's does",
  { tag: '@visual' },
  async ({ browser }) => {
    // The card's bigger box sat lower than the row's (hILmi7XO).
    const ctx = await browser.newContext({ hasTouch: true });
    const a = await ctx.newPage();
    await a.addInitScript(() => {
      localStorage.setItem('ensydo:phone-details', '"inline"');
    });
    await setUp(a, `e2e-phone-edges-${Date.now()}`, async (s) => s.open(await s.list('Project')));
    await headerAdd(a, 'section');
    await a.getByLabel('Section name').fill('Todo');
    await a.getByLabel('Section name').press('Enter');
    await a.getByRole('button', { name: 'Add a task to Todo' }).click();
    await a.getByTestId('new-task-card').getByLabel('Title').fill('Sweep tomorrow !high');
    await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
    await a.setViewportSize({ width: 390, height: 800 });
    await expect(tasks(a).filter({ hasText: 'Sweep' })).toHaveCount(1);
    await reload(a);
    await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
    const row = tasks(a).filter({ hasText: 'Sweep' });
    // The checkbox's middle against its title's first line, as the row has it (centred on the
    // capitals); the card's bigger box sat lower.
    const onLine = async (box: Locator, title: Locator) => {
      const b = (await box.boundingBox())!;
      // The text's first line (its glyphs' box), whatever padding the title has.
      const mid = await title.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getClientRects()[0];
        if (r) return r.top + r.height / 2;
        // A field (the card's title) has no text to measure: the same text in a copy of it,
        // where it is. Not its line box's middle: with a whole-pixel line (20 px over 15 px text,
        // ENQAlKFk) the glyphs sit half a pixel above it, in the row as in the card.
        const field = el as HTMLTextAreaElement;
        const cs = getComputedStyle(field);
        const at = field.getBoundingClientRect();
        const copy = document.createElement('div');
        for (const p of [
          'font',
          'letterSpacing',
          'lineHeight',
          'padding',
          'border',
          'boxSizing',
        ] as const)
          copy.style[p] = cs[p];
        Object.assign(copy.style, {
          position: 'fixed',
          left: `${at.left}px`,
          top: `${at.top}px`,
          width: `${at.width}px`,
          visibility: 'hidden',
        });
        const text = copy.appendChild(document.createElement('span'));
        text.textContent = field.value;
        document.body.append(copy);
        const line = text.getClientRects()[0]!;
        copy.remove();
        return line.top + line.height / 2;
      });
      return b.y + b.height / 2 - mid;
    };
    const inRow = await onLine(row.getByRole('checkbox'), row.getByTestId('task-title'));
    await row.getByTestId('task-title').tap();
    const card = a.getByTestId('inline-detail');
    await expect(card.getByLabel('Title')).toHaveValue('Sweep');
    await expect(async () => {
      const title = card.getByLabel('Title');
      const inCard = await onLine(card.getByRole('checkbox').first(), title);
      expect(Math.abs(inCard - inRow)).toBeLessThan(0.5);
    }).toPass();
    await ctx.close();
  },
);

test('phone: completed tasks leave their places when Completed moves to a section or goes', async ({
  browser,
}) => {
  // Some rows go with an animation (on the screen) and some at once (below it): all of them
  // must go. Svelte kept every one of them, blank or not, until the list was left
  // (gY3OoBrj; patches/svelte@*.patch).
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  const done = new Date().toISOString();
  await setUp(a, `e2e-done-leave-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        tasks: Array.from({ length: 15 }, (_, i) => ({
          title: `Chore ${15 - i}`,
          completedAt: 15 - i <= 14 ? done : null,
        })),
      }),
    ),
  );
  await expect(tasks(a)).toHaveCount(1);
  await a.setViewportSize({ width: 390, height: 500 });
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const chip = a.getByTestId('done-filter-chip');
  const inPlace = a.locator('main [data-testid=task]:not([data-testid=completed-list] *)');
  await chip.tap();
  await expect(inPlace).toHaveCount(15);
  await chip.tap();
  await expect(a.getByTestId('completed-list').getByTestId('task')).toHaveCount(14);
  await expect(inPlace).toHaveCount(1);
  await chip.tap();
  await chip.tap();
  await expect(inPlace).toHaveCount(15);
  await chip.tap();
  await chip.tap();
  await expect(tasks(a)).toHaveCount(1);
  await ctx.close();
});

test('phone: Settings opened from the bar scroll by touch', async ({ browser }) => {
  // A short screen: the list of sections nearly fits 800 px.
  const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 600 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-bar-settings-${Date.now()}`);
  await touchAgain(a);
  await phoneTool(a, 'settings');
  const list = a.getByTestId('settings-sheet').locator('nav[data-sheet-scroll]');
  await expect(list).toBeVisible();
  // (Nothing left over it with a scroll lock of its own: Browse's card has closed.)
  await expect(a.getByTestId('nav-menu-places')).toHaveCount(0);
  await settled(a);
  // A real touch swipe up (pointer and touch events, as a finger does).
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: y === undefined ? [] : [{ x: 195, y }],
    });
  await touch('touchStart', 520);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', 520 - i * 35);
    await a.waitForTimeout(16);
  }
  await touch('touchEnd');
  await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBeGreaterThan(100);
  await ctx.close();
});

test('phone: Back with the drawer or a bar card open closes only that, also after a task card', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await setUp(a, `e2e-drawer-back-${Date.now()}`, (s) => s.tasks(s.inbox, ['Under the drawer']));
  const heading = a.getByRole('heading', { level: 1 });
  const drawer = a.locator('[data-sidebar="sidebar"][data-drawer="open"]');
  const menu = a.getByRole('button', { name: 'Open menu' });
  const pick = async (name: 'Today' | 'Inbox') => {
    await menu.tap();
    await drawer
      .getByRole('link', { name: new RegExp(`^${name}`) })
      .first()
      .tap();
    await expect(drawer).toHaveCount(0);
    await expect(heading).toHaveText(name);
    // The URL follows once the drawer's entry is left: a card opened before that came first in
    // the history, so a Back later landed on the view before (a release run).
    await expect(a).toHaveURL(name === 'Today' ? /\/today$/ : /\/$/);
    await expect.poll(() => layers(a)).toBe(0);
  };

  // A phone on its side (640–767 px): still a drawer, so Back closes it, not the view.
  await a.setViewportSize({ width: 700, height: 390 });
  await expect(heading).toHaveText('Inbox');
  await pick('Today');
  await menu.tap();
  await expect(drawer).toBeVisible();
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(heading).toHaveText('Today');
  await expect.poll(() => layers(a)).toBe(0);
  await a.goBack();
  await expect(heading).toHaveText('Inbox');

  // Upright (the bar's Browse instead of a drawer), after a task card open in place (Back closes
  // the card): a card of the bar opened then, Back closes only it.
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Today');
  await phoneView(a, 'Inbox');
  await tasks(a).filter({ hasText: 'Under the drawer' }).getByTestId('task-title').tap();
  const card = a.getByTestId('inline-detail');
  await expect(card).toBeVisible();
  // Its entry comes a moment after the card shows: goBack waits for it (`data-writing`).
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(a.locator('[data-page-top]')).not.toHaveAttribute('data-back');
  const places = await openNavMenu(a, 'places');
  // Back once the card's own entry is there (it waits for the task card's Back to land).
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await expect(places).toHaveCount(0);
  await expect(heading).toHaveText('Inbox');
  await expect(a).not.toHaveURL(/\/t\//);
  await expect.poll(() => layers(a)).toBe(0);
  await a.goBack();
  await expect(heading).toHaveText('Today');
  await ctx.close();
});

// (It ran once per colour scheme; only its pictures differ, so it takes each in both.)
test("phone: the new task's card in place is the task's card: no kind chip, no place line in its own list, the header stays, ⋯ as an open task's", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-newcard-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  const shots = process.env.SHOTS;
  const shot = async (name: string) => {
    for (const scheme of ['dark', 'light'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      await a.screenshot({ path: `${shots ?? test.info().outputDir}/${scheme}-${name}.png` });
    }
  };
  // (One just added may still be going down into its row: data-closing.)
  const card = a.locator('[data-testid=new-task-card]:not([data-closing])');
  const title = card.getByLabel('Title');
  const heading = a.getByRole('heading', { level: 1 });
  const pageTop = a.locator('[data-page-top]');
  await a.getByTestId('fab-add').tap();
  await title.fill('Walk the dog');
  await title.press('Enter');
  await expect(tasks(a).filter({ hasText: 'Walk the dog' })).toHaveCount(1);

  await a.getByTestId('fab-add').tap();
  await expect(title).toBeFocused();
  // No kind chip: a habit is made in its own card, a note through ⋯ (v7TxvrEX).
  await expect(card.getByTestId('kind-chip')).toHaveCount(0);
  await expect(card.getByTestId('habit-draft')).toHaveCount(0);
  // Written where it goes on screen: no "Inbox" line over it (TcqLlDZh).
  // The list's name stays while there's room (reNbgr67), above the card.
  await a.waitForTimeout(600);
  await expect(pageTop).not.toHaveAttribute('data-away');
  await expect(heading).toBeInViewport();
  const head = (await heading.boundingBox())!;
  expect(head.y + head.height).toBeLessThanOrEqual((await card.boundingBox())!.y + 1);
  await shot('new-card');

  // ⋯: the open task's tiles, in its places (jlbkm46q); what needs the task first is greyed.
  const tiles = async (root: Locator) => {
    await root.getByTestId('detail-more').tap();
    const sheet = a.getByTestId('more-sheet');
    await expect(sheet).toBeVisible();
    const read = () =>
      sheet
        .locator('[role=group]')
        .evaluateAll((groups) =>
          groups.map((g) =>
            [...g.querySelectorAll('button')]
              .filter((b) => b.dataset.testid !== 'more-activity')
              .map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim()),
          ),
        );
    // (More is a sheet of its own since xwLID0Cr: the same for both.)
    return await read();
  };
  const forNew = await tiles(card);
  await shot('new-card-more');
  const sheet = a.getByTestId('more-sheet');
  await expect(sheet.getByTestId('detail-delete')).toBeEnabled();
  await expect(sheet.getByTestId('pin')).toBeDisabled();
  await expect(sheet.getByTestId('add-comment')).toBeDisabled();
  await expect(sheet.getByTestId('duplicate')).toBeDisabled();
  // Convert to note works on a new one too (the draft ignored it before); it's under More.
  await sheet.getByTestId('more-expand').tap();
  await a.getByTestId('detail-convert').tap();
  await expect(sheet).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'When', exact: true })).toHaveCount(0);
  await title.fill('Bruno likes carrots');
  await title.press('Enter');
  await expect(card).toHaveCount(0);
  // (A note opens once added, as N's does.)
  const open = a.getByTestId('inline-detail');
  await expect(open.getByLabel('Title')).toHaveValue('Bruno likes carrots');
  await a.goBack();
  await expect(open).toHaveCount(0);
  const note = tasks(a).filter({ hasText: 'Bruno likes carrots' });
  await expect(note.getByTestId('note-icon')).toBeVisible();

  await tasks(a).filter({ hasText: 'Walk the dog' }).getByTestId('task-title').tap();
  await expect(open.getByLabel('Title')).toHaveValue('Walk the dog');
  const forOpen = await tiles(open);
  expect(forNew).toEqual(forOpen);
  await a.goBack();
  await a.goBack();
  await expect(open).toHaveCount(0);

  // A card that outgrows its room scrolls inside, as an open task's (it's that card over the
  // list, L2LOsbUH): it stays on the screen and the header stays.
  await a.getByTestId('fab-add').tap();
  await title.fill('Long one');
  const body = card.getByLabel('Description');
  await body.click();
  for (let i = 0; i < 24; i++) await a.keyboard.press('Enter');
  await a.waitForTimeout(400);
  const long = (await card.boundingBox())!;
  expect(long.y + long.height).toBeLessThanOrEqual(801);
  await expect(pageTop).not.toHaveAttribute('data-away');
  await a.goBack();
  await expect(card).toHaveCount(0);

  // Somewhere else than its list (Today): where it goes is said (its bottom row's place, fIfRS3I6).
  await phoneView(a, 'Today');
  await a.getByTestId('fab-add').tap();
  await expect(card.getByTestId('detail-place')).toHaveText(/Inbox/);
  await a.waitForTimeout(600);
  await shot('new-card-today');
  await ctx.close();
});
