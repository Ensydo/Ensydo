/**
 * What a card holds below its title (its description, its bottom row) as it closes into its row
 * (qK4fVKDW; part of `pnpm motion:check`). When closing a task that has task property icons in a
 * standalone new line, a bit of description content must not stay visible and then suddenly
 * disappear. It must fade out, not be cut by the card's shrinking clip and
 * vanish the frame the card goes.
 *
 * On each frame where the card's clip leaves any of them, the drawn opacity (theirs and their
 * ancestors') of the description's first line and of the card's buttons below its title; 0 once
 * the card is gone. That may change by little at a time, never jump to 0. (Cut away by the clip
 * as it shrinks, they're wiped, not popped: such frames don't count.)
 *
 * Sampled as each frame is drawn (a ResizeObserver: after the app's animation frame callbacks and
 * layout), at 1×. Escape, Back (phones) and a tap outside; list and board; phone and desktop: the
 * `*-rich-*` scenarios, a long task (`*-rich-below`: its row's details on a line of their own).
 */
import { expect, test } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { DESKTOP, openStage, PHONE } from './stage';

const CASES = [
  'phone-rich-open',
  'desktop-rich-open',
  'phone-rich-board',
  'desktop-rich-board',
  'phone-rich-below',
  'desktop-rich-below',
];
/** The most what shows may change in one frame (the old jump: 1) */
const STEP = 0.4;
/**
 * How many frames a sample stands for: a busy runner's long frame steps as far as the frames it
 * missed. (Capped at 2, a 100 ms stall in the fade read as a jump: 1 → 0.1, release 0.614.2,
 * HNzjYm2z. The old bug still shows: the text at 1 the frame before the card went.)
 */
const FRAMES = (dt: number) => Math.max(1, dt / (1000 / 60));

type Sample = { t: number; text: number | null; controls: number | null };

test.use({ channel: 'chromium' });

for (const id of CASES) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id)!;
  const phone = scenario.viewport === 'phone';
  test(`card content fades as it closes ${id}`, async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    const context = await browser.newContext(phone ? PHONE : DESKTOP);
    const page = await context.newPage();
    const stage = await openStage(page, id, {
      setup: true,
      ...(phone ? { init: touchOnlyPhone } : {}),
    });
    if (id.endsWith('-below'))
      expect(
        await page.evaluate(
          (task) =>
            [...document.querySelectorAll('main [data-testid=task]')]
              .find((r) =>
                r.querySelector('[data-testid=task-title]')?.textContent?.trim().startsWith(task),
              )
              ?.querySelector('[data-details-below]') !== null,
          scenario.task,
        ),
        `${id}: the row's details on a line of their own`,
      ).toBe(true);
    const found: string[] = [];
    for (const [i, action] of scenario.sequence.entries()) {
      const gesture = await stage.gesture(action);
      expect(gesture, `${id}: ${action}`).toBeTruthy();
      const closing = action !== 'open';
      if (closing)
        await page.evaluate(() => {
          const w = window as unknown as { fade?: { on: boolean; seen: Sample[] } };
          const fade = (w.fade = { on: true, seen: [] as Sample[] });
          let had = false;
          let gone = false;
          const sample = () => {
            if (gone) return;
            // (The closing card, not a warm one kept ready, unseen.)
            const card = [...document.querySelectorAll<HTMLElement>('[data-float-card]')].find(
              (c) => !c.querySelector('[data-testid="warm-detail"]'),
            );
            const text = card?.querySelector('.markdown-editor > .tiptap > :first-child');
            const t = Number(document.timeline.currentTime);
            if (!card || !text) {
              // (Gone: nothing shows.)
              if (had) fade.seen.push({ t, text: 0, controls: 0 });
              gone = had;
              return;
            }
            had = true;
            const c = card.getBoundingClientRect();
            const inset = /inset\(([^)]*?)(?:\s+round[^)]*)?\)/.exec(
              getComputedStyle(card).clipPath,
            );
            const v = (inset?.[1] ?? '0px').split(/\s+/).map((x) => parseFloat(x) || 0);
            const [top = 0, right = top, bottom = top, left = right] = v;
            const clip = {
              l: c.left + left,
              r: c.right - right,
              t: c.top + top,
              b: c.bottom - bottom,
            };
            const opacity = (el: Element | null) => {
              let o = 1;
              for (; el; el = el.parentElement) o *= parseFloat(getComputedStyle(el).opacity);
              return o;
            };
            /** `el`'s drawn opacity, null when the clip cuts all of it away */
            const shown = (el: Element) => {
              const r = el.getBoundingClientRect();
              const w = Math.min(r.right, clip.r) - Math.max(r.left, clip.l);
              const h = Math.min(r.bottom, clip.b) - Math.max(r.top, clip.t);
              return w > 0.5 && h > 0.5 ? opacity(el) : null;
            };
            const field = card.querySelector('[data-detail-title]');
            const below = [...card.querySelectorAll('button')].filter(
              (b) =>
                field &&
                !b.closest('[data-ride-meta]') &&
                !b.contains(field) &&
                b.getBoundingClientRect().width > 0 &&
                b.getBoundingClientRect().top > field.getBoundingClientRect().bottom,
            );
            const controls = below.map(shown).filter((o) => o !== null);
            fade.seen.push({
              t,
              text: shown(text),
              controls: controls.length ? Math.max(...controls) : null,
            });
          };
          const tick = document.createElement('div');
          tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
          document.documentElement.append(tick);
          let ro: ResizeObserver | null = null;
          const f = () => {
            ro?.disconnect();
            if (!fade.on) return tick.remove();
            ro = new ResizeObserver(sample);
            ro.observe(tick);
            requestAnimationFrame(f);
          };
          requestAnimationFrame(f);
        });
      await perform(page, gesture!, stage.phone);
      await page.waitForTimeout(900);
      await stage.settled();
      if (!closing) continue;
      const seen = await page.evaluate(() => {
        const w = window as unknown as { fade: { on: boolean; seen: Sample[] } };
        w.fade.on = false;
        return w.fade.seen;
      });
      const name = `${i + 1}-${action}`;
      for (const what of ['text', 'controls'] as const) {
        expect(seen[0]?.[what], `${name}: the ${what} shows at the start`).toBeGreaterThan(0.9);
        // (From one frame to the next while it shows; a frame the clip cut it all away breaks it.)
        for (const [k, s] of seen.entries()) {
          const a = seen[k - 1]?.[what];
          const b = s[what];
          if (a === null || a === undefined || b === null) continue;
          const step = Math.abs(b - a) / FRAMES(s.t - seen[k - 1]!.t);
          if (step > STEP)
            found.push(
              `${name}: the ${what} ${step.toFixed(2)} a frame, ${Math.round(s.t - seen[k - 1]!.t)} ms (${seen
                .slice(Math.max(0, k - 3), k + 3)
                .map((x) => (x[what] === null ? '-' : +x[what].toFixed(2)))})`,
            );
        }
      }
    }
    await context.close();
    expect(found, id).toEqual([]);
  });
}
