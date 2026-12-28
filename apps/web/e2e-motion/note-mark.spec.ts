/**
 * A note's mark as its card rises from its row and goes back into it (RhfB7Uiv; part of `pnpm
 * motion:check`): the card's mark starts where its row's is drawn and ends there, as a task's
 * checkbox does. The row's `data-note-icon` is its line's box (a line tall), the mark 16 px in its
 * middle: the card's mark was put at that box's top, ~4 px too high, and slid down from there.
 *
 * Sampled as each frame is drawn (a ResizeObserver: after the app's animation frame callbacks and
 * layout), at 1×: opening, the first frame the card covers the row's mark; closing, the end of its
 * way, its animations set to their last millisecond and back within one frame. Its mark's middle
 * against the row's mark's middle there. (Closing, it was the last frame sampled: headless Chromium
 * draws a desktop's card in ~100 ms a frame, on a busy machine none between the start and the end, so
 * that last frame was the card not moving yet; xDzlhfj8.)
 */
import { expect, test } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { DESKTOP, openStage, PHONE } from './stage';

/** How far the card's mark may be from the row's where it takes over, px (the old step: ~4) */
const OFF = 1.5;

type Sample = { t: number; dx: number; dy: number } | null;
/** `end`: closing, where the card's mark lands */
type Marks = { on: boolean; seen: Sample[]; end: Sample };

test.use({ channel: 'chromium' });

for (const id of ['path-desktop-note', 'path-phone-note']) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id)!;
  const phone = scenario.viewport === 'phone';
  test(`a note's mark rides with its card ${id}`, async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    const context = await browser.newContext(phone ? PHONE : DESKTOP);
    const page = await context.newPage();
    const stage = await openStage(page, id, {
      setup: true,
      ...(phone ? { init: touchOnlyPhone } : {}),
    });
    const found: string[] = [];
    for (const action of scenario.sequence.slice(0, 2)) {
      const gesture = await stage.gesture(action);
      expect(gesture, `${id}: ${action}`).toBeTruthy();
      await page.evaluate((task) => {
        const w = window as unknown as { marks?: Marks };
        const marks: Marks = (w.marks = { on: true, seen: [], end: null });
        const mid = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        };
        const sample = () => {
          const row = [...document.querySelectorAll<HTMLElement>('main [data-testid=task]')].find(
            (r) =>
              r.querySelector('[data-testid=task-title]')?.textContent?.trim().startsWith(task),
          );
          const own = row?.querySelector('[data-slot=note-mark]');
          const card = document.querySelector('[data-float-card]');
          const theirs = card?.querySelector('[data-slot=note-mark]');
          if (!own || !theirs) return marks.seen.push(null);
          const apart = () => {
            const [a, b] = [mid(own), mid(theirs)];
            return { t: Number(document.timeline.currentTime), dx: b.x - a.x, dy: b.y - a.y };
          };
          marks.seen.push(apart());
          if (marks.end || !card!.matches('[data-closing]')) return;
          // What moves either mark, at its end; then on from where it was, before it's drawn.
          const moving = document.getAnimations().filter((m) => {
            const on = (m.effect as KeyframeEffect | null)?.target;
            return m.playState === 'running' && on && (card!.contains(on) || on.contains(own));
          });
          if (!moving.length) return;
          const were = moving.map((m) => m.currentTime);
          for (const m of moving) m.currentTime = Number(m.effect!.getComputedTiming().endTime) - 1;
          marks.end = apart();
          for (const [i, m] of moving.entries()) m.currentTime = were[i]!;
        };
        const tick = document.createElement('div');
        tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
        document.documentElement.append(tick);
        let ro: ResizeObserver | null = null;
        const f = () => {
          ro?.disconnect();
          if (!marks.on) return tick.remove();
          ro = new ResizeObserver(sample);
          ro.observe(tick);
          requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      }, scenario.task);
      await perform(page, gesture!, stage.phone);
      await page.waitForTimeout(900);
      await stage.settled();
      const { seen, end } = await page.evaluate(() => {
        const { marks } = window as unknown as { marks: Marks };
        marks.on = false;
        return marks;
      });
      const drawn = seen.filter((s): s is NonNullable<Sample> => !!s);
      const at = action === 'open' ? drawn[0] : end;
      expect(
        at,
        `${id} ${action}: both marks there as it ${action === 'open' ? 'starts' : 'moves'}`,
      ).toBeTruthy();
      if (!at) continue;
      const off = Math.hypot(at.dx, at.dy);
      if (off > OFF)
        found.push(
          `${action}: the card's mark ${at.dx.toFixed(1)}, ${at.dy.toFixed(1)} px from the row's (${drawn
            .slice(0, 6)
            .map((s) => s.dy.toFixed(1))
            .join(', ')} … ${drawn
            .slice(-4)
            .map((s) => s.dy.toFixed(1))
            .join(', ')})`,
        );
    }
    await context.close();
    expect(found, id).toEqual([]);
  });
}
