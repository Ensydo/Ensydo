/**
 * Panes, bars and the floating card coming and going, and the nudge of Back and Forward.
 * Split out of motion.svelte.ts, which re-exports what the app uses.
 */
import { tick } from 'svelte';
import { reducedMotion, MOTION, EASE } from './tokens';
import { CURVES, REST } from './runtime/plan';
import { motionIn, type MotionParams, type Preset } from './runtime/transitions';
import { emptyIn } from './rows.svelte';

/**
 * What comes and goes on the runtime's `motionIn`/`motionOut` (`in:motionIn={barIn()}`), each as
 * the preset of one coming and going: the batch bar, the details panel's content and card.
 */

/** Desktops: the batch bar coming over the page, rising a little. */
const BAR: Preset = {
  away: { ...REST, opacity: 0, ty: 12, sx: 0.97, sy: 0.97 },
  outAway: { ...REST, opacity: 0, ty: 10 },
  inMs: MOTION.pop,
  outMs: MOTION.popOut,
  curve: CURVES.out,
  // (Going on the curve it came on, as it did before the runtime: `cubicOut` both ways.)
  outCurve: CURVES.out,
};
export const barIn = (): MotionParams => ({
  preset: BAR,
  delay: reducedMotion() ? 0 : 60,
});
export const barOut = (): MotionParams => ({ preset: BAR });

/** How long the details panel takes to come, in ms (it goes a little quicker) */
const PANE_MS = MOTION.move;
const PANE_OUT_MS = 200;

/** The side panel's content coming in: slides in a little from the right, with a fade. */
const PANE: Preset = {
  away: { ...REST, opacity: 0, tx: 24 },
  inMs: PANE_MS,
  outMs: PANE_OUT_MS,
  curve: CURVES.out,
  // (Going on the curve it came on, as it did before the runtime: `cubicOut` both ways.)
  outCurve: CURVES.out,
};
export const paneIn = (): MotionParams => ({ preset: PANE });

/** The details card coming and going at the pane's right: slides in from there, fading in. */
const CARD: Preset = {
  away: { ...REST, opacity: 0, tx: 48 },
  inMs: PANE_MS,
  outMs: PANE_OUT_MS,
  curve: CURVES.out,
  // (Going on the curve it came on, as it did before the runtime: `cubicOut` both ways.)
  outCurve: CURVES.out,
};
export const cardIn = (): MotionParams => ({ preset: CARD });
export const cardOut = (): MotionParams => ({ preset: CARD });

/**
 * An empty list's hint coming in: after the last row has slid away (a fade and a small rise),
 * not under it. Opening an empty list shows it at once (`emptyIn` says so: it has no duration).
 */
const EMPTY: Preset = {
  away: { ...REST, opacity: 0, ty: 8 },
  inMs: MOTION.move,
  outMs: MOTION.fade,
  curve: CURVES.out,
  // (Going on the curve it came on, as it did before the runtime: `cubicOut` both ways.)
  outCurve: CURVES.out,
};
export function emptyHint(node: Element) {
  if (!emptyIn(node).duration) return { duration: 0 };
  return motionIn(node, { preset: EMPTY, delay: reducedMotion() ? 0 : MOTION.move });
}

/** How far the pages move as Back and Forward go from one to the other, in px */
const NUDGE_PX = 28;
/** The browser shows Back/Forward its own way (a swipe from the screen's edge on phones) */
let browserAnimatesBack = false;
if (typeof window !== 'undefined')
  addEventListener(
    'popstate',
    (e) => (browserAnimatesBack = 'hasUAVisualTransition' in e && !!e.hasUAVisualTransition),
    true,
  );

/**
 * Back and Forward between views: the page drifts 28 px the way the history went (right for
 * Back) and fades, the other comes in from the other side (layout.css `list-page`). A View
 * Transition: the old page is a picture of it, so nothing in it has to stay around. Returns what
 * to wait for before the view changes (SvelteKit's onNavigate), or nothing to change it at once:
 * without View Transitions, or when the browser animated Back itself.
 */
export function historyNudge(
  back: boolean,
  done: () => Promise<unknown>,
): Promise<void> | undefined {
  if (!document.startViewTransition || browserAnimatesBack) return;
  return new Promise<void>((resolve) => {
    const t = document.startViewTransition(async () => {
      resolve();
      await done();
      await tick();
    });
    const animations: Animation[] = [];
    // Skipped (another one started, or two list pages while the layout changes): no harm done.
    // Done: the pictures are gone, and so are their animations.
    t.finished.catch(() => {}).finally(() => animations.forEach((a) => a.cancel()));
    t.ready
      .then(() => {
        const root = document.documentElement;
        const play = (
          keyframes: Keyframe[] | PropertyIndexedKeyframes,
          opts: KeyframeAnimationOptions,
          // motion-exception: the view transition's pictures are pseudo-elements, which play() can't own
        ) => animations.push(root.animate(keyframes, opts));
        const old = '::view-transition-old(list-page)';
        const now = '::view-transition-new(list-page)';
        if (reducedMotion()) {
          play(
            { opacity: [1, 0] },
            { pseudoElement: old, duration: MOTION.fade, fill: 'forwards' },
          );
          play({ opacity: [0, 1] }, { pseudoElement: now, duration: MOTION.fade, fill: 'both' });
          return;
        }
        const x = back ? NUDGE_PX : -NUDGE_PX;
        play(
          { transform: ['none', `translateX(${x}px)`], opacity: [1, 0] },
          {
            pseudoElement: old,
            duration: MOTION.sheet * 0.7,
            easing: EASE.sheet,
            fill: 'forwards',
          },
        );
        play(
          { transform: [`translateX(${-x}px)`, 'none'], opacity: [0, 1] },
          {
            pseudoElement: now,
            duration: MOTION.sheet,
            delay: 40,
            easing: EASE.sheet,
            fill: 'both',
          },
        );
      })
      .catch(() => {});
  });
}
