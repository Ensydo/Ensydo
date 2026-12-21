import { DEFAULT_STREAK_REMINDER, STREAK_HORIZON_DAYS } from '../data/streak-reminder';
export { DEFAULT_STREAK_REMINDER, STREAK_HORIZON_DAYS };
/**
 * The streak reminder (wfDP03qW): on the last day a Do routine's streak can still be kept, one
 * reminder at the time picked in Settings › Notifications (synced settings `streakReminder`,
 * `streakReminderTime`; on at 18:00 for someone who never picked), unless it's done by then.
 * Every routine gets it, without a reminder of its own. Worked out on the device from the
 * records like a routine's own reminders (reminders.ts `habitFireTimes`), so it reaches the open
 * tab, the server's schedule (as opaque tokens) and the Android app's snapshot, which fires it
 * offline.
 *
 * The coming days are worked out as if the routine is kept until then: a daily routine done
 * today reminds again tomorrow evening, without the app being opened in between. A streak
 * already broken (or none yet) reminds of nothing until it's done again.
 */
import { type ResolvedHabit, type WeekStart } from './habits';
import type { LocalRecord } from './sync/storage';
export interface StreakSetting {
  on: boolean;
  /** "HH:mm", local wall-clock time */
  time: string;
}
/** The user's setting, from their settings record (missing or unknown: the default) */
export declare function streakSettingOf(
  fields:
    | {
        streakReminder?: string;
        streakReminderTime?: string;
      }
    | null
    | undefined,
): StreakSetting;
/** The setting, from the records (the personal space's settings record) */
export declare function streakSetting(records: Iterable<LocalRecord>): StreakSetting;
/**
 * Whether `date` (today or later) is the last day of a routine's streak: a Do routine with a
 * streak going today, `date` the last day its period's goal can still be met (the day itself
 * for a daily goal; for N times a week or month the day from which every day left is needed, a
 * block's last; the due date of every N after done) and the goal not met by then. Later periods
 * count as kept until then. Not for Avoid (its run ends with a slip, not by waiting) or chores
 * (no streak), nor a routine this user never checked in themselves (one in a list they only
 * watch), nor an archived or deleted one or one they don't take part in.
 */
export declare function streakEndsOn(
  h: ResolvedHabit,
  date: string,
  today: string,
  weekStart?: WeekStart,
): boolean;
/**
 * When a routine's streak reminders fire after `now` (`setting.time` on each day
 * `streakEndsOn`), over the next `days` days (at most STREAK_HORIZON_DAYS). `today`: the day
 * the streak is worked out on (default `now`'s; a caller that looks back gives the real one).
 */
export declare function streakFireTimes(
  h: ResolvedHabit,
  setting: StreakSetting,
  now: Date,
  weekStart?: WeekStart,
  days?: number,
  today?: string,
): Date[];
/**
 * Whether a routine's reminder firing at `at` is its streak reminder, worked out when it fires
 * (a push or the open tab only know when): at the setting's time, today, and the streak still
 * ends today unless it's done.
 */
export declare function isStreakReminder(
  h: ResolvedHabit,
  at: Date,
  setting: StreakSetting,
  today?: string,
  weekStart?: WeekStart,
): boolean;
