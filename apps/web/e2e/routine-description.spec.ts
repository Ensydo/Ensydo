import { expect, type Locator, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { test, setUp, localDay, saved, openViewSheet } from './helpers';

/**
 * A routine's description (PPEBEJPI): one line of Markdown, typed in its details or the editor,
 * shown on the table's rows when the View options say so; and the table's days picked in the
 * View options, more than fit moving sideways (a trackpad's swipe, a finger's on phones).
 */

const row = (page: Page, name: string) =>
  page.getByTestId('habits').getByTestId('habit').filter({ hasText: name });

/** Desktop: the Routines View options */
async function viewOptions(page: Page) {
  const pop = page.getByTestId('habits-view-options');
  if (!(await pop.isVisible())) await page.getByTestId('view-options').click();
  await expect(pop).toBeVisible();
  return pop;
}

/** Desktop: closes the View options, and waits until they've gone */
async function closeViewOptions(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('habits-view-options')).toHaveCount(0);
}

/** A finger's sideways swipe from (x0, y) to (x1, y) over 300 ms, as touch events with their times */
async function touchSwipe(page: Page, x0: number, x1: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  const at = (i: number) => t0 + (i * 0.3) / 10;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: x0, y }],
    timestamp: at(0),
  });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x0 + ((x1 - x0) * i) / 10, y }],
      timestamp: at(i),
    });
    await page.waitForTimeout(30);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: at(11),
  });
  await cdp.detach();
}

/** Whether a day's column shows inside its row's window (all of them show without one) */
async function inView(day: Locator) {
  const win = day.locator('xpath=ancestor::*[@data-days-window][1]');
  if (!(await win.count())) return day.isVisible();
  const [a, b] = [await day.boundingBox(), await win.boundingBox()];
  return !!a && !!b && a.x >= b.x - 1 && a.x + a.width <= b.x + b.width + 1;
}

// @feature:habits.description
test('a routine’s description: typed in its details and the editor, on rows when shown', async ({
  page,
}) => {
  await setUp(page, `e2e-routine-desc-${Date.now()}`, async (s) => {
    await createHabit(s.engine, {
      name: 'Read',
      description: 'Before bed, **no phone**. Now: [Dune](https://example.com/dune)',
      order: 'a0',
      startDate: localDay(-7),
    });
    await createHabit(s.engine, { name: 'Swim', order: 'a1', startDate: localDay(-7) });
    s.open('/routines');
  });

  // Off on the rows at first; the View options' switch shows it after the name.
  await expect(row(page, 'Read')).toBeVisible();
  await expect(page.getByTestId('habits').getByTestId('routine-description')).toHaveCount(0);
  await (await viewOptions(page)).getByTestId('routines-view-description').click();
  await closeViewOptions(page);
  await expect(row(page, 'Read').getByTestId('routine-description')).toHaveText(
    'Before bed, no phone. Now: Dune',
  );
  // (A card's line only marks the link: the row opens the details.)
  await expect(row(page, 'Read').locator('a[href]')).toHaveCount(0);
  await expect(row(page, 'Swim').getByTestId('routine-description')).toHaveCount(0);

  // The details: its marks and link, under the head.
  await row(page, 'Read').getByTestId('habit-name').click();
  const detail = page.getByTestId('habit-detail');
  const line = detail.getByTestId('routine-description');
  await expect(line.locator('strong')).toHaveText('no phone');
  await expect(line.getByRole('link', { name: 'Dune' })).toHaveAttribute(
    'href',
    'https://example.com/dune',
  );
  // A tap on it types it as written; Escape keeps it as it was, the details stay.
  await line.locator('strong').click();
  const input = detail.getByTestId('routine-description-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(
    'Before bed, **no phone**. Now: [Dune](https://example.com/dune)',
  );
  await input.fill('Something else');
  await input.press('Escape');
  await expect(detail).toBeVisible();
  await expect(line).toHaveText('Before bed, no phone. Now: Dune');
  // Enter keeps it.
  await line.locator('strong').click();
  await input.fill('Bring *water*');
  await input.press('Enter');
  await expect(line.locator('em')).toHaveText('water');
  await expect(row(page, 'Read').getByTestId('routine-description')).toHaveText('Bring water');

  // One without: nothing shows; ⋯ Add description types it.
  await row(page, 'Swim').getByTestId('habit-name').click();
  await expect(detail.getByTestId('habit-title')).toHaveText('Swim');
  await expect(detail.getByTestId('routine-description')).toHaveCount(0);
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await page.getByTestId('habit-description-add').click();
  await expect(input).toBeFocused();
  await input.fill('20 laps');
  await input.press('Enter');
  await expect(detail.getByTestId('routine-description')).toHaveText('20 laps');

  // Edit routine has it under the name; cleared there, it's gone and ⋯ offers it again.
  await detail.getByRole('button', { name: 'Routine menu' }).click();
  await expect(page.getByTestId('habit-description-add')).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
  const editor = page.getByTestId('habit-editor');
  await expect(editor.getByTestId('habit-description-field')).toHaveValue('20 laps');
  await editor.getByTestId('habit-description-field').fill('');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(detail.getByTestId('routine-description')).toHaveCount(0);

  // A new routine with one.
  await page.getByTestId('habits-add').click();
  await editor.getByLabel('Name').fill('Stretch');
  await editor.getByTestId('habit-description-field').fill('After `run`');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(detail.getByTestId('habit-title')).toHaveText('Stretch');
  await expect(detail.getByTestId('routine-description').locator('code')).toHaveText('run');

  // Stored, and the switch is this device's.
  await saved(page);
  await page.reload();
  await expect(row(page, 'Read').getByTestId('routine-description')).toHaveText('Bring water');
  await expect(row(page, 'Swim').getByTestId('routine-description')).toHaveCount(0);
});

