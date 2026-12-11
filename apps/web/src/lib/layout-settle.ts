/**
 * Layout some module keeps up to date from measurements of its own (lib/glass.ts: the room under
 * the glass header) is normally brought up to date before the frame paints, after the app's
 * effects. A FLIP measuring in an effect where things went (lib/chrome-motion.svelte.ts) would see
 * them still where they were, and they'd jump a frame later: `settle()` brings it up to date now.
 */
// (Not state: nothing renders from it.)
const settlers = new Set<() => void>();

/** `fn` lays its part out now when asked (`settle`); returns the way to stop */
export function onSettle(fn: () => void): () => void {
  settlers.add(fn);
  return () => void settlers.delete(fn);
}

/** Everything laid out from measurements brought up to date, before measuring where things went */
export function settle(): void {
  for (const fn of settlers) fn();
}
