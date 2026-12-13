import { expect, type Page } from '@playwright/test';
import { clippedEdges, settled, setUp, tasks, test } from './helpers';

/**
 * Phones (iDcuiHdM): a card open in place, a task's or a new one's,
 * holds all its buttons as a desktop's card does, with a round ✓ at the end that saves and closes
 * it. The bottom bar steps aside meanwhile and comes back as the card closes; no Undo shows while
 * it's away (c1iH8zyZ), it's the bar's pill's again after.
 */

const bar = (a: Page) => a.getByTestId('nav-bar');
/** Undo on its own over the page (UndoDock) */
const dock = (a: Page) => a.locator('[data-testid=undo-dock]:not(nav [data-testid=undo-dock])');

test('phone: a card in place holds its buttons and ✓; the bar steps aside and comes back', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-card-bar-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 844 });
  await expect(bar(a)).toBeVisible();

  // A new task (+): its card has the ✓, the bar is gone; the ✓ adds it and the bar comes back.
  await a.getByRole('button', { name: 'Add a task' }).click();
  const draft = a.getByTestId('new-task-card');
  await expect(draft).toBeVisible();
  await expect(bar(a)).toBeHidden();
  await expect(draft.getByTestId('detail-save')).toBeVisible();
  await expect(draft.getByRole('button', { name: 'When', exact: true })).toBeVisible();
  await draft.getByLabel('Title').fill('Walk the dog');
  await draft.getByTestId('detail-save').tap();
  await expect(draft).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Walk the dog']);
  await expect(bar(a)).toBeVisible();
  await expect(a.getByTestId('fab-add')).toBeVisible();

  // A task open in place: the desktop card's buttons (its place, When, Checklist, ⋯) and the ✓, no
  // bar.
  await tasks(a).getByTestId('task-title').tap();
  const card = a.getByTestId('inline-detail');
  await expect(card).toBeVisible();
  await expect(bar(a)).toBeHidden();
  for (const b of [
    card.getByRole('button', { name: 'When', exact: true }),
    card.getByTestId('detail-place'),
    card.getByTestId('detail-more'),
    card.getByTestId('detail-save'),
  ])
    await expect(b).toBeInViewport({ ratio: 1 });
  // Nothing of it cut off (borders, rings), the title field focused too.
  await settled(a);
  await expect.poll(() => clippedEdges(a)).toEqual([]);
  await a.screenshot({ path: test.info().outputPath('card.png') });

  // The ✓ saves what's typed and closes it; the bar comes back.
  await card.getByLabel('Title').fill('Walk the dog twice');
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Walk the dog twice']);
  await expect(bar(a)).toBeVisible();
  await a.reload();
  await expect(tasks(a).getByTestId('task-title')).toHaveText(['Walk the dog twice']);

  // Typing with the keyboard up (the page resizes for it): the card's bottom row stays in view.
  await tasks(a).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await card.getByLabel('Title').focus();
  await a.setViewportSize({ width: 390, height: 500 });
  await expect(card.getByTestId('detail-save')).toBeInViewport({ ratio: 1 });
  await expect(card.getByTestId('detail-more')).toBeInViewport({ ratio: 1 });
  await expect(bar(a)).toBeHidden();
  await a.screenshot({ path: test.info().outputPath('keyboard.png') });
  await a.setViewportSize({ width: 390, height: 844 });

  // Undo while it's open: nowhere (c1iH8zyZ: the bar's pill is hidden, so is its
  // Undo), not in the card's bottom row (bnmJReNz, before) nor floating over the page; back on
  // the bar once the card closes (5C: the dock over the pill).
  const anyUndo = a.getByRole('button', { name: /^Undo/ }).filter({ visible: true });
  await card.getByTestId('detail-more').tap();
  await a.getByTestId('duplicate').tap();
  await expect(a.getByTestId('feedback-status')).toContainText('duplicated');
  await expect(card).toBeVisible();
  await expect(bar(a)).toBeHidden();
  // (Its row and the copy's: the card is over its row, which stays in the list.)
  await expect(tasks(a)).toHaveCount(2);
  await settled(a);
  await expect(anyUndo).toHaveCount(0);
  await expect(dock(a)).toHaveCount(0);
  await a.screenshot({ path: test.info().outputPath('undo.png') });
  // Closed (within Undo's time): the bar has it (its Undo card, ScOtX8Qb), and it undoes.
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  await expect(bar(a)).toBeVisible();
  const barUndo = a.locator('nav [data-testid=undo-dock]').getByTestId('undo');
  await expect(barUndo).toBeVisible();
  await barUndo.tap();
  await expect(tasks(a)).toHaveCount(1);

  // A card that takes the screen: no Undo either.
  await tasks(a).first().getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await card
    .getByLabel('Description')
    .fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n'));
  await card.getByTestId('detail-more').tap();
  await a.getByTestId('duplicate').tap();
  await expect(a.getByTestId('feedback-status')).toContainText('duplicated');
  await settled(a);
  await expect(anyUndo).toHaveCount(0);
  await expect(dock(a)).toHaveCount(0);
  await ctx.close();
});

// (It ran in both colour schemes; nothing in it depends on the colours.)
test('phone: turned to landscape while typing, the bar comes back once the keyboard goes down', async ({
  browser,
}) => {
  // A small phone: under 640 px wide both ways, so the bar is there in landscape too (gNe5cb9y).
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-card-bar-turn-${Date.now()}`);
  await a.setViewportSize({ width: 360, height: 620 });
  await a.getByRole('button', { name: 'Add a task' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').fill('Turn the phone');
  await a.getByTestId('new-task-card').getByTestId('detail-save').tap();
  await expect(bar(a)).toBeVisible();

  // Typing in portrait (the keyboard takes half the page), then the phone is turned.
  await tasks(a).getByTestId('task-title').tap();
  const card = a.getByTestId('inline-detail');
  await card.getByLabel('Title').focus();
  await a.setViewportSize({ width: 360, height: 330 });
  await expect(bar(a)).toBeHidden();
  await a.setViewportSize({ width: 620, height: 160 });
  // Done typing: the card closes, the keyboard goes down, and the bar is back.
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  await a.setViewportSize({ width: 620, height: 360 });
  await expect(bar(a)).toBeVisible();
  await settled(a);
  await a.screenshot({ path: test.info().outputPath('landscape.png') });
  await ctx.close();
});
