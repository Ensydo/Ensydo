/**
 * The motion tokens: durations and curves (layout.css has them as --motion-* and --ease-*).
 * Split out of motion.svelte.ts, which re-exports what the app uses.
 */

/**
 * The app's durations, in ms (layout.css has them as --motion-*): fade (colour, opacity, small
 * things leaving), pop (menus, bars over the page; out), move (rows, folds, panels), sheet (bottom
 * sheets, drill-ins; out), morph (a card into its row and back: what the eye follows), panel
 * (the sidebar opening and closing).
 */
export const MOTION = {
  fade: 120,
  pop: 160,
  popOut: 120,
  move: 240,
  sheet: 260,
  sheetOut: 220,
  morph: 380,
  panel: 320,
} as const;

/**
 * The check-off sequence (its own approved design): the accent wash grows out of the checkbox,
 * waits, and the row fades out; then it leaves for Completed. 600 ms in all (2q5Zvvqh, was 900):
 * long enough to undo with a second tap. layout.css [data-checking] has them as the --done-*
 * fallbacks; /dev/done (lib/done-lab.ts) starts from them.
 */
export const DONE_MS = { wash: 250, hold: 150, exit: 200 } as const;

/** CSS twins of the curves (layout.css --ease-*), for Web Animations */
export const EASE = {
  /** Entering and moving: Svelte's cubicOut */
  out: 'cubic-bezier(0.33, 1, 0.68, 1)',
  /** Morphs between two shapes on screen: cubicInOut */
  inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
  /** Sheets and drill-ins */
  sheet: 'cubic-bezier(0.32, 0.72, 0, 1)',
  /** Leaving quickly (the list switched away from): Tailwind's ease-in */
  in: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

/**
 * A time /dev/done set on the page (a `--done-*` or `--flash-*` variable, in ms; lib/done-lab.ts),
 * or the app's own.
 */
export function labMs(name: string, fallback: number) {
  const v = parseFloat(document.documentElement.style.getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Reduced motion: things fade or just change, nothing slides. The system's setting, or animations
 * turned off on this device (Settings → Appearance): `<html data-motion>`, set by app.html and
 * `applyMotion` (appearance.ts).
 */
export const reducedMotion = () => {
  const set = globalThis.document?.documentElement.dataset.motion;
  return set ? set === 'reduced' : matchMedia('(prefers-reduced-motion: reduce)').matches;
};

/** How long a new task's card takes to unfold, in ms (a bit slower: it's the moment the eye follows) */
/** A new task's card unfolding where it's added (its own token: it carries the card's content) */
export const UNFOLD_MS = 360;

/** How long a card in place takes to shrink back into its row, in ms */
export const CLOSE_MS = MOTION.morph;
