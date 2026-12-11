import type { Due, Repeat, RepeatEnd, RepeatRule } from './schema';

const DAY = 86_400_000;

/** Dates as UTC midnights, so the arithmetic has no time zone or DST in it. */
const toDays = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const fromDays = (days: number) => new Date(days * DAY).toISOString().slice(0, 10);
/** Monday-based week number, so "every 2 weeks on Mon and Fri" groups Mon–Sun. */
const week = (days: number) => Math.floor((days + 3) / 7);
const weekday = (days: number) => (days + 4) % 7; // 1970-01-01 was a Thursday

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const parts = (date: string) => date.split('-').map(Number) as [number, number, number];

/** `months` later on day `day` of the month, or its last day when the month is shorter. */
function addMonths(date: string, months: number, day: number): string {
  const [y, m] = parts(date);
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  return fromDays(Date.UTC(year, month, Math.min(day, lastDay(year, month + 1))) / DAY);
}

/** A monthly rule on the month's last day (`last`; other rules ignore it). */
const onLast = (repeat: Repeat) => repeat.freq === 'monthly' && repeat.last === true;

/** The last day of `date`'s month. */
export function monthEnd(date: string): string {
  const [y, m] = parts(date);
  return `${date.slice(0, 8)}${String(lastDay(y, m)).padStart(2, '0')}`;
}

/**
 * The rule with "on the month's last day" switched on or off. On, it keeps `day: 31` too, so
 * older clients (which strip `last`) still step from one month end to the next.
 */
export function withLast<R extends Repeat>(repeat: R, on: boolean): R {
  const { last: _, day: __, ...rest } = repeat;
  return (on && repeat.freq === 'monthly' ? { ...rest, last: true, day: 31 } : rest) as R;
}

/**
 * The day of month a monthly or yearly rule keeps to from `date`: its `day` while `date` is that
 * day cut short by a short month (the 31st on Feb 28, Feb 29 on Feb 28), else `date`'s own day.
 * So a `day` left over from before the date was moved elsewhere (by hand, or by an older client
 * that steps from the date) doesn't count.
 */
function anchorDay(date: string, repeat: Repeat): number {
  if (onLast(repeat)) return 31;
  const [y, m, d] = parts(date);
  const day = repeat.from === 'done' ? undefined : repeat.day;
  return day !== undefined && day > d && d === lastDay(y, m) ? day : d;
}

/**
 * The rule with its day of month spelled out for stepping on from `date`, so a series of
 * occurrences keeps to it: monthly from Jan 31 goes Feb 28, Mar 31, Apr 30, not Mar 28. "From
 * done" rules count a month from the completion day, so they have none.
 */
export function anchored<R extends Repeat>(date: string, repeat: R): R {
  if (onLast(repeat)) return { ...repeat, day: 31 };
  if ((repeat.freq !== 'monthly' && repeat.freq !== 'yearly') || repeat.from === 'done')
    return repeat;
  return { ...repeat, day: anchorDay(date, repeat) };
}

/**
 * The rule as stored at `date`: `day` only while `date` falls short of it, since otherwise the
 * date says it (and an unchanged rule needs no write).
 */
function settle<R extends Repeat>(date: string, repeat: R): R {
  if (repeat.day === undefined || onLast(repeat)) return repeat;
  if (repeat.freq === 'monthly' || repeat.freq === 'yearly')
    if (repeat.from !== 'done' && anchorDay(date, repeat) !== parts(date)[2]) return repeat;
  const { day: _, ...rest } = repeat;
  return rest as R;
}

/**
 * The occurrence after `date`. Monthly and yearly rules keep to `repeat.day` (see anchorDay). A
 * rule on the last day goes to `date`'s own month end first when `date` was moved off it (unless
 * it counts from completion: a month after that).
 */
