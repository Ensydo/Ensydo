import { expect } from '@playwright/test';
import { addTask, openSettings, settingsTab, setUp, tasks, test } from './helpers';

/** Pictures for a review when SHOTS names a folder. */
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

const seen = (page: import('@playwright/test').Page) =>
  page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('ensydo:tips-seen') ?? '{}')));

// @feature:onboarding.tips @feature:settings.tips-reset
test('phone: after + was tapped three times, a tip says it can be dragged; Settings resets tips', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  // Tips on, and not this device's first start (the first shows none).
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:tips', 'true');
    if (localStorage.getItem('ensydo:tip-starts') === null)
      localStorage.setItem('ensydo:tip-starts', '3');
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-tips-${Date.now()}`);
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  const tip = a.getByTestId('tip');
  for (const t of ['One', 'Two', 'Three']) {
    await expect(tip).toHaveCount(0);
    await a.getByTestId('fab-add').tap();
    await title.fill(t);
    await title.press('Enter');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }
  await expect(tasks(a)).toHaveCount(3);

  // Once the screen is calm, above +.
  await expect(tip).toHaveAttribute('data-tip-id', 'add-drag', { timeout: 6000 });
  await expect(tip).toContainText('Drag + into the list');
  await a.waitForTimeout(300);
  const box = (await tip.boundingBox())!;
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(fab.y);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await shot(a, 'phone-tip');
  // No off button in the bubble (one stray tap turned every tip off); All tips instead.
  await expect(tip.getByTestId('tip-off')).toHaveCount(0);
  await expect(tip.getByTestId('tip-all')).toBeVisible();
  // Seen once answered, not once shown.
  expect(await seen(a)).not.toContain('add-drag');
  await tip.getByTestId('tip-ok').tap();
  await expect(tip).toHaveCount(0);
  expect(await seen(a)).toContain('add-drag');

  // Shown once: more taps don't bring it back.
  await a.getByTestId('fab-add').tap();
  await title.fill('Four');
  await title.press('Enter');
  await a.waitForTimeout(3000);
  await expect(tip).toHaveCount(0);

  // Settings › Help: the switch, and Show all tips again.
  await a.setViewportSize({ width: 1280, height: 800 });
  await openSettings(a);
  await settingsTab(a, 'Help');
  await expect(a.getByRole('switch', { name: /Tips/ })).toBeChecked();
  await shot(a, 'desk-settings-help');
  await a.getByTestId('settings-reset-tips').click();
  // The row says it's done, its button can't be pressed again.
  await expect(a.getByText('Tips will show again')).toBeVisible();
  await expect(a.getByTestId('settings-reset-tips')).toBeDisabled();
  expect(await seen(a)).toEqual([]);
  await a.getByRole('switch', { name: /Tips/ }).click();
  await expect(a.getByRole('switch', { name: /Tips/ })).not.toBeChecked();
  expect(await a.evaluate(() => localStorage.getItem('ensydo:tips'))).toBe('false');
  await ctx.close();
});

// @feature:onboarding.tips
test('phone: a tip put away by a tap elsewhere comes again on a later start; Got it makes it seen', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:tips', 'true');
    if (localStorage.getItem('ensydo:tip-starts') === null)
      localStorage.setItem('ensydo:tip-starts', '3');
    // A later day: the one-a-day gap is over.
    localStorage.setItem('ensydo:tip-last', '0');
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-tips-snooze-${Date.now()}`);
  const title = a.getByTestId('new-task-sheet').getByLabel('Title');
  const tip = a.getByTestId('tip');
  for (const t of ['One', 'Two', 'Three']) {
    await a.getByTestId('fab-add').tap();
    await title.fill(t);
    await title.press('Enter');
    await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  }
  await expect(tip).toHaveAttribute('data-tip-id', 'add-drag', { timeout: 6000 });

  // A stray tap on the page: gone for now, not for good.
  await a.touchscreen.tap(195, 450);
  await expect(tip).toHaveCount(0);
  expect(await seen(a)).not.toContain('add-drag');
  await a.waitForTimeout(2500);
  await expect(tip).toHaveCount(0);

  // The next start brings it back.
  await a.reload();
  await expect(tip).toHaveAttribute('data-tip-id', 'add-drag', { timeout: 8000 });
  await tip.getByTestId('tip-ok').tap();
  await expect(tip).toHaveCount(0);
  expect(await seen(a)).toContain('add-drag');

  // Seen: another start doesn't show it.
  await a.reload();
  await a.waitForTimeout(3000);
  await expect(tip).toHaveCount(0);
  await ctx.close();
});

