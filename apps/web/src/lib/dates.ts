import { addDays, localDate, reminderAt, type Due, type RepeatRule } from '@ensydo/kernel';
import { formatTime } from './format.svelte';
import { getLocale, intlLocale, m } from './i18n';

export { addDays, compareDue, isOverdue, localDate } from '@ensydo/kernel';

const parse = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};

/**
 * A date format, made once per locale and options: `toLocaleDateString` makes a new one per call,
 * which cost ~0.2 ms each on a phone (the Archive's Completed tab: 50 ms for 200 rows).
 */
const formats = new Map<string, Intl.DateTimeFormat>();
function dateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const locale = intlLocale();
  const key = `${locale} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat(locale, options)));
  return format;
}

/** "Today", "Tomorrow", "Yesterday", a weekday within the next week, else "12 Oct". */
export function dayLabel(date: string, today = localDate()): string {
  if (date === today) return m.day_today();
  if (date === addDays(today, 1)) return m.day_tomorrow();
  if (date === addDays(today, -1)) return m.day_yesterday();
  const d = parse(date);
  if (date > today && date < addDays(today, 7)) {
    return dateFormat({ weekday: 'long' }).format(d);
  }
  return dateFormat(
    date.slice(0, 4) !== today.slice(0, 4)
      ? { day: 'numeric', month: 'short', year: 'numeric' }
      : { day: 'numeric', month: 'short' },
  ).format(d);
}

/**
 * The day inside a sentence ("Verschoben auf morgen", "bis Dienstag"): German writes heute, morgen
 * and gestern small there; English keeps "Moved to Today".
 */
export function dayInText(date: string, today = localDate()): string {
  const day = dayLabel(date, today);
  const word = date >= addDays(today, -1) && date <= addDays(today, 1);
  return word && getLocale() === 'de' ? day.charAt(0).toLowerCase() + day.slice(1) : day;
}

/**
 * What a day's heading says faintly after its name: the date ("Wed, 28 Oct" for today and
 * tomorrow, "30 Oct" after a weekday's name) and, for a day ahead, how far off it is ("in 2 days").
 */
export function dayHint(date: string, today = localDate()): string {
  const day =
    date === today || date === addDays(today, 1)
      ? longDate(date, today)
      : dateFormat(
          date.slice(0, 4) !== today.slice(0, 4)
            ? { day: 'numeric', month: 'short', year: 'numeric' }
            : { day: 'numeric', month: 'short' },
        ).format(parse(date));
  // Tomorrow's heading already says "Tomorrow"; "in 1 day" adds nothing (A6)
  if (date <= addDays(today, 1)) return day;
  const days = Math.round((parse(date).getTime() - parse(today).getTime()) / 86_400_000);
  return `${day} · ${m.group_in_days({ count: days })}`;
}

/** "HH:MM" as shown: 24 or 12 hours, by the time format setting */
export function timeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return formatTime(h, m);
}

export function dueLabel(due: Due, today = localDate(), duration: number | null = null): string {
  const day = dayLabel(due.date, today);
  // Over several days: from the first to the last ("Nov 10 – Nov 12")
  if (!due.time && duration && duration > DAY_MIN)
    return `${day} – ${dayLabel(addDays(due.date, Math.ceil(duration / DAY_MIN) - 1), today)}`;
  if (!due.time) return day;
  // With a length: from when to when ("Nov 23, 4:30 PM–5:30 PM", vIohy5ee)
  if (!duration) return `${day}, ${timeLabel(due.time)}`;
  const [h, min] = due.time.split(':').map(Number) as [number, number];
  const end = (h * 60 + min + duration) % (24 * 60);
  return `${day}, ${timeLabel(due.time)}–${formatTime(Math.floor(end / 60), end % 60)}`;
}

/**
 * A length as typed: minutes ("75"), hours and minutes ("1:15"), or with units ("1h 15m",
 * "1.5h", "90 min"); null for nothing that reads as one (vIohy5ee)
 */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  let min: number | null = null;
  const clock = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (clock) min = Number(clock[1]) * 60 + Number(clock[2]);
  else if (/^\d+$/.test(t)) min = Number(t);
  else if (/^(\d+)\s*(?:d|days?|tage?)$/.test(t)) min = Number(/^\d+/.exec(t)![0]) * DAY_MIN;
  else {
    const m =
      /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?|std\.?|stunden?))?\s*(?:(\d+)\s*(?:m|min|mins|minutes?|minuten?))?$/.exec(
        t,
      );
    if (m && (m[1] || m[2])) min = Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0);
  }
  return min && min >= 5 && min <= 366 * DAY_MIN ? min : null;
}

/**
 * A deadline as a countdown in its last week ("3 days left", "1 day left"); today, missed and
 * further off read like a date.
 */
export function deadlineLabel(deadline: Due, today = localDate()): string {
  for (let days = 1; days <= 7; days++) {
    if (deadline.date !== addDays(today, days)) continue;
    const left = m.deadline_days_left({ count: days });
    return deadline.time ? `${left}, ${timeLabel(deadline.time)}` : left;
  }
  return dueLabel(deadline, today);
}

/**
 * A deadline on its own, said as one ("Due by 31 Oct"); in its last week the countdown, and
 * today or missed like a date.
 */
export function dueByLabel(deadline: Due, today = localDate()): string {
  const label = deadlineLabel(deadline, today);
  return deadline.date > addDays(today, 7) ? m.due_by({ when: label }) : label;
}

/** "Fri, 23 Oct": a day named in full, the year only when it isn't this one */
export function longDate(date: string, today = localDate()): string {
  return dateFormat(
    date.slice(0, 4) !== today.slice(0, 4)
      ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
      : { weekday: 'short', day: 'numeric', month: 'short' },
  ).format(parse(date));
}

/**
 * The days from one to another, as the locale writes a span of them ("4 – 10 Jan", "28 Dec – 3
 * Jan"). Never with a year, also over the new year (D6HAZ4RF): there `formatRange` adds both years
 * by itself, so each end is written on its own, joined as a span over two months is.
 */
export function daysSpan(from: string, to: string): string {
  const format = dateFormat({ day: 'numeric', month: 'short' });
  const [first, last] = [parse(from), parse(to)];
  if (first.getFullYear() === last.getFullYear()) return format.formatRange(first, last);
  const dash = format
    .formatRangeToParts(new Date(2027, 0, 29), new Date(2027, 1, 4))
    .filter((p) => p.source === 'shared')
    .map((p) => p.value)
    .join('');
  return `${format.format(first)}${dash}${format.format(last)}`;
}

/**
 * When a reminder `offset` from `due` fires, as a moment: "Today 9:00", "Fri 9:00", "30 Oct 9:00".
 */
export function reminderMoment(due: Due, offset: number, today = localDate()) {
  const at = reminderAt(due, offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = timeLabel(`${pad(at.getHours())}:${pad(at.getMinutes())}`);
  const day =
    date === today
      ? m.day_today()
      : date === addDays(today, 1)
        ? m.day_tomorrow()
        : date > today && date < addDays(today, 7)
          ? dateFormat({ weekday: 'short' }).format(at)
          : dateFormat({ day: 'numeric', month: 'short' }).format(at);
  return `${day} ${time}`;
}

/** When a reminder `offset` from `due` fires, its day in full and its time: "Wed, 2 Dec, 9:00". */
export function reminderWhen(due: Due, offset: number, today = localDate()) {
  const at = reminderAt(due, offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return `${longDate(date, today)}, ${timeLabel(`${pad(at.getHours())}:${pad(at.getMinutes())}`)}`;
}

const MINUTE = 1;
const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Reminder choices for a task with a due time: minutes before it. */
export const TIMED_REMINDERS = [0, -5 * MINUTE, -15, -30, -HOUR, -2 * HOUR, -DAY];
/** Reminder choices for an all-day task: minutes from midnight of the due day (9:00). */
export const ALL_DAY_REMINDERS = [9 * HOUR, -DAY + 9 * HOUR, -2 * DAY + 9 * HOUR, -WEEK + 9 * HOUR];

/**
 * Reminder choices for a "This Evening" task (all-day, today): the evening's next full hours,
 * from 17:00 on, those still ahead of `now` (pGAmkgPe). After 22:00 there are none.
 */
export function eveningReminders(now = new Date()): number[] {
  const next = now.getHours() + 1;
  const hours: number[] = [];
  for (let h = Math.max(17, next); h <= 22 && hours.length < 4; h++) hours.push(h * HOUR);
  return hours;
}

function amount(minutes: number): string {
  const units: [number, (i: { count: number }) => string][] = [
    [WEEK, m.unit_week],
    [DAY, m.unit_day],
    [HOUR, m.unit_hour],
    [MINUTE, m.unit_minute],
  ];
  for (const [size, label] of units) {
    if (minutes % size === 0) return label({ count: minutes / size });
  }
  return m.unit_minute({ count: minutes });
}

/** "At due time", "30 minutes before", "On the day, 9:00", "1 day before, 9:00". */
export function reminderLabel(offset: number, timed: boolean): string {
  if (timed) {
    if (offset === 0) return m.reminder_at_due();
    return offset < 0
      ? m.reminder_before({ amount: amount(-offset) })
      : m.reminder_after({ amount: amount(offset) });
  }
  const days = Math.floor(offset / DAY);
  const minutes = offset - days * DAY;
  const at = timeLabel(
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
  );
  if (days === 0) return m.reminder_on_day({ time: at });
  return days < 0
    ? m.reminder_before_at({ amount: amount(-days * DAY), time: at })
    : m.reminder_after_at({ amount: amount(days * DAY), time: at });
}

/**
 * A common reminder said short, for the chips under a label that says the rest ("How long
 * before", "How many days before, at 9:00"): "On time", "15 min", "2 h", "1 day", "1 week"
 * (2026-12-03: "minutes before" on every chip repeated too much)
 */
export function reminderChipLabel(offset: number, timed: boolean): string {
  if (timed) {
    if (offset === 0) return m.reminder_chip_on_time();
    const before = Math.abs(offset);
    if (before < HOUR) return m.duration_min({ n: before });
    if (before < DAY) return m.duration_h({ h: before / HOUR });
    if (before % WEEK === 0) return m.unit_week({ count: before / WEEK });
    return m.duration_days({ n: Math.round(before / DAY) });
  }
  const days = -Math.floor(offset / DAY);
  if (days === 0) return m.reminder_chip_same_day();
  return days % 7 === 0 ? m.unit_week({ count: days / 7 }) : m.duration_days({ n: days });
}

const WEEKDAY_SHORT = (day: number) =>
  new Date(2026, 9, 11 + day).toLocaleDateString(intlLocale(), { weekday: 'short' }); // 11 Oct 2026 = Sunday

/** "Daily", "Every 2 weeks on Mon, Fri", "Monthly", "Monthly on the last day", ... */
export function repeatLabel(repeat: RepeatRule): string {
  const count = repeat.interval;
  const every =
    count === 1
      ? {
          daily: m.repeat_daily,
          weekly: m.repeat_weekly,
          monthly: m.repeat_monthly,
          yearly: m.repeat_yearly,
        }[repeat.freq]()
      : {
          daily: m.repeat_every_days,
          weekly: m.repeat_every_weeks,
          monthly: m.repeat_every_months,
          yearly: m.repeat_every_years,
        }[repeat.freq]({ count });
  const days = repeat.freq === 'weekly' ? (repeat.days ?? []) : [];
  const label =
    days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d)) && count === 1
      ? m.repeat_weekdays()
      : days.length
        ? m.repeat_on_days({ every, days: days.map(WEEKDAY_SHORT).join(', ') })
        : repeat.freq === 'monthly' && repeat.last
          ? m.repeat_on_last_day({ every })
          : every;
  const base = repeat.from === 'done' ? m.repeat_after_completion({ every: label }) : label;
  if (repeat.paused) return m.repeat_with_paused({ label: base });
  if (repeat.left !== undefined) return m.repeat_with_left({ label: base, count: repeat.left });
  if (repeat.until) return m.repeat_with_until({ label: base, date: dayLabel(repeat.until) });
  return base;
}

/** Reads a typed time: "9", "9:30", "0930", "21.15", "9pm", "9:30 am". Returns "HH:MM" or null. */
export function parseTime(text: string): string | null {
  const m = text
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?:[:.h]?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ampm = m[3]?.[0];
  if (ampm) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ampm === 'p' ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** The short weekday name of a date, e.g. "Tue". */
export function weekdayShort(date: string): string {
  return parse(date).toLocaleDateString(intlLocale(), { weekday: 'short' });
}

/** The next given weekday (0 Sunday … 6 Saturday) after today: on that day, the one a week later. */
export function nextWeekday(weekday: number, today = localDate()): string {
  const day = parse(today).getDay();
  return addDays(today, (weekday - day + 7) % 7 || 7);
}

/** The next Monday after today: on a Monday, the one a week later (next week's start, 2vuEaFFg). */
export function nextMonday(today = localDate()): string {
  return nextWeekday(1, today);
}

/** A day and its month, short ("5 Dec") */
export function dayMonth(date: string): string {
  return parse(date).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' });
}

/** A day in full, for a screen reader where the screen shows only its number ("Friday, 5 December
 * 2026") */
export function fullDate(date: string): string {
  return dateFormat({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
    parse(date),
  );
}

/** A day's weekday in full ("Friday") */
export function weekdayLong(date: string): string {
  return parse(date).toLocaleDateString(intlLocale(), { weekday: 'long' });
}

/** A task's length: "30 min", "1 h", "1 h 30 min". */
export function durationLabel(minutes: number): string {
  // Whole days: a task over several days (vIohy5ee)
  if (minutes >= 2 * DAY_MIN && minutes % DAY_MIN === 0)
    return m.duration_days({ n: minutes / DAY_MIN });
  const h = Math.floor(minutes / 60);
  const min = minutes % 60;
  if (!h) return m.duration_min({ n: min });
  return min ? m.duration_h_min({ h, min }) : m.duration_h({ h });
}

/** The lengths the date menu offers, in minutes. */
export const DURATIONS = [15, 30, 45, 60, 90, 120, 180];
const DAY_MIN = 24 * 60;
/** A task without a time: how many days it takes */
export const DAY_DURATIONS = [2, 3, 5, 7].map((n) => n * DAY_MIN);
