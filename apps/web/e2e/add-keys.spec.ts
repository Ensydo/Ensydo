import { expect, type Locator, type Page } from '@playwright/test';
import {
  test,
  setUp,
  tasks,
  addTask,
  setLayout,
  phoneView,
  settled,
  dayHeading,
  viewOptions,
  viewChoice,
} from './helpers';

const newCard = (a: Page) => a.getByTestId('new-task-card');
const top = async (el: Locator) => (await el.boundingBox())!.y;
/** Nothing focused, so a key is a shortcut. */
const blur = (a: Page) => a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

// @feature:keys.new-note-habit-section @feature:keys.new-task
test('T writes a new task below the hovered or open card, sorted boards too; N a new note', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-add-keys-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  for (const title of ['Charlie', 'Alpha', 'Bravo']) await addTask(a, title);
  await setLayout(a, 'Board');
  await viewOptions(a);
  await viewChoice(a, 'Sort', 'Title');
  await a.keyboard.press('Escape');
  const titles = a.getByTestId('column').getByTestId('task-title');
  await expect(titles).toHaveText(['Alpha', 'Bravo', 'Charlie']);
  const row = (t: string) => tasks(a).filter({ hasText: t });
  /**
   * Clicked open: its floating card's title takes the focus a moment later (once the card is
   * there; its popover's own autofocus a frame after that), so a blur waits for both, else the
   * focus comes back after it and the next key is typed into the title (wR3OTPEl).
   */
  const open = async (t: string) => {
    await row(t).getByTestId('task-title').click();
    await expect(
      a.getByTestId('card-detail').getByRole('textbox', { name: 'Title' }),
    ).toBeFocused();
    await a.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  };

  // Over a card: right below it, though the board is sorted by title.
  await row('Bravo').hover();
  await a.keyboard.press('t');
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  expect(await top(newCard(a))).toBeGreaterThan(await top(row('Bravo')));
  expect(await top(newCard(a))).toBeLessThan(await top(row('Charlie')));
  await a.keyboard.press('Escape');
  await expect(newCard(a)).toHaveCount(0);

  // The open (highlighted) card, the pointer elsewhere: right below it. Once added, it goes
  // where the sort puts it.
  await open('Alpha');
  await blur(a);
  await a.mouse.move(1, 1);
  await a.keyboard.press('t');
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  expect(await top(newCard(a))).toBeGreaterThan(await top(row('Alpha')));
  expect(await top(newCard(a))).toBeLessThan(await top(row('Bravo')));
  await a.keyboard.type('Zulu');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  await expect(titles).toHaveText(['Alpha', 'Bravo', 'Charlie', 'Zulu']);

  // N: a note, opened to write it.
  await a.mouse.move(1, 1);
  await blur(a);
  await a.keyboard.press('n');
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  await a.keyboard.type('An idea');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  await expect(row('An idea').getByTestId('note-icon')).toBeVisible();
  // S sets the open task's date to today (T did, before it wrote new tasks).
  await a.keyboard.press('Escape');
  await open('Charlie');
  await blur(a);
  await a.keyboard.press('s');
  await expect(row('Charlie').getByTestId('due')).toHaveText(/Today/);
  await ctx.close();
});

// @feature:keys.new-task
test('T in Upcoming writes the new task below the hovered task, on its day', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-add-keys-upcoming-${Date.now()}`);
  await addTask(a, 'Soon tomorrow');
  await addTask(a, 'Later in 3 days');
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Upcoming');
  const later = tasks(a).filter({ hasText: 'Later' });
  const day = await dayHeading(later);
  expect(day).not.toBe('');

  await later.hover();
  await a.keyboard.press('t');
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  expect(await top(newCard(a))).toBeGreaterThan(await top(later));
  await a.keyboard.type('Beside it');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  expect(await dayHeading(tasks(a).filter({ hasText: 'Beside it' }))).toBe(day);
  await ctx.close();
});

test('phone: + in Upcoming writes the new task in place, in the first day in view', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-add-upcoming-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  for (const title of ['Later in 3 days', 'Soon in 2 days']) {
    await a.getByTestId('fab-add').click();
    await newCard(a).getByLabel('Title').fill(title);
    await newCard(a).getByLabel('Title').press('Enter');
    await expect(newCard(a)).toHaveCount(0);
  }
  await phoneView(a, 'Upcoming');
  const soon = tasks(a).filter({ hasText: 'Soon' });
  const day = await dayHeading(soon);
  expect(day).not.toBe('');

  await a.getByTestId('fab-add').click();
  await expect(newCard(a).getByLabel('Title')).toBeFocused();
  // In place in the view (its card over its place, no scrim).
  await expect(a.getByTestId('new-task-scrim')).toHaveCount(0);
  await expect(a.getByTestId('smart-view').getByTestId('new-task-place')).toHaveCount(1);
  await settled(a);
  expect(await top(newCard(a))).toBeLessThan(await top(soon));
  await newCard(a).getByLabel('Title').fill('Written in place');
  await newCard(a).getByLabel('Title').press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  expect(await dayHeading(tasks(a).filter({ hasText: 'Written in place' }))).toBe(day);
  await ctx.close();
});

test('the adds show T until it has been used 8 times', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-add-hint-${Date.now()}`, async (s) => s.open(await s.list('Project')));
  // A task first: an empty list has no Add a task row (its New task always shows T).
  await a.getByTestId('empty-new-task').click();
  await newCard(a).getByLabel('Title').fill('First');
  await newCard(a).getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'First' })).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(newCard(a)).toHaveCount(0);
  const hint = a.locator('main [data-add-row][data-fallback] kbd');
  // The first T right away: the new list's dialog and the New menu still fading out don't take it.
  for (let i = 0; i < 8; i++) {
    await blur(a);
    await a.keyboard.press('t');
    await expect(newCard(a).getByLabel('Title')).toBeFocused();
    await a.keyboard.press('Escape');
    await expect(newCard(a)).toHaveCount(0);
    if (i < 7) await expect(hint).toHaveText('T');
  }
  await expect(hint).toHaveCount(0);
  await setLayout(a, 'Board');
  await expect(a.locator('main [data-column-add]')).toHaveCount(1);
  await expect(a.locator('main [data-column-add] kbd')).toHaveCount(0);
  await ctx.close();
});

// (wfgdxuBA) The view options keep the keys while they're open: a card opened behind them got none
// of what was typed, and Enter didn't add it.
// @feature:tasks.add
test('T with the view options open: no new task behind them; closed, it opens one that gets the keys', async ({
  page,
}) => {
  await setUp(page, `e2e-add-keys-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, ['Groceries']);
  });
  await page.getByTestId('view-options').click();
  await page
    .getByTestId('view-options-menu')
    .getByRole('radiogroup', { name: 'Layout' })
    .getByRole('radio', { checked: false })
    .first()
    .click();
  await page.keyboard.press('t');
  const card = page.getByTestId('new-task-card');
  await expect(page.getByTestId('view-options-menu')).toBeVisible();
  await expect(card).toHaveCount(0);

  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await expect(card.getByLabel('Title')).toBeFocused();
  await page.keyboard.type('Post office');
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('task').filter({ hasText: 'Post office' })).toBeVisible();
});
