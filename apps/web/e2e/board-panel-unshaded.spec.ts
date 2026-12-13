import { expect, type Page } from '@playwright/test';
import { setUp, settled, sheetRight, TASK_ROWS, test } from './helpers';

// Z7qUYCV7 (Z7qUYCV7): the task panel is a sheet of its own beside the board, so
// opening a task there no longer darkens the board (it was under a shade, PageRecede). With the
// sidebar open and folded alike. The board's sheet still makes room for the panel.

/** A few pixels of the board's empty floor, as drawn */
const floor = (a: Page, at: { x: number; y: number }) =>
  a.screenshot({ clip: { x: at.x, y: at.y, width: 6, height: 6 }, animations: 'disabled' });

for (const sidebar of ['open', 'folded'] as const)
  test(
    `desktop board, task panel: opening a task leaves the board unshaded (sidebar ${sidebar})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(() => localStorage.setItem('ensydo:board-details', '"panel"'));
      const a = await ctx.newPage();
      await setUp(a, `e2e-board-panel-shade-${sidebar}-${Date.now()}`, async (s) =>
        s.open(
          await s.list('Work', {
            layout: 'board',
            sections: ['Todo', 'Doing'],
            tasks: ['Plan the week', 'Call the bank', 'Book flights'].map((title) => ({
              title,
              section: 'Todo',
            })),
          }),
        ),
      );
      await settled(a);
      if (sidebar === 'folded') {
        await a.getByTestId('sidebar-close').click();
        await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
        await settled(a);
      }
      const todo = a.getByTestId('column').filter({ hasText: 'Plan the week' });
      const col = (await todo.boundingBox())!;
      // Below the column's cards, on the board's floor (left of where the panel comes).
      const at = { x: Math.round(col.x + 20), y: Math.round(col.y + col.height + 120) };
      // (The pointer away from rows, so no hover look is in the shot.)
      await a.mouse.move(at.x, 880);
      const before = await floor(a, at);
      const right = await sheetRight(a);

      await todo.locator(TASK_ROWS).filter({ hasText: 'Call the bank' }).click();
      const panel = a.getByTestId('detail-panel');
      await expect(panel).toBeVisible();
      await a.mouse.move(at.x, 880);
      await settled(a);
      // The board's sheet makes room for the panel: it ends well before where it did…
      expect(await sheetRight(a)).toBeLessThan(right - 200);
      // …and the board shows as it did: no shade over it.
      expect((await floor(a, at)).equals(before)).toBe(true);
      await ctx.close();
    },
  );
