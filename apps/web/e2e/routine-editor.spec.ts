import { expect, type Locator, type Page } from '@playwright/test';
import { test, setUp, headerAdd, settled, syncNow } from './helpers';

/**
 * The routine editor (Uq66xRus): the kind switch, How often's
 * presets and Custom… shapes, How much, and Who for a chore in a shared list; editing shows all
 * of it again.
 */

/** Opens a row's popover (desktop) */
async function row(a: Page, editor: Locator, which: string) {
  await editor.getByTestId(`habit-row-${which}`).click();
  return a.getByTestId(`habit-${which}-popover`);
}

/** Edits the routine shown in the details panel */
async function edit(a: Page) {
  await a.getByTestId('habit-detail').getByRole('button', { name: 'Routine menu' }).click();
  await a.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
}

const shots = async (a: Page, name: string) => {
  if (!process.env.SHOTS) return;
  await settled(a);
  for (const scheme of ['light', 'dark'] as const) {
    await a.emulateMedia({ colorScheme: scheme });
    await settled(a);
    await a.screenshot({ path: `${process.env.SHOTS}/${name}-${scheme}.png` });
  }
  await a.emulateMedia({ colorScheme: 'light' });
};

// @feature:habits.create @feature:habits.kinds @feature:habits.goals
test('routine editor: each kind, How often presets and custom shapes, How much, edit', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-routine-editor-${Date.now()}`);
  await a.getByTestId('tool-habits').click();
  const editor = a.getByTestId('habit-editor');
  const kinds = editor.getByTestId('routine-kind');
  const often = editor.getByTestId('habit-row-often');
  const amount = editor.getByTestId('habit-row-amount');

  // Do, every day, once: a plain routine.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await expect(kinds.getByRole('radio', { name: 'Do' })).toHaveAttribute('aria-checked', 'true');
  // Each kind's icon, in its colour whether it's picked or not.
  for (const icon of ['sprout', 'ban', 'brush-cleaning'])
    await expect(kinds.locator(`svg.lucide-${icon}`)).toHaveClass(/text-tint/);
  await expect(often).toContainText('How often');
  await expect(often).toContainText('Every day');
  await expect(amount).toContainText('Once');

  // How much: 20 pages, 5 a tap (pages' own step).
  await editor.getByLabel('Name').fill('Read');
  let pop = await row(a, editor, 'amount');
  await pop.getByRole('radio', { name: 'pages' }).click();
  await expect(pop.getByTestId('amount-step')).toHaveValue('5');
  await pop.getByTestId('amount-target').fill('20');
  await pop.getByTestId('amount-target').press('Tab');
  await a.keyboard.press('Escape');
  await expect(amount).toContainText('20 pages');
  await shots(a, 'routine-editor-desktop');
  // Twice a day: a day's two targets stay within what a check-in holds (99999).
  pop = await row(a, editor, 'often');
  await pop.getByRole('radio', { name: 'Twice a day' }).click();
  await a.keyboard.press('Escape');
  await expect(often).toContainText('Twice a day');
  pop = await row(a, editor, 'amount');
  // Above 999 is fine (gqPyh2rP: 2000 ml)
  await pop.getByTestId('amount-target').fill('2000');
  await pop.getByTestId('amount-target').press('Tab');
  await expect(pop.getByTestId('amount-target')).toHaveValue('2000');
  await expect(pop.getByTestId('amount-max')).toHaveCount(0);
  await pop.getByTestId('amount-target').fill('80000');
  await pop.getByTestId('amount-target').press('Tab');
  await expect(pop.getByTestId('amount-target')).toHaveValue('49999');
  await expect(pop.getByTestId('amount-max')).toHaveText('At most 49999.');
  await pop.getByTestId('amount-target').fill('20');
  await pop.getByTestId('amount-target').press('Tab');
  await a.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);
  await expect(a.getByTestId('habit-detail').getByTestId('habit-title')).toHaveText('Read');

  // Editing shows all of it; a new target is kept.
  await edit(a);
  await expect(kinds.getByRole('radio', { name: 'Do' })).toHaveAttribute('aria-checked', 'true');
  await expect(often).toContainText('Twice a day');
  await expect(amount).toContainText('20 pages');
  pop = await row(a, editor, 'amount');
  await pop.getByTestId('amount-target').fill('30');
  await pop.getByTestId('amount-target').press('Tab');
  await a.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toHaveCount(0);
  // A number typed and the popover closed at once is kept; the user's own word as the unit.
  await edit(a);
  await expect(amount).toContainText('30 pages');
  pop = await row(a, editor, 'amount');
  await pop.getByTestId('amount-target').fill('1');
  await a.keyboard.press('Escape');
  await expect(amount).toContainText('1 page');
  pop = await row(a, editor, 'amount');
  await pop.getByLabel('Own word').fill('chapter');
  await expect(pop.getByRole('radio', { name: 'pages' })).toHaveAttribute('aria-checked', 'false');
  await a.keyboard.press('Escape');
  await expect(amount).toContainText('1 chapter');
  // A kind changed is kept.
  await kinds.getByRole('radio', { name: 'Chore' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toHaveCount(0);
  await edit(a);
  await expect(kinds.getByRole('radio', { name: 'Chore' })).toHaveAttribute('aria-checked', 'true');
  // A chore can have Do's schedules: its How often is kept.
  await expect(often).toContainText('2 times a day');
  await expect(amount).toContainText('1 chapter');
  await a.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  // Do, custom: 4 times a month, every 2 days after it's done, then on some days.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await editor.getByLabel('Name').fill('Stretch');
  pop = await row(a, editor, 'often');
  await pop.getByRole('radio', { name: 'Custom…' }).click();
  const custom = pop.getByTestId('routine-often-custom');
  await custom.getByRole('button', { name: 'Times' }).click();
  await custom.getByLabel('How many').fill('4');
  await custom.getByLabel('How many').press('Tab');
  await custom.getByRole('combobox', { name: 'Per' }).click();
  await a.getByRole('option', { name: 'a month' }).click();
  await expect(often).toContainText('4 times a month');
  await custom.getByRole('button', { name: 'Every', exact: true }).click();
  // The unit follows its number: 1 day, 2 days.
  await custom.getByLabel('Interval').fill('1');
  await custom.getByLabel('Interval').press('Tab');
  await expect(custom.getByRole('combobox', { name: 'Unit' })).toHaveText('day');
  await custom.getByLabel('Interval').fill('2');
  await custom.getByLabel('Interval').press('Tab');
  await expect(custom.getByRole('combobox', { name: 'Unit' })).toHaveText('days');
  await custom.getByRole('button', { name: "After it's done" }).click();
  await expect(often).toContainText("Every 2 days, after it's done");
  await custom.getByRole('button', { name: 'On days' }).click();
  await custom.getByRole('button', { name: 'Tuesday' }).click();
  // From Mon, Wed, Fri: Tuesday and Thursday on, Wednesday and Friday off.
  await custom.getByRole('button', { name: 'Wednesday' }).click();
  await custom.getByRole('button', { name: 'Thursday' }).click();
  await custom.getByRole('button', { name: 'Friday' }).click();
  await expect(often).toContainText('Mon, Tue, Thu');
  await a.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(a.getByTestId('habit-detail').getByTestId('habit-title')).toHaveText('Stretch');
  await edit(a);
  await expect(often).toContainText('Mon, Tue, Thu');
  pop = await row(a, editor, 'often');
  await expect(pop.getByRole('radio', { name: 'Custom…' })).toHaveAttribute('aria-checked', 'true');
  await expect(pop.getByRole('button', { name: 'On days' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  // Avoid: How often is the Limit, from Never.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await editor.getByLabel('Name').fill('Snacks');
  await kinds.getByRole('radio', { name: 'Avoid' }).click();
  await expect(often).toContainText('Limit');
  await expect(often).toContainText('Never');
  pop = await row(a, editor, 'often');
  await expect(pop.getByRole('radio')).toHaveText([
    'Never',
    'At most once a day',
    'At most 3 a week',
    'Custom…',
  ]);
  await pop.getByRole('radio', { name: 'At most 3 a week' }).click();
  await a.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(a.getByTestId('habit-detail').getByTestId('habit-title')).toHaveText('Snacks');
  await edit(a);
  await expect(kinds.getByRole('radio', { name: 'Avoid' })).toHaveAttribute('aria-checked', 'true');
  await expect(often).toContainText('At most 3 a week');
  await a.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  // Chore: every week by default, How much only once Custom… is open; every 10 days.
  await a.getByRole('button', { name: 'New routine' }).first().click();
  await editor.getByLabel('Name').fill('Vacuum');
  await kinds.getByRole('radio', { name: 'Chore' }).click();
  await expect(often).toContainText('Every week');
  await expect(amount).toHaveCount(0);
  pop = await row(a, editor, 'often');
  await expect(pop.getByRole('radio')).toHaveText([
    'Every week',
    'Every 2 weeks',
    'Every month',
    'Custom…',
  ]);
  await pop.getByRole('radio', { name: 'Custom…' }).click();
  // A chore has Do's shapes; every N counts from when it's last done unless set.
  await expect(pop.getByRole('button', { name: 'On days' })).toBeVisible();
  await expect(pop.getByRole('button', { name: "After it's done" })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await pop.getByLabel('Interval').fill('10');
  await pop.getByLabel('Interval').press('Tab');
  await pop.getByRole('combobox', { name: 'Unit' }).click();
  await a.getByRole('option', { name: 'days' }).click();
  await a.keyboard.press('Escape');
  await expect(often).toContainText('Every 10 days');
  await expect(amount).toContainText('Once');
  // A kind's switch keeps how often where the new kind can have it.
  await kinds.getByRole('radio', { name: 'Do' }).click();
  await expect(often).toContainText("Every 10 days, after it's done");
  await kinds.getByRole('radio', { name: 'Chore' }).click();
  await expect(often).toContainText('Every 10 days');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(a.getByTestId('habit-detail').getByTestId('habit-title')).toHaveText('Vacuum');
  await edit(a);
  await expect(kinds.getByRole('radio', { name: 'Chore' })).toHaveAttribute('aria-checked', 'true');
  await expect(often).toContainText('Every 10 days');
  // Not a preset: its How much shows.
  await expect(amount).toContainText('Once');
  // Not in a shared list: no Who.
  await expect(editor.getByTestId('habit-row-who')).toHaveCount(0);
  // On weekdays, as a Do routine (from Mon, Wed, Fri: Tuesday and Friday).
  pop = await row(a, editor, 'often');
  await pop.getByRole('button', { name: 'On days' }).click();
  await pop.getByRole('button', { name: 'Monday' }).click();
  await pop.getByRole('button', { name: 'Tuesday' }).click();
  await pop.getByRole('button', { name: 'Wednesday' }).click();
  await expect(often).toContainText('Tue, Fri');
  await a.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Save' }).click();
  await edit(a);
  await expect(often).toContainText('Tue, Fri');
  await ctx.close();
});

// @feature:habits.share @feature:habits.kinds
test('routine editor in a shared list: Who for chores, Together / Each of us for Do only', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const ctxB = await browser.newContext();
  const bob = await ctxB.newPage();
  await setUp(bob, `e2e-routine-who-bob-${stamp}`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-routine-who-ann-${stamp}`, async (s) => {
    const list = await s.list('Flat');
    await s.share(list, bob);
    s.open(list);
  });
  await syncNow(bob);
  await ctxB.close();
  // The list knows its members once its sharing has synced.
  await expect(a.getByTestId('list').filter({ hasText: 'Flat' })).toBeVisible();

  await headerAdd(a, 'habit');
  const editor = a.getByTestId('habit-editor');
  const kinds = editor.getByTestId('routine-kind');
  await expect(editor.getByTestId('habit-row-list')).toContainText('Flat');
  // Do: whose check-ins count, as before; no Who.
  await expect(editor.getByTestId('habit-mode-together')).toBeVisible();
  await expect(editor.getByTestId('habit-row-who')).toHaveCount(0);
  // Avoid: neither.
  await kinds.getByRole('radio', { name: 'Avoid' }).click();
  await expect(editor.getByTestId('habit-mode-together')).toHaveCount(0);
  await expect(editor.getByTestId('habit-row-who')).toHaveCount(0);
  // Chore: Who, anyone to start with.
  await kinds.getByRole('radio', { name: 'Chore' }).click();
  await expect(editor.getByTestId('habit-mode-together')).toHaveCount(0);
  const whoRow = editor.getByTestId('habit-row-who');
  await expect(whoRow).toContainText('Anyone');
  await editor.getByLabel('Name').fill('Bins');

  // Taking turns: the members with switches, everyone in to start with; the rule under them.
  let pop = await row(a, editor, 'who');
  await pop.getByTestId('who-turns').click();
  const members = pop.getByTestId('who-turns-members');
  const switches = members.getByRole('switch');
  await expect(switches).toHaveCount(2);
  await expect(members).toContainText('You');
  await expect(members).toContainText('e2e-routine-who-bob');
  await expect(members).toContainText('Next turn: whoever did it longest ago.');
  await expect(switches.nth(0)).toBeChecked();
  await expect(switches.nth(1)).toBeChecked();
  await switches.nth(1).click();
  await expect(switches.nth(1)).not.toBeChecked();
  // Someone has to take the turns: the last one can't be switched off.
  await expect(switches.nth(0)).toBeDisabled();
  await switches.nth(1).click();
  await expect(switches.nth(1)).toBeChecked();
  await a.keyboard.press('Escape');
  await expect(whoRow).toContainText('Taking turns');
  await shots(a, 'routine-editor-who-desktop');

  // Always one person: Bob.
  pop = await row(a, editor, 'who');
  await pop.getByTestId('who-one').click();
  await pop
    .getByTestId('who-one-person')
    .getByRole('radio', { name: /e2e-routine-who-bob/ })
    .click();
  await a.keyboard.press('Escape');
  await expect(whoRow).toContainText('e2e-routine-who-bob');
  await editor.getByRole('button', { name: 'Create routine' }).click();
  await expect(editor).toHaveCount(0);
  await expect(a.getByTestId('habit-panel').getByTestId('habit-title')).toHaveText('Bins');

  // Editing shows Who again.
  await a.getByTestId('habit-panel').getByRole('button', { name: 'Routine menu' }).click();
  await a.getByRole('menuitem', { name: 'Edit routine', exact: true }).click();
  await expect(kinds.getByRole('radio', { name: 'Chore' })).toHaveAttribute('aria-checked', 'true');
  await expect(whoRow).toContainText('e2e-routine-who-bob');
  pop = await row(a, editor, 'who');
  await expect(pop.getByTestId('who-one')).toHaveAttribute('aria-checked', 'true');
  await ctx.close();
});

