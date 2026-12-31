import { expect, type Locator, type Page } from '@playwright/test';
import {
  headerMore,
  holdToSelect,
  layers,
  setUp,
  sidewaysScrollers,
  tasks,
  test,
  touchAgain,
} from './helpers';

// Phones (ws38nyWK: all bottom sheets behave like sheets, swiping down closes them): the header's ⋯, its › Section ▾ and a section's ⋯ open the app's bottom sheet
// (BottomSheet), not a dropdown: a swipe down closes it, a short drag snaps back, the shade and
// Back close it, and a submenu (⋯ › Add) is a sheet of its own over it.
//
// Real touch events by CDP, each with its own timestamp: dispatched one after the other, they reach
// a busy page 50–80 ms apart and every flick would read as slow (float-card.spec.ts).

const SECTIONS = ['Backlog', 'Todo', 'Doing', 'Review'];

async function phone(browser: import('@playwright/test').Browser, time?: Date) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  if (time) await a.clock.install({ time });
  await setUp(
    a,
    `e2e-sheet-menus-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) =>
      s.open(
        await s.list('Project', {
          sections: SECTIONS,
          tasks: [
            { title: 'Loose end', tags: ['errand'] },
            ...SECTIONS.flatMap((section) =>
              Array.from({ length: 10 }, (_, n) => ({ title: `${section} ${n + 1}`, section })),
            ),
          ],
        }),
      ),
  );
  await touchAgain(a);
  return { ctx, a };
}

/** SHOTS=<dir>: a screenshot of the page there, once what moves has settled */
async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

/** A touch drag down from (x, y) by `by` px over `ms`, each event with its own time */
async function drag(page: Page, x: number, y: number, by: number, ms: number, steps = 10) {
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  const at = (i: number) => t0 + (i * ms) / steps / 1000;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
    timestamp: at(0),
  });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y + (by * i) / steps }],
      timestamp: at(i),
    });
    await page.waitForTimeout(ms / steps);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: at(steps + 1),
  });
  await cdp.detach();
}

/** A finger held still on `target` for `ms`, then lifted */
async function hold(page: Page, target: Locator, ms: number) {
  const box = (await target.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const point = [{ x: box.x + Math.min(20, box.width / 2), y: box.y + box.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** The sheet's top edge, once it has stopped moving */
async function restingTop(sheet: Locator) {
  let last = NaN;
  await expect
    .poll(async () => {
      const top = (await sheet.boundingBox())?.y ?? NaN;
      const still = Math.abs(top - last) < 0.5;
      last = top;
      return still;
    })
    .toBe(true);
  return last;
}

/** The sheet `open` brings up behaves like the app's sheets: drag, flick, shade, Back */
async function behavesLikeASheet(a: Page, open: () => Promise<unknown>, testid: string) {
  const sheet = a.getByTestId(testid);
  await open();
  await expect(sheet).toBeVisible();
  // The app's sheet: floating at the bottom of the screen like Browse's card (inset from the
  // sides and the bottom), with its handle.
  await expect(sheet).toHaveAttribute('data-sheet', '');
  await shot(a, testid);
  // Nothing in it is wider than the sheet, so it doesn't move sideways (J4Z80KOe).
  expect(await sidewaysScrollers(sheet)).toEqual([]);
  const top = await restingTop(sheet);
  const box = (await sheet.boundingBox())!;
  const inset = 844 - (box.y + box.height);
  expect(inset).toBeGreaterThan(8);
  expect(inset).toBeLessThan(40);
  expect(Math.round(box.x)).toBeGreaterThan(8);

  // It follows the finger, and a short slow drag snaps back.
  const x = 195;
  const y = top + 10;
  const cdp = await a.context().newCDPSession(a);
  const t0 = Date.now() / 1000;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
    timestamp: t0,
  });
  for (let i = 1; i <= 6; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y + 6 * i }],
      timestamp: t0 + (i * 50) / 1000,
    });
    await a.waitForTimeout(50);
  }
  // (Past the browser's ~15 px before the first touchmove: it moved with the finger.)
  expect((await sheet.boundingBox())!.y).toBeGreaterThan(top + 15);
  // Held still a moment, then let go: no flick.
  await a.waitForTimeout(150);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: t0 + 0.5,
  });
  await cdp.detach();
  await expect(sheet).toBeVisible();
  expect(Math.abs((await restingTop(sheet)) - top)).toBeLessThan(1);

  // A quick flick down closes it.
  await drag(a, x, top + 10, 120, 80, 6);
  await expect(sheet).toHaveCount(0);

  // A tap on the shade above it closes it.
  await open();
  await expect(sheet).toBeVisible();
  await restingTop(sheet);
  await a.touchscreen.tap(195, 40);
  await expect(sheet).toHaveCount(0);

  // So does Back.
  await open();
  await expect(sheet).toBeVisible();
  await restingTop(sheet);
  await a.goBack();
  await expect(sheet).toHaveCount(0);
}

// (One sign-in for the header's ⋯, a section's ⋯ and a tag's colour: the same list, and each
// ends with nothing left open.)
test("phone: the header's ⋯ is a menu under it, its Add a page of it; a section's ⋯ (Rename names it) too; a tag's colour a sheet", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  // A menu where it was tapped since Xt2CW60h (menus-in-place.spec.ts), not a sheet.
  const listSheet = a.getByTestId('list-sheet');
  await headerMore(a).tap();
  await expect(listSheet).toHaveAttribute('data-in-place', '');
  await expect(a.locator('[data-sheet]')).toHaveCount(0);
  await a.goBack();
  await expect(listSheet).toHaveCount(0);

  // A group (Add): the menu turns to it; its row back on top turns back, a pick closes it.
  await headerMore(a).tap();
  await listSheet.getByTestId('list-sheet-add').tap();
  await expect(listSheet.getByTestId('list-sheet-add-section')).toBeVisible();
  await shot(a, 'header-add-menu');
  await listSheet.getByTestId('list-sheet-back').tap();
  await expect(listSheet.getByTestId('list-sheet-add')).toBeVisible();
  await listSheet.getByTestId('list-sheet-add').tap();
  await listSheet.getByTestId('list-sheet-add-section').tap();
  await expect(a.locator('[data-sheet][data-state=open]')).toHaveCount(0);
  await expect(a.locator('[data-sheet]')).toHaveCount(0);
  await expect.poll(() => layers(a)).toBe(0);
  // (The new section's name field took the keyboard: let go of it.)
  await a.keyboard.press('Escape');

  // An item opening another sheet (Edit): that one takes the sheet's place in the history, so
  // one Back closes it and nothing is left behind.
  await headerMore(a).tap();
  await listSheet.getByTestId('list-sheet-edit').tap();
  await expect(a.getByTestId('list-editor')).toBeVisible();
  await expect(listSheet).toHaveCount(0);
  await expect.poll(() => layers(a)).toBe(1);
  await a.goBack();
  await expect(a.getByTestId('list-editor')).toBeHidden();
  await expect.poll(() => layers(a)).toBe(0);

  // A section's ⋯: a menu under it too, named for its section; Rename names it.
  const menu = a.getByRole('button', { name: 'Section menu' }).first();
  await expect(menu).toBeVisible();
  await menu.tap();
  const sheet = a.getByTestId('section-menu-sheet');
  await expect(sheet).toHaveAttribute('data-in-place', '');
  await expect(sheet).toHaveAttribute('aria-label', 'Backlog');
  await sheet.getByRole('menuitem', { name: 'Rename' }).tap();
  await expect(sheet).toHaveCount(0);
  const name = a.getByRole('textbox', { name: 'Section name' });
  await expect(name).toBeFocused();
  await name.fill('Ideas');
  await name.press('Enter');
  await expect(a.getByTestId('section-name').first()).toHaveText('Ideas');
  await expect.poll(() => layers(a)).toBe(0);

  // A tag's colour (its icon by the heading) is a sheet.
  await a.goto('/tag/errand');
  const icon = a.getByTestId('tag-colour');
  await expect(icon).toBeVisible();
  await behavesLikeASheet(a, () => icon.tap(), 'tag-colour-sheet');

  // A swatch picks it and the sheet stays for another look.
  await icon.tap();
  const colours = a.getByTestId('tag-colour-sheet');
  await colours.getByRole('radio', { name: 'Pink' }).tap();
  await expect(colours.getByRole('radio', { name: 'Pink' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(icon.locator('svg')).toHaveClass(/tint-h-350\b/);
  await colours.getByTestId('sheet-done').tap();
  await expect(colours).toHaveCount(0);
  await ctx.close();
});

test("phone: a task's checkbox held and the selection's ⋯ open sheets", async ({ browser }) => {
  const { ctx, a } = await phone(browser);
  await test.step("phone: a long press on a task's checkbox opens its Done / Won't do as a sheet", async () => {
    const row = tasks(a).filter({ hasText: 'Loose end' });
    const box = row.getByRole('checkbox');
    await expect(box).toBeVisible();
    await behavesLikeASheet(a, () => hold(a, box, 700), 'task-menu');

    // Its title is the task's; a pick closes it and does it.
    await hold(a, box, 700);
    const sheet = a.getByTestId('task-menu');
    await expect(sheet.getByRole('heading')).toHaveText('Loose end');
    await sheet.getByTestId('close-wontdo').tap();
    await expect(sheet).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect.poll(() => layers(a)).toBe(0);
  });

  await test.step('phone: the selection’s ⋯ is a sheet that swipes down to close, Priority a sheet over it', async () => {
    // (Another task: Loose end is gone.)
    const other = tasks(a).filter({ hasText: 'Backlog 2' });
    const bar = a.getByTestId('batch-bar');
    await holdToSelect(a, other.getByTestId('task-title'));
    await expect(bar.getByTestId('batch-count')).toHaveText('1');
    await behavesLikeASheet(a, () => bar.getByTestId('batch-more').tap(), 'batch-more-sheet');
    // None of those let go of the selection.
    await expect(bar.getByTestId('batch-count')).toHaveText('1');

    await bar.getByTestId('batch-more').tap();
    await a.getByTestId('batch-priority').tap();
    const sheets = a.locator('[data-sheet][data-state=open]');
    await expect(sheets).toHaveCount(2);
    await shot(a, 'batch-priority-sheet');
    await a.goBack();
    await expect(sheets).toHaveCount(1);
    await a.getByTestId('batch-priority').tap();
    await a.getByRole('menuitem', { name: 'High' }).tap();
    await expect(sheets).toHaveCount(0);
    await expect(other.getByRole('checkbox', { name: 'Mark as done' })).toHaveAttribute(
      'data-priority',
      '3',
    );
  });
  await ctx.close();
});

test("phone: a habit's ⋯ is a sheet over its details; Edit makes way for the editor", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  await a.goto('/routines');
  await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).tap();
  const editor = a.getByTestId('habit-editor');
  await expect(editor.getByLabel('Name')).toBeFocused();
  await a.keyboard.type('Stretch');
  await editor.getByRole('button', { name: 'Create routine' }).tap();
  await expect(editor).toHaveCount(0);
  await a.getByTestId('habit').getByTestId('habit-name').tap();
  const details = a.getByTestId('habit-sheet');
  await expect(details.getByTestId('habit-title')).toHaveText('Stretch');
  const menu = details.getByRole('button', { name: 'Routine menu' });
  await behavesLikeASheet(a, () => menu.tap(), 'habit-menu-sheet');
  // Each of those closed only the menu.
  await expect(details).toBeVisible();

  await menu.tap();
  await a
    .getByTestId('habit-menu-sheet')
    .getByRole('menuitem', { name: 'Edit routine', exact: true })
    .tap();
  await expect(a.getByTestId('habit-menu-sheet')).toHaveCount(0);
  await expect(editor.getByLabel('Name')).toHaveValue('Stretch');
  await ctx.close();
});

test("phone: a counted habit's past day opens its count as a sheet", async ({ browser }) => {
  // Today in the month calendar's last row (Monday, 31 August 2026: its sixth week, whichever day
  // weeks start on), below the half-open sheet's edge. Red on the first day of
  // November's third row (6UjhaLE1).
  const { ctx, a } = await phone(browser, new Date(2026, 7, 31, 12, 0));
  await a.goto('/routines');
  await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).tap();
  const editor = a.getByTestId('habit-editor');
  await expect(editor.getByLabel('Name')).toBeFocused();
  await a.keyboard.type('Water');
  await editor.getByTestId('habit-row-often').tap();
  await editor.getByRole('radio', { name: 'Twice a day' }).tap();
  await editor.getByRole('button', { name: 'Back' }).tap();
  await editor.getByRole('button', { name: 'Create routine' }).tap();
  await expect(editor).toHaveCount(0);
  await a.getByTestId('habit').getByTestId('habit-name').tap();
  const details = a.getByTestId('habit-sheet');
  await expect(details.getByTestId('habit-title')).toHaveText('Water');
  // Today, in the month calendar: there all the time. Half open, the sheet's content doesn't
  // scroll (a drag moves the sheet): pulled up all the way, it does.
  await expect(details).toHaveAttribute('data-half');
  await details.evaluate((el) => el.dispatchEvent(new Event('sheetexpand')));
  await expect(details).not.toHaveAttribute('data-half');
  const day = details.getByTestId('habit-month').locator('button[data-date]').last();
  await expect(day).toHaveAttribute('data-date', '2026-08-31');
  await day.scrollIntoViewIfNeeded();
  await behavesLikeASheet(a, () => day.tap(), 'habit-day-editor');
  await expect(details).toBeVisible();

  await day.tap();
  const sheet = a.getByTestId('habit-day-editor');
  await sheet.getByRole('button', { name: 'One more' }).tap();
  await expect(sheet.getByTestId('habit-day-count')).toHaveText('1/2');
  // Done (9Y3J7A58) closes the day alone, and is as large as a finger needs.
  const done = sheet.getByTestId('sheet-done');
  expect((await done.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await done.tap();
  await expect(sheet).toHaveCount(0);
  await expect(details).toBeVisible();
  await ctx.close();
});

// A link tapped while writing (8soyYMrN): its menu is a sheet too (sw4ZmM9O). It takes the focus
// (the keyboard goes down, a menu needs none); dismissed, the text gets its cursor back, where the
// tap put it.
test('phone: a link’s menu in the text is a sheet to open, edit or remove it, and the cursor stays in the text', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser);
  await tasks(a).filter({ hasText: 'Loose end' }).getByTestId('task-title').tap();
  const detail = a.getByTestId('task-detail');
  const description = detail.getByRole('textbox', { name: 'Description' });
  await description.tap();
  await a.keyboard.type('See https://example.com/docs and more');
  const link = description.locator('a[href="https://example.com/docs"]');
  await expect(link).toHaveText('https://example.com/docs');
  /** The cursor is in the description, in the link */
  const inLink = () =>
    a.evaluate(() => {
      const a = document.querySelector('[data-testid=task-detail] .tiptap a');
      const at = getSelection()?.anchorNode;
      return !!a && !!at && a.contains(at) && document.activeElement?.contains(a) === true;
    });
  // (A tap within 500 ms of the last one on the link is ProseMirror's double click: a word.)
  const open = async () => {
    await a.waitForTimeout(500);
    await link.tap();
  };
  await behavesLikeASheet(a, open, 'link-menu');
  // (Each time it was dismissed: back in the text, at the link.)
  await expect.poll(inLink).toBe(true);

  // Its items: editing it brings the keyboard up for the address, which stays above it.
  await open();
  const sheet = a.getByTestId('link-menu');
  await expect(sheet).toContainText('https://example.com/docs');
  await sheet.getByRole('menuitem', { name: 'Edit link' }).tap();
  const field = sheet.getByLabel('Link address');
  await expect(field).toBeFocused();
  await a.setViewportSize({ width: 390, height: 470 });
  await expect
    .poll(async () => {
      const b = (await field.boundingBox())!;
      return b.y >= 0 && b.y + b.height <= 470;
    })
    .toBe(true);
  await sheet.getByLabel('Text').fill('the docs');
  await field.fill('https://example.com/guide');
  await sheet.getByRole('button', { name: 'Save' }).tap();
  await expect(sheet).toHaveCount(0);
  const edited = description.locator('a[href="https://example.com/guide"]');
  await expect(edited).toHaveText('the docs');
  await expect(description).toHaveText('See the docs and more');
  await expect(description).toBeFocused();

  // Removed, its text stays.
  await a.waitForTimeout(500);
  await edited.tap();
  await sheet.getByRole('menuitem', { name: 'Remove link' }).tap();
  await expect(description.locator('a')).toHaveCount(0);
  await expect(description).toHaveText('See the docs and more');
  await ctx.close();
});
