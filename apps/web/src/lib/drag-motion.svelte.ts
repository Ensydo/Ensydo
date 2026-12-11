import type { DropAnimationFunction } from '@dnd-kit/dom';
import { slowed } from './animation-speed.js';
import { labelMotion } from './motion-label.js';
import { EASE, MOTION, reducedMotion } from './motion.svelte.js';
import { REST, curveOf, type Frame } from './motion/runtime/plan.js';
import { play } from './motion/runtime/play.js';

/** The lift: its copy grows a little as the pointer takes it, and stays so (`.drag-lift`) */
const LIFTED: Frame = { ...REST, sx: 1.03, sy: 1.03 };

/**
 * A dragged copy lifts, once, and then stays lifted (`[data-lifted]`, layout.css, as the runtime
 * leaves it): a CSS animation started again whenever dnd-kit hid and showed its overlay (the row
 * dragged into another section or category), and as it landed. A task's copy (DragPreview) and a
 * habit's (HabitsPage).
 */
export function liftCopy(el: HTMLElement) {
  if (reducedMotion() || el.hasAttribute('data-lifted')) return;
  el.dataset.lifted = '';
  play(
    el,
    {
      key: 'drag-lift',
      kind: 'pose',
      from: REST,
      to: LIFTED,
      duration: MOTION.pop,
      delay: 0,
      curve: curveOf(EASE.out),
    },
    { name: 'drag-lift' },
  );
}

/** A transform as a frame (a translate and a scale: what the lift and the landing write) */
function frameOf(transform: string): Frame {
  if (!transform || transform === 'none') return REST;
  const m = new DOMMatrixReadOnly(transform);
  return { ...REST, tx: m.e, ty: m.f, sx: m.a, sy: m.d };
}

/**
 * How a dragged task lands: the copy glides into the row's place and settles to its size, while
 * the row stays faded under it; once it's there, row and copy are the same and the copy goes
 * (docs/motion.md, "One element hands over to another at identical geometry"). The rows making
 * room move with the motion tokens, and a row about to become a subtask moves in by a transform.
 */

/**
 * The task whose copy has landed, until the next drag. dnd-kit can leave its row `isDropping`
 * for good: dropped into another section, the row is a new one, and dnd-kit ends the drop of the
 * one it started with. So the row stops being the faded placeholder once its copy is there.
 */
export const drop = $state<{ landed: string | null }>({ landed: null });

/** The overlay a landing hid: dnd-kit shows the next drag's copy in it again */
let hidden: HTMLElement | null = null;

/** A new drag: the copy under the pointer shows (the last landing hid its overlay). */
export function dragStarted() {
  drop.landed = null;
  hidden?.style.removeProperty('visibility');
  hidden = null;
}

/** Where `el` will be once the animations running on it are done (dnd-kit's rows making room) */
function finalRect(el: Element) {
  // Seeked to their end and back, not `finish()`ed: that resolves their `finished` at once, and the
  // motion runtime took a habit's glide for over halfway through (its end check, habit-drag). A
  // seek only notifies in a microtask, by which time they're running again.
  const running = el.getAnimations().map((a) => [a, a.currentTime] as const);
  for (const [a] of running) {
    const end = Number(a.effect?.getComputedTiming().endTime);
    if (Number.isFinite(end)) a.currentTime = end;
  }
  const r = el.getBoundingClientRect();
  for (const [a, t] of running) a.currentTime = t;
  return r;
}

/**
 * Let go on Quick edit (set by Drag as the drag ends): where the copy was seen, shrunk above the
 * pointer. Quick edit closing grows it back at once, so the landing starts from there.
 */
export const quickLanding: { seen: DOMRect | null } = { seen: null };

/**
 * The drop, `landing`: the copy (what's in the DragOverlay) glides from the pointer to the row's
 * place and shrinks back from its lift (`.drag-lift`) as its shadow fades; then the row shows as it
 * is and the copy is hidden in the same frame. dnd-kit removes the copy once this resolves. (The
 * overlay itself is placed by dnd-kit's `!important` styles: what's in it moves.)
 */
export const landOnRow: DropAnimationFunction = async ({ element, feedbackElement, source }) => {
  const row = element as HTMLElement;
  const copy = feedbackElement as HTMLElement;
  const lifted = copy.querySelector<HTMLElement>('.drag-lift');
  const landed = () => (drop.landed = typeof source.id === 'string' ? source.id : null);
  const { seen } = quickLanding;
  quickLanding.seen = null;
  // Only a task or a habit: a section or a stack of them has no row of its size to land on.
  if (!lifted || !lifted.querySelector('[data-testid=task], [data-testid=habit]'))
    return void landed();
  const duration = reducedMotion() ? 0 : MOTION.move;
  // The overlay has the row's size; the lift scales what's in it.
  const from = copy.getBoundingClientRect();
  // Let go on Quick edit, the copy was shrunk above the pointer: it grows back on the way, from
  // where and how big it was seen.
  const shrunk = seen && lifted.parentElement !== copy ? lifted.parentElement : null;
  if (shrunk) {
    // (DragPreview's wrapper, growing back by its transition as Quick edit closed: done at once,
    // the landing below does it.)
    shrunk.style.transitionProperty = 'opacity';
    shrunk.style.scale = '1';
    shrunk.style.translate = 'none';
  }
  let start = frameOf(getComputedStyle(lifted).transform);
  if (seen && shrunk) {
    // (Its own box, without the lift's transform.)
    const was = lifted.style.transform;
    lifted.style.transform = 'none';
    const box = lifted.getBoundingClientRect();
    lifted.style.transform = was;
    const dx = seen.left + seen.width / 2 - (box.left + box.width / 2);
    const dy = seen.top + seen.height / 2 - (box.top + box.height / 2);
    const s = seen.width / box.width;
    start = { ...REST, tx: dx, ty: dy, sx: s, sy: s };
  }
  labelMotion(lifted, 'drag-land');
  // Dropped: only a picture of the row now, the row is in its place (a click meanwhile goes to it).
  copy.inert = true;
  copy.dataset.landing = '';
  const to = finalRect(row);
  const curve = curveOf(EASE.out);
  // Its copy rests there, the row's place, until it's hidden (`pose`): taking over from the lift.
  const glide = play(
    lifted,
    {
      key: 'drag-land',
      kind: 'pose',
      from: start,
      to: { ...REST, tx: to.left - from.left, ty: to.top - from.top },
      duration,
      delay: 0,
      curve,
    },
    { name: 'drag-land' },
  );
  // motion-exception: the lift's shadow is the copy's ::after, which play() can't own.
  const shadow = lifted.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration,
    easing: EASE.out,
    fill: 'forwards',
    pseudoElement: '::after',
  });
  await Promise.all([glide.finished, shadow.finished.catch(() => {})]);
  // Same place, same size: the row takes over in this frame.
  row.style.transition = 'none';
  row.style.opacity = '1';
  copy.style.visibility = 'hidden';
  hidden = copy;
  landed();
  // (The overlay is dnd-kit's for the next drag too.)
  copy.inert = false;
  delete copy.dataset.landing;
  for (const p of ['transition-property', 'scale', 'translate']) shrunk?.style.removeProperty(p);
  setTimeout(() => {
    row.style.removeProperty('opacity');
    row.style.removeProperty('transition');
  }, slowed(MOTION.move));
};

/** dnd-kit's sortables (rows making room): they move as everything else moves */
export const sortableTransition = () => ({ duration: MOTION.move, easing: EASE.out });
