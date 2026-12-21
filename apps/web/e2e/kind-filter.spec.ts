import { expect, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import { test, setUp, tasks, localDay, clippedEdges } from './helpers';

/**
 * Types in a list's filter bar (EyelGWYA): while a list holds more than one kind of thing (tasks,
 * notes, routines), a Types chip offers the kinds it holds with their counts; each can be shown
 * alone (focus) or hidden (eye). The filter bar sits above the routines,
 * since they're part of what it filters.
 */
const seed = async (page: Page, user: string) => {
  let plain = '';
  await setUp(page, user, async (s) => {
    const home = await s.list('Home', {
      tasks: [{ title: 'Mop' }, { title: 'Shop' }, { title: 'Recipe', kind: 'note' }],
    });
    const only = await s.list('Errands', { tasks: [{ title: 'Post' }] });
    plain = only.path;
    await createHabit(
      s.engine,
      { name: 'Water the plants', order: 'a0', startDate: localDay(-3) },
      home.id,
    );
    s.open(home.path);
  });
  return plain;
};

const shown = (page: Page) =>
  tasks(page).filter({ visible: true }).locator('[data-testid=task-title]');
const row = (page: Page, kind: 'task' | 'note' | 'habit') =>
  page.locator(`[data-testid=kind-filter-row][data-kind=${kind}]`);

// @feature:views.kind-filter
test('Types: only the kinds a list holds, with counts; focus shows one, the eye hides one', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const a = await ctx.newPage();
  const plain = await seed(a, `e2e-kind-filter-${Date.now()}`);
  const routines = a.getByTestId('list-habits');
  await expect(shown(a)).toHaveText(['Mop', 'Shop', 'Recipe']);
  await expect(routines).toBeVisible();

  // The filter bar comes before the routines.
  const bar = (await a.getByTestId('tag-filter').boundingBox())!;
  const block = (await routines.boundingBox())!;
  expect(bar.y + bar.height).toBeLessThanOrEqual(block.y + 1);

  const chip = a.getByTestId('kind-filter');
  await expect(chip).toHaveText('Types');
  await chip.click();
  await expect(a.getByTestId('kind-filter-row')).toHaveText([
    /Tasks\s*2/,
    /Notes\s*1/,
    /Routines\s*1/,
  ]);
  expect(await clippedEdges(a)).toEqual([]);
  // A menu's rows follow one another without gaps between them (the popover's own gap set them
  // apart: zuLzmrGj, "odd spacing").
  const rows = await a
    .getByTestId('kind-filter-row')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(rows.length).toBeGreaterThan(1);
  for (let i = 1; i < rows.length; i++)
    expect(Math.abs(rows[i]!.top - rows[i - 1]!.bottom)).toBeLessThan(1);

  // Focus on Notes: only the note; the routines go too. Again: everything.
  await row(a, 'note').getByTestId('kind-filter-focus').click();
  await expect(shown(a)).toHaveText(['Recipe']);
  await expect(routines).toHaveCount(0);
  await expect(chip).toHaveText('Notes only');
  await row(a, 'note').getByTestId('kind-filter-focus').click();
  await expect(shown(a)).toHaveText(['Mop', 'Shop', 'Recipe']);
  await expect(routines).toBeVisible();

  // The eye on Routines hides only them; the row stays, so they can come back.
  await row(a, 'habit').getByTestId('kind-filter-eye').click();
  await expect(routines).toHaveCount(0);
  await expect(row(a, 'habit')).toHaveAttribute('data-hidden', 'true');
  await expect(chip).toHaveText('Not Routines');
  await expect(shown(a)).toHaveText(['Mop', 'Shop', 'Recipe']);
  await row(a, 'task').getByTestId('kind-filter-eye').click();
  await expect(shown(a)).toHaveText(['Recipe']);
  await a.keyboard.press('Escape');

  // Reset lets everything back.
  await a.getByTestId('filter-reset').click();
  await expect(chip).toHaveText('Types');
  await expect(shown(a)).toHaveText(['Mop', 'Shop', 'Recipe']);
  await expect(routines).toBeVisible();

  // A list of one kind has no Types to choose.
  await a.goto(plain);
  await expect(shown(a)).toHaveText(['Post']);
  await expect(a.getByTestId('kind-filter')).toHaveCount(0);
});

// @feature:views.kind-filter
test('Types on a phone: a sheet, and the bar above the routines', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  const a = await ctx.newPage();
  await seed(a, `e2e-kind-filter-phone-${Date.now()}`);
  const routines = a.getByTestId('list-habits');
  await expect(routines).toBeVisible();
  const bar = (await a.getByTestId('tag-filter').boundingBox())!;
  const block = (await routines.boundingBox())!;
  expect(bar.y + bar.height).toBeLessThanOrEqual(block.y + 1);

  await a.locator('[data-testid=kind-filter]:visible').click();
  const sheet = a.getByTestId('kind-filter-sheet');
  await expect(sheet).toBeVisible();
  await sheet.locator('[data-kind=task] [data-testid=kind-filter-focus]').click();
  await expect(shown(a)).toHaveText(['Mop', 'Shop']);
  await expect(routines).toHaveCount(0);
});
