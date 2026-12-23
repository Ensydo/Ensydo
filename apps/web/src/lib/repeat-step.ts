import { advance, type RepeatRule } from '@ensydo/kernel';

/**
 * Core's `advance`, or null where the date can't be read (its RangeError "Invalid time value"):
 * such a task has no next occurrence. Any other error is thrown on.
 */
export function advanceOrNull(date: string, rule: RepeatRule, today: string) {
  try {
    return advance(date, rule, today);
  } catch (e) {
    if (e instanceof RangeError && e.message === 'Invalid time value') return null;
    throw e;
  }
}