// @feature:habits.description
test('a description of two lines (from the CLI, say) is one line in the editor, words apart', async ({
  page,
}) => {
  await setUp(page, `e2e-routine-lines-${Date.now()}`, async (s) => {
    await createHabit(s.engine, {
      name: 'Read',
      description: 'Before bed\nTen pages',
      order: 'a0',
      startDate: localDay(-7),
    });
    s.open('/routines');
  });
  await row(page, 'Read').click();
  await page.getByTestId('habit-detail').getByRole('button', { name: 'Routine menu' }).click();
  await page.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
  await expect(page.getByTestId('habit-editor').getByTestId('habit-description-field')).toHaveValue(
    'Before bed Ten pages',
  );
});

// @feature:habits.page
test('the table’s days: 30 move sideways with a trackpad, Auto fits them again', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setUp(page, `e2e-routine-days-${Date.now()}`, async (s) => {
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-60) });
    s.open('/routines');
  });
  const days = page.getByTestId('habits-table-days');
  const read = row(page, 'Read');
  await expect(read).toBeVisible();
  const auto = await read.locator('button[data-date]').count();
  expect(auto).toBeLessThanOrEqual(14);

  await (await viewOptions(page)).getByRole('radio', { name: '30' }).click();
  await closeViewOptions(page);
  await expect(read.locator('button[data-date]')).toHaveCount(30);
  await expect(days.locator('[data-days-window] [data-day]')).toHaveCount(30);
  const today = read.locator(`button[data-date="${localDay(0)}"]`);
  const first = read.locator(`button[data-date="${localDay(-29)}"]`);
  // Today at the right edge; the earliest out of view, in the header too.
  expect(await inView(today)).toBe(true);
  expect(await inView(first)).toBe(false);
  // A sideways swipe on the trackpad brings the earlier days in, the header along.
  const box = (await read.boundingBox())!;
  await page.mouse.move(box.x + box.width - 40, box.y + box.height / 2);
  await expect(async () => {
    await page.mouse.wheel(-400, 0);
    expect(await inView(first)).toBe(true);
  }).toPass();
  expect(await inView(today)).toBe(false);
  const [r, h] = await Promise.all([
    first.boundingBox(),
    days.locator('[data-days-window] [data-day]').first().boundingBox(),
  ]);
  expect(Math.abs(r!.x - h!.x)).toBeLessThan(1);
  // Its day still checks off with a click.
  await first.click();
  await expect(first).toHaveAttribute('data-state', 'done');

  // Another choice starts at today again.
  await (await viewOptions(page)).getByRole('radio', { name: '14' }).click();
  await expect(read.locator('button[data-date]')).toHaveCount(14);
  expect(await inView(today)).toBe(true);
  await closeViewOptions(page);

  // Auto: as many as fit, today in view again.
  await (await viewOptions(page)).getByRole('radio', { name: 'Auto' }).click();
  await closeViewOptions(page);
  await expect(read.locator('button[data-date]')).toHaveCount(auto);
  expect(await inView(today)).toBe(true);
});

