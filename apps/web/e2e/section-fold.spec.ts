import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, settled, withMotion } from './helpers';
import type { SeededList } from './seed';

// Folding a section (its heading): what's in it goes, nothing of it slides up into sight under the
// rows covered as they fade, and nothing of it holds room once folded.

const PHONE = {
  ...withMotion,
  hasTouch: true,
  isMobile: true,
  viewport: { width: 412, height: 915 },
};

/** A section's part of the list */
const part = (a: Page, list: SeededList, section: string) =>
  a.locator(`main [data-add-group][data-section-id="${list.sections[section]}"]`);

/**
 * Folds `section` by its heading and returns what of it showed meanwhile, on any frame until the
 * fold is over, without being covered: in the layout (not lifted out, `data-leaving-row`) and in
 * sight. Rows out of sight as it started got no motion, and Svelte kept them in the layout until
 * the rows in sight were covered: they slid up into sight over those, then popped away; so did the
 * line under a task saying where its other subtasks are (the video on 2l08o3rK).
 */
async function foldAndWatch(a: Page, list: SeededList, section: string) {
  const id = list.sections[section]!;
  await a.evaluate((id) => {
    const w = window as unknown as { __shown: string[]; __watching: boolean; __frames: number };
    w.__shown = [];
    w.__frames = 0;
    w.__watching = true;
    const frame = () => {
      const group = document.querySelector(`main [data-add-group][data-section-id="${id}"]`);
      // (From the first frame it shows folded: what goes is lifted out before it.)
      if (group?.querySelector('[data-section-toggle][aria-expanded=false]')) {
        w.__frames++;
        for (const el of group.querySelectorAll<HTMLElement>(
          '[data-testid=task], [data-testid=subtasks-away]',
        )) {
          if (el.closest('[data-leaving-row]')) continue;
          const r = el.getBoundingClientRect();
          if (r.height < 1 || r.bottom <= 0 || r.top >= innerHeight) continue;
          w.__shown.push(el.textContent!.replace(/\s+/g, ' ').trim().slice(0, 40));
        }
      }
      if (w.__watching) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, id);
  await part(a, list, section).locator('[data-section-toggle]').tap();
  await expect(part(a, list, section).locator('[data-section-toggle]')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await settled(a);
  const { shown, frames } = await a.evaluate(() => {
    const w = window as unknown as { __shown: string[]; __watching: boolean; __frames: number };
    w.__watching = false;
    return { shown: [...new Set(w.__shown)], frames: w.__frames };
  });
  // (Watched the whole fold: a few frames at least.)
  expect(frames).toBeGreaterThan(3);
  return shown;
}

// @feature:sections.manage
test(
  'phone: a section folding takes its rows out of sight and the lines under them too (2l08o3rK)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext(PHONE);
    const a = await ctx.newPage();
    let list!: SeededList;
    await setUp(
      a,
      `e2e-fold-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      async (s) => {
        list = await s.list('Projects', {
          sections: ['Todo', 'Doing', 'Review'],
          tasks: [
            { title: 'Garden', section: 'Todo' },
            { title: 'Hang pictures', section: 'Todo' },
            // More than a screen: the rows below it are out of sight.
            ...Array.from({ length: 30 }, (_, i) => ({
              title: `Doing ${i + 1}`,
              section: 'Doing',
            })),
            { title: 'Reviewed', section: 'Review' },
          ],
        });
        await s.tasks(list, [
          // "1 in Review" under Garden
          { title: 'Garden beds', parent: list.tasks['Garden'], section: 'Review' },
          // A subtask under each row from 8 on: one of them goes to the screen's foot (`toFoot`),
          // its subtask out of sight below (as "One motion runtime" in the video)
          ...Array.from({ length: 21 }, (_, i) => ({
            title: `Sub ${i + 8}`,
            parent: list.tasks[`Doing ${i + 8}`],
            section: 'Doing',
          })),
        ]);
        s.open(list);
      },
    );
    await expect(tasks(a).filter({ hasText: 'Doing 1' }).first()).toBeVisible();
    await expect(part(a, list, 'Todo').getByTestId('subtasks-away')).toHaveText('1 in Review');
    await settled(a);

    // Todo: its rows are covered where they are; the line under Garden goes with them.
    expect.soft(await foldAndWatch(a, list, 'Todo')).toEqual([]);
    await expect(part(a, list, 'Todo').getByTestId('subtasks-away')).toHaveCount(0);

    /**
     * Scrolls the first row with a subtask that reaches the screen's foot down to it: in sight, its
     * subtask just below, out of sight. Returns that subtask's title.
     */
    const toFoot = async () => {
      const sub = await part(a, list, 'Doing').evaluate((el) => {
        const scroller = el.closest<HTMLElement>('[data-glass-scroller]')!;
        const rows = [...el.querySelectorAll<HTMLElement>('[data-testid=task]')];
        const sub = (row?: HTMLElement) => row?.textContent!.match(/Sub \d+/)?.[0];
        for (const [i, row] of rows.entries()) {
          const r = row.getBoundingClientRect();
          const next = sub(rows[i + 1]);
          if (sub(row) || !next || r.bottom < innerHeight) continue;
          // (Whole pixels, down: the browser rounds the position, and up would show the subtask's edge.)
          scroller.scrollTop += Math.floor(r.bottom - innerHeight);
          return next;
        }
        return null;
      });
      expect(sub).not.toBeNull();
      await settled(a);
      const row = tasks(a).filter({ hasText: sub! });
      await expect(row).toHaveCount(1);
      await expect(row).not.toBeInViewport();
      return sub!;
    };
    const doingHeading = part(a, list, 'Doing').locator('[data-section-toggle]');

    // Doing, its heading in sight, a row at the screen's foot with its subtasks below it: the rows
    // in sight are covered; the subtasks, in the same block as their row, never come up.
    await toFoot();
    await expect(doingHeading).toBeInViewport();
    expect.soft(await foldAndWatch(a, list, 'Doing')).toEqual([]);
    await expect(part(a, list, 'Doing').getByTestId('task')).toHaveCount(0);
    await expect(tasks(a).filter({ hasText: 'Reviewed' })).toBeInViewport();

    // Again from its heading stuck at the top, scrolled into it (rows above out of sight too):
    // nothing of it lands in sight either.
    await doingHeading.tap();
    await expect(tasks(a).filter({ hasText: 'Doing 25' })).toHaveCount(1);
    await part(a, list, 'Doing').evaluate((el) => {
      el.closest<HTMLElement>('[data-glass-scroller]')!.scrollTop += innerHeight * 0.7;
    });
    await toFoot();
    await expect(tasks(a).filter({ hasText: 'Doing 1' }).first()).not.toBeInViewport();
    expect.soft(await foldAndWatch(a, list, 'Doing')).toEqual([]);
    await expect(part(a, list, 'Doing').getByTestId('task')).toHaveCount(0);
    await ctx.close();
  },
);

// @feature:sections.manage
test(
  'a folded section of a hundred tasks and more holds no room once scrolled away from (ijRzpPng)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext(PHONE);
    const a = await ctx.newPage();
    let list!: SeededList;
    await setUp(
      a,
      `e2e-foldfar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      async (s) => {
        list = await s.list('Projects', {
          sections: ['Backlog', 'Review'],
          tasks: [
            // More than WindowedRows renders whole (2 × 50): in chunks, a box for each one away.
            ...Array.from({ length: 120 }, (_, i) => ({
              title: `Later ${i + 1}`,
              section: 'Backlog',
            })),
            ...Array.from({ length: 60 }, (_, i) => ({
              title: `Review ${i + 1}`,
              section: 'Review',
            })),
          ],
        });
        s.open(list);
      },
    );
    await expect(tasks(a).filter({ hasText: 'Later 1' }).first()).toBeVisible();
    await part(a, list, 'Backlog').locator('[data-section-toggle]').tap();
    await expect(part(a, list, 'Backlog').getByTestId('task')).toHaveCount(0);
    await settled(a);

    const backlog = part(a, list, 'Backlog');
    /** How much taller the folded part is than its heading and the room above that */
    const extra = () =>
      backlog.evaluate((el) => {
        const heading = el.querySelector('[data-section-heading]') ?? el.firstElementChild!;
        // (its own room above it aside: a design value)
        const room = parseFloat(getComputedStyle(heading).marginTop);
        return el.getBoundingClientRect().height - heading.getBoundingClientRect().height - room;
      });
    expect(await extra()).toBeLessThan(20);

    // Down to Review's end, more than a screen away from Backlog: its chunks go back to boxes, a
    // row's height each (thousands of px), which a scroll back up went through blank.
    const scroller = a.locator('main [data-glass-scroller]').first();
    for (let i = 0; i < 20; i++) {
      await scroller.evaluate((el) => (el.scrollTop += el.clientHeight / 2));
      await a.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
    }
    await expect(tasks(a).filter({ hasText: 'Review 60' })).toBeInViewport();
    expect(await extra()).toBeLessThan(40);

    // To the top (the jump menu's ↑): the list's top in sight, and Backlog's heading under it,
    // right below the header.
    await a.getByTestId('jump-menu-button').tap();
    await a.getByTestId('jump-top').tap();
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(backlog.locator('[data-section-toggle]')).toBeInViewport();
    expect(await extra()).toBeLessThan(40);

    // Unfolded again: the chunks near the view (three at most), not all six in one frame (the windowing's point).
    await backlog.locator('[data-section-toggle]').tap();
    await expect(tasks(a).filter({ hasText: 'Later 1' }).first()).toBeVisible();
    expect(await backlog.locator('[data-rows-chunk]').count()).toBeLessThanOrEqual(3);
    await ctx.close();
  },
);
