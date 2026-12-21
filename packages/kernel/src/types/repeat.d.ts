import type { Due, Repeat, RepeatEnd, RepeatRule } from './schema';
/** The last day of `date`'s month. */
export declare function monthEnd(date: string): string;
/**
 * The rule with "on the month's last day" switched on or off. On, it keeps `day: 31` too, so
 * older clients (which strip `last`) still step from one month end to the next.
 */
export declare function withLast<R extends Repeat>(repeat: R, on: boolean): R;
/**
 * The rule with its day of month spelled out for stepping on from `date`, so a series of
 * occurrences keeps to it: monthly from Jan 31 goes Feb 28, Mar 31, Apr 30, not Mar 28. "From
 * done" rules count a month from the completion day, so they have none.
 */
export declare function anchored<R extends Repeat>(date: string, repeat: R): R;
/**
 * The occurrence after `date`. Monthly and yearly rules keep to `repeat.day` (see anchorDay). A
 * rule on the last day goes to `date`'s own month end first when `date` was moved off it (unless
 * it counts from completion: a month after that).
 */
export declare function nextOccurrence(date: string, repeat: Repeat): string;
/**
 * Where a repeating task goes when completed: the next occurrence after its due date, not before
 * `today`. With `from: 'done'` the count starts at `today` ("every 3 days" done on the 20th is due
 * on the 23rd). Weekly rules with weekdays pick the next listed one after today.
 */
export declare function nextDue(date: string, repeat: Repeat, today: string): string;
/**
 * The rule and due date a repeating task moves to after this occurrence is completed or skipped,
 * or null when the repeat ends (paused, last of its count, or the next date is past `until`).
 * A count's `left` goes down by one. The rule gets the day of month it keeps to while the date
 * falls short of it (`day`, see anchorDay), and loses it again once the date is back on it.
 */
export declare function advance(
  date: string,
  repeat: RepeatRule,
  today: string,
): {
  date: string;
  repeat: RepeatRule;
} | null;
/**
 * Where a repeating task goes when it's completed at `now`: like `advance`, but an on-schedule
 * rule also passes the occurrences that have come already (today's, once its time is there),
 * since one Done covers everything due so far: a daily 9:00 task three days late, done at 10:00,
 * is next due tomorrow, not today (such a task reminded at each of
 * those occurrences). Missed occurrences don't count down a count limit.
 */
export declare function advancePast(
  due: Due,
  repeat: RepeatRule,
  now: Date,
): {
  date: string;
  repeat: RepeatRule;
} | null;
/** The stored fields `repeat` and `repeatEnd` as one rule. */
export declare function joinRepeat(
  repeat: Repeat | null | undefined,
  end: RepeatEnd | null | undefined,
): RepeatRule | null;
/** A rule as the two stored fields. `repeatEnd` is null when there is no end and no pause. */
export declare function splitRepeat(rule: RepeatRule | null): {
  repeat: Repeat | null;
  repeatEnd: RepeatEnd | null;
};
