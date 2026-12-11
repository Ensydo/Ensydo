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
import { shiftDate, type ResolvedHabit, type WeekStart } from './habits';
import { localDate } from './dates';
import {
  addInterval,
  daysBetween,
  dayProgress,
  isDueOn,
  nextDueDate,
  periodProgress,
  routineStats,
} from './routines';
import type { LocalRecord } from './sync/storage';

export interface StreakSetting {
  on: boolean;
  /** "HH:mm", local wall-clock time */
  time: string;
}

/** Someone who never picked: on, at 18:00 */
export const DEFAULT_STREAK_REMINDER: Readonly<StreakSetting> = Object.freeze({
  on: true,
  time: '18:00',
});

/** The user's setting, from their settings record (missing or unknown: the default) */
export function streakSettingOf(
  fields: { streakReminder?: string; streakReminderTime?: string } | null | undefined,
): StreakSetting {
  return {
    on: fields?.streakReminder !== 'off',
    time: fields?.streakReminderTime ?? DEFAULT_STREAK_REMINDER.time,
  };
}

/** The setting, from the records (the personal space's settings record) */
export function streakSetting(records: Iterable<LocalRecord>): StreakSetting {
  for (const r of records) {
    if (r.payload?.type === 'settings') return streakSettingOf(r.payload.fields);
  }
  return streakSettingOf(null);
}

/**
 * How far ahead streak reminders are worked out (not the whole REMINDER_HORIZON_DAYS): each is a
 * guess that the routine is kept until then, and every client run renews them. Ten days reach
 * the next week's last day; a routine per evening still adds only ten to the server's schedule.
 */
export const STREAK_HORIZON_DAYS = 10;

/**
 * Whether `date` (today or later) is the last day of a routine's streak: a Do routine with a
 * streak going today, `date` the last day its period's goal can still be met (the day itself
 * for a daily goal; for N times a week or month the day from which every day left is needed, a
 * block's last; the due date of every N after done) and the goal not met by then. Later periods
 * count as kept until then. Not for Avoid (its run ends with a slip, not by waiting) or chores
 * (no streak), nor a routine this user never checked in themselves (one in a list they only
 * watch), nor an archived or deleted one or one they don't take part in.
 */
export function streakEndsOn(
  h: ResolvedHabit,
  date: string,
  today: string,
  weekStart: WeekStart = 1,
): boolean {
  return date >= today && streakGoing(h, today, weekStart) && lastDay(h, date, weekStart);
}

/**
 * Whether a Do routine of this user's has a streak going today. `mine`: they checked it in
 * themselves at some time; in a Together list that's enough, so each member who takes part is
 * reminded while the shared streak goes on.
 */
function streakGoing(h: ResolvedHabit, today: string, weekStart: WeekStart): boolean {
  return (
    h.routine.kind === 'build' &&
    h.mine &&
    h.takesPart &&
    !h.archivedAt &&
    !h.fields.deletedAt &&
    !!routineStats(h.data, today, weekStart).streak
  );
}

/** Whether `date` is the last day its period's goal can be met, and it isn't yet (streakEndsOn) */
function lastDay(h: ResolvedHabit, date: string, weekStart: WeekStart): boolean {
  const t = h.data;
  const o = h.routine.often;
  if (t.checkins[date]?.skipped || dayProgress(t, date).fraction >= 1) return false;
  if (o.type === 'every' && o.from === 'done') {
    // Due on its due date and, kept until then, every N after it.
    let due = nextDueDate(t)!;
    while (due < date) due = addInterval(due, o.n, o.unit);
    return due === date;
  }
  if (o.type === 'times' && o.per === 'day') return isDueOn(t, date, weekStart);
  // N times a week or month (once a block): a time a day at most (a check-in's Done adds one),
  // so the last day is the one from which every day left is needed.
  const before = periodProgress(t, date, weekStart, shiftDate(date, -1));
  if (!before) return false;
  const left = before.need - before.times;
  return left > 0 && left === daysBetween(date, before.end) + 1;
}

/**
 * When a routine's streak reminders fire after `now` (`setting.time` on each day
 * `streakEndsOn`), over the next `days` days (at most STREAK_HORIZON_DAYS). `today`: the day
 * the streak is worked out on (default `now`'s; a caller that looks back gives the real one).
 */
export function streakFireTimes(
  h: ResolvedHabit,
  setting: StreakSetting,
  now: Date,
  weekStart: WeekStart = 1,
  days = STREAK_HORIZON_DAYS,
  today = localDate(now),
): Date[] {
  if (!setting.on || !streakGoing(h, today, weekStart)) return [];
  const out: Date[] = [];
  for (let i = 0; i < Math.min(days, STREAK_HORIZON_DAYS); i++) {
    const date = shiftDate(today, i);
    if (!lastDay(h, date, weekStart)) continue;
    const at = new Date(`${date}T${setting.time}`);
    if (!Number.isNaN(at.getTime()) && +at > +now) out.push(at);
  }
  return out;
}

/**
 * Whether a routine's reminder firing at `at` is its streak reminder, worked out when it fires
 * (a push or the open tab only know when): at the setting's time, today, and the streak still
 * ends today unless it's done.
 */
export function isStreakReminder(
  h: ResolvedHabit,
  at: Date,
  setting: StreakSetting,
  today = localDate(),
  weekStart: WeekStart = 1,
): boolean {
  const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return (
    setting.on &&
    hhmm === setting.time &&
    localDate(at) === today &&
    streakEndsOn(h, today, today, weekStart)
  );
}
