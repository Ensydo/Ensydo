import { expect } from '@playwright/test';
import { linkCode } from '@ensydo/kernel';
import { fromMore, setUp, tasks, test } from './helpers';

// @feature:tasks.mentioned-in
for (const phone of [false, true])
  test(`⋯ lists what links to a task and opens it (${phone ? 'phone' : 'desktop'})`, async ({
    browser,
    baseURL,
  }) => {
    const ctx = await browser.newContext(
      phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {},
    );
    const page = await ctx.newPage();
    await setUp(page, `e2e-mentioned-${phone}-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, ['Kitchen worktop']);
      const link = `${baseURL}/t/${linkCode(s.inbox.tasks['Kitchen worktop']!)}`;
      await s.list('Home', {
        tasks: [
          { title: 'Order the worktop', body: `For [this](${link}).` },
          { title: 'Measurements', kind: 'note', body: link },
        ],
      });
    });
    const detail = page.getByTestId('task-detail');
    const title = detail.getByLabel('Title', { exact: true });
    await tasks(page)
      .filter({ hasText: 'Kitchen worktop' })
      .getByTestId('task-title')
      .click({ position: { x: 4, y: 4 } });
    await expect(title).toHaveValue('Kitchen worktop');

    await fromMore(page, 'more-mentions');
    const list = page.getByTestId('mentioned-in');
    const rows = list.getByTestId('mention');
    await expect(rows).toHaveCount(2);
    const order = rows.filter({ hasText: 'Order the worktop' });
    await expect(order).toContainText('Home');
    if (process.env.MENTION_SHOTS)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({
          path: `${process.env.MENTION_SHOTS}/${phone ? 'phone' : 'desktop'}-${colorScheme}.png`,
        });
      }
    await order.click();
    await expect(list).toHaveCount(0);
    await expect(title).toHaveValue('Order the worktop');

    // Nothing links to that one: its menu has no such entry.
    await detail.getByTestId('detail-more').click();
    const menu = page.locator('[data-testid="more-menu"], [data-testid="more-sheet"]');
    await menu.getByTestId('more-expand').click();
    await expect(page.getByTestId('detail-convert')).toBeVisible();
    await expect(page.getByTestId('more-mentions')).toHaveCount(0);
    await ctx.close();
  });
