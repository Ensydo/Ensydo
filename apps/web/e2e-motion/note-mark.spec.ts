/**
 * A note's mark as its card rises from its row and goes back into it (RhfB7Uiv; part of `pnpm
 * motion:check`): the card's mark starts where its row's is drawn and ends there, as a task's
 * checkbox does. The row's `data-note-icon` is its line's box (a line tall), the mark 16 px in its
 * middle: the card's mark was put at that box's top, ~4 px too high, and slid down from there.
 *
 * Sampled as each frame is drawn (a ResizeObserver: after the app's animation frame callbacks and
 * layout), at 1×: the first frame the card covers the row's mark (opening) and the last
 * (closing), its mark's middle against the row's mark's middle in that frame.
 */
import { expect, test } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { DESKTOP, openStage, PHONE } from './stage';

/** How far the card's mark may be from the row's where it takes over, px (the old step: ~4) */
const OFF = 1.5;

type Sample = { t: number; dx: number; dy: number } | null;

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
        const w = window as unknown as { marks?: { on: boolean; seen: Sample[] } };
        const marks = (w.marks = { on: true, seen: [] as Sample[] });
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
          const [a, b] = [mid(own), mid(theirs)];
          marks.seen.push({
            t: Number(document.timeline.currentTime),
            dx: b.x - a.x,
            dy: b.y - a.y,
          });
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
      const seen = await page.evaluate(() => {
        const w = window as unknown as { marks: { on: boolean; seen: Sample[] } };
        w.marks.on = false;
        return w.marks.seen;
      });
      const drawn = seen.filter((s): s is NonNullable<Sample> => !!s);
      // Closing a desktop's card, a first and a last frame are all it takes: headless Chromium (no
      // GPU) draws that card ~100 ms a frame as it rides, so its 380 ms close may show only 3
      // (CI runs 7757 and 7787: 3 and 4; the main
      // thread idle, Long Animation Frames show no scripts; on people's desktops cards animate at
      // a p95 frame of ~7 ms, HyperDX `motion` spans).
      const least = !phone && action !== 'open' ? 2 : 5;
      expect(drawn.length, `${id} ${action}: frames with both marks`).toBeGreaterThanOrEqual(least);
      // Opening: the card's first frame; closing: its last.
      const at = action === 'open' ? drawn[0]! : drawn.at(-1)!;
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
