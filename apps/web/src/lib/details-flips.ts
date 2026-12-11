/**
 * The last times a row's details moved between beside its title and a line of their own after
 * they had been placed once (lib/details-place.ts), for the `layout shift` span
 * (telemetry-otel.ts): on Android starts one row's details went up beside the title right at
 * `painted`, and the 22 px every row below moved couldn't be reproduced (SPtWxS4Y). What made it
 * measure again, and the numbers it decided on, say why.
 *
 * Only numbers and our own test IDs: no text of a task (telemetry rules, 5QemksMo).
 */
export interface DetailsFlip {
  /** performance.now() */
  at: number;
  /** Where they went */
  to: 'below' | 'beside';
  /** What had it measured again: `attach`, `resize`, `content <testid>`, `fonts`, `group`; none: its section's rule alone */
  why: string;
  /** The section's rule put them there (its share of misfits), not the row's own fit */
  section?: { misfits: number; of: number };
  /** Its own fit as measured: the details' width, the room beside the title, what they needed */
  w?: number;
  free?: number;
  need?: number;
  /** The title's lines, the paragraph's width */
  lines?: number;
  width?: number;
  /** The details' parts (test IDs) */
  parts?: string;
}

const MAX = 20;
/** The last flips, oldest first (telemetry-shift.ts `flipsNear` sends them, from the lazy chunk) */
export const flips: DetailsFlip[] = [];

export function recordFlip(flip: DetailsFlip) {
  flips.push(flip);
  if (flips.length > MAX) flips.shift();
}

/** For the tests */
export function clearFlips() {
  flips.length = 0;
}
