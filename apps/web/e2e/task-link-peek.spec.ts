import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask, settled } from './helpers';

/** The titles of the details on the page (one may be built ahead, empty) */
const titles = (a: Page) =>
  a
    .locator('[data-detail-title]')
    .evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));

/**
 * Long enough for it to have gone if it were going: away from it AWAY_MS (300), and for a
 * second one to come, PEEK_REST_MS (400), with a margin (TaskLinkPeek.svelte).
 */
const STAYS_MS = 700;

/** The open task's details, not the peek's */
const openDetail = (a: Page) =>
  a.locator('[data-testid=task-detail]:not([data-testid=task-peek] *)');

/** Adds `title` and returns its link (`<origin>/t/<code>`), its card closed again. */
async function taskWithLink(a: Page, title: string) {
  await addTask(a, title);
  await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const link = a.url();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('task-detail')).toHaveCount(0);
  return link;
}

// Q0MjQaym: the mouse resting on a link to a task shows that task's floating card beside it,
// without opening it; it goes once the mouse has left both, or with Escape.
// @feature:tasks.task-peek
test('desktop: the mouse resting on a link to a task shows its card beside it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-link-peek-${Date.now()}`);
  const venue = await taskWithLink(a, 'Book the venue');
  await addTask(a, `Ask about ${venue}`);
  const ask = tasks(a).filter({ hasText: 'Ask about' });
  const chip = ask.locator('.task-link');
  await expect(chip).toHaveText('Book the venue');

  // In a row's title: shown beside the row, the task not opened.
  await chip.hover();
  const peek = a.getByTestId('task-peek');
  await expect(peek.getByLabel('Title', { exact: true })).toHaveValue('Book the venue');
  await expect(a).not.toHaveURL(/\/t\//);
  await settled(a);
  const row = (await ask.boundingBox())!;
  const card = (await peek.boundingBox())!;
  expect(card.x >= row.x + row.width || card.x + card.width <= row.x).toBe(true);

  /** Empty list below the rows */
  const away = { x: row.x + 40, y: 520 };
  // Over to the card (through the gap): it stays. Away from both: it goes.
  await a.mouse.move(card.x + card.width / 2, card.y + 20, { steps: 8 });
  await a.waitForTimeout(STAYS_MS);
  await expect(peek).toBeVisible();
  await a.mouse.move(away.x, away.y, { steps: 4 });
  await expect(peek).toHaveCount(0);
  await expect(a).not.toHaveURL(/\/t\//);

  // Escape closes it.
  await a.mouse.move(away.x, away.y);
  await chip.hover();
  await expect(peek).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect(a.getByRole('region', { name: 'Book the venue' })).toHaveCount(0);

  // Pressed in, it stays as the mouse goes away, until a press outside it.
  await a.mouse.move(away.x, away.y);
  await chip.hover();
  await expect(peek).toBeVisible();
  const at = (await peek.boundingBox())!;
  await a.mouse.move(at.x + at.width / 2, at.y + 20, { steps: 8 });
  await a.mouse.down();
  await a.mouse.up();
  await a.mouse.move(away.x, away.y, { steps: 4 });
  await a.waitForTimeout(STAYS_MS);
  await expect(peek).toBeVisible();
  await a.mouse.click(away.x, away.y);
  await expect(peek).toHaveCount(0);

  // Its ⤢ opens the task in the app, as a click on the link does (below).
  await chip.hover();
  await expect(peek).toBeVisible();
  await peek.getByTestId('detail-expand').click();
  await expect(a).toHaveURL(venue);
  await expect(peek).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a).not.toHaveURL(/\/t\//);

  // A click on the link opens the task in the app, the peek going with it.
  await a.mouse.move(away.x, away.y);
  await chip.hover();
  await expect(peek).toBeVisible();
  await chip.click();
  await expect(a).toHaveURL(venue);
  await expect(peek).toHaveCount(0);
  // Open in the side panel (setUp's setting), not only the peek's card still fading out: a
  // region and the titles counted that one, gone sooner on other timings (DcvqsCyF).
  await expect(a.getByTestId('detail-panel').getByLabel('Title', { exact: true })).toHaveValue(
    'Book the venue',
  );
  await ctx.close();
});

// @feature:tasks.task-peek
test('desktop: a peek from an open card goes with Escape, the card staying', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-link-peek-card-${Date.now()}`);
  const venue = await taskWithLink(a, 'Book the venue');
  await addTask(a, 'Plan the party');
  await tasks(a).filter({ hasText: 'Plan the party' }).getByTestId('task-title').click();
  const detail = openDetail(a);
  const description = detail.getByLabel('Description');
  await description.click();
  await a.keyboard.type(`See ${venue} `);
  const chip = description.locator('.task-link');
  await expect(chip).toHaveAttribute('data-title', 'Book the venue');

  await chip.hover();
  const peek = a.getByTestId('task-peek');
  await expect(peek.getByLabel('Title', { exact: true })).toHaveValue('Book the venue');
  // It takes no focus: typing goes on in the description.
  await a.keyboard.type('soon');
  await expect(description).toContainText('soon');
  await expect(peek.getByLabel('Title', { exact: true })).toHaveValue('Book the venue');
  // Beside the open card, not over it.
  await settled(a);
  const open = (await detail.boundingBox())!;
  const card = (await peek.boundingBox())!;
  expect(card.x >= open.x + open.width - 1 || card.x + card.width <= open.x + 1).toBe(true);

  // On to the link's own menu (it shows for the mouse resting there too), resting on its address
  // (a link to the same task): the peek stays as it is, not shown anew for that.
  const menu = a.getByTestId('link-menu');
  await expect(menu).toBeVisible();
  const was = (await peek.boundingBox())!;
  await menu.getByTestId('link-menu-open').hover();
  await a.waitForTimeout(STAYS_MS);
  expect(await peek.boundingBox()).toEqual(was);

  // Escape: the link's menu first, then the peek; the open card stays.
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(peek).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  // Gone once faded out; the open card's title is still there.
  await expect(a.getByRole('region', { name: 'Book the venue' })).toHaveCount(0);
  await expect.poll(() => titles(a)).toContain('Plan the party');

  // Trashed from its ⋯: it goes, the open card stays.
  await a.mouse.move(4, 400);
  await chip.hover();
  await expect(peek).toBeVisible();
  await peek.getByTestId('detail-more').click();
  await a.getByRole('menuitem', { name: 'Delete task' }).click();
  await expect(peek).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Book the venue' })).toHaveCount(0);
  await expect.poll(() => titles(a)).toContain('Plan the party');
  await ctx.close();
});

// wf41f1fT: the link's menu opens it with a real link, so a middle click, Ctrl/⌘-click and the
// context menu work as on any link; a plain click still opens a task here.
// @feature:tasks.task-links
test("the link menu's address is a real link: middle click opens a tab, a click opens it here", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-link-menu-anchor-${Date.now()}`);
  const venue = await taskWithLink(a, 'Book the venue');
  await addTask(a, 'Plan the party');
  await tasks(a).filter({ hasText: 'Plan the party' }).getByTestId('task-title').click();
  const detail = openDetail(a);
  const description = detail.getByLabel('Description');
  await description.click();
  await a.keyboard.type(`See ${venue} `);
  const link = description.locator(`a[href="${venue}"]`);
  await link.hover();
  const menu = a.getByTestId('link-menu');
  const address = menu.getByTestId('link-menu-open');
  await expect(address).toHaveAttribute('href', venue);
  expect(await address.evaluate((el) => el.tagName)).toBe('A');

  const [tab] = await Promise.all([ctx.waitForEvent('page'), address.click({ button: 'middle' })]);
  await tab.waitForURL(venue);
  await tab.close();
  // The page stays where it was.
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Plan the party');

  // Ctrl+click: a new tab too.
  await link.hover();
  const [tab2] = await Promise.all([
    ctx.waitForEvent('page'),
    address.click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await tab2.waitForURL(venue);
  await tab2.close();
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Plan the party');

  let popups = 0;
  a.on('popup', () => popups++);
  await link.hover();
  await address.click();
  await expect(a).toHaveURL(venue);
  // (The card it was on still closing a moment, its title field there too: fyo3RSDk.)
  await expect
    .poll(() =>
      detail
        .getByLabel('Title', { exact: true })
        .evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value)),
    )
    .toEqual(['Book the venue']);
  expect(popups).toBe(0);
  await ctx.close();
});

