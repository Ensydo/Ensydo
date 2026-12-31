import { REMINDER_HORIZON_DAYS } from '../data/reminders';
export { REMINDER_HORIZON_DAYS };
import { rememberReminderKey, storedOldReminderKey, storedReminderKey } from '../shell/reminders';
export { rememberReminderKey, storedOldReminderKey, storedReminderKey };
import { type ResolvedHabit, type WeekStart } from './habits';
import type { EventReminder } from './event-reminders';
import { type ScheduledReminder } from './protocol';
import { type StreakSetting } from './streak-reminder';
import type { Due, ItemFields } from './schema';
import type { LocalRecord, StorageAdapter } from './sync/storage';
/**
 * When a due date is, in this device's time zone: its time, or midnight for an all-day task.
 * Due dates are floating (no zone), so they stay at the same wall-clock time when travelling.
 */
export declare function dueAnchor(due: Due): Date;
/**
 * When a reminder `minutes` from a due date fires. For an all-day due the offset is whole days
 * and a time of day ("2 days before, 9:00"), so it's counted on the wall clock and stays at 9:00
 * across a DST change; for a timed due it's a span of real time ("1 hour before").
 */
export declare function reminderAt(due: Due, minutes: number): Date;
/**
 * What a reminder is for: before the start, before the deadline, a snooze, a habit's time, or
 * the last day of a routine's streak (streak-reminder.ts)
 */
export type ReminderSource = 'start' | 'deadline' | 'snooze' | 'habit' | 'streak';
/** When a reminder fires, and what for */
export interface FireTime {
  at: Date;
  source: ReminderSource;
}
/** The times an item's reminders fire (before its start and its deadline), in order, including a snooze. */
export declare function fireTimes(fields: ItemFields): Date[];
/** Like `fireTimes`, with what each one is for. */
export declare function taggedFireTimes(fields: ItemFields): FireTime[];
/**
 * When a habit's reminders fire in the coming days: at this user's times on each day it's due and
 * not done (or skipped) yet. Weekly goals remind every day until the week's goal is met, chores
 * every day from their due date until done; Avoid never. None for a habit they don't take part
 * in (an Each-of-us one they haven't joined). With the user's `streak` setting, the streak
 * reminders too (streak-reminder.ts).
 */
export declare function habitFireTimes(
  h: ResolvedHabit,
  now?: Date,
  weekStart?: WeekStart,
  days?: number,
  streak?: StreakSetting,
): Date[];
/**
 * Like `habitFireTimes`, with what each is for: 'habit' (the user's times) or 'streak'; one at
 * the same time as the user's is the streak's. `streakToday`: the day the streak is worked out
 * on, when `now` looks back (the Android snapshot's): the real today, not the earlier one's.
 */
export declare function habitTaggedTimes(
  h: ResolvedHabit,
  now?: Date,
  weekStart?: WeekStart,
  days?: number,
  streak?: StreakSetting,
  streakToday?: string,
): FireTime[];
/**
 * Every upcoming reminder of open tasks and of habits, with their list and task, and the daily
 * overdue nudge's (nudge.ts; item NUDGE_ITEM, no list): the open tab's schedule
 * (tab-reminders.ts). Computed from the decrypted records; the nearest ones first.
 */
export declare function scheduledReminders(
  records: LocalRecord[],
  now?: number,
  max?: number,
  weekStart?: WeekStart,
  /** This device's event reminders (event-reminders.ts; item `event:…`, no list) */
  events?: readonly EventReminder[],
  /** The lists this user only watches (nudge.ts `watchedLists`): no nudge for them */
  watched?: ReadonlySet<string>,
): {
  space_id: string;
  item_id: string;
  fire_at: string;
  /** It asks again for one before it (`askEvery`) */
  again?: true;
}[];
/**
 * The same reminders for the server to send as Web Push and email: each only a time and an
 * opaque token (`reminderToken` with the reminder key), so it learns when, not what.
 */
export declare function reminderSchedule(
  records: LocalRecord[],
  key: Uint8Array,
  now?: number,
  max?: number,
  weekStart?: WeekStart,
  /** The lists this user only watches (nudge.ts `watchedLists`) */
  watched?: ReadonlySet<string>,
): Promise<
  (ScheduledReminder & {
    /** It asks again for one before it (`askEvery`): goes up as one of `repeats` */
    again?: true;
  })[]