export function nextOccurrence(date: string, repeat: Repeat): string {
  const n = repeat.interval;
  switch (repeat.freq) {
    case 'daily':
      return fromDays(toDays(date) + n);
    case 'weekly': {
      const start = toDays(date);
      const days = repeat.days?.length ? repeat.days : [weekday(start)];
      for (let d = start + 1; d <= start + 7 * n + 7; d++) {
        if ((week(d) - week(start)) % n === 0 && days.includes(weekday(d))) return fromDays(d);
      }
      return fromDays(start + 7 * n);
    }
    case 'monthly':
      if (onLast(repeat) && repeat.from !== 'done' && monthEnd(date) !== date)
        return monthEnd(date);
      return addMonths(date, n, anchorDay(date, repeat));
    case 'yearly':
      return addMonths(date, 12 * n, anchorDay(date, repeat));
  }
}

/**
 * Where a repeating task goes when completed: the next occurrence after its due date, not before
 * `today`. With `from: 'done'` the count starts at `today` ("every 3 days" done on the 20th is due
 * on the 23rd). Weekly rules with weekdays pick the next listed one after today.
 */
export function nextDue(date: string, repeat: Repeat, today: string): string {
  if (repeat.from === 'done') return nextOccurrence(today, repeat);
  const rule = anchored(date, repeat);
  let next = nextOccurrence(date, rule);
  for (let i = 0; next < today && i < 10_000; i++) next = nextOccurrence(next, rule);
  return next;
}

/**
 * The rule and due date a repeating task moves to after this occurrence is completed or skipped,
 * or null when the repeat ends (paused, last of its count, or the next date is past `until`).
 * A count's `left` goes down by one. The rule gets the day of month it keeps to while the date
 * falls short of it (`day`, see anchorDay), and loses it again once the date is back on it.
 */
export function advance(
  date: string,
  repeat: RepeatRule,
  today: string,
): { date: string; repeat: RepeatRule } | null {
  if (repeat.paused) return null;
  if (repeat.left !== undefined && repeat.left <= 1) return null;
  const next = nextDue(date, repeat, today);
  if (repeat.until !== undefined && next > repeat.until) return null;
  const rule = settle(next, anchored(date, repeat));
  return {
    date: next,
    repeat: rule.left === undefined ? rule : { ...rule, left: rule.left - 1 },
  };
}

/**
 * Where a repeating task goes when it's completed at `now`: like `advance`, but an on-schedule
 * rule also passes the occurrences that have come already (today's, once its time is there),
 * since one Done covers everything due so far: a daily 9:00 task three days late, done at 10:00,
 * is next due tomorrow, not today (such a task reminded at each of
 * those occurrences). Missed occurrences don't count down a count limit.
 */
export function advancePast(
  due: Due,
  repeat: RepeatRule,
  now: Date,
): { date: string; repeat: RepeatRule } | null {
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const step = advance(due.date, repeat, today);
  if (!step || repeat.from === 'done') return step;
  const at = (date: string) => +new Date(`${date}T${due.time ?? '00:00'}`);
  const rule = anchored(due.date, repeat);
  let date = step.date;
  for (let i = 0; at(date) <= +now && i < 10_000; i++) date = nextOccurrence(date, rule);
  if (repeat.until !== undefined && date > repeat.until) return null;
  if (date === step.date) return step;
  const left = step.repeat.left;
  return { date, repeat: { ...settle(date, rule), ...(left !== undefined ? { left } : {}) } };
}

const hasEnd = (e: RepeatEnd) => e.until !== undefined || e.left !== undefined || e.paused === true;

/** The stored fields `repeat` and `repeatEnd` as one rule. */
export function joinRepeat(
  repeat: Repeat | null | undefined,
  end: RepeatEnd | null | undefined,
): RepeatRule | null {
  return repeat ? { ...repeat, ...end } : null;
}

/** A rule as the two stored fields. `repeatEnd` is null when there is no end and no pause. */
export function splitRepeat(rule: RepeatRule | null): {
  repeat: Repeat | null;
  repeatEnd: RepeatEnd | null;
} {
  if (!rule) return { repeat: null, repeatEnd: null };
  const { until, left, paused, ...repeat } = rule;
  const end: RepeatEnd = {
    ...(until !== undefined ? { until } : {}),
    ...(left !== undefined ? { left } : {}),
    ...(paused ? { paused } : {}),
  };
  return { repeat, repeatEnd: hasEnd(end) ? end : null };
}