// @feature:onboarding.tips
test('desktop: tips on N after adding with the mouse, on Ctrl/Shift-click after one change per task, and quick-add marks', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:tips', 'true');
    if (localStorage.getItem('ensydo:tip-starts') === null)
      localStorage.setItem('ensydo:tip-starts', '3');
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-tips-desk-${Date.now()}`);
  const tip = a.getByTestId('tip');
  const card = a.getByTestId('new-task-card');
  const counts = () =>
    a.evaluate(
      () => JSON.parse(localStorage.getItem('ensydo:tip-counts') ?? '{}') as Record<string, number>,
    );
  // One a day: the next one may show at once.
  const nextDay = () => a.evaluate(() => localStorage.setItem('ensydo:tip-last', '0'));

  // Added with the mouse (plain titles: no quick-add tip on the way).
  for (const t of ['One', 'Two', 'Three', 'Four']) {
    await expect(tip).toHaveCount(0);
    // (The empty list's New task first: it has no Add a task row.)
    await a.getByTestId('add-row-task').or(a.getByTestId('empty-new-task')).first().click();
    await card.getByLabel('Title').fill(t);
    await card.getByLabel('Title').press('Enter');
    await expect(card).toHaveCount(0);
  }
  // (Over the list: its Add a task row, the tip's anchor, shows only then since brA9mCfX.)
  await a.mouse.move(640, 600);
  await expect(tip).toHaveAttribute('data-tip-id', 'add-key', { timeout: 6000 });
  await expect(tip).toContainText('Press T');
  await shot(a, 'desk-tip-add-key');
  await tip.getByTestId('tip-ok').click();
  expect((await counts())['quick-add']).toBeUndefined();

  // The same change from one task's menu after another.
  await nextDay();
  for (const t of ['One', 'Two', 'Three']) {
    await tasks(a).filter({ hasText: t }).click({ button: 'right' });
    await a.getByRole('menuitemradio', { name: 'High' }).click();
  }
  await a.mouse.move(640, 790);
  await expect(tip).toHaveAttribute('data-tip-id', 'pick-several', { timeout: 6000 });
  await expect(tip).toContainText('Ctrl-click');
  await shot(a, 'desk-tip-pick-several');
  // Escape puts it away snoozed, not seen.
  await a.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  expect(await seen(a)).not.toContain('pick-several');
  expect(
    await a.evaluate(() => JSON.parse(localStorage.getItem('ensydo:tip-snoozes') ?? '{}')),
  ).toEqual({ 'pick-several': 1 });

  // Marks in the title: quick add is learned, its tip never shows.
  await addTask(a, 'Five #errands !low');
  expect(await seen(a)).toEqual(expect.arrayContaining(['add-key', 'quick-add']));
  await ctx.close();
});

// @feature:settings.help @feature:onboarding.tips
test('Settings › Help: a card per fast way with a demo; Try it closes Settings and points at the button', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-help-${Date.now()}`);
  // Signing up clicked with the mouse: a fresh start is touch only again.
  await a.reload();
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const cards = a.getByTestId('help-card');

  // Settings › Help, tapped from Browse's head (empty lists show no tips since NDThBpTl).
  await a.getByTestId('fab-places').tap();
  await a.getByTestId('nav-menu-places').getByTestId('browse-settings').tap();
  await a.getByRole('tab', { name: 'Help', exact: true }).tap();
  await expect(cards.first()).toHaveAttribute('data-card', 'add-drag');
  // Phones: the bar's, the touch screen's and quick add; no mouse ones.
  expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-card')))).toEqual([
    'add-drag',
    'bar-slide',
    'swipe',
    'long-press',
    'quick-add',
  ]);
  await a.waitForTimeout(2600);
  await shot(a, 'phone-help-cards');

  // Try it: Settings goes, the bubble points at + (no No more tips: it was asked for).
  await cards.first().getByTestId('help-try').tap();
  const tip = a.getByTestId('tip');
  await expect(tip).toContainText('Inbox chip');
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await a.waitForTimeout(300);
  const box = (await tip.boundingBox())!;
  const fab = (await a.getByTestId('fab-add').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(fab.y);
  await shot(a, 'phone-help-try');
  expect(await seen(a)).toContain('add-drag');
  await tip.getByTestId('tip-ok').tap();
  await expect(tip).toHaveCount(0);

  await ctx.close();

  // Desktop with a mouse: the mouse's cards, no bar or touch ones.
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const b = await desk.newPage();
  await setUp(b, `e2e-help-desk-${Date.now()}`);
  await b.mouse.move(600, 400);
  await b.mouse.move(610, 410);
  await openSettings(b);
  await settingsTab(b, 'Help');
  const deskCards = b.getByTestId('help-card');
  expect(await deskCards.evaluateAll((els) => els.map((e) => e.getAttribute('data-card')))).toEqual(
    ['quick-add', 'keys', 'pick-several', 'nest'],
  );
  await b.waitForTimeout(2600);
  await shot(b, 'desk-help-cards');
  // Try it on Keyboard points at the add row.
  await deskCards.filter({ hasText: 'Keyboard' }).getByTestId('help-try').click();
  await expect(b.getByTestId('tip')).toContainText('Press T');
  await shot(b, 'desk-help-try');
  await desk.close();
});

