import { expect, type Page } from '@playwright/test';
import { createHabit, setCheckin } from '@ensydo/kernel';
import { test, setUp, localDay, saved, syncNow, habitCards } from './helpers';

// The cards (their check, history and lines): Year, as before Table was the default
test.beforeEach(habitCards);

/**
 * The three kinds of routine on the Routines page, in the details and in Today (4hmBGNL8, spec
 * routines-spec.md on GJmdMsRM): Do with amounts, Avoid's slips, chores due and overdue, and who
 * did a chore in a list shared by two. The routines are seeded (the editor makes them since
 * Uq66xRus).
 */

const card = (page: Page, name: string) => page.getByTestId('habit').filter({ hasText: name });
const ask = (page: Page) => page.getByTestId('routine-ask');

// @feature:habits.check-in @feature:habits.slips @feature:habits.chores @feature:habits.today-strip
test('routines: log an amount, log and undo a slip, chores due and overdue, Today', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-routines-${Date.now()}`, async (s) => {
    await createHabit(s.engine, {
      name: 'Read',
      order: 'a0',
      startDate: localDay(-7),
      often: { type: 'times', per: 'day', count: 1 },
      amount: { target: 20, unit: 'pages', step: 5 },
    });
    await createHabit(s.engine, {
      name: 'Snacks',
      order: 'a1',
      // Nine days with no slip, today among them
      startDate: localDay(-8),
      kind: 'avoid',
      often: { type: 'times', per: 'day', count: 0 },
    });
    const plants = await createHabit(s.engine, {
      name: 'Water plants',
      order: 'a2',
      startDate: localDay(-30),
      kind: 'chore',
      often: { type: 'every', n: 1, unit: 'week', from: 'done' },
    });
    await setCheckin(s.engine, plants, localDay(-9), { count: 1 });
    const towels = await createHabit(s.engine, {
      name: 'Wash towels',
      order: 'a3',
      startDate: localDay(-30),
      kind: 'chore',
      often: { type: 'every', n: 1, unit: 'week', from: 'done' },
    });
    await setCheckin(s.engine, towels, localDay(-4), { count: 1 });
    s.open('/routines');
  });

  // Do with an amount: a tap adds the step, the card says how far.
  const read = card(a, 'Read');
  await expect(read.getByTestId('habit-card-progress')).toHaveText('0 / 20 pages');
  await read.getByTestId('habit-check').click();
  await read.getByTestId('habit-check').click();
  await expect(read.getByTestId('habit-card-progress')).toHaveText('10 / 20 pages');
  await expect(read.getByTestId('habit-check')).not.toHaveAttribute('data-done');
  // The details' Add: any number, then All.
  await read.getByTestId('habit-name').click();
  const detail = a.getByTestId('habit-detail');
  await detail.getByTestId('routine-add-open').click();
  const add = ask(a);
  await expect(add.getByTestId('habit-day-count')).toHaveText('10 / 20 pages');
  await add.getByTestId('routine-amount-field').fill('12');
  await add.getByTestId('routine-amount-field').press('Enter');
  await expect(add.getByTestId('habit-day-count')).toHaveText('12 / 20 pages');
  await expect(read.getByTestId('habit-card-progress')).toHaveText('12 / 20 pages');
  // Typed and closed: its X and Escape drop it, a click beside the dialog counts it (9Y3J7A58).
  const closes = async (way: () => Promise<void>, progress: string) => {
    await way();
    await expect(add).toHaveCount(0);
    await expect(read.getByTestId('habit-card-progress')).toHaveText(progress);
    await detail.getByTestId('routine-add-open').click();
    await expect(add.getByTestId('habit-day-count')).toHaveText(progress);
  };
  await add.getByTestId('routine-amount-field').fill('9');
  await closes(() => add.getByRole('button', { name: 'Close' }).click(), '12 / 20 pages');
  await add.getByTestId('routine-amount-field').fill('9');
  await closes(() => a.keyboard.press('Escape'), '12 / 20 pages');
  await add.getByTestId('routine-amount-field').fill('9');
  await closes(() => a.mouse.click(5, 5), '9 / 20 pages');
  await add.getByTestId('routine-amount-field').fill('12');
  await add.getByTestId('routine-amount-field').press('Enter');
  await add.getByRole('button', { name: '+5', exact: true }).click();
  await expect(add.getByTestId('habit-day-count')).toHaveText('17 / 20 pages');
  await add.getByTestId('routine-add-all').click();
  await expect(read.getByTestId('habit-check')).toHaveAttribute('data-done', 'true');
  await a.keyboard.press('Escape');
  await expect(add).toHaveCount(0);

  // Avoid: a day without a tap is kept; a tap asks first, and the slip can be undone.
  const snacks = card(a, 'Snacks');
  await expect(snacks.getByTestId('habit-without')).toHaveText('9 days without');
  await snacks.getByTestId('habit-check').click();
  const slip = ask(a);
  await expect(slip).toContainText('Log a slip');
  await expect(slip.getByTestId('routine-slip-note')).toHaveText(
    'Ends the 9-day run. You can undo it.',
  );
  // Cancel: nothing logged.
  await slip.getByRole('button', { name: 'Cancel' }).click();
  await expect(slip).toHaveCount(0);
  await expect(snacks.getByTestId('habit-without')).toHaveText('9 days without');
  await snacks.getByTestId('habit-check').click();
  await ask(a).getByTestId('routine-slip-log').click();
  await expect(snacks.getByTestId('habit-without')).toHaveText('0 days without');
  await expect(snacks.locator(`[data-date="${localDay(0)}"]`)).toHaveAttribute(
    'data-state',
    'over',
  );
  await a.getByRole('button', { name: 'Undo' }).click();
  await expect(snacks.getByTestId('habit-without')).toHaveText('9 days without');
  await expect(snacks.locator(`[data-date="${localDay(0)}"]`)).toHaveAttribute(
    'data-state',
    'kept',
  );

  // Chores: due from the last time done.
  const plants = card(a, 'Water plants');
  const towels = card(a, 'Wash towels');
  await expect(plants.getByTestId('habit-due')).toHaveText('2 days overdue');
  await expect(towels.getByTestId('habit-due')).toHaveText('Due in 3 days');
  await expect(plants.getByTestId('habit-last')).toHaveText('Last: you, 9 days ago');

  // Today: Do and the overdue chore; not Avoid, not a chore that isn't due.
  await saved(a);
  await a.goto('/today');
  const today = a.getByTestId('today-habits');
  await expect(today.getByTestId('list-habit-name')).toHaveText(['Water plants', 'Read']);
  // Done from Today: due again in a week, and it stays there, done.
  await today
    .getByTestId('list-habit')
    .filter({ hasText: 'Water plants' })
    .getByTestId('habit-check')
    .click();
  await expect(
    today.getByTestId('list-habit').filter({ hasText: 'Water plants' }).getByTestId('habit-check'),
  ).toHaveAttribute('data-done', 'true');
  await saved(a);
  await a.goto('/routines');
  await expect(plants.getByTestId('habit-due')).toHaveText('Due in 7 days');
  await expect(plants.getByTestId('habit-last')).toHaveText('Last: you, today');
  await ctx.close();
});

// @feature:habits.chores
test('a chore in a list shared by two: whose turn, who did it, logged for the other', async ({
  browser,
}) => {
  const stamp = Date.now();
  const sam = await (await browser.newContext()).newPage();
  await setUp(sam, `e2e-chore-sam-${stamp}`);
  const samId = ((await (await sam.request.get('/api/me')).json()) as { id: string }).id;
  const robin = await (await browser.newContext()).newPage();
  await setUp(robin, `e2e-chore-robin-${stamp}`, async (s) => {
    const list = await s.list('Home');
    await s.share(list, sam);
    // Taking turns, Robin did it last (3 days ago): Sam's turn.
    const bath = await createHabit(
      s.engine,
      {
        name: 'Clean the bathroom',
        order: 'a0',
        startDate: localDay(-30),
        kind: 'chore',
        often: { type: 'every', n: 1, unit: 'week', from: 'done' },
        who: { mode: 'turns', members: [samId, s.userId] },
      },
      list.id,
    );
    await setCheckin(s.engine, bath, localDay(-3), { count: 1 });
    await createHabit(
      s.engine,
      {
        name: 'Take out the bins',
        order: 'a1',
        startDate: localDay(-30),
        kind: 'chore',
        often: { type: 'every', n: 3, unit: 'day', from: 'done' },
        who: { mode: 'anyone' },
      },
      list.id,
    );
    s.open('/routines');
  });

  const bath = card(robin, 'Clean the bathroom');
  await expect(bath.getByTestId('habit-turn')).toHaveText(/^e2e-chore-sam-.*'s turn$/);
  // On her turn, the tap asks who did it; each choice says what happens to the turn.
  await bath.getByTestId('habit-check').click();
  const who = ask(robin);
  await expect(who).toContainText(/'s turn\. Who did it\?/);
  await expect(who.getByTestId('routine-who-them')).toContainText('The next turn is yours.');
  await expect(who.getByTestId('routine-who-me')).toContainText(/It stays .*'s turn\./);
  await who.getByTestId('routine-who-them').click();
  await expect(bath.getByTestId('habit-turn')).toHaveText('Your turn');
  await expect(bath.getByTestId('habit-last')).toHaveText(/^Last: e2e-chore-sam-.*, today$/);
  // The month grid has her face on today.
  await bath.getByTestId('habit-name').click();
  const month = robin.getByTestId('habit-detail').getByTestId('habit-month');
  await expect(
    month.locator(`[data-date="${localDay(0)}"]`).getByTestId('habit-day-face'),
  ).toHaveAttribute('data-member', samId);

  // Anyone: done by the user; the undo toast's Change logs it for someone else.
  const bins = card(robin, 'Take out the bins');
  await bins.getByTestId('habit-check').click();
  await expect(bins.getByTestId('habit-last')).toHaveText('Last: you, today');
  await robin.getByRole('button', { name: 'Change' }).click();
  await ask(robin).locator(`[data-member="${samId}"]`).click();
  await expect(bins.getByTestId('habit-last')).toHaveText(/^Last: e2e-chore-sam-.*, today$/);

  // Sam sees it the same way: done by her today, Robin's turn next.
  await saved(robin);
  await syncNow(robin);
  await sam.goto('/routines');
  const hers = card(sam, 'Clean the bathroom');
  await expect(hers.getByTestId('habit-last')).toHaveText('Last: you, today');
  await expect(hers.getByTestId('habit-turn')).toHaveText(/^e2e-chore-robin-.*'s turn$/);
  await expect(card(sam, 'Take out the bins').getByTestId('habit-last')).toHaveText(
    'Last: you, today',
  );
  await sam.context().close();
  await robin.context().close();
});

// @feature:habits.check-in @feature:habits.slips
test('phone: a long press on the ring opens Add; a slip asks in a sheet', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-routines-phone-${Date.now()}`, async (s) => {
    await createHabit(s.engine, {
      name: 'Read',
      order: 'a0',
      startDate: localDay(-7),
      often: { type: 'times', per: 'day', count: 1 },
      amount: { target: 20, unit: 'pages', step: 5 },
    });
    await createHabit(s.engine, {
      name: 'Snacks',
      order: 'a1',
      startDate: localDay(-8),
      kind: 'avoid',
      often: { type: 'times', per: 'day', count: 0 },
    });
    s.open('/routines');
  });
  await card(a, 'Read').getByTestId('habit-name').click();
  const sheet = a.getByTestId('habit-sheet');
  const ring = sheet.getByTestId('habit-check');
  // A finger held on the ring: the Add sheet, and the tap that ends the press adds nothing.
  const box = (await ring.boundingBox())!;
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  await ring.dispatchEvent('pointerdown', {
    pointerType: 'touch',
    button: 0,
    isPrimary: true,
    ...at,
  });
  const add = ask(a);
  await expect(add.getByTestId('habit-day-count')).toHaveText('0 / 20 pages');
  await ring.dispatchEvent('pointerup', {
    pointerType: 'touch',
    button: 0,
    isPrimary: true,
    ...at,
  });
  await add.getByRole('button', { name: '+10', exact: true }).click();
  await expect(add.getByTestId('habit-day-count')).toHaveText('10 / 20 pages');
  await expect(ring).toHaveAttribute('data-amount', '10');
  // Done (9Y3J7A58) takes the amount typed and closes; the slip's sheet closes with its answer.
  await add.getByTestId('routine-amount-field').fill('12');
  await add.getByTestId('sheet-done').tap();
  await expect(add).toHaveCount(0);
  await expect(ring).toHaveAttribute('data-amount', '12');
  // A tap beside the sheet counts it too; what closes it otherwise and Skip drop it.
  const type = async (n: string) => {
    if ((await add.count()) === 0) await sheet.getByTestId('routine-add-open').tap();
    await add.getByTestId('routine-amount-field').fill(n);
  };
  await type('14');
  await a.touchscreen.tap(195, 40);
  await expect(add).toHaveCount(0);
  await expect(ring).toHaveAttribute('data-amount', '14');
  await type('99');
  await a.keyboard.press('Escape');
  await expect(add).toHaveCount(0);
  await expect(ring).toHaveAttribute('data-amount', '14');
  await type('99');
  await add.getByRole('button', { name: 'Skip this day' }).tap();
  await expect(add.getByRole('button', { name: "Don't skip" })).toBeVisible();
  await type('99');
  await add.getByRole('button', { name: "Don't skip" }).tap();
  await expect(add.getByRole('button', { name: 'Skip this day' })).toBeVisible();
  await expect(add.getByTestId('routine-amount-field')).toHaveValue('0');
  await add.getByTestId('sheet-done').tap();
  await expect(add).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Avoid: its ring in the details asks in a sheet first.
  await card(a, 'Snacks').getByTestId('habit-name').click();
  await sheet.getByTestId('habit-check').click();
  await expect(ask(a).getByTestId('routine-slip-note')).toHaveText(
    'Ends the 9-day run. You can undo it.',
  );
  await ask(a).getByTestId('routine-slip-log').click();
  await expect(sheet.getByTestId('habit-without')).toHaveText('0 days without');
  await ctx.close();
});

