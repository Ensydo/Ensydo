import { expect, type Page } from '@playwright/test';
import { test, clippedEdges, setUp, settled, tasks } from './helpers';

const blur = (a: Page) => a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
const inbox = (a: Page) => a.getByTestId('list').filter({ hasText: 'Inbox' });

// (It ran in both colour schemes; only its picture differs, so it takes that in both.)
// @feature:lists.inbox @feature:tasks.add
test("desktop: I and the Inbox's + write a new task for the Inbox in a card floating over the page", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-inbox-quick-add-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { tasks: ['Stays here'] })),
  );

  // I, in another list: a card floating over the page, on the screen.
  await a.mouse.move(700, 450);
  await blur(a);
  await a.keyboard.press('i');
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card).toHaveAttribute('data-floating', 'true');
  await expect(a.getByTestId('new-task-scrim')).toBeVisible();
  await settled(a);
  await expect(card).toBeInViewport({ ratio: 1 });
  for (const theme of ['dark', 'light'] as const) {
    await a.emulateMedia({ colorScheme: theme });
    await a.screenshot({ path: test.info().outputPath(`inbox-quick-add-${theme}.png`) });
  }
  expect(await clippedEdges(a, '[data-testid=new-task-card]')).toEqual([]);

  // It says where the task goes (rkxoYMdZ): the Inbox, not the list shown; no Move to beside it.
  await expect(card.getByTestId('detail-place')).toHaveText('Inbox');
  await expect(card.getByTestId('move-button')).toHaveCount(0);

  // An i typed in its title is just an i.
  await card.getByLabel('Title').pressSequentially('From the keyboard i');
  await expect(card.getByLabel('Title')).toHaveValue('From the keyboard i');
  await expect(card).toHaveCount(1);
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  // Not in the list shown.
  await expect(tasks(a).filter({ hasText: 'From the keyboard' })).toHaveCount(0);

  // The Inbox's + in the sidebar (shown on hover) does the same.
  await inbox(a).hover();
  await inbox(a).getByTestId('inbox-add').click();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card).toHaveAttribute('data-floating', 'true');
  await card.getByLabel('Title').fill('From the plus');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);

  // Its place chip picks another place: there it goes, what's written kept.
  await blur(a);
  await a.keyboard.press('i');
  await card.getByLabel('Title').fill('Picked a list');
  await card.getByTestId('detail-place').click();
  await a
    .getByTestId('move-menu')
    .getByTestId('move-target')
    .filter({ hasText: 'Project' })
    .click();
  await expect(card.getByTestId('detail-place')).toHaveText('Project');
  await expect(card.getByLabel('Title')).toHaveValue('Picked a list');
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Picked a list' })).toHaveCount(1);

  // Both went into the Inbox.
  await inbox(a).locator('a').click();
  await expect(tasks(a).filter({ hasText: 'From the keyboard' })).toHaveCount(1);
  await expect(tasks(a).filter({ hasText: 'From the plus' })).toHaveCount(1);
  await expect(tasks(a).filter({ hasText: 'Stays here' })).toHaveCount(0);

  await blur(a);
  await a.keyboard.press('?');
  await expect(a.getByTestId('shortcuts')).toContainText('New task in the Inbox');
  await ctx.close();
});
