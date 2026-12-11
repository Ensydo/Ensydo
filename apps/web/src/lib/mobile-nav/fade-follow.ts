import { bezier } from '#lib/composite.js';
import { MOTION } from '#lib/motion/tokens.js';
import { REST, type Curve } from '#lib/motion/runtime/plan.js';
import { ownerOf, play } from '#lib/motion/runtime/play.js';

/** Tailwind's default easing, what `transition-opacity` used */
const STANDARD = bezier(0.4, 0, 0.2, 1);

const KEY = 'fade-follow';

/**
 * An element whose classes set its opacity (`opacity-0` while something else has the stage) fades
 * between the values as they change, through the runtime: what `transition-opacity` did, but one
 * owner and the end written under the animation. `use:fadeFollow={state}`: `state` is whatever
 * the classes depend on, only there so the action is told when they changed. The opacity it fades
 * to is read from the element after the change (what the classes now say), so it never repeats
 * their conditions.
 */
export function fadeFollow(
  node: HTMLElement,
  _state: unknown,
  opts: { ms?: number; curve?: Curve } = {},
) {
  const { ms = MOTION.fade, curve = STANDARD } = opts;
  /** What the classes said last (what it rests at, not what it's drawn at mid-fade) */
  let was = Number(getComputedStyle(node).opacity);
  return {
    update(_next: unknown) {
      // After the DOM has the change: Svelte tells an action before it updates the element's
      // classes (the bar read its old opacity, then faded out from full again as a drag ended:
      // phone-drag's pop).
      queueMicrotask(follow);
    },
  };
  function follow() {
    // Its own CSS opacity transition (`[data-fabs]`, for typing) held off meanwhile: running, it
    // gave the computed opacity read below its start, not where the classes now have it, and it
    // played under this fade (cascade: a transition wins over an animation): the bar came back
    // at full opacity after a drag and faded out again (phone-drag, phone-board-drag).
    const transition = node.style.transition;
    node.style.transition = 'none';
    try {
      fade();
    } finally {
      // (Laid out with none first, so putting it back starts no transition.)
      void getComputedStyle(node).opacity;
      node.style.transition = transition;
    }
  }
  function fade() {
    const owner = ownerOf(node);
    // (Another motion has the element: its own fade-in or out. The change shows at once.)
    if (owner && owner.track.key !== KEY) return;
    const from = owner ? owner.playing.drawn().opacity : was;
    owner?.playing.cancel();
    node.style.opacity = '';
    const to = Number(getComputedStyle(node).opacity);
    was = to;
    if (to === from) return;
    play(
      node,
      {
        key: KEY,
        kind: 'pose',
        from: { ...REST, opacity: from },
        to: { ...REST, opacity: to },
        duration: ms,
        delay: 0,
        curve,
      },
      { name: KEY },
    );
  }
}