// @feature:habits.create
test('phone: the routine editor rows open pages; the kind switch drops its icons when narrow', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-routine-editor-phone-${Date.now()}`);
  await a.goto('/routines');
  await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).tap();
  const editor = a.getByTestId('habit-editor');
  await expect(editor.getByLabel('Name')).toBeFocused();
  await a.keyboard.type('Water');
  const kinds = editor.getByTestId('routine-kind');
  await expect(kinds).toHaveAttribute('data-fit', '0');
  await expect(kinds.locator('svg')).toHaveCount(3);
  await shots(a, 'routine-editor-phone');

  // How much on its page: glasses, 8 of them.
  await editor.getByTestId('habit-row-amount').tap();
  // Its page, the fields hidden behind it.
  await expect(editor.getByTestId('routine-amount')).toBeVisible();
  await expect(editor.getByTestId('habit-row-amount')).toBeHidden();
  await editor.getByRole('radio', { name: 'glasses' }).tap();
  await editor.getByTestId('amount-target').fill('8');
  await editor.getByTestId('amount-target').press('Tab');
  await shots(a, 'routine-editor-amount-phone');
  await editor.getByRole('button', { name: 'Back' }).tap();
  await expect(editor.getByTestId('habit-row-amount')).toContainText('8 glasses');
  // How often on its page.
  await editor.getByTestId('habit-row-often').tap();
  await editor.getByRole('radio', { name: 'Custom…' }).tap();
  await expect(editor.getByTestId('routine-often-custom')).toBeVisible();
  await shots(a, 'routine-editor-often-phone');
  await editor.getByRole('radio', { name: 'On weekdays' }).tap();
  await editor.getByRole('button', { name: 'Back' }).tap();
  await expect(editor.getByTestId('habit-row-often')).toContainText('On weekdays');
  await expect(editor.getByTestId('habit-row-often')).toBeFocused();
  await editor.getByRole('button', { name: 'Create routine' }).tap();
  await expect(editor).toHaveCount(0);

  // Too narrow for icon and label (another language's longer words, 320 px): the icons go first.
  await a.setViewportSize({ width: 320, height: 700 });
  await a.getByRole('navigation').getByRole('button', { name: 'New routine' }).tap();
  // English fits there with its icons.
  await expect(kinds).toHaveAttribute('data-fit', '0');
  await a.evaluate(() => {
    for (const el of document.querySelectorAll('[data-kind-label]'))
      (el as HTMLElement).textContent += ' Abgewöhnen';
  });
  await expect(kinds).toHaveAttribute('data-fit', '2');
  await expect(kinds.locator('svg')).toHaveCount(0);
  await ctx.close();
});