// xDzlhfj8: a link written where the mouse rests became a chip under it, and its task's card came
// up over the description being written.
// @feature:tasks.task-peek
test('desktop: a link written under a still mouse shows no card until the mouse moves on it', async ({
  page: a,
}) => {
  await setUp(a, `e2e-link-peek-still-${Date.now()}`);
  const venue = await taskWithLink(a, 'Book the venue');
  await addTask(a, 'Ask about it');
  await tasks(a).filter({ hasText: 'Ask about it' }).getByTestId('task-title').click();
  const description = openDetail(a).getByLabel('Description');
  await description.click({ position: { x: 12, y: 10 } });
  await a.keyboard.type(`${venue} and more `);
  const chip = description.locator('.task-link');
  await expect(chip).toHaveAttribute('data-title', 'Book the venue');
  await expect.poll(() => chip.evaluate((el) => el.matches(':hover'))).toBe(true);
  const peek = a.getByTestId('task-peek');
  await a.waitForTimeout(STAYS_MS);
  await expect(peek).toHaveCount(0);
  // Nor the link's own menu, which took the Escape meant for the card.
  await expect(a.locator('[data-link-menu]')).toHaveCount(0);

  const box = (await chip.boundingBox())!;
  await a.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(peek.getByLabel('Title', { exact: true })).toHaveValue('Book the venue');
});
