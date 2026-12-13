import { expect } from '@playwright/test';
import { test, setUp, inNewList, withMotion } from './helpers';

// A floating sheet (inset from the screen's bottom, round all round) changing what it shows: its
// height changes smoothly, but its bottom stays where it rests. Sliding the whole sheet down to
// move its top edge put its bottom below the screen for the length of the move: it stretched to
// the screen's bottom, its round corners and the gap under it gone (dqeoTI83, the When sheet
// turning to its Reminders page).
test(
  'phone: the When sheet keeps its bottom where it rests while it turns to another page (dqeoTI83)',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await setUp(a, `e2e-sheet-float-${Date.now()}`);
    await a.setViewportSize({ width: 390, height: 844 });
    await inNewList(a, 'Errands');
    await a.getByRole('button', { name: 'Add a task' }).click();
    const draft = a.getByTestId('new-task-card');
    await draft.getByLabel('Title').fill('Buy stamps');
    await draft.getByRole('button', { name: 'When', exact: true }).tap();
    const menu = a.getByTestId('due-editor');
    await expect(menu).toHaveAttribute('data-state', 'open');
    // Resting: its bottom doesn't move any more.
    let was = NaN;
    await expect
      .poll(async () => {
        const now = await menu.evaluate((el) => el.getBoundingClientRect().bottom);
        const same = now === was;
        was = now;
        return same;
      })
      .toBe(true);
    const rest = was;
    expect(rest).toBeLessThan(844 - 4);
    await a.evaluate(() => {
      const w = window as unknown as {
        bottoms: number[];
        grip: number[];
        tops: number[];
        done: boolean;
      };
      w.bottoms = [];
      w.tops = [];
      w.grip = [];
      w.done = false;
      const sheet = document.querySelector<HTMLElement>('[data-testid=due-editor]')!;
      const handle = sheet.querySelector<HTMLElement>('[data-sheet-handle]')!;
      const frame = sheet.querySelector<HTMLElement>('[data-sheet-frame]')!;
      const t0 = performance.now();
      const f = () => {
        const r = sheet.getBoundingClientRect();
        w.bottoms.push(r.bottom);
        // Where its top edge is drawn (its frame's top) and its handle
        const top = frame.getBoundingClientRect().top;
        w.tops.push(top);
        w.grip.push(handle.getBoundingClientRect().top - top);
        if (performance.now() - t0 < 1200) requestAnimationFrame(f);
        else w.done = true;
      };
      requestAnimationFrame(f);
    });
    await menu.getByRole('button', { name: /^Start time/ }).tap();
    await expect(menu.getByRole('button', { name: 'Back' })).toBeVisible();
    await a.waitForFunction(() => (window as unknown as { done: boolean }).done);
    const { bottoms, grip, tops } = await a.evaluate(() => {
      const w = window as unknown as { bottoms: number[]; grip: number[]; tops: number[] };
      return { bottoms: w.bottoms, grip: w.grip, tops: w.tops };
    });
    expect(bottoms.length).toBeGreaterThan(10);
    expect(Math.max(...bottoms)).toBeLessThanOrEqual(rest + 1);
    // Its top edge moves there over several frames (no jump), its handle on it all the way.
    const steps = tops.slice(1).map((t, i) => Math.abs(t - tops[i]!));
    const moved = Math.abs(tops.at(-1)! - tops[0]!);
    expect(moved).toBeGreaterThan(20);
    expect(Math.max(...steps)).toBeLessThan(moved * 0.6);
    expect(Math.max(...grip) - Math.min(...grip)).toBeLessThanOrEqual(1);
    await ctx.close();
  },
);
