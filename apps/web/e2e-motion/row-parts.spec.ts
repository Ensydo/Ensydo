/**
 * A task's checkbox and its row's details (dates, tags, the icons) as its card rises from its row
 * and goes back down into it (oXynJnwB; part of `pnpm motion:check`). The
 * checkbox changes size seamlessly instead of jumping into its target size, and the task
 * property icons fade in (and out when opening) instead of suddenly appearing.
 *
 * - **checkbox:** on phones the card's is bigger than its row's (20 px, 16). The size drawn where
 *   the task's checkbox shows on each frame (the card's where the card covers its row's, else the
 *   row's) may change by little at a time, never jump to the other's.
 * - **details:** what shows of the row's details on each frame (its copy riding on the card, else
 *   the row's own unless the card covers them) goes from 1 to 0 (opening) or 0 to 1 (closing)
 *   through values between, never in one step.
 *
 * Sampled as each frame is drawn (a ResizeObserver: after the app's animation frame callbacks and
 * layout), at 1×. Escape, Back (phones) and a tap outside; list and board; phone and desktop: the
 * `*-rich-*` scenarios, a long task.
 */
import { expect, test } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { DESKTOP, openStage, PHONE } from './stage';

const CASES = ['phone-rich-open', 'desktop-rich-open', 'phone-rich-board', 'desktop-rich-board'];
/** The most the checkbox's drawn size may change in one frame, px (the old jump: 4) */
const CHECK_STEP = 1.5;
/** The most what shows of the details may change in one frame (the old jump: 1) */
const META_STEP = 0.4;
/**
 * How many frames a sample may stand for: a frame that took longer (a busy runner) may step
 * further, but not so far that the old jumps pass
 */
const FRAMES = (dt: number) => Math.min(2, Math.max(1, dt / (1000 / 60)));
/**
 * The shortest time a whole change takes, ms: a step over a longer frame that changes no faster
 * than that is the fade going on while no frame was drawn (a busy runner, Bz4BVjYq: the details'
 * 136 ms fade lost 0.82 over one 110 ms frame), not a jump. The old jumps went all the way in one
 * frame of at most ~40 ms.
 */
const WHOLE_MS = 80;
/** The checkbox's whole change, px (the card's 20 to the row's 16) */
const CHECK_WHOLE = 4;

type Sample = { t: number; check: number | null; meta: number | null };

test.use({ channel: 'chromium' });

for (const id of CASES) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id)!;
  const phone = scenario.viewport === 'phone';
  test(`checkbox and details ${id}`, async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    const context = await browser.newContext(phone ? PHONE : DESKTOP);
    const page = await context.newPage();
    const stage = await openStage(page, id, {
      setup: true,
      ...(phone ? { init: touchOnlyPhone } : {}),
    });
    const found: string[] = [];
    for (const [i, action] of scenario.sequence.entries()) {
      const gesture = await stage.gesture(action);
      expect(gesture, `${id}: ${action}`).toBeTruthy();
      await page.evaluate((task) => {
        const w = window as unknown as { parts?: { on: boolean; seen: Sample[] } };
        const parts = (w.parts = { on: true, seen: [] as Sample[] });
        const row = () =>
          [...document.querySelectorAll<HTMLElement>('main [data-testid=task]')].find((r) =>
            r.querySelector('[data-testid=task-title]')?.textContent?.trim().startsWith(task),
          );
        /** Whether the card is drawn over `el`'s middle: its box as cut by its clip-path */
        const covered = (el: Element) => {
          const card = document.querySelector<HTMLElement>('[data-float-card]');
          if (!card) return false;
          const c = card.getBoundingClientRect();
          const inset = /inset\(([^)]*?)(?:\s+round[^)]*)?\)/.exec(getComputedStyle(card).clipPath);
          const v = (inset?.[1] ?? '0px').split(/\s+/).map((x) => parseFloat(x) || 0);
          const [top = 0, right = top, bottom = top, left = right] = v;
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          return (
            x > c.left + left && x < c.right - right && y > c.top + top && y < c.bottom - bottom
          );
        };
        const sample = () => {
          const line = row();
          const check = line?.querySelector('[data-slot=checkbox]');
          const meta = line?.querySelector('[data-testid=task-meta]');
          const card = document.querySelector('[data-float-card]');
          const cardCheck = card?.querySelector('[data-slot=checkbox]');
          const copy = card?.querySelector('[data-ride-meta]');
          parts.seen.push({
            t: Number(document.timeline.currentTime),
            check: !check
              ? null
              : covered(check)
                ? (cardCheck?.getBoundingClientRect().width ?? null)
                : check.getBoundingClientRect().width,
            meta: copy
              ? parseFloat(getComputedStyle(copy).opacity)
              : !meta || !meta.getBoundingClientRect().width
                ? null
                : covered(meta)
                  ? 0
                  : 1,
          });
        };
        const tick = document.createElement('div');
        tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
        document.documentElement.append(tick);
        let ro: ResizeObserver | null = null;
        const f = () => {
          ro?.disconnect();
          if (!parts.on) return tick.remove();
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
        const w = window as unknown as { parts: { on: boolean; seen: Sample[] } };
        w.parts.on = false;
        return w.parts.seen;
      });
      const name = `${i + 1}-${action}`;
      const steps = (pick: (s: Sample) => number | null) => {
        const shown = seen.flatMap((s) => {
          const v = pick(s);
          return v === null ? [] : [{ t: s.t, v }];
        });
        return shown.map((s, k) => ({
          ...s,
          dt: k ? s.t - shown[k - 1]!.t : 0,
          d: k ? Math.abs(s.v - shown[k - 1]!.v) : 0,
          step: k ? Math.abs(s.v - shown[k - 1]!.v) / FRAMES(s.t - shown[k - 1]!.t) : 0,
          around: shown.slice(Math.max(0, k - 3), k + 3).map((x) => +x.v.toFixed(2)),
        }));
      };
      const checks = steps((s) => s.check);
      const metas = steps((s) => s.meta);
      expect(checks.length, `${name}: frames with the checkbox`).toBeGreaterThan(8);
      expect(metas.length, `${name}: frames with the details`).toBeGreaterThan(8);
      const opening = action === 'open';
      // (From the row's to the card's and back: the ends must be what each shows.)
      expect(metas[0]!.v, `${name}: the details at the start`).toBe(opening ? 1 : 0);
      expect(metas.at(-1)!.v, `${name}: the details at the end`).toBe(opening ? 0 : 1);
      const fast = (s: { d: number; dt: number }, whole: number) => s.d / whole > s.dt / WHOLE_MS;
      for (const c of checks)
        if (c.step > CHECK_STEP && fast(c, CHECK_WHOLE))
          found.push(
            `${name}: the checkbox's size ${c.step.toFixed(1)} px a frame, ${c.d.toFixed(1)} px in ${Math.round(c.dt)} ms (${c.around})`,
          );
      for (const m of metas)
        if (m.step > META_STEP && fast(m, 1))
          found.push(
            `${name}: the details' opacity ${m.step.toFixed(2)} a frame, ${m.d.toFixed(2)} in ${Math.round(m.dt)} ms (${m.around})`,
          );
    }
    await context.close();
    expect(found, id).toEqual([]);
  });
}
