import { expect, type Page } from '@playwright/test';
import { newId, orderBetween, updateChecklist } from '@ensydo/kernel';
import { saved, setUp, tasks, test, withMotion } from './helpers';

/**
 * The details switching to another task in place (the desktop side panel: a click on another
 * row, a subtask, a notification): what was written for the one before stays with it, and
 * nothing of it lands in the next (GtVBqv8a).
 */

const open = async (page: Page, title: string) => {
  await tasks(page).filter({ hasText: title }).getByTestId('task-title').click();
  await expect(page.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    title,
  );
};

// @feature:tasks.open-details
test('an unsent comment stays with its task when another one with a comment written opens in its place', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, `e2e-switch-comment-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Call Ann', 'Pay rent']),
  );
  const detail = a.getByTestId('detail-panel');
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  const write = async (text: string) => {
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('add-comment').click();
    await expect(input).toBeFocused();
    await a.keyboard.type(text);
  };

  // A task with a comment already: its field stays when it opens, unlike one without.
  await open(a, 'Call Ann');
  await write('Left a message');
  await a.keyboard.press('Enter');
  await expect(detail.getByTestId('comment')).toHaveCount(1);
  await input.click();
  await a.keyboard.type('Ask about Sunday');
  // Another task in its place, a comment written there too.
  await open(a, 'Pay rent');
  await expect(input).toHaveCount(0);
  await write('Transfer on the 1st');
  // Back: each one's own. Clearing the field on the switch saved it, empty, as the next task's
  // draft, deleting the one kept there.
  await open(a, 'Call Ann');
  await expect(input).toHaveText('Ask about Sunday');
  await open(a, 'Pay rent');
  await expect(input).toHaveText('Transfer on the 1st');
});

// @feature:tasks.open-details
test('a checklist line ticked just before another task opens in its place stays ticked', async ({
  browser,
}) => {
  // With motion: the tick is written once the line has moved (LINE_PAUSE_MS), not at once.
  const a = await (await browser.newContext(withMotion)).newPage();
  await setUp(a, `e2e-switch-tick-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Shopping', checklistMode: true }, 'Pay rent']);
    let order: string | null = null;
    const lines: Record<string, { text: string; order: string }> = {};
    for (const text of ['milk', 'eggs']) {
      order = orderBetween(order, null);
      lines[await newId()] = { text, order };
    }
    await updateChecklist(s.engine, s.inbox.tasks.Shopping!, lines);
  });
  const detail = a.getByTestId('detail-panel');
  // (The open lines only: Completed is open too.)
  const openLines = () =>
    detail
      .locator('[data-testid=checklist] > ul')
      .first()
      .getByTestId('checklist-item')
      .locator('textarea')
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await open(a, 'Shopping');
  await expect.poll(openLines).toEqual(['milk', 'eggs']);

  // Ticked, and another task opened in the same moment (well within the line's pause).
  const tick = detail.getByTestId('checklist-item').first().getByRole('checkbox');
  const other = await tasks(a)
    .filter({ hasText: 'Pay rent' })
    .getByTestId('task-title')
    .elementHandle();
  await tick.evaluate((t, o) => {
    (t as HTMLElement).click();
    (o as HTMLElement).click();
  }, other);
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Pay rent');
  // Past the line's pause: the tick is written by now. It went to "Pay rent", whose checklist has
  // no such line, and was dropped: milk was open again.
  await a.waitForTimeout(600);
  await open(a, 'Shopping');
  await expect.poll(openLines).toEqual(['eggs']);
  await expect(detail.getByTestId('checklist-done')).toHaveText('Done (1)');
});

test('a subtask typed without Enter is added to its task: on switching, leaving the field, closing or hiding the page (V9nQEOhm)', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, `e2e-switch-subtask-${Date.now()}`, (s) =>
    s.tasks(s.inbox, ['Move house', 'Pay rent']),
  );
  const detail = a.getByTestId('detail-panel');
  const field = detail.getByLabel('Add a subtask');
  const subtasks = detail.getByTestId('detail-subtasks').getByRole('listitem');
  const addSubtask = async () => {
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('menu-subtask').click();
    await expect(field).toBeFocused();
  };
  // Another task opened in its place: added to the one it was typed for, not offered to the next.
  await open(a, 'Move house');
  await addSubtask();
  await a.keyboard.type('Book the van');
  await open(a, 'Pay rent');
  await addSubtask();
  await expect(field).toHaveValue('');
  await a.keyboard.press('Enter');
  await expect(subtasks).toHaveCount(0);
  // Left for another field: added.
  await a.keyboard.type('Check the IBAN');
  await detail.getByLabel('Title', { exact: true }).click();
  await expect(subtasks).toHaveText(['Check the IBAN']);
  // (Empty, let go of: with subtasks it stays, for the next one.)
  await expect(field).toHaveValue('');
  await expect(field).not.toBeFocused();
  // Closed with Escape while typing (Escape in a field closes the details): added.
  await addSubtask();
  await a.keyboard.type('Pay it');
  await a.keyboard.press('Escape');
  await expect(detail.getByTestId('task-detail')).toHaveCount(0);
  await open(a, 'Pay rent');
  await expect(subtasks).toHaveText(['Check the IBAN', 'Pay it']);
  // The page hidden while typing (another tab, Android's Home): added, and the field lets go of
  // the focus, so typing on after coming back doesn't split it into two.
  await addSubtask();
  await a.keyboard.type('Keep the receipt');
  await a.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(subtasks).toHaveText(['Check the IBAN', 'Pay it', 'Keep the receipt']);
  // (Empty, let go of: with subtasks it stays, for the next one.)
  await expect(field).toHaveValue('');
  await expect(field).not.toBeFocused();
  await a.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await open(a, 'Move house');
  await expect(subtasks).toHaveText(['Book the van']);
  // And they stay after a reload.
  await saved(a);
  await a.reload();
  await open(a, 'Pay rent');
  await expect(subtasks).toHaveText(['Check the IBAN', 'Pay it', 'Keep the receipt']);
});

