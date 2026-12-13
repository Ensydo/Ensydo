import { expect, type Page } from '@playwright/test';
import { test, frames, setUp, tasks, toast, addTask, withMotion } from './helpers';

/** What `frames` sampled of a row: where it was, at `t` (ms, document.timeline) */
type Frame = { top: number; t: number };

/** A row's slide (MOTION.move, 240 ms): a gap between two frames this long can hold all of it */
const SLIDE_MS = 200;

/**
 * Some frame has the row between where it started and where it ended: it glided, not jumped.
 * A busy runner's renderer sometimes draws no frame for a while (yWoCS3eQ): when the
 * frames before and after the move are that far apart, the slide went by unseen and there's
 * nothing to judge (noted on the test). A jump is two frames in a row at its
 * two ends, the second exactly where it ends. (A slide eases out: a frame late in it, after a
 * 200 ms gap, was a fifth of a pixel short of the end in one run.)
 */
function expectGlided(fs: Frame[], what: string) {
  const [first, last] = [fs[0]!.top, fs.at(-1)!.top];
  const [lo, hi] = [Math.min(first, last) + 0.05, Math.max(first, last) - 0.05];
  const seen = fs.map((f) => `${Math.round(f.t)}:${f.top.toFixed(1)}`).join(' ');
  expect(Math.abs(last - first), `${what}: it moved (frames ${seen})`).toBeGreaterThan(10);
  if (fs.some((f) => f.top > lo && f.top < hi)) return;
  const arrived = fs.findIndex((f) => Math.abs(f.top - last) <= 0.05);
  const gap = fs[arrived]!.t - fs[arrived - 1]!.t;
  expect(gap, `${what}: a frame mid-slide, or none drawn in it (frames ${seen})`).toBeGreaterThan(
    SLIDE_MS,
  );
  test.info().annotations.push({ type: 'unjudged', description: `${what}: no frame in ${gap} ms` });
}

const add = async (page: Page, title: string) => {
  await addTask(page, title);
  await expect(tasks(page).filter({ hasText: title })).toHaveCount(1);
};

test(
  'motion: rows slide when a task is trashed and comes back, and glide when it moves up',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext(withMotion);
    const a = await ctx.newPage();
    await setUp(a, `e2e-motion-${Date.now()}`);
    for (const t of ['Newest', 'Middle', 'Oldest']) await add(a, t);
    await expect(tasks(a).getByTestId('task-title')).toHaveText(['Newest', 'Middle', 'Oldest']);
    const oldest = await tasks(a).filter({ hasText: 'Oldest' }).getAttribute('data-task-id');
    const row = `main [data-task-id="${oldest}"]`;

    // Trashed: the rows below close the gap smoothly.
    let tops = await frames(
      a,
      row,
      async () => {
        await tasks(a).filter({ hasText: 'Middle' }).click({ button: 'right' });
        await a.getByRole('menuitem', { name: 'Delete' }).click();
      },
      // (At least 2 s: on a busy runner the slide began over a second after the click.)
      2000,
    );
    expectGlided(tops, 'trashed');
    await expect(tasks(a).getByTestId('task-title')).toHaveText(['Newest', 'Oldest']);

    // Undo: it unfolds again, pushing them down smoothly.
    tops = await frames(
      a,
      row,
      () => toast(a, 'Task moved to the trash').getByRole('button').click(),
      // (At least 2 s: on a busy runner the slide began over a second after the click.)
      2000,
    );
    expectGlided(tops, 'undone');
    await expect(tasks(a).getByTestId('task-title')).toHaveText(['Newest', 'Middle', 'Oldest']);

    // Pinned, it goes to the top under a Pinned heading: the rows it passes glide down to make room.
    const newest = await tasks(a).filter({ hasText: 'Newest' }).getAttribute('data-task-id');
    tops = await frames(
      a,
      `main [data-task-id="${newest}"]`,
      async () => {
        await tasks(a).filter({ hasText: 'Oldest' }).click({ button: 'right' });
        await a.getByRole('menuitem', { name: 'Pin' }).click();
      },
      2000,
    );
    expectGlided(tops, 'pinned');
    await expect(tasks(a).getByTestId('task-title')).toHaveText(['Oldest', 'Newest', 'Middle']);
    await ctx.close();
  },
);

test(
  "a card open in place keeps its row's title width and weight, its size a step bigger",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1000, height: 700 } });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    await setUp(a, `e2e-row-title-${Date.now()}`);
    const long =
      'Call the insurance about the broken bike rack and ask them for the claim form, and the receipt';
    for (const t of ['Buy stamps', long]) {
      await addTask(a, t);
    }
    const looks = (sel: string) =>
      a.evaluate((sel) => {
        const el = document.querySelector<HTMLElement>(sel)!;
        const c = getComputedStyle(el);
        return {
          size: parseFloat(c.fontSize),
          weight: c.fontWeight,
          // (Its layout width: while it opens it's drawn scaled from its row's size.)
          width: el.offsetWidth,
        };
      }, sel);
    // The open title a step bigger than its row's the same weight (closing
    // only scales it back); its width is its row's less the room of ⤢ beside it at the top right
    const likeRow = async () => {
      const open = await looks('[data-testid=inline-detail] [data-detail-title]');
      expect(open.weight).toBe(row.weight);
      expect(open.width).toBeLessThanOrEqual(row.width);
      expect(open.width).toBeGreaterThan(row.width - 60);
      expect(open.size).toBeGreaterThan(row.size);
      expect(open.size - row.size).toBeLessThanOrEqual(4);
    };
    const row = await looks('main [data-testid=task] [data-title-area]');
    await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').click();
    const card = a.getByTestId('inline-detail');
    await expect(card.getByLabel('Title')).toHaveValue('Buy stamps');
    await likeRow();
    // Another: the same again (closed first: the card is over the row below it).
    await a.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await tasks(a).filter({ hasText: 'Call the insurance' }).getByTestId('task-title').click();
    await expect(card).toHaveCount(1);
    await expect(card.getByLabel('Title')).toHaveValue(long);
    await likeRow();
    // ⤢ is beside the title at the top right.
    await expect(card.getByTestId('detail-expand')).toBeVisible();
    // In the side panel (⤢: the card itself, 2c) it's the task panel's details, title and all
    // (O9icEPVO; pixel for pixel: inline-card-plain.spec.ts).
    await card.getByTestId('detail-expand').click();
    await expect(card).toHaveAttribute('data-state', 'full');
    await expect(card.getByTestId('task-detail')).toHaveAttribute('data-variant', 'panel');
    await ctx.close();
  },
);
