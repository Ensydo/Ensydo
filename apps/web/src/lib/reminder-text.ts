import {
  addDays,
  dueAnchor,
  localDate,
  occurrences,
  taggedFireTimes,
  type Due,
  type ItemFields,
  type ReminderSource,
} from '@ensydo/kernel';
import { dayLabel, timeLabel } from './dates';
import { m } from './i18n';

/**
 * What a reminder says under its title (yS5JGtyB): why it shows,
 * in clock times only, never "now" or "in 30 min", since a notification's text stays as it was
 * sent. The same words in the notifications of the browser and the desktop app
 * (reminder-notification.ts) and in the app's Reminders rows (reminder-rows.ts).
 */

type TaskFields = Pick<ItemFields, 'start' | 'deadline' | 'snoozedUntil'>;

/** "today", "tomorrow", "yesterday" inside a sentence, else the day's name or date */
function dayWord(date: string, today: string): string {
  if (date === today) return m.notif_day_today();
  if (date === addDays(today, 1)) return m.notif_day_tomorrow();
  if (date === addDays(today, -1)) return m.notif_day_yesterday();
  return dayLabel(date, today);
}

/** "19:30" on the reminder's own day, "tomorrow 19:30" on another; a day without a time: "today" */
function when(due: Due, today: string): string {
  if (!due.time) return dayWord(due.date, today);
  return due.date === today
    ? timeLabel(due.time)
    : `${dayWord(due.date, today)} ${timeLabel(due.time)}`;
}

/** A deadline's day always, its time if it has one: "today 19:30", "tomorrow" */
function onDay(due: Due, today: string): string {
  const day = dayWord(due.date, today);
  return due.time ? `${day} ${timeLabel(due.time)}` : day;
}

/** When a due date has passed: its time, or the end of its day for one without a time */
function passedAt(due: Due): number {
  return due.time ? +dueAnchor(due) : +new Date(`${addDays(due.date, 1)}T00:00`);
}

const clock = (at: Date) => timeLabel(hhmmOf(at));

/**
 * What a reminder that keeps asking (`askEvery`) says from its second time on: when it asked, and
 * when it asks again (BgjFBfdv): "Asked at 8:00 and 8:10. Asks again at 8:20."
 */
export function askedLine(
  asked: { times: number; first: Date; next: Date | null },
  at: Date,
): string {
  const first = clock(asked.first);
  const so =
    asked.times > 2
      ? m.notif_asked_times({ count: asked.times, first })
      : m.notif_asked_twice({ first, now: clock(at) });
  return asked.next ? `${so} ${m.notif_asks_again({ next: clock(asked.next) })}` : so;
}

/** Which of a task's reminders fires at `at` (a minute either way); a start one if none matches. */
export function fireSource(fields: TaskFields, at: Date): ReminderSource {
  const hit = taggedFireTimes(fields as ItemFields).find((t) => Math.abs(+t.at - +at) < 60_000);
  return hit?.source ?? (!fields.start && fields.deadline ? 'deadline' : 'start');
}

/**
 * A task's line for a reminder at `at`: "At 19:30", "Tomorrow at 19:30", "Due today",
 * "Deadline today 19:30", "Overdue since 19:30", "Snoozed, was at 19:30"; "" with no date.
 */
export function taskLine(fields: TaskFields, source: ReminderSource, at: Date): string {
  const today = localDate(at);
  const { start, deadline } = fields;
  if (deadline && +at > passedAt(deadline)) return m.notif_overdue({ when: when(deadline, today) });
  if (source === 'deadline' && deadline) return m.notif_deadline({ when: onDay(deadline, today) });
  if (source === 'snooze') {
    if (!start) return m.reminders_snoozed();
    return start.time && start.date === today
      ? m.notif_snoozed_at({ time: timeLabel(start.time) })
      : m.notif_snoozed_was({ when: when(start, today) });
  }
  if (!start) return deadline ? m.notif_deadline({ when: onDay(deadline, today) }) : '';
  if (!start.time) return m.notif_due({ when: dayWord(start.date, today) });
  return start.date === today
    ? m.notif_at({ time: timeLabel(start.time) })
    : m.notif_at_day({ day: dayLabel(start.date, today), time: timeLabel(start.time) });
}

/**
 * What a reminder before the task's time counts down to on Android (the header's chronometer):
 * the start's or the deadline's time; null at or after it, for a snooze or a day without a time.
 */
export function countdownTo(fields: TaskFields, source: ReminderSource, at: Date): Date | null {
  const due = source === 'start' ? fields.start : source === 'deadline' ? fields.deadline : null;
  if (!due?.time) return null;
  const to = dueAnchor(due);
  return +to > +at ? to : null;
}