>;
/**
 * This device's external calendar event reminders (event-reminders.ts) as the server keeps them,
 * in their own slot beside the tasks' (PutRemindersSchema's `events`): the coming ones, nearest
 * first, as opaque tokens and times.
 */
export declare function eventSchedule(
  events: readonly EventReminder[],
  key: Uint8Array,
  now?: number,
  max?: number,
): Promise<ScheduledReminder[]>;
/**
 * The task or habit a reminder's token names, among the local records: each one's token for
 * that fire time is worked out and compared (a hash each, fast even for thousands). Matches
 * whatever the task's dates are now; null if it isn't here (not synced yet, deleted for good).
 */
export declare function findReminder(
  records: LocalRecord[],
  key: Uint8Array | null,
  token: string,
  fireAt: string | number,
  /** The reminder key from before (todo's labels): tokens of pushes and emails sent before */
  oldKey?: Uint8Array | null,
  /** This device's event reminders (event-reminders.ts) */
  events?: readonly EventReminder[],
): Promise<{
  spaceId: string;
  itemId: string;
} | null>;
/** One reminder of a task or a habit, for the Reminders tool (and, from now on, the schedule) */
export interface TimelineEntry {
  spaceId: string;
  /** The task's or the habit's ID */
  id: string;
  type: 'item' | 'habit';
  at: Date;
  source: ReminderSource;
  /** Which occurrence: its start date for a task ("" without one), the day for a habit */
  occ: string;
}
/**
 * The reminders of open tasks and of habits from `from` to `to`, in order, worked out from the
 * records as they are (nothing is logged, by design). Those up to `now` are the ones
 * that fired and still wait: the task is still open (a repeat's missed occurrences included,
 * none from before a snooze, which put them off) or the habit isn't done today. Past habit
 * reminders only count today's: an earlier day can't be made up.
 */
export declare function reminderTimeline(
  records: LocalRecord[],
  from: number,
  to: number,
  now?: number,
  weekStart?: WeekStart,
): TimelineEntry[];
/**
 * Where a reminder of a task that keeps asking (`askEvery`) stands that fired at `at` (ms): how
 * many times it has asked with this one, when first, and when it asks again (null: it doesn't).
 * Null when the task asks once, or none of its reminders is at `at` (any more).
 */
export declare function askedAt(
  fields: ItemFields,
  at: number,
): { times: number; first: Date; next: Date | null } | null;
/** For how many minutes a reminder keeps asking every `every` minutes, at most. */
export declare function asksFor(every: number): number;
/**
 * Whether a record has a part in `reminderTimeline`, `scheduledReminders` (the overdue nudge's
 * too: open tasks with a date, archived lists, the settings) and `remindersSeen`: given only these
 * records they work out the same as given all (the view keeps them, so the reminders needn't go
 * through every record after each change).
 */
export declare function concernsReminders(r: LocalRecord): boolean;
/** Whether an item has reminders of its own to fire: an open task with some, or a snooze */
export declare function itemReminds(f: ItemFields): boolean;
/** One occurrence of a repeating task (or a task's only one) and when its reminders fire. */
export interface Occurrence {
  /** Its start date ("" without one): which occurrence a Done outside the app was for */
  occ: string;
  times: Date[];
}
/**
 * A task's reminders, by occurrence: the current one (with a snooze), then, for a repeating
 * task, the next ones as if each were done on its day, up to `until` (at least one, at most
 * `max`). The Android app keeps them so a repeating task's next reminder fires after a Done in
 * the notification even if the app's code never runs to move the task on.
 */
export declare function occurrences(
  fields: ItemFields,
  now: Date,
  until: Date,
  max?: number,
): Occurrence[];
/**
 * The latest reminder seen of each task (reminderSeen records: tapped, swiped away, Done or
 * Snooze on some device), as ms by task ID: reminders due up to it don't show again.
 */
export declare function remindersSeen(records: Iterable<LocalRecord>): Map<string, number>;