// @feature:onboarding.tips
test('the first checklist and the first subtask say what they are, once (Qa09AQO3)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  // Tips on; the first start shows no calm-moment tips, but these answer what was just done.
  await ctx.addInitScript(() => localStorage.setItem('ensydo:tips', 'true'));
  const a = await ctx.newPage();
  await setUp(a, `e2e-explain-${Date.now()}`, (s) => s.tasks(s.inbox, ['Press kit', 'Pay rent']));
  const detail = a.getByTestId('task-detail');
  const tip = a.getByTestId('tip');
  const open = async (title: string) => {
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await expect(detail.getByLabel('Title', { exact: true })).toHaveValue(title);
  };
  const more = async (item: string) => {
    await detail.getByTestId('detail-more').click();
    await a.getByTestId(item).click();
  };

  // A subtask: what it is, beside its field; typing goes on underneath.
  await open('Press kit');
  await more('menu-subtask');
  await expect(tip).toHaveAttribute('data-tip-id', 'explain-subtask');
  await expect(tip).toContainText('A subtask is a task of its own');
  await expect(detail.getByTestId('subtask-add')).toBeFocused();
  await a.keyboard.type('Write the press release');
  await a.keyboard.press('Enter');
  // Its heading says what they are: tasks of their own, in the list too.
  await expect(detail.getByTestId('subtasks-own')).toHaveText('tasks of their own, also in Inbox');
  expect(await seen(a)).not.toContain('explain-subtask');
  await tip.getByTestId('tip-ok').click();
  await expect(tip).toHaveCount(0);
  expect(await seen(a)).toContain('explain-subtask');

  // A checklist: the same, once; put away by a click elsewhere it's snoozed, not seen.
  await open('Pay rent');
  await more('more-checklist');
  await expect(tip).toHaveAttribute('data-tip-id', 'explain-checklist');
  await expect(tip).toContainText('A checklist is quick ticks inside this task');
  await detail.getByLabel('Title', { exact: true }).click();
  await expect(tip).toHaveCount(0);
  expect(await seen(a)).not.toContain('explain-checklist');

  // Seen: the subtask field opens without it now.
  await more('menu-subtask');
  await expect(detail.getByTestId('subtask-add')).toBeFocused();
  await a.waitForTimeout(500);
  await expect(tip).toHaveCount(0);
  await ctx.close();
});

// @feature:onboarding.tips
test('someone who already has subtasks isn’t told what one is (Qa09AQO3)', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => localStorage.setItem('ensydo:tips', 'true'));
  const a = await ctx.newPage();
  await setUp(a, `e2e-explain-used-${Date.now()}`, async (s) => {
    const list = await s.list('Home', { tasks: ['Move house', 'Pay rent'] });
    await s.tasks(list, [{ title: 'Boxes', parent: list.tasks['Move house'] }]);
    s.open(list);
  });
  const detail = a.getByTestId('task-detail');
  await tasks(a).filter({ hasText: 'Pay rent' }).getByTestId('task-title').click();
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('menu-subtask').click();
  await expect(detail.getByTestId('subtask-add')).toBeFocused();
  // Counted as seen once looked at, so it never comes.
  await expect.poll(() => seen(a)).toContain('explain-subtask');
  await expect(a.getByTestId('tip')).toHaveCount(0);
  await ctx.close();
});
