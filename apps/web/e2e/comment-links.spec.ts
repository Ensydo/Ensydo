import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, fromMore, touchAgain } from './helpers';

/**
 * The task's comment, with a link in it, sent from its details. With `touch`, only by tapping: a
 * mouse moving once makes the app a mouse's for good (lib/pointer).
 */
async function commentWithLink(a: Page, touch = false) {
  const detail = a.getByTestId('task-detail');
  if (touch) {
    await detail.getByTestId('detail-more').tap();
    const more = a
      .locator('[data-testid="more-menu"], [data-testid="more-sheet"]')
      .getByTestId('more-expand');
    await more.waitFor();
    if (!(await a.getByTestId('add-comment').isVisible())) await more.tap();
    await a.getByTestId('add-comment').tap();
  } else await fromMore(a, 'add-comment');
  const bar = detail.getByTestId('comment-bar');
  await bar.getByLabel('Add a comment').fill('See https://example.com/docs please');
  const send = bar.getByRole('button', { name: 'Send comment' });
  if (touch) await send.tap();
  else await send.click();
  const link = detail.getByTestId('comment-body').locator('a[href="https://example.com/docs"]');
  await expect(link).toBeVisible();
  return link;
}

// A link in a comment gets the menu a link in the description gets, but it can only be opened or
// copied: a comment's text isn't edited there (rYyaAoTh).
// @feature:comments.links
test('phone: a tap on a link in a comment offers to open or copy it, not to edit it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  let popups = 0;
  a.on('popup', () => popups++);
  await setUp(a, `e2e-comment-link-phone-${Date.now()}`, (s) => s.tasks(s.inbox, ['Read up']));
  await a.setViewportSize({ width: 390, height: 800 });
  await touchAgain(a);
  await tasks(a).filter({ hasText: 'Read up' }).getByTestId('task-title').tap();
  const link = await commentWithLink(a, true);

  await link.tap();
  const sheet = a.getByTestId('link-menu');
  await expect(sheet).toContainText('https://example.com/docs');
  await expect(sheet.getByRole('menuitem')).toHaveText([/Open link/, /Copy link/]);
  // (Shown, not opened yet.)
  expect(popups).toBe(0);
  await sheet.getByRole('menuitem', { name: /Open link/ }).tap();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => popups).toBe(1);
  await ctx.close();
});

// @feature:comments.links
test('a link in a comment: the mouse resting on it offers to open or copy it, a click opens it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const a = await ctx.newPage();
  let popups = 0;
  a.on('popup', () => popups++);
  await setUp(a, `e2e-comment-link-${Date.now()}`, (s) => s.tasks(s.inbox, ['Read up']));
  await tasks(a).filter({ hasText: 'Read up' }).getByTestId('task-title').click();
  const link = await commentWithLink(a);

  await link.hover();
  const menu = a.getByTestId('link-menu');
  await expect(menu.getByTestId('link-menu-open')).toContainText('https://example.com/docs');
  await expect(menu.getByRole('button')).toHaveCount(1);
  await menu.getByRole('button', { name: 'Copy link' }).click();
  expect(await a.evaluate(() => navigator.clipboard.readText())).toBe('https://example.com/docs');
  expect(popups).toBe(0);
  // Used, it stays until Escape (or a press outside); a click on the link opens it.
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await link.click();
  await expect.poll(() => popups).toBe(1);
  await ctx.close();
});
