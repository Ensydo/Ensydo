import { expect, type Page } from '@playwright/test';
import { saved, setUp, tasks, test, viewOptions } from './helpers';

/** A desktop board's columns: their New task, their ⋯ menu, and the Completed column (G6). */

// @feature:board.columns
test("board: a column's New task shows over all its height; Completed hidden keeps its chip", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-column-add-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        layout: 'board',
        sections: ['Doing', 'Done'],
        tasks: [
          { title: 'Plan the week', section: 'Doing' },
          { title: 'Call the bank', section: 'Done' },
          { title: 'Pay the rent', section: 'Doing' },
        ],
      }),
    ),
  );
  await test.step('no column heading has a line (UDPRrLfh)', async () => {
    await expect(a.getByTestId('column').first()).toBeVisible();
    const lines = await a.locator('main [data-section-heading]').evaluateAll((els) =>
      els.map((el) =>
        [el, ...el.querySelectorAll('*')].some((e) => {
          const { content, borderBottomWidth } = getComputedStyle(e, '::after');
          return content !== 'none' || borderBottomWidth !== '0px';
        }),
      ),
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(lines).not.toContain(true);
  });

  await test.step("a column's New task shows with the pointer anywhere in the column's height, also below its cards (HU4IkxNz)", async () => {
    const add = a.getByRole('button', { name: 'Add a task to Doing' });
    const slot = a.locator(':has(> [data-board-column] + [data-testid=column-below])').filter({
      has: a.getByRole('button', { name: 'Add a task to Doing' }),
    });
    await a.mouse.move(5, 5);
    await expect(add).toHaveCSS('opacity', '0');
    // Over the room far below the column's cards and its New task.
    const box = (await slot.boundingBox())!;
    const below = (await add.boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(below.y + below.height + 200);
    await a.mouse.move(box.x + box.width / 2, box.y + box.height - 40);
    await expect(add).toHaveCSS('opacity', '1');
    // Over the next column: only that one's.
    await a.getByTestId('task-title').filter({ hasText: 'Call the bank' }).hover();
    await expect(add).toHaveCSS('opacity', '0');
  });

  await test.step('with Completed hidden in View options, the filter bar still has the Completed chip, and it shows the column (Nd78SGCk)', async () => {
    await tasks(a).filter({ hasText: 'Pay the rent' }).getByRole('checkbox').click();
    const done = a.getByTestId('completed-column');
    await expect(done).toHaveCount(1);
    await boardDone(a, 'Hidden');
    await a.keyboard.press('Escape');
    await expect(a.getByRole('menu')).toHaveCount(0);
    await expect(done).toHaveCount(0);
    // The chip is there all the same: on, the column shows with its tasks; off, it's gone again.
    const chip = a.getByTestId('done-filter-chip');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await expect(chip).toContainText('1');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(done.getByTestId('task-title')).toHaveText(['Pay the rent']);
    await chip.click();
    await expect(done).toHaveCount(0);
    // Hidden picked while the column shows (the chip on): it goes, the chip turns off.
    await boardDone(a, 'Last column');
    await a.keyboard.press('Escape');
    await expect(a.getByRole('menu')).toHaveCount(0);
    await chip.click();
    await expect(done.getByTestId('task-title')).toHaveText(['Pay the rent']);
    await boardDone(a, 'Hidden');
    await a.keyboard.press('Escape');
    await expect(done).toHaveCount(0);
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
  });
  await ctx.close();
});

// @feature:board.columns
test("board: a column's ⋯ adds a section left or right of it, its name to type (SMiPUTVI)", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-board-section-beside-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { layout: 'board', sections: ['Todo', 'Doing', 'Done'] })),
  );
  const names = a.getByTestId('column').getByTestId('section-name');
  const name = a.getByLabel('Section name');
  await expect(names).toHaveText(['Todo', 'Doing', 'Done']);
  const menu = async (section: string) => {
    await expect(a.getByRole('menu')).toHaveCount(0);
    await a
      .getByTestId('column')
      .filter({ has: a.getByTestId('section-name').filter({ hasText: section }) })
      .getByRole('button', { name: 'Section menu' })
      .click();
  };
  await menu('Doing');
  await a.getByRole('menuitem', { name: 'Add section left' }).click();
  await expect(name).toBeFocused();
  await a.keyboard.type('Review');
  await a.keyboard.press('Enter');
  await expect(names).toHaveText(['Todo', 'Review', 'Doing', 'Done']);
  await menu('Doing');
  await a.getByRole('menuitem', { name: 'Add section right' }).click();
  await expect(name).toBeFocused();
  await a.keyboard.type('Waiting');
  await a.keyboard.press('Enter');
  await expect(names).toHaveText(['Todo', 'Review', 'Doing', 'Waiting', 'Done']);
  // At the far right too, and kept after a reload (synced).
  await menu('Done');
  await a.getByRole('menuitem', { name: 'Add section right' }).click();
  await expect(name).toBeFocused();
  await a.keyboard.type('Archive');
  await a.keyboard.press('Enter');
  await expect(names).toHaveText(['Todo', 'Review', 'Doing', 'Waiting', 'Done', 'Archive']);
  // (A new section is stored as "Add section", then renamed: a reload before the rename is
  // stored brought that back, ruEDnnlU.)
  await saved(a);
  await a.reload();
  await expect(names).toHaveText(['Todo', 'Review', 'Doing', 'Waiting', 'Done', 'Archive']);
  await ctx.close();
});

/** View options › More › Completed: `choice` ("More" stays open once opened) */
async function boardDone(a: Page, choice: 'Hidden' | 'Last column') {
  await viewOptions(a);
  const radio = a.getByRole('radio', { name: choice });
  if (!(await radio.isVisible())) await a.getByTestId('view-more').click();
  await radio.click();
}
