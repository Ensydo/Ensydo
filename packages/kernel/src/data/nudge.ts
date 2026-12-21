import type { NudgeSetting } from '../types/nudge';

/** Someone who never picked: every day at 9:00 */
export const DEFAULT_NUDGE: Readonly<NudgeSetting> = Object.freeze({
  days: 'daily',
  time: '09:00',
});

/**
 * The item ID the nudge's reminders carry (in the schedule, its tokens and the tab's and the
 * push's claims): no record has it, record IDs are UUIDs.
 */
export const NUDGE_ITEM = 'overdue-nudge';

/** A Do routine is behind after this many of its due days missed in a row */
export const MISSED_IN_A_ROW = 3;
