import { anchored, nextDue, nextOccurrence, type RepeatRule } from '@ensydo/kernel';
import { localDate } from './dates';
import { intlLocale, m } from './i18n';

/** What the repeat page's unit control shows for a rule ("Nie · Tag · Woche · Monat · Jahr") */
export type RepeatUnit = 'none' | 'day' | 'week' | 'month' | 'year';

const FREQ = { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' } as const;
const WORKDAYS = [1, 2, 3, 4, 5];

const parse = (date: string) => {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, mo - 1, d);
};
const weekdayOf = (date: string) => parse(date).getDay();
// 11 Oct 2026 was a Sunday.
const dayName = (day: number, weekday: 'short' | 'long') =>
  new Date(2026, 9, 11 + day).toLocaleDateString(intlLocale(), { weekday }).replace(/\.$/, '');

/** Every weekday, Monday to Friday, once a week: the "Werktags" rule */
export const isWorkdays = (rule: RepeatRule | null) =>
  rule?.freq === 'weekly' &&
  rule.interval === 1 &&
  rule.days?.length === 5 &&
  WORKDAYS.every((d) => rule.days!.includes(d));

/** The unit a rule is in; Werktags (weekly Mon–Fri) shows as a day rule */
export function repeatUnit(rule: RepeatRule | null): RepeatUnit {
  if (!rule) return 'none';
  if (isWorkdays(rule)) return 'day';
  return ({ daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' } as const)[rule.freq];
}

/** What a rule keeps when another unit is picked: how it counts, when it ends, the pause */
const KEPT = ['from', 'until', 'left', 'paused'] as const;
function kept(rule: RepeatRule | null): Partial<RepeatRule> {
  return Object.fromEntries(KEPT.filter((k) => rule?.[k] !== undefined).map((k) => [k, rule![k]]));
}

/** The rule after picking `unit`: every 1 of it, keeping how it counts, ends and pauses */
export function withUnit(rule: RepeatRule | null, unit: RepeatUnit): RepeatRule | null {
  if (unit === 'none') return null;
  return { freq: FREQ[unit], interval: 1, ...kept(rule) };
}

/** Every day, or every weekday (Mon–Fri), keeping how it counts, ends and pauses */
export function withDaily(rule: RepeatRule | null, workdays: boolean): RepeatRule {
  return workdays
    ? { freq: 'weekly', interval: 1, days: [...WORKDAYS], ...kept(rule) }
    : { freq: 'daily', interval: 1, ...kept(rule) };
}

/** The weekdays a weekly rule falls on: its own, or the start's when it has none */
export function ruleDays(rule: RepeatRule, start: string | null): number[] {
  return rule.days?.length ? rule.days : [weekdayOf(start ?? localDate())];
}

/**
 * The weekly rule with `day` switched on or off. One day always stays on, and the start's own
 * day alone is stored as no days (the model's default), so the rule reads as plain weekly.
 */
export function toggleDay(rule: RepeatRule, day: number, start: string | null): RepeatRule {
  const days = ruleDays(rule, start);
  const on = days.includes(day);
  if (on && days.length === 1) return rule;
  const next = on ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
  const { days: _, ...rest } = rule;
  return next.length === 1 && next[0] === weekdayOf(start ?? localDate())
    ? rest
    : { ...rest, days: next };
}

/** The day of the month a monthly rule keeps to: its anchor (the 31st on Feb 28), else the start's */
export function monthDay(rule: RepeatRule, start: string | null): number {
  const date = start ?? localDate();
  return anchored(date, rule).day ?? parse(date).getDate();
}

const fullDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  parse(date).toLocaleDateString(intlLocale(), options);

/** The rule in words: "Every Thursday", "Every 2 weeks: Mon, Thu", "Every month on the last day" */
export function repeatSummary(rule: RepeatRule | null, start: string | null): string {
  if (!rule) return m.repeat_none();
  const count = rule.interval;
  const date = start ?? localDate();
  let text: string;
  if (isWorkdays(rule)) text = m.repeat_weekdays();
  else if (rule.freq === 'daily') text = m.repeat_every_days({ count });
  else if (rule.freq === 'weekly') {
    const days = ruleDays(rule, start);
    const every = m.repeat_every_weeks({ count });
    text =
      days.length === 1
        ? count === 1
          ? m.repeat_every_day_name({ day: dayName(days[0]!, 'long') })
          : m.repeat_every_on({ every, days: dayName(days[0]!, 'long') })
        : m.repeat_every_on({ every, days: inWeekOrder(days).map(shortDay).join(', ') });
  } else if (rule.freq === 'monthly') {
    const every = m.repeat_every_months({ count });
    text = rule.last
      ? m.repeat_on_last_day({ every })
      : m.repeat_on_month_day({ every, day: monthDay(rule, start) });
  } else
    text = m.repeat_on_days({
      every: m.repeat_every_years({ count }),
      days: fullDate(date, { day: 'numeric', month: 'short' }),
    });
  return rule.paused ? m.repeat_summary_paused({ label: text }) : text;
}

/** Two letters for a weekday, as the week's toggles show it: "Mo", "Di" */
export const twoLetters = (day: number) => dayName(day, 'short').slice(0, 2);
const shortDay = (day: number) => dayName(day, 'short');
/** Monday first, Sunday last, as the summary lists them */
const inWeekOrder = (days: number[]) => [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));

/**
 * The next `count` dates the rule falls on after the current one (`start`, or today without
 * one), as completing it would move it: the core's own stepping. Fewer when the rule ends first.
 */
export function nextDates(
  rule: RepeatRule,
  start: string | null,
  today = localDate(),
  count = 3,
): string[] {
  const from = start ?? today;
  const max = rule.left !== undefined ? Math.min(count, rule.left - 1) : count;
  const out: string[] = [];
  const stepped = anchored(from, rule);
  for (let date = nextDue(from, rule, today); out.length < max;) {
    if (rule.until !== undefined && date > rule.until) break;
    out.push(date);
    date = nextOccurrence(date, stepped);
  }
  return out;
}

const SPAN = {
  daily: (count: number) => m.unit_day({ count }),
  weekly: (count: number) => m.unit_week({ count }),
  monthly: (count: number) => m.unit_month({ count }),
  yearly: (count: number) => m.unit_year({ count }),
};

/** The summary's second line: the next dates, or when the next one comes after completing it */
export function nextLine(rule: RepeatRule | null, start: string | null, today = localDate()) {
  if (!rule) return m.repeat_none_hint();
  // Completing a paused one finishes it (core's advance): nothing comes next.
  if (rule.paused) return m.repeat_next_none();
  if (rule.from === 'done') {
    if (isWorkdays(rule)) return m.repeat_next_workday_after_done();
    if (rule.freq === 'weekly' && rule.days?.length && rule.interval === 1) {
      const days = new Intl.ListFormat(intlLocale(), { type: 'disjunction' });
      return m.repeat_next_days_after_done({
        days: days.format(inWeekOrder(rule.days).map(shortDay)),
      });
    }
    return m.repeat_next_after_done({ span: SPAN[rule.freq](rule.interval) });
  }
  const dates = nextDates(rule, start, today);
  if (!dates.length) return m.repeat_next_none();
  return m.repeat_next({
    dates: dates
      .map((d) => fullDate(d, { weekday: 'short', day: 'numeric', month: 'short' }))
      .join(' · '),
  });
}

/** The "Ends" row's value: Never, On <date>, After n times */
export function endLabel(rule: RepeatRule): string {
  if (rule.left !== undefined) return m.repeat_end_after({ count: rule.left });
  if (rule.until !== undefined)
    return m.repeat_end_on({ date: fullDate(rule.until, { day: 'numeric', month: 'short' }) });
  return m.repeat_end_never();
}
