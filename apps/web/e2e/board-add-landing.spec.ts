import { expect } from '@playwright/test';
import { NOT_WARM, setUp, settled, TASK_ROWS, test, withMotion } from './helpers';

// bk4lQEpm: T over a board column's last card writes the new task below it. Its mark (the card's
// room, 130 px at the column's end) is right after that card, so the added row came below the
// mark, and as the mark folded away the row glided up from there like anything after a fold. The
// card closed into where the row was drawn at that moment: past "New task", 130 px too low, and
// the row came in at its place on its own.

test(
  'desktop board: a task written below the last card closes into its row, which stays where it lands',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-board-add-landing-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Projects', {
          layout: 'board',
          sections: ['Todo', 'Doing'],
          tasks: [
            ...['Plan the week', 'Call the bank', 'Book flights', 'Renew passport'].map(
              (title) => ({
                title,
                section: 'Todo',
              }),
            ),
            { title: 'Write the report', section: 'Doing' },
          ],
        }),
      ),
    );
    const todo = a.getByTestId('column').filter({ hasText: 'Plan the week' }).locator(TASK_ROWS);
    await expect(todo).toHaveCount(4);
    await settled(a);

    for (const title of ['Pack bags', 'Water the plants']) {
      // (Over the column's last card, the one added before too: the new one goes right below it.)
      await todo.last().hover();
      await a.keyboard.press('t');
      const card = a.getByTestId('new-task-card');
      await expect(card.getByLabel('Title')).toBeFocused();
      await card.getByLabel('Title').fill(title);
      // Every frame from here: the closing card's top and its row's, as drawn.
      await a.evaluate((title) => {
        const w = window as unknown as { seen: { card: number | null; row: number | null }[] };
        w.seen = [];
        const tick = () => {
          const c = [...document.querySelectorAll('[data-float-card]')].find(
            (el) => !el.closest('.warm-card'),
          );
          const row = [...document.querySelectorAll('main [data-testid=task]')].find(
            (r) =>
              !r.closest('[data-float-card]') &&
              r.querySelector('[data-testid=task-title]')?.textContent?.trim() === title,
          );
          w.seen.push({
            card: c ? c.getBoundingClientRect().top : null,
            row: row ? row.getBoundingClientRect().top : null,
          });
          if (c || !row) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, title);
      // (Watching before Enter: on a stalled runner the first frame came after the card was gone.)
      await a.waitForFunction(() =>
        (window as unknown as { seen: { card: number | null }[] }).seen.some(
          (f) => f.card !== null,
        ),
      );
      await card.getByLabel('Title').press('Enter');
      await expect(a.locator(`[data-float-card]${NOT_WARM}`)).toHaveCount(0);
      await settled(a);
      const row = todo.filter({ hasText: title });
      const at = (await row.boundingBox())!.y;
      const seen = await a.evaluate(
        () => (window as unknown as { seen: { card: number | null; row: number | null }[] }).seen,
      );
      // The row is drawn where it ends up from the frame it comes (not below the card's room)…
      const rows = seen.flatMap((f) => (f.row === null ? [] : [f.row]));
      expect(rows.length, title).toBeGreaterThan(0);
      for (const y of rows) expect(Math.abs(y - at), title).toBeLessThan(2);
      // …and the card closes into it: never past its row's top (it rests a little above it, its
      // padding round the title).
      const cards = seen.flatMap((f) => (f.card === null ? [] : [f.card]));
      expect(cards.length, title).toBeGreaterThan(0);
      expect(Math.max(...cards), title).toBeLessThan(at + 4);
    }
    await ctx.close();
  },
);