// @feature:habits.page
test('phone: 30 days move with a finger; a swipe on a day doesn’t log it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true });
  const page = await ctx.newPage();
  await setUp(page, `e2e-routine-days-phone-${Date.now()}`, async (s) => {
    await createHabit(s.engine, { name: 'Read', order: 'a0', startDate: localDay(-60) });
    s.open('/routines');
  });
  const read = row(page, 'Read');
  await expect(read).toBeVisible();
  // The View sheet has the days under the views.
  const sheet = await openViewSheet(page);
  await sheet.getByRole('radio', { name: '30' }).click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(read.locator('button[data-date]')).toHaveCount(30);
  const first = read.locator(`button[data-date="${localDay(-29)}"]`);
  expect(await inView(first)).toBe(false);

  // A swipe to the right, starting on a day: the earlier days come in, nothing is logged.
  const win = read.locator('[data-days-window]');
  const b = (await win.boundingBox())!;
  const y = b.y + b.height / 2;
  for (let i = 0; i < 6 && !(await inView(first)); i++)
    await touchSwipe(page, b.x + 20, b.x + b.width - 10, y);
  expect(await inView(first)).toBe(true);
  await expect(read.locator('button[data-date][data-state="done"]')).toHaveCount(0);
  // A tap still logs one.
  // (A moment after the swipe: Chrome takes a tap right after a fast one for part of it.)
  await page.waitForTimeout(600);
  await first.tap();
  await expect(first).toHaveAttribute('data-state', 'done');
  await ctx.close();
});

// @feature:habits.description
test('phone: the description in the sheet, typed in place and from ⋯', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true });
  const page = await ctx.newPage();
  await setUp(page, `e2e-routine-desc-phone-${Date.now()}`, async (s) => {
    await createHabit(s.engine, {
      name: 'Read',
      description: 'Before bed',
      order: 'a0',
      startDate: localDay(-7),
    });
    await createHabit(s.engine, { name: 'Swim', order: 'a1', startDate: localDay(-7) });
    s.open('/routines');
  });
  await row(page, 'Read').getByTestId('habit-name').tap();
  const sheet = page.getByTestId('habit-sheet');
  const line = sheet.getByTestId('routine-description');
  await expect(line).toHaveText('Before bed');
  // A tap types it; Escape stops typing, the sheet stays.
  await line.tap();
  const input = sheet.getByTestId('routine-description-input');
  await expect(input).toBeFocused();
  await input.fill('Not this');
  await input.press('Escape');
  await expect(sheet).toBeVisible();
  await expect(line).toHaveText('Before bed');
  await line.tap();
  await input.fill('Before bed, **no phone**');
  await input.press('Enter');
  await expect(line.locator('strong')).toHaveText('no phone');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // ⋯ Add description, from the phone's menu: the field takes the typing and stays.
  await row(page, 'Swim').getByTestId('habit-name').tap();
  await expect(sheet.getByTestId('habit-title')).toHaveText('Swim');
  await sheet.getByRole('button', { name: 'Routine menu' }).tap();
  await page.getByTestId('habit-description-add').tap();
  await expect(input).toBeFocused();
  await page.waitForTimeout(500);
  await expect(input).toBeFocused();
  await input.fill('20 laps');
  await input.press('Enter');
  await expect(sheet.getByTestId('routine-description')).toHaveText('20 laps');
  await ctx.close();
});
