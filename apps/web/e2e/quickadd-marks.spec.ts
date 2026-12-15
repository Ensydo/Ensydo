import { expect } from '@playwright/test';
import { test, setUp, tasks } from './helpers';

// @feature:tasks.quick-add-keep-text @feature:tasks.quick-add-parsing
test('quick add: {…} sets the deadline, marked apart from the start date; a clicked mark or Alt+Enter keeps the words as text, also in a kept draft', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-unmark-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  await test.step('quick add: {…} sets the deadline, marked apart from the start date', async () => {
    await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
    await a.keyboard.press('t');
    const card = a.getByTestId('new-task-card');
    const title = card.getByLabel('Title');
    const marks = card.getByTestId('field-marks').locator('mark');
    await title.fill('Report friday {tomorrow}');
    await expect(marks).toHaveText(['friday', '{tomorrow}']);
    await expect(marks.nth(0)).toHaveAttribute('data-mark', 'date');
    await expect(marks.nth(1)).toHaveAttribute('data-mark', 'deadline');
    await expect(card.getByTestId('when-deadline')).toHaveText('1 day left');
    await title.press('Enter');
    await expect(card).toHaveCount(0);
    const added = tasks(a).filter({ hasText: 'Report' });
    await expect(added.getByTestId('task-title')).toHaveText('Report');
    await expect(added.getByTestId('deadline')).toHaveText('1 day left');
  });
  await test.step('quick add: a clicked mark or Alt+Enter keeps the words as text, also in a kept draft', async () => {
    await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
    await a.keyboard.press('t');
    const card = a.getByTestId('new-task-card');
    const title = card.getByLabel('Title');
    const marks = card.getByTestId('field-marks').locator('mark');
    await title.fill('Read Friday Night Lights tomorrow every week');
    // One date is read: the first.
    await expect(marks).toHaveText(['Friday Night', 'every week']);
    await expect(title).toHaveAttribute('aria-describedby', /title-marks/);

    // A click: those words stay text (so the next date is read), the field keeps its focus.
    await marks.first().click();
    await expect(marks).toHaveText(['tomorrow', 'every week']);
    await expect(title).toBeFocused();
    // Alt+Enter: the one at the cursor (the end: the nearest before it); Enter doesn't add yet.
    await title.press('End');
    await title.press('Alt+Enter');
    await expect(marks).toHaveText(['tomorrow']);
    await expect(title).toHaveValue('Read Friday Night Lights tomorrow every week');

    // Given up and restored: still text.
    await title.press('Escape');
    await expect(card).toHaveCount(0);
    await a.mouse.move(5, 5);
    await a.keyboard.press('t');
    await expect(title).toHaveValue('Read Friday Night Lights tomorrow every week');
    await expect(marks).toHaveText(['tomorrow']);
    await title.press('Enter');
    await expect(card).toHaveCount(0);
    const added = tasks(a).filter({ hasText: 'Friday Night Lights' });
    await expect(added.getByTestId('task-title')).toHaveText(
      'Read Friday Night Lights tomorrow every week',
    );
    await expect(added.getByTestId('due')).toHaveText(/Tomorrow/);
    await expect(added.getByLabel('Repeats')).toHaveCount(0);

    // The next one reads everything again.
    await a.mouse.move(5, 5);
    await a.keyboard.press('t');
    await title.fill('Call friday');
    await expect(marks).toHaveText(['friday']);
  });
  await ctx.close();
});

// @feature:tasks.quick-add-keep-text
test('phones: a tapped mark stays text and the keyboard stays up', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-unmark-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('new-task-sheet');
  await a.getByRole('button', { name: 'Add a task' }).click();
  const title = sheet.getByLabel('Title');
  await title.pressSequentially('Watch Monday Night Football');
  const marks = sheet.getByTestId('field-marks').locator('mark');
  await expect(marks).toHaveText(['Monday Night']);
  await marks.tap();
  await expect(marks).toHaveCount(0);
  await expect(title).toBeFocused();
  await expect(sheet.getByRole('button', { name: 'When', exact: true })).not.toHaveText(/Mon/);
  await ctx.close();
});

// @feature:tasks.quick-add-keep-text
test('board: clicking a marked word in a column’s new task keeps it as text', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-unmark-board-${Date.now()}`, async (s) => {
    const list = await s.list('Project', { layout: 'board', sections: ['Doing'], tasks: ['Idea'] });
    s.open(list);
  });
  await a.getByRole('button', { name: 'Add a task to Doing' }).click();
  const card = a.getByTestId('new-task-card');
  const title = card.getByLabel('Title');
  const marks = card.getByTestId('field-marks').locator('mark');
  await title.fill('asdt test today');
  await expect(marks).toHaveText(['today']);
  await marks.click();
  await expect(marks).toHaveCount(0);
  await expect(title).toBeFocused();
  await expect(card.getByTestId('field-marks')).toHaveCount(0);
  await ctx.close();
});
