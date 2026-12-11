/**
 * A clip and a fade on one element as a Svelte transition, played by the motion runtime (`play`):
 * a clip and a fade are animations of their own there, because Chromium plays a clip-path
 * animation on the compositor only when nothing else is in the same animation (a clip with a fade
 * in one went to the main thread, where it stood still on a busy frame while everything else moved
 * on: https://app.ensydo.com/t/fc3RfHbj, 0s9XKDiv). Svelte only keeps the element for as long.
 */
import { slowed } from '#lib/animation-speed.js';
import { CURVES, REST, type Frame, type Track } from '#lib/motion/runtime/plan.js';
import { ownerOf, play } from '#lib/motion/runtime/play.js';
import type { TransitionConfig } from 'svelte/transition';

/**
 * Uncovers (or, going, covers) `node` by a clip from its edge `from` ('right': its left edge
 * closes in on the right one; 'top': its bottom edge on the top one) as its opacity goes from
 * `faint` to 1. The clip is in px of the node's size now. Taken over mid-way, it goes on from where
 * it is drawn.
 */
export function clipFade(
  node: Element,
  {
    out,
    from,
    duration,
    faint,
  }: { out: boolean; from: 'right' | 'top'; duration: number; faint: number },
): TransitionConfig {
  const el = node as HTMLElement;
  const away: Frame = {
    ...REST,
    opacity: faint,
    clip: {
      top: 0,
      right: 0,
      bottom: from === 'top' ? el.offsetHeight : 0,
      left: from === 'right' ? el.offsetWidth : 0,
      r: 0,
    },
  };
  const track: Track = {
    key: 'clip-fade',
    kind: out ? 'leave' : 'enter',
    from: out ? REST : away,
    to: out ? away : REST,
    duration,
    delay: 0,
    // (Both ways on the curve it comes in on: it was `cubicOut` for each, as Svelte played it.)
    curve: CURVES.out,
  };
  const now = ownerOf(el)?.playing.drawn();
  if (now) track.from = now;
  play(el, track);
  return { duration: slowed(duration) };
}