test('phone: a subtask typed without Enter is added when Back closes the task (V9nQEOhm)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-phone-subtask-${Date.now()}`, (s) => s.tasks(s.inbox, ['Move house']));
  const row = tasks(a).filter({ hasText: 'Move house' });
  const card = a.getByTestId('inline-detail').filter({ visible: true });
  await row.getByTestId('task-title').tap();
  await expect(card.getByLabel('Title', { exact: true })).toHaveValue('Move house');
  await card.getByTestId('detail-more').tap();
  await a.getByTestId('menu-subtask').tap();
  await expect(card.getByLabel('Add a subtask')).toBeFocused();
  await a.keyboard.type('Book the van');
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(row.getByTestId('subtask-count')).toHaveText('0/1');
  await saved(a);
  await a.reload();
  await expect(tasks(a).filter({ hasText: 'Book the van' })).toHaveCount(1);
});

// (wfgdxuBA) Closing the details takes the field out while it has the focus: what it did as it was
// left threw ("Something went wrong"), the task being gone already.
// @feature:tasks.subtasks
for (const phone of [false, true])
  test(`${phone ? 'phone' : 'desktop'}: the details closed from the subtask field, nothing goes wrong and what's typed is added`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1280, height: 800 } },
    );
    const a = await ctx.newPage();
    const errors: string[] = [];
    a.on('pageerror', (e) => errors.push(e.message));
    await setUp(a, `e2e-subtask-left-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, ['Trip']);
    });
    await tasks(a).filter({ hasText: 'Trip' }).getByTestId('task-title').click();
    const detail = a.getByTestId('task-detail').filter({ visible: true });
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('menu-subtask').click();
    const field = detail.getByLabel('Add a subtask');
    await field.fill('Tickets');
    await field.press('Enter');
    await expect(detail.getByTestId('detail-subtasks').getByRole('listitem')).toHaveCount(1);
    await field.fill('Hotel');
    await expect(field).toBeFocused();
    if (phone) await a.goBack();
    else await a.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
    await expect(tasks(a).filter({ hasText: 'Hotel' })).toBeVisible();
    await expect(tasks(a).filter({ hasText: 'Tickets' })).toBeVisible();
    await expect(a.getByTestId('crash-toast')).toHaveCount(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });

// (wfgdxuBA) The same from the checklist: the line typed and the one being edited were lost.
// @feature:tasks.checklist
for (const phone of [false, true])
  test(`${phone ? 'phone' : 'desktop'}: the details closed from a checklist line, what's typed is kept`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1280, height: 800 } },
    );
    const a = await ctx.newPage();
    const errors: string[] = [];
    a.on('pageerror', (e) => errors.push(e.message));
    await setUp(a, `e2e-check-left-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, ['Trip']);
    });
    const detail = a.getByTestId('task-detail').filter({ visible: true });
    const open = () => tasks(a).filter({ hasText: 'Trip' }).getByTestId('task-title').click();
    const close = async () => {
      if (phone) await a.goBack();
      else await a.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
    };
    const lines = detail.getByTestId('checklist-item').getByRole('textbox');
    await open();
    await detail.getByTestId('checklist-toggle').click();
    const add = detail.getByTestId('checklist-add');
    await add.fill('Tickets');
    await add.press('Enter');
    await add.fill('Hotel');
    await expect(add).toBeFocused();
    await close();
    await open();
    await expect(lines).toHaveCount(2);
    await expect(lines.nth(1)).toHaveValue('Hotel');

    await lines.first().fill('Tickets for two');
    await close();
    await open();
    await expect(lines.first()).toHaveValue('Tickets for two');
    await expect(a.getByTestId('crash-toast')).toHaveCount(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });

// (wfgdxuBA) The line went to the task it was typed for, but showed in the next one's checklist.
// @feature:tasks.checklist
test("a checklist line typed as another task opens isn't shown in that one", async ({ page }) => {
  await setUp(page, `e2e-check-other-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Trip', 'Shopping']);
  });
  const detail = page.getByTestId('task-detail').filter({ visible: true });
  const row = (title: string) => tasks(page).filter({ hasText: title }).getByTestId('task-title');
  const lines = detail.getByTestId('checklist-item').getByRole('textbox');
  const add = detail.getByTestId('checklist-add');
  await row('Shopping').click();
  await detail.getByTestId('checklist-toggle').click();
  await add.fill('Milk');
  await add.press('Enter');
  await expect(lines).toHaveCount(1);
  await row('Trip').click();
  await expect(lines).toHaveCount(0);
  await detail.getByTestId('checklist-toggle').click();
  await add.fill('Hotel');
  // Without the field being left first, as with a key or a link.
  await row('Shopping').dispatchEvent('click');
  await expect(lines.first()).toHaveValue('Milk');
  await expect(lines).toHaveCount(1);
  await row('Trip').click();
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toHaveValue('Hotel');
});