/** A task's fields as they are for one occurrence of a repeat (its start on `occ`, the deadline moved along) */
export function forOccurrence<F extends TaskFields>(fields: F, occ: string): F {
  const first = fields.start;
  if (!occ || !first || first.date === occ) return fields;
  const shift = Math.round((Date.parse(occ) - Date.parse(first.date)) / 86_400_000);
  return {
    ...fields,
    start: { ...first, date: occ },
    deadline: fields.deadline
      ? { ...fields.deadline, date: addDays(fields.deadline.date, shift) }
      : fields.deadline,
    snoozedUntil: null,
  };
}

/**
 * A task's fields for the occurrence a reminder at `at` belongs to: an on-schedule repeat reminds
 * at each occurrence while an earlier one is still open, so a push for today's must not read
 * yesterday's date (a push carries only its time).
 */
export function atOccurrence<F extends ItemFields>(fields: F, at: Date): F {
  if (!fields.repeat || !fields.start) return fields;
  const near = (t: Date) => Math.abs(+t - +at) < 60_000;
  if (taggedFireTimes(fields).some((t) => near(t.at))) return fields;
  const until = new Date(+at + 86_400_000);
  for (const o of occurrences(fields, new Date(+at - 86_400_000), until, 400))
    if (o.times.some(near)) return forOccurrence(fields, o.occ);
  return fields;
}

/** Where a routine's day stands at a reminder: its check-ins, its goal, an earlier reminder that day */
export interface RoutineState {
  count: number;
  target: number;
  /** A reminder of it fired earlier that day */
  later: boolean;
  /** The streak reminder's (core's streak-reminder.ts): the streak ends unless it's done today */
  streak?: boolean;
}

const hhmmOf = (at: Date) =>
  `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;

/** Whether a routine reminds earlier on the day than at `at` (its times are "HH:MM") */
export function laterReminder(times: readonly string[], at: Date): boolean {
  const hhmm = hhmmOf(at);
  return times.some((t) => t < hhmm);
}

/**
 * Whether a routine's reminder at `at` is its streak reminder (core's streak-reminder.ts), for
 * a push that only says when: at none of the routine's own times (`times`, "HH:MM").
 */
export const isStreakTime = (times: readonly string[], at: Date) => !times.includes(hhmmOf(at));

/**
 * A routine's line where a header says "Routine" (Android): "1 of 3 today" once one is done,
 * else "Still open today" for a later reminder, "Time for your routine" for the day's first;
 * the streak reminder's "Last day to keep your streak".
 */
export function routineLine(s: RoutineState): string {
  if (s.streak) return m.notif_routine_streak();
  if (s.target > 1 && s.count > 0)
    return m.notif_routine_goal({ count: s.count, target: s.target });
  return s.later ? m.notif_routine_open() : m.notif_routine_first();
}

/** The same without a header (a browser's notification): it says it's a routine itself */
export function routineLineAlone(s: RoutineState): string {
  if (s.streak) return m.notif_routine_streak();
  if (s.target > 1 && s.count > 0)
    return m.reminders_routine_goal({ count: s.count, target: s.target });
  return s.later ? m.notif_routine_open_alone() : m.notif_routine_first();
}

/** In the app's Reminders rows: "Routine", "Routine · 1 of 3 today", "Routine · still open" */
export function routineRowLine(s: RoutineState): string {
  if (s.streak) return m.reminders_streak();
  if (s.target > 1 && s.count > 0)
    return m.reminders_routine_goal({ count: s.count, target: s.target });
  return s.later ? m.reminders_routine_open() : m.reminders_habit();
}

/** A line and the list it's in: "At 19:30 · Work" */
export const withList = (line: string, list: string | null | undefined) =>
  list ? (line ? `${line} · ${list}` : list) : line;

/**
 * An external calendar event's line (Rv6Ratd8): "At 14:00", "Tomorrow at 14:00", "All day
 * today", with its place after a dot.
 */
export function eventLine(
  e: { allDay: boolean; start: number | string; location?: string | null },
  at: Date,
): string {
  const today = localDate(at);
  let line: string;
  if (e.allDay) line = m.notif_event_all_day({ when: dayWord(e.start as string, today) });
  else {
    const start = new Date(e.start as number);
    const day = localDate(start);
    const time = timeLabel(
      `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`,
    );
    line =
      day === today ? m.notif_at({ time }) : m.notif_at_day({ day: dayLabel(day, today), time });
  }
  const place = e.location?.trim();
  return place ? `${line} · ${place}` : line;
}
