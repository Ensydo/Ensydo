import { expect, type Page } from '@playwright/test';
import { test, setUp, inNewList, withMotion, addTask, tasks } from './helpers';

// The phone's When sheet, with its motion on (2vuEaFFg).

async function openWhen(page: Page, user: string) {
  await page.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(page, `${user}-${Date.now()}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await inNewList(page, 'Errands');
  await page.getByRole('button', { name: 'Add a task' }).click();
  const draft = page.getByTestId('new-task-card');
  await draft.getByLabel('Title').fill('Buy stamps');
  await draft.getByRole('button', { name: /^When\b/ }).tap();
  const menu = page.getByTestId('due-editor');
  await expect(menu).toHaveAttribute('data-state', 'open');
  // Resting: no animation left in it
  await expect
    .poll(() => menu.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  return menu;
}

test(
  'phone: a day picked in the shown month stays put; only another month slides in (2vuEaFFg)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    const menu = await openWhen(a, 'e2e-when-day');
    const days = menu.getByTestId('calendar-days');
    const slides = () => days.evaluate((el) => el.getAnimations().length);
    const heading = await menu.locator('[data-calendar-heading]').textContent();

    // A day of this month (not today, which may be picked by nothing yet but marks the month)
    await days.locator('[data-bits-day]:not([data-outside-month]):not([data-today])').first().tap();
    await expect(days.locator('[data-bits-day][data-selected]')).toHaveCount(1);
    expect(await slides()).toBe(0);
    await expect(menu.locator('[data-calendar-heading]')).toHaveText(heading!);

    // The next month does slide in (what the test above would see)
    await menu.locator('[data-calendar-next-button]').tap();
    await expect.poll(slides).toBeGreaterThan(0);
    await ctx.close();
  },
);

test(
  'phone: turning to a page of the When sheet never makes it scroll sideways (2vuEaFFg)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    const menu = await openWhen(a, 'e2e-when-page');
    // Every frame of the page change and after it: can it be scrolled sideways (a scrollbar)?
    await a.evaluate(() => {
      const w = window as unknown as { sideways: string[]; done: boolean };
      w.sideways = [];
      w.done = false;
      const t0 = performance.now();
      const f = () => {
        for (const el of document.querySelectorAll<HTMLElement>(
          '[data-testid=due-editor], [data-testid=due-editor] *',
        )) {
          const x = getComputedStyle(el).overflowX;
          if ((x === 'auto' || x === 'scroll') && el.scrollWidth > el.clientWidth)
            w.sideways.push(`${el.className} ${el.scrollWidth}>${el.clientWidth}`);
        }
        if (performance.now() - t0 < 1200) requestAnimationFrame(f);
        else w.done = true;
      };
      requestAnimationFrame(f);
    });
    await menu.getByRole('button', { name: /^Reminder/ }).tap();
    await expect(menu.getByRole('button', { name: 'Back' })).toBeVisible();
    await a.waitForFunction(() => (window as unknown as { done: boolean }).done);
    const sideways = await a.evaluate(() => (window as unknown as { sideways: string[] }).sideways);
    expect(sideways).toEqual([]);
    await ctx.close();
  },
);

// @feature:tasks.due-date
test('phone: a picked day tapped again stays picked; turning to Start time never hops the sheet; Start time is all day or at a time, a set tile says what it is and its × clears it (2vuEaFFg)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  const menu = await openWhen(a, 'e2e-when-tiles');

  // The picked day tapped again stays picked and is kept.
  const days = menu.getByTestId('calendar-days');
  // Opened without a date, today is picked but not stored yet: tapped, it's stored, still picked.
  const today = days.locator('[data-bits-day][data-today]');
  await expect(today).toHaveAttribute('data-selected', '');
  await today.tap();
  await expect(today).toHaveAttribute('data-selected', '');
  await expect(menu.getByRole('button', { name: 'Clear dates' })).toBeEnabled();
  // A picked day tapped again: still picked.
  const other = days.locator('[data-bits-day]:not([data-outside-month]):not([data-today])').first();
  await other.tap();
  await other.tap();
  await expect(other).toHaveAttribute('data-selected', '');
  await expect(today).not.toHaveAttribute('data-selected', '');

  // What sits around a page keeps its height when the page turns, so the sheet never hops: only
  // the page's content may change the sheet's height (that's what the page change animates). The
  // rest (handle, bar) changing at once moved the sheet's edge in the change's first frame.
  const around = () =>
    menu.evaluate((el) => {
      const scroll = el.querySelector<HTMLElement>('[data-sheet-scroll]')!;
      return Math.round(el.getBoundingClientRect().height - scroll.getBoundingClientRect().height);
    });
  // (At rest again: the sheet follows its content's height after the day is stored.)
  await expect
    .poll(() => menu.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  const onMain = await around();
  await menu.getByRole('button', { name: 'Start time', exact: true }).tap();
  await expect(menu.getByRole('button', { name: 'Back: Start time' })).toBeVisible();
  expect(await around()).toBe(onMain);

  const timed = menu.getByTestId('start-timed');
  await expect(timed.getByRole('radio', { name: 'All day' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // At a time: the common ones, and the length's tiles say what it comes to
  await timed.getByRole('radio', { name: 'Time' }).tap();
  await menu.getByRole('button', { name: /^(15:00|3:00\s*PM)$/ }).tap();
  await menu.getByRole('radio', { name: '1 h', exact: true }).tap();
  await expect(menu.getByTestId('time-span')).toHaveText(
    /15:00\s*–\s*16:00|3:00\s*PM\s*–\s*4:00\s*PM/,
  );
  await menu.getByTestId('page-done').tap();
  // On Wann: the tile names what it is and what it's set to
  const tile = menu.locator('[data-row=time]');
  await expect(tile).toHaveAccessibleName(/^Start time: /);
  await menu.getByTestId('time-clear').tap();
  await expect(tile).toHaveAccessibleName('Start time');
  await expect(menu.getByTestId('time-clear')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.deadline
test('phone: the deadline page sets a day in one tap and its reminders are a page of their own (2vuEaFFg)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  const menu = await openWhen(a, 'e2e-when-deadline');
  await menu.getByRole('button', { name: 'Deadline', exact: true }).tap();
  const days = menu.getByTestId('deadline-page');
  // Reminders need a deadline first
  await expect(menu.locator('[data-row=deadline-reminder]')).toBeDisabled();
  await days.getByRole('button', { name: /^Monday/ }).tap();
  // Picked from Wann's page: back on Wann, the deadline set
  await expect(menu.locator('[data-row=deadline]')).toHaveAccessibleName(/^Deadline: /);
  await menu.locator('[data-row=deadline]').tap();
  await expect(days.getByRole('button', { name: /^Monday/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await menu.locator('[data-row=deadline-reminder]').tap();
  await expect(menu.getByRole('button', { name: 'Back: Reminders' })).toBeVisible();
  await menu.getByTestId('page-done').tap();
  await expect(menu.getByTestId('deadline-page')).toBeVisible();
  await ctx.close();
});

test(
  'desktop: a page beside the When menu grows smoothly as its content changes (2vuEaFFg)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, locale: 'en-GB' });
    const a = await ctx.newPage();
    await setUp(a, `e2e-when-grow-${Date.now()}`);
    await addTask(a, 'Water plants');
    await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').click();
    await a
      .getByTestId('task-detail')
      .getByRole('button', { name: /^When\b/ })
      .click();
    await a.locator('[data-row=repeat]').click();
    const page = a.locator('[data-due-panel]');
    await expect(page.getByTestId('repeat-unit')).toBeVisible();
    // The menu's own edge (its surface's clip), not what moves inside it (the switch's glide, colours)
    const playing = () =>
      page.evaluate((el) => el.querySelector('[data-due-menu]')!.getAnimations().length);
    await expect.poll(playing).toBe(0);
    // Never → Day: the day's details come in; the menu's edge moves, no jump
    await page.getByTestId('repeat-unit').getByRole('radio', { name: 'Day' }).click();
    await expect.poll(playing).toBeGreaterThan(0);
    await ctx.close();
  },
);

test('desktop: a time wheel moves when dragged with the mouse, not only scrolled (2vuEaFFg)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ locale: 'en-GB' });
  const a = await ctx.newPage();
  await setUp(a, `e2e-when-drag-${Date.now()}`);
  await addTask(a, 'Call the bank');
  await tasks(a).filter({ hasText: 'Call the bank' }).getByTestId('task-title').click();
  await a
    .getByTestId('task-detail')
    .getByRole('button', { name: /^When\b/ })
    .click();
  await a.locator('[data-row=time]').click();
  await a.getByTestId('start-timed').getByRole('radio', { name: 'Time' }).click();
  const hour = a.getByTestId('time-wheel').getByRole('listbox', { name: 'Hour' });
  await expect(hour.getByRole('option', { selected: true })).toHaveText('09');
  // Up by two rows: two hours later
  const box = (await hour.boundingBox())!;
  const row = (await hour.getByRole('option', { selected: true }).boundingBox())!.height;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.mouse.move(x, y);
  await a.mouse.down();
  for (let i = 1; i <= 8; i++) await a.mouse.move(x, y - (2 * row * i) / 8);
  await a.mouse.up();
  await expect(hour.getByRole('option', { selected: true })).toHaveText('11');
  await ctx.close();
});

test('desktop: a chip’s dropdown closes on a click in the main menu, and another chip’s opens on its own (2vuEaFFg)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ locale: 'en-GB' });
  const a = await ctx.newPage();
  await setUp(a, `e2e-when-drop-${Date.now()}`);
  await addTask(a, 'Pay rent');
  await tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('task-title').click();
  await a
    .getByTestId('task-detail')
    .getByRole('button', { name: /^When\b/ })
    .click();
  const dropdowns = a.locator('[data-due-panel]');
  await a.locator('[data-row=deadline]').click();
  await expect(dropdowns).toHaveAttribute('data-panel', 'deadline');
  // Another chip: the deadline's closes, the repeat one opens under its own chip
  await a.locator('[data-row=repeat]').click();
  await expect(dropdowns).toHaveCount(1);
  await expect(dropdowns).toHaveAttribute('data-panel', 'repeat');
  // A click in the main menu, outside the dropdown, closes it and leaves the menu open
  const heading = (await a.locator('[data-calendar-heading]').first().boundingBox())!;
  await a.mouse.click(heading.x + 10, heading.y + heading.height / 2);
  await expect(dropdowns).toHaveCount(0);
  await expect(a.locator('[data-row=repeat]')).toBeVisible();
  await ctx.close();
});
