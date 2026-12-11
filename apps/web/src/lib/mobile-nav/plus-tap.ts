/**
 * The phone bar's + (`fab-add`) tapped to add: remembered for the new task's card that opens next,
 * which grows out of it (lib/motion/plus-grow.ts plays that). Kept apart from the motion so the
 * bar, which every start loads, carries only this record.
 */

export type Box = { left: number; top: number; width: number; height: number };

/** The + tapped: its element, its box at rest (without its pressed scale) and its corner radius */
export interface PlusTap {
  el: HTMLElement;
  box: Box;
  r: number;
  at: number;
  /**
   * Its box as drawn when tapped (pressed), until the task it was tapped in ends: a card opening
   * in that task grows out of it there, whatever + starts to do meanwhile (it springs back
   * unseen, or not at all: add-drag.svelte.ts)
   */
  drawn: Box | null;
}

let tapped: PlusTap | null = null;

/** How long a tap waits for its card: older, the card opened some other way */
const STALE_MS = 1500;

/**
 * The + was tapped to add. Its box at rest: its middle as drawn, its own size (a pressed scale
 * taken out).
 */
export function plusTapped(el: HTMLElement | null | undefined) {
  tapped = null;
  if (!el || !el.getClientRects().length) return;
  const r = el.getBoundingClientRect();
  const w = el.offsetWidth || r.width;
  const h = el.offsetHeight || r.height;
  const box = {
    left: r.left + r.width / 2 - w / 2,
    top: r.top + r.height / 2 - h / 2,
    width: w,
    height: h,
  };
  const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
  const t: PlusTap = {
    el,
    box,
    r: radius,
    at: performance.now(),
    drawn: { left: r.left, top: r.top, width: r.width, height: r.height },
  };
  tapped = t;
  // (Two microtasks on: after the app's own update for the tap, whichever was queued first, so
  // a card opening in it still sees it)
  queueMicrotask(() => queueMicrotask(() => (t.drawn = null)));
}

/** The tap the card opening now grows from, taken once (null when stale or the + is gone) */
export function takePlusTap(): PlusTap | null {
  const t = tapped;
  tapped = null;
  if (!t || !t.el.isConnected || performance.now() - t.at > STALE_MS) return null;
  return t;
}
