import { expect, type Locator, type Page } from '@playwright/test';
import { linkCode } from '@ensydo/kernel';
import { setUp, test, tasks } from './helpers';

/**
 * The desktop sidebar as its icon strip (folded, or drawn back by a board slid under it): the open
 * list keeps its chip and a dot in its colour left of it (L2Ar5nwD: the board's strip had the
 * chip, no dot); and a list opened by a link scrolls into view in the sidebar, folded or not.
 */

const active = (a: Page) =>
  a.locator('[data-probe=sidebar] [data-sidebar=menu-button][data-active=true]');

/**
 * Whether the dot shows: the pixel in its middle (left of the row's button, by the stamp) is the
 * list's colour as painted, so neither a missing rule nor anything cutting it off passes.
 */
async function dotShows(a: Page) {
  const btn = active(a);
  const { x, y, colour } = await btn.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const dot = getComputedStyle(el, '::before');
    const shown = dot.content !== 'none' && dot.content !== 'normal';
    const d = { left: parseFloat(dot.left), w: parseFloat(dot.width) };
    // The colour it should have, as a canvas paints it (oklch and all)
    const c = document.createElement('canvas').getContext('2d')!;
    c.fillStyle = getComputedStyle(el).getPropertyValue('--rd-mark').trim() || 'transparent';
    c.fillRect(0, 0, 1, 1);
    const colour = [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    return {
      x: shown ? r.left + d.left + d.w / 2 : r.left - 3,
      y: r.top + r.height / 2,
      colour,
    };
  });
  const png = await a.screenshot({
    clip: { x: Math.round(x) - 1, y: Math.round(y) - 1, width: 2, height: 2 },
  });
  const seen = await a.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.width, img.height];
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    // The middle pixel (at the device's scale)
    return [...g.getImageData(img.width >> 1, img.height >> 1, 1, 1).data.slice(0, 3)];
  }, png.toString('base64'));
  return seen.every((v, i) => Math.abs(v - colour[i]!) <= 24);
}

/** Whether a row lies whole inside the sidebar's scroller */
const inSight = (row: Locator) =>
  row.evaluate((el) => {
    const s = el.closest<HTMLElement>('[data-slot=sidebar-content]')!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= s.top - 1 && r.bottom <= s.bottom + 1;
  });

test(
  'desktop strip: the open list has its dot, folded and with a board slid under the sidebar',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    await setUp(a, `e2e-strip-dot-${Date.now()}`, async (s) => {
      const list = await s.list('Wide', {
        layout: 'board',
        sections: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
        tasks: [{ title: 'A card', section: 'One' }],
      });
      await s.set(list, { color: 'red' });
      s.open(list);
    });
    const html = a.locator('html');
    const board = a.getByTestId('board');
    await expect(board).toBeVisible();
    await expect(active(a)).toHaveCount(1);
    await a.mouse.move(800, 400);
    // Whole: no dot (the row is its pill)
    expect(await dotShows(a)).toBe(false);

    // A board slid under the sidebar: the strip, the chip and the dot
    await board.evaluate((el) => el.scrollBy({ left: 400 }));
    await expect(html).toHaveAttribute('data-redesign-under', '');
    await expect.poll(() => dotShows(a)).toBe(true);
    if (process.env.STRIP_SHOTS) await a.waitForTimeout(800);
    if (process.env.STRIP_SHOTS)
      await a.screenshot({ path: `${process.env.STRIP_SHOTS}/strip-board-under.png` });
    await board.evaluate((el) => el.scrollTo({ left: 0 }));
    await expect(html).not.toHaveAttribute('data-redesign-under');

    // Folded: the same
    await a.keyboard.press('Control+\\');
    await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
    await a.mouse.move(800, 400);
    await expect.poll(() => dotShows(a)).toBe(true);
    // …also with the board slid under it
    await board.evaluate((el) => el.scrollBy({ left: 400 }));
    await expect(html).toHaveAttribute('data-redesign-under', '');
    await expect.poll(() => dotShows(a)).toBe(true);
    await ctx.close();
  },
);

test(
  'desktop: a list opened by a link scrolls into view in the sidebar, folded or not',
  { tag: '@visual' },
  async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const a = await ctx.newPage();
    let far = { path: '', id: '' };
    await setUp(a, `e2e-strip-reveal-${Date.now()}`, async (s) => {
      for (let i = 1; i < 30; i++) await s.list(`List ${String(i).padStart(2, '0')}`);
      const last = await s.list('Far away', { tasks: ['The far task'] });
      far = { path: last.path, id: last.tasks['The far task']! };
      await s.tasks(s.inbox, [`See ${baseURL}/t/${linkCode(far.id)}`]);
    });
    const row = a
      .locator('[data-probe=sidebar] [data-testid=list]')
      .filter({ hasText: 'Far away' });
    await expect(row).toHaveCount(1);
    expect(await inSight(row)).toBe(false);

    // Folded, a task's link in the Inbox: its list comes into sight in the strip
    await a.keyboard.press('Control+\\');
    await expect(a.locator('[data-state=collapsed] [data-probe=sidebar]')).toHaveCount(1);
    await a.mouse.move(800, 400);
    await tasks(a).filter({ hasText: 'See' }).locator('.task-link').click();
    await expect(a).toHaveURL(new RegExp(`/t/${linkCode(far.id)}$`));
    await expect(active(a)).toHaveCount(1);
    await expect.poll(() => inSight(row)).toBe(true);
    if (process.env.STRIP_SHOTS) await a.waitForTimeout(800);
    if (process.env.STRIP_SHOTS)
      await a.screenshot({ path: `${process.env.STRIP_SHOTS}/strip-link-revealed.png` });

    // Unfolded, the page opened at a list's link (a new page: its sidebar starts at the top)
    await a.keyboard.press('Control+\\');
    await expect(a.locator('[data-state=expanded] [data-probe=sidebar]')).toHaveCount(1);
    await a.goto(far.path);
    await expect(active(a).filter({ hasText: 'Far away' })).toHaveCount(1);
    await expect.poll(() => inSight(row)).toBe(true);
    await ctx.close();
  },
);
