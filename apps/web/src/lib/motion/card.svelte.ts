/**
 * A row's own transitions (`taskMotion`): where the row motions start. Split out of motion.svelte.ts, which re-exports what the app uses.
 */
import type { TransitionConfig } from 'svelte/transition';
import { MOTION, reducedMotion } from './tokens';
import {
  unlift,
  viewLeft,
  dragging,
  rowMayCome,
  regrouped,
  foldsNow,
  movedHere,
  dataChangedAt,
  coverOut,
  hideAway,
  goingSoon,
} from './rows.svelte';
import { drawn } from './measure.svelte';

/**
 * A row shown anew while dragging (the dragged one, moved into another section): at once,
 * drawn in full from the first frame, not at content-visibility's
 * placeholder height for one (the rows below jumped by the difference).
 */
function draggedIn(node: Element, options?: { direction?: 'in' | 'out' | 'both' }) {
  if (options?.direction !== 'out') drawn(node)({ duration: MOTION.move });
  return { duration: 0 };
}

/**
 * A task row's transition (global, so it runs when the row's list changes). Used as `in` and
 * `out`, not `transition`: a row removed while still coming in would otherwise play its
 * animation backwards instead of going at once.
 */
export function taskMotion(
  node: Element,
  id: string,
  options?: { direction?: 'in' | 'out' | 'both' },
) {
  // Back while it went: in the layout again (`unlift`).
  if (options?.direction !== 'out') unlift(node);
  // No id: a row that doesn't move (TaskRow's `still`). Its view left: gone at once.
  if (viewLeft(node, options) || !id || reducedMotion()) return { duration: 0 };
  // The layout changes at once and lib/flip.ts moves the rows around (and
  // uncovers one that came); one that goes is lifted out where it was and covered.
  if (dragging()) return draggedIn(node, options);
  // (Coming, to be uncovered: drawn in full, not at a placeholder's height, for FLIP to measure
  // it. Not a whole list that came: drawn while it shows, the browser skipped what's in it for a
  // frame when it went back to `auto`, a layout shift and a blank frame.)
  if (options?.direction !== 'out') {
    if (!rowMayCome(id)) return { duration: 0 };
    drawn(node)({ duration: MOTION.move });
    // Drawn, so near (lib/near.ts, which only hears of it for `auto`): rows stepping back
    // meanwhile (a card opening right after the list came) fade, they don't jump.
    (node as HTMLElement).dataset.near = '';
    return { duration: 0 };
  }
  // Going: decided once every row going in this update has been marked (deferred, Svelte calls it
  // in a microtask, all of them together). Svelte makes each one inert just before asking its
  // transition, so a row read right away restyled the page once per row: ~10 ms each at 4× CPU,
  // most of a board's Reset that folded its Completed column (~500 ms for 40 cards). (Decided
  // sooner if something measures the rows lifted out first: a block folding, `goingSoon`.)
  return goingSoon(node as HTMLElement, () => going(node as HTMLElement, id));
}

/** A row going (`taskMotion`): covered where it is, or out of the layout at once out of sight */
function going(node: HTMLElement, id: string): TransitionConfig {
  // (Its new row glides over from here.)
  if (regrouped(id)) return { duration: 0 };
  const folds = foldsNow();
  if (!folds && !movedHere(id) && performance.now() - dataChangedAt > 200) return { duration: 0 };
  const r = node.getBoundingClientRect();
  // Out of sight: out of the layout at once, not left in it while the rows in sight go.
  if (!r.height || r.bottom < 0 || r.top > innerHeight) {
    hideAway(node);
    return { duration: 0 };
  }
  return coverOut(node, folds ? 'row-group-cover' : 'row-cover');
}

/**
 * A line that goes with a task's rows (the subtasks in other sections under them, "1 in Review"):
 * goes as they do (`taskMotion`, by its task's id), covered in sight and out of the layout at once
 * out of sight. Left in the layout, it slid up over the rows folding away and popped out at the
 * end (2l08o3rK). Coming, it's there at once, as before.
 */
export function rowLineMotion(
  node: Element,
  id: string,
  options?: { direction?: 'in' | 'out' | 'both' },
) {
  if (options?.direction === 'out') return taskMotion(node, id, options);
  unlift(node);
  // (Shown, so in a view again: marked as left when the list first loaded, it went at once.)
  viewLeft(node, options);
  return { duration: 0 };
}
