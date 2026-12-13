import { expect } from '@playwright/test';
import { setUp, test, tasks } from './helpers';

/**
 * Desktop: the Undo note is the app's, not the list pane's (g4HEO7Jd): with a task's panel open
 * beside a narrow list it showed cut off at the list's sheet, under the panel. Whole and on top.
 */
test(
  'desktop: Undo shows whole and on top with a task panel open',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 720 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-undo-top-${Date.now()}`, async (s) => {
      await s.list('A list with a rather long name for the note');
      const home = await s.list('Home', { tasks: ['Open me', 'Move me'] });
      s.open(home);
    });
    // The sidebar dragged wide, the list left narrow between it and the panel (a real layout)
    const edge = (await a.getByTestId('sidebar-resize').boundingBox())!;
    await a.mouse.move(edge.x + edge.width / 2, 400);
    await a.mouse.down();
    await a.mouse.move(edge.x + 200, 400, { steps: 10 });
    await a.mouse.up();
    await tasks(a).filter({ hasText: 'Open me' }).getByTestId('task-title').click();
    const detail = a.getByTestId('task-detail');
    await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Open me');

    await tasks(a).filter({ hasText: 'Move me' }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Move to', exact: true }).click();
    await a.getByRole('menuitem', { name: 'A list with a rather long name for the note' }).click();
    const dock = a.getByTestId('undo-dock');
    await expect(dock).toContainText('Moved to A list with a rather long name');
    await expect(a.getByTestId('undo-show')).toBeVisible();
    await expect(detail).toBeVisible();

    // All of it shows: inside the window, its contents inside the pill (squeezed into the list's
    // pane they ran on past its edge), and the middle and ends of each of its parts are its own where
    // they are (nothing over them or cutting them off)
    const pill = dock.getByRole('group');
    await expect
      .poll(() =>
        pill.evaluate((el) => {
          const p = el.getBoundingClientRect();
          if (p.left < 0 || p.right > innerWidth || p.bottom > innerHeight) return 'outside';
          if (el.scrollWidth > el.clientWidth + 1) return 'squeezed';
          for (const part of [el, ...el.querySelectorAll('button, a')]) {
            const r = part.getBoundingClientRect();
            if (r.left < p.left - 1 || r.right > p.right + 1) return 'out of the pill';
            const y = r.top + r.height / 2;
            for (const x of [r.left + 4, r.left + r.width / 2, r.right - 4]) {
              const hit = document.elementFromPoint(x, y);
              if (!hit || !el.contains(hit)) return `covered at ${Math.round(x)}`;
            }
          }
          return 'whole';
        }),
      )
      .toBe('whole');
    if (process.env.STRIP_SHOTS)
      await a.screenshot({ path: `${process.env.STRIP_SHOTS}/undo-with-panel.png` });
    await ctx.close();
  },
);
