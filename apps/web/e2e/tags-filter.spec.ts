import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, tagsFilter, tagOption, pickTag, clippedEdges } from './helpers';

/**
 * The filter bar offers the tags as one Tags filter (11Kcm9fH), like Assigned to: a chip that
 * opens a menu (a sheet on phones) of the tags, several at a time, instead of a chip per tag.
 * Choosing tags narrows the view as before: a task needs every chosen tag.
 */
const seed = (page: Page, user: string) =>
  setUp(page, user, (s) =>
    s.tasks(s.inbox, [
      { title: 'Milk', tags: ['home', 'errands'] },
      { title: 'Mop', tags: ['home'] },
      { title: 'Call', tags: ['work'] },
      { title: 'Shop', tags: ['errands'] },
      { title: 'Plain' },
    ]),
  );

/** The tasks the filter leaves in view (the others stay in the page, hidden) */
const shown = (page: Page) =>
  tasks(page).filter({ visible: true }).locator('[data-testid=task-title]');
const ALL = ['Milk', 'Mop', 'Call', 'Shop', 'Plain'];

// @feature:tags.filter
test('filter bar: one Tags filter instead of a chip per tag; one and two tags narrow the view', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const a = await ctx.newPage();
  await seed(a, `e2e-tags-filter-${Date.now()}`);
  await expect(tasks(a)).toHaveCount(5);

  // One chip says Tags; no tag has a chip of its own in the bar.
  const bar = a.getByTestId('tag-filter');
  const chip = tagsFilter(a);
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveText('Tags');
  for (const tag of ['home', 'errands', 'work'])
    await expect(bar.getByRole('button', { name: new RegExp(tag) })).toHaveCount(0);

  // By keyboard: the chip opens its menu, the tags in it (with their counts), Space chooses one.
  await chip.focus();
  await a.keyboard.press('Enter');
  await expect(a.getByTestId('tags-filter-option')).toHaveText([
    /errands\s*2/,
    /home\s*2/,
    /work\s*1/,
  ]);
  for (let i = 0; i < 6; i++) {
    if (await tagOption(a, 'home').evaluate((el) => el === document.activeElement)) break;
    await a.keyboard.press('ArrowDown');
  }
  await expect(tagOption(a, 'home')).toBeFocused();
  await a.keyboard.press('Space');
  await expect(tagOption(a, 'home')).toHaveAttribute('aria-checked', 'true');
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('tags-filter-option')).toHaveCount(0);
  await expect(chip).toBeFocused();
  // One tag: its tasks; the chip names it.
  await expect(chip).toHaveText('home');
  await expect(shown(a)).toHaveText(['Milk', 'Mop']);
  expect(await clippedEdges(a)).toEqual([]);

  // Two tags: the tasks with both; the chip says one more.
  await pickTag(a, 'errands');
  await expect(chip).toHaveText(/errands\s*\+1/);
  await expect(shown(a)).toHaveText(['Milk']);

  // All in the menu lets them go.
  await chip.click();
  await a.getByTestId('tags-filter-all').click();
  await a.keyboard.press('Escape');
  await expect(chip).toHaveText('Tags');
  await expect(shown(a)).toHaveText(ALL);

  // Reset at the start of the bar lets them go too.
  await pickTag(a, 'work');
  await expect(shown(a)).toHaveText(['Call']);
  await a.getByTestId('filter-reset').click();
  await expect(shown(a)).toHaveText(ALL);
  await ctx.close();
});

// @feature:tags.filter
test('filter bar: choosing a tag again leaves it out, and once more lets it go', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const a = await ctx.newPage();
  await seed(a, `e2e-tags-filter-out-${Date.now()}`);
  await expect(tasks(a)).toHaveCount(5);
  const chip = tagsFilter(a);

  await pickTag(a, 'home');
  await expect(shown(a)).toHaveText(['Milk', 'Mop']);
  // Again: home is left out, the tasks without it stay; the chip says Not home.
  await pickTag(a, 'home');
  await expect(chip).toHaveText('Not home');
  await expect(shown(a)).toHaveText(['Call', 'Shop', 'Plain']);
  await chip.click();
  await expect(tagOption(a, 'home')).toHaveAttribute('aria-checked', 'mixed');
  await a.keyboard.press('Escape');
  // A third time lets it go.
  await pickTag(a, 'home');
  await expect(chip).toHaveText('Tags');
  await expect(shown(a)).toHaveText(ALL);

  // One tag taken in and another left out narrow together.
  await pickTag(a, 'errands');
  await pickTag(a, 'home');
  await pickTag(a, 'home');
  await expect(shown(a)).toHaveText(['Shop']);
  await a.getByTestId('filter-reset').click();
  await expect(shown(a)).toHaveText(ALL);
  await ctx.close();
});

// @feature:tags.filter
test('filter bar on a phone: the Tags filter opens a sheet of the tags', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    colorScheme: 'dark',
  });
  const a = await ctx.newPage();
  await seed(a, `e2e-tags-filter-phone-${Date.now()}`);
  await expect(tasks(a)).toHaveCount(5);

  const chip = tagsFilter(a);
  await expect(chip).toHaveText('Tags');
  await chip.tap();
  const sheet = a.getByTestId('tags-filter-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('tags-filter-option')).toHaveCount(3);
  // The sheet stays open between choices: two tags.
  await tagOption(a, 'home').tap();
  await expect(shown(a)).toHaveText(['Milk', 'Mop']);
  await tagOption(a, 'errands').tap();
  await expect(tagOption(a, 'errands')).toHaveAttribute('aria-pressed', 'true');
  await expect(shown(a)).toHaveText(['Milk']);
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(chip).toHaveText(/errands\s*\+1/);
  expect(await clippedEdges(a)).toEqual([]);
  // Again: errands is left out; once more lets it go: the other's tasks again.
  await pickTag(a, 'errands');
  await expect(shown(a)).toHaveText(['Mop']);
  await pickTag(a, 'errands');
  await expect(shown(a)).toHaveText(['Milk', 'Mop']);
  await ctx.close();
});
