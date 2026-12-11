/**
 * The new task's outline is two landing spots side by side (t7gbqbHx): New task
 * takes this share of its width on the left, New note the rest on the right.
 */
export const TASK_SHARE = 0.68;
/** The space between the two spots, in px */
export const SPOT_GAP = 6;
/** Whether the finger at `x` is over the outline's New note spot (`line`: the outline) */
export function noteAt(x: number, line: { left: number; width: number }) {
  return x > line.left + line.width * TASK_SHARE;
}
