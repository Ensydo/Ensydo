/**
 * A board's floating card, switched to another task of the column (ROugfOgq: in a board
 * view with floating task mode, changing tasks was extremely janky). The card before goes as the
 * next one comes in over it, the two gliding as one from the old task to the new one.
 *
 * - The next card glides there in one motion: its top never steps back on the way (a second glide,
 *   started by its height observer's first call, ran under the first and showed through 13 px back
 *   as the first one ended).
 * - It never shows as an empty pane: what it holds is drawn as strongly as its surface on every
 *   frame (it came in at its full height with its content held back for a third of the way: a
 *   tall pane of glass jumping out of a short card).
 * - One of the two is whole on every frame: the board doesn't show through both as they cross.
 *
 * Sampled on every frame at 1×, desktop, the board's floating card (`board-float`).
 */
import { expect, test, type Page } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use({ channel: 'chromium' });

type Frame = { top: number; surface: number; content: number; most: number } | null;

/** Clicks a row of the board by its title, as a person would (its title's first line) */
async function clickRow(page: Page, title: string) {
  const at = await page.evaluate((t) => {
    const row = [...document.querySelectorAll('main [data-testid=task]')].find(
      (r) => r.querySelector('[data-testid=task-title]')?.textContent?.trim() === t,
    );
    const r = (row?.querySelector('[data-title-area]') ?? row)?.getBoundingClientRect();
    return r && { x: r.left + Math.min(24, r.width / 2), y: r.top + Math.min(10, r.height / 2) };
  }, title);
  expect(at, title).toBeTruthy();
  await page.mouse.click(at!.x, at!.y);
}

for (const [from, to] of [
  ['Record a demo', 'Fix the typo'],
  ['Plan the release', 'Collect the launch notes'],
]) {
  test(`switching the floating card glides once, never empty: ${from} → ${to}`, async ({
    browser,
  }) => {
    const context = await browser.newContext(DESKTOP);
    const page = await context.newPage();
    const stage = await openStage(page, 'board-float', { setup: true });
    await clickRow(page, from!);
    await stage.settled();
    // (Its own animations ended: open, resting by its task.)
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll('[data-float-card]');
      return cards.length === 1 && cards[0]!.getAnimations({ subtree: true }).length === 0;
    });
    const seen = await stage.watch((): Frame => {
      const el = [...document.querySelectorAll<HTMLElement>('[data-float-card]')].find(
        (c) => !c.hasAttribute('data-closing'),
      );
      const text = el?.querySelector('[data-detail-title]');
      if (!el || !text) return null;
      // What's drawn: the opacity of it and of what holds it, up to the card's own
      const shown = (from: Element) => {
        let o = 1;
        for (let e: Element | null = from; e && e !== el.parentElement; e = e.parentElement)
          o *= Number(getComputedStyle(e).opacity);
        return o;
      };
      // The most opaque card (the one before or the next): the board never shows through both
      const most = Math.max(
        ...[...document.querySelectorAll('[data-float-card]')].map((c) =>
          Number(getComputedStyle(c).opacity),
        ),
      );
      return {
        top: el.getBoundingClientRect().top,
        surface: shown(el),
        content: shown(text),
        most,
      };
    });
    await clickRow(page, to!);
    await stage.settled();
    const frames = (await seen()).filter((f): f is NonNullable<Frame> => !!f);
    const ours = frames.slice(frames.findIndex((f, i) => i > 0 && f.top !== frames[0]!.top) - 1);
    expect(ours.length, 'the next card glides').toBeGreaterThan(5);
    const down = ours.at(-1)!.top > ours[0]!.top;
    const back = ours
      .map((f, i) => (i ? (f.top - ours[i - 1]!.top) * (down ? 1 : -1) : 0))
      .filter((d) => d < -1);
    expect.soft(back, 'steps back on its way').toEqual([]);
    const empty = frames.filter((f) => f.surface - f.content > 0.1);
    expect.soft(empty, 'frames its pane shows without what it holds').toEqual([]);
    const through = frames.filter((f) => f.most < 0.95);
    expect.soft(through, 'frames the board shows through both cards').toEqual([]);
    await context.close();
  });
}
