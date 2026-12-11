/**
 * How search by meaning picks and shows related tasks: the values the user picked on the tuning
 * lab (ult3oach, 2026-12-06). Granite r2 bunches its scores (any query 0.70–0.84 against any
 * task), so the floor only drops the clearly off; the row caps keep the rest few.
 */
export const MEANING_RULES = {
  /** A related task scores at least this */
  floor: 0.73,
  /** …and this far above the median of all tasks' scores */
  lift: 0,
  /** …and within this of the best */
  spread: 0.3,
  /** A task's rows after its title count this much less (a title that matches wins) */
  drop: 0.01,
  /** Related rows after the words' rows, at most */
  withWords: 3,
  /** Related rows when the words find nothing, at most */
  alone: 5,
  /** Wait after the last letter before asking the model (ms) */
  pause: 100,
  /** Keep the list as it was until the related tasks are in, this long at most (ms) */
  hold: 400,
} as const;
