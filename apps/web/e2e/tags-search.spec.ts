import { expect } from '@playwright/test';
import { openSettings, setUp, settingsTab, tasks, test, touchAgain } from './helpers';

/**
 * Settings › Tags (qmP4QQnq): rename and recolour every tag in one place. The phone's search
 * has a filter button in its field (TR3ZoEEH): it lists the kinds with the terms to type, and a
 * chosen value becomes a chip that narrows the tasks found.
 */

// @feature:tags.settings
test('Settings › Tags: rename a tag (children follow, merging), recolour it, remove it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-tags-settings-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Plan', tags: ['work/meeting'] },
      { title: 'Report', tags: ['work'] },
      { title: 'Buy milk', tags: ['home'] },
    ]);
  });
  await openSettings(a);
  await settingsTab(a, 'Tags');
  const tag = (name: string) =>
    a.getByTestId('settings-tag').filter({ has: a.getByText(name, { exact: true }) });
  await expect(a.getByTestId('settings-tag')).toHaveText([/home/, /work/, /work\/meeting/]);

  // Rename: the tag on its tasks follows, and the tags inside it with it.
  await tag('work').first().getByTestId('settings-tag-row').click();
  await a.getByTestId('settings-tag-name').fill('job');
  await a.getByTestId('settings-tag-name').press('Enter');
  await expect(a.getByTestId('settings-tag')).toHaveText([/home/, /job/, /job\/meeting/]);
  // (Undo is the tag page's, covered there: Settings covers the toast.)
  await tag('job').first().getByTestId('settings-tag-row').click();
  await a.getByTestId('settings-tag-name').fill('work');
  await a.getByTestId('settings-tag-name').press('Enter');
  await expect(a.getByTestId('settings-tag')).toHaveText([/home/, /work/, /work\/meeting/]);

  // A name that exists merges the two.
  await tag('home').first().getByTestId('settings-tag-row').click();
  await a.getByTestId('settings-tag-name').fill('work');
  await a.getByTestId('settings-tag-name').press('Enter');
  await expect(a.getByTestId('settings-tag')).toHaveText([/work/, /work\/meeting/]);

  // A colour applies as it's picked, and is the tag's everywhere.
  const dot = tag('work').first().locator('span.rounded-full').first();
  const before = await dot.evaluate((el) => getComputedStyle(el).backgroundColor);
  await tag('work').first().getByTestId('settings-tag-row').click();
  await a.getByRole('radio', { name: 'Red' }).click();
  await expect
    .poll(() => dot.evaluate((el) => getComputedStyle(el).backgroundColor))
    .not.toBe(before);

  // Removed from every task.
  await tag('work/meeting').first().getByTestId('settings-tag-row').click();
  await a.getByTestId('settings-tag-remove').click();
  await expect(a.getByTestId('settings-tag')).toHaveText([/work/]);
  await a.keyboard.press('Escape');
  await expect(tasks(a).filter({ hasText: 'Plan' }).getByTestId('task-tags')).toHaveCount(0);

  await ctx.close();
});

// @feature:search.filters
test('phone search: the filter button lists the kinds, a chosen tag becomes a chip that narrows the tasks', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-filter-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Buy stamps', tags: ['errands'] },
      { title: 'Buy a gift', tags: ['home'] },
    ]);
  });
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  await a.getByTestId('fab-go').tap();
  await a.getByTestId('fab-go').tap();
  const search = a.getByTestId('fs-float');
  const input = a.getByTestId('fs-input');
  await expect(search).toBeVisible();
  await expect(input).toBeFocused();

  // The button lists the kinds, each with the term to type, and leaves the field focused.
  await search.getByTestId('fs-filter-button').tap();
  await expect(search.getByTestId('fs-filter-kind')).toHaveCount(4);
  await expect(search.getByTestId('fs-filter-kinds')).toContainText('#');
  await expect(search.getByTestId('fs-filter-kinds')).toContainText('in:');
  await expect(input).toBeFocused();

  // A kind lists its values; one becomes a chip, and the tasks found are those with the tag.
  await search.getByTestId('fs-filter-kind').filter({ hasText: 'Tag' }).tap();
  await search.getByTestId('fs-option').filter({ hasText: 'errands' }).tap();
  await expect(search.getByTestId('fs-filter-chip')).toHaveText(/errands/);
  await input.fill('buy');
  const found = search.locator('[data-testid="fs-result"][data-fs-kind="task"]');
  await expect(found).toHaveCount(1);
  await expect(found).toContainText('Buy stamps');

  // Dropping the chip brings the others back.
  await search.getByTestId('fs-filter-chip').tap();
  await expect(search.getByTestId('fs-filter-chip')).toHaveCount(0);
  await expect(found).toHaveCount(2);

  // A term typed in the field offers its values as well.
  await input.fill('buy in:');
  await expect(search.getByTestId('fs-option').filter({ hasText: 'Inbox' })).toBeVisible();
  await search.getByTestId('fs-option').filter({ hasText: 'Inbox' }).tap();
  await expect(search.getByTestId('fs-filter-chip')).toHaveText(/Inbox/);
  await expect(found).toHaveCount(2);

  // Closed by Escape and opened again: no chip is left on to narrow what's found.
  await search.getByTestId('fs-filter-button').tap();
  await search.getByTestId('fs-filter-kind').filter({ hasText: 'Tag' }).tap();
  await search.getByTestId('fs-option').filter({ hasText: 'home' }).tap();
  await expect(search.getByTestId('fs-filter-chip')).toHaveCount(2);
  await input.press('Escape');
  await expect(search).toBeHidden();
  await a.getByTestId('fab-go').tap();
  await a.getByTestId('fab-go').tap();
  await expect(search).toBeVisible();
  await expect(search.getByTestId('fs-filter-chip')).toHaveCount(0);

  await ctx.close();
});
