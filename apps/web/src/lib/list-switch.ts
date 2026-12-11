/**
 * Switching to another list ("Soft fade", https://app.ensydo.com/t/8izG2YQm;
 * https://app.ensydo.com/t/NULw8igN): the old list goes at once and
 * the new one, there from the first frame, just fades in, its header (title, tools) with it, over
 * SWITCH_MS, on every platform and with reduced motion alike. Nothing slides.
 *
 * The new list is the real one from the first frame (taps and scrolling work at once); only Web
 * Animations on it, no View Transition. There's no fading copy of the old list any more: copying it
 * made the switch's task ~150 ms longer at a phone's speed (the user picked plain,
 * https://app.ensydo.com/t/Vdj17aCJ).
 */
import { CURVES, REST } from '#lib/motion/runtime/plan.js';
import { play, type Playing } from '#lib/motion/runtime/play.js';

/** How long the new list takes to fade in (300 ms; was MOTION.fade, 120) */
export const SWITCH_MS = 300;

/** What's running now, so a quick next switch starts from the new list standing */
let running: Playing[] | null = null;

/**
 * Fixed and absolute things in the column (the undo dock, the batch bar) don't switch with it. The
 * header does, though it's laid over the view (absolute, routes/glass.css): the list's title and
 * tools are the new list's.
 */
const floats = (el: Element) =>
  !el.hasAttribute('data-page-top') &&
  ['fixed', 'absolute'].includes(getComputedStyle(el).position);

/**
 * The column's parts that switch: its children, and inside its `main` the view's own parts (a
 * transform on `main` would carry its fixed bars along, as in PageHeader's `besideField`).
 */
function parts(column: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const c of column.children) {
    if (!(c instanceof HTMLElement)) continue;
    if (c.tagName === 'MAIN')
      out.push(
        ...[...c.children].filter((x): x is HTMLElement => x instanceof HTMLElement && !floats(x)),
      );
    else if (!floats(c)) out.push(c);
  }
  return out;
}

/** Ends what's running at once: the new list stands where it ends. */
function settle() {
  if (!running) return;
  for (const a of running) a.cancel();
  running = null;
}

/**
 * Called before the list changes (the column still shows the old one); returns what to call once
 * the new one is in the DOM, which brings it in. Nothing to play when the column isn't on the
 * screen.
 */
export function listSwitching(column: HTMLElement): (() => void) | undefined {
  const rect = column.getBoundingClientRect();
  settle();
  if (!column.isConnected || rect.width === 0 || rect.height === 0) return;
  return () => bringIn(column);
}

/** Brings the new list in: its parts fade in */
function bringIn(column: HTMLElement) {
  const plays = parts(column).map((p) =>
    play(p, {
      key: 'list-switch',
      kind: 'enter',
      from: { ...REST, opacity: 0 },
      to: REST,
      duration: SWITCH_MS,
      delay: 0,
      curve: CURVES.out,
    }),
  );
  running = plays;
  void Promise.all(plays.map((p) => p.finished)).then(() => {
    if (running === plays) running = null;
  });
}