for (const [where, viewport] of [
  ['sheet', { width: 412, height: 915 }],
  ['dialog', { width: 820, height: 1180 }],
] as const) {
  // @feature:habits.check-in
  test(`touch: a typed amount counts on a tap beside the ${where} that leaves the field focused, as Safari's does (9Y3J7A58)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport, hasTouch: true });
    const a = await ctx.newPage();
    // Safari doesn't move the focus on such a tap.
    await a.addInitScript(() =>
      addEventListener('mousedown', (e) => e.preventDefault(), { capture: true }),
    );
    await setUp(a, `e2e-routines-beside-${where}-${Date.now()}`, async (s) => {
      await createHabit(s.engine, {
        name: 'Read',
        order: 'a0',
        startDate: localDay(-7),
        often: { type: 'times', per: 'day', count: 1 },
        amount: { target: 20, unit: 'pages', step: 5 },
      });
      s.open('/routines');
    });
    await card(a, 'Read').getByTestId('habit-name').click();
    const ring = a.getByTestId('habit-check').last();
    await a.getByTestId('routine-add-open').click();
    const field = ask(a).getByTestId('routine-amount-field');
    await field.fill('14');
    await expect(field).toBeFocused();
    await a.touchscreen.tap(viewport.width / 2, 40);
    await expect(ask(a)).toHaveCount(0);
    await expect(ring).toHaveAttribute('data-amount', '14');
    await ctx.close();
  });
}
