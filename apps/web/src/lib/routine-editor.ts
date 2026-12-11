import {
  AMOUNT_UNITS,
  hoursMinutes,
  MAX_DAY_AMOUNT,
  ONCE,
  routineOf,
  type HabitAmount,
  type HabitOften,
  type Period,
  type RoutineKind,
} from '@ensydo/core';
import { weekDays } from './format.svelte';
import { weekdayName } from './habits';
import { m } from './i18n';

/**
 * The routine editor's choices (Uq66xRus; spec: routines-spec.md on GJmdMsRM): How often's presets per kind, the words for a routine's how often and how
 * much, and keeping a day's amount within what a check-in holds (MAX_DAY_AMOUNT).
 */

export interface OftenPreset {
  id: string;
  often: HabitOften;
  label: () => string;
}

const WEEKDAYS = [1, 2, 3, 4, 5];

/** Each kind's presets, as the task Repeat menu's (then Custom…) */
export const OFTEN_PRESETS: Record<RoutineKind, OftenPreset[]> = {
  build: [
    { id: 'daily', often: { type: 'times', per: 'day', count: 1 }, label: m.goal_label_daily },
    {
      id: 'weekdays',
      often: { type: 'times', per: 'day', count: 1, days: WEEKDAYS },
      label: m.often_weekdays,
    },
    {
      id: 'week-3',
      often: { type: 'times', per: 'week', count: 3 },
      label: () => m.goal_label_weekly({ count: 3 }),
    },
    { id: 'twice', often: { type: 'times', per: 'day', count: 2 }, label: m.often_twice_day },
    {
      id: 'few-days',
      often: { type: 'every', n: 3, unit: 'day', from: 'done' },
      label: m.often_few_days,
    },
  ],
  avoid: [
    { id: 'never', often: { type: 'times', per: 'day', count: 0 }, label: m.often_never },
    {
      id: 'day-1',
      often: { type: 'times', per: 'day', count: 1 },
      label: () => m.often_at_most_day({ count: 1 }),
    },
    {
      id: 'week-3',
      often: { type: 'times', per: 'week', count: 3 },
      label: () => m.often_at_most_week({ count: 3 }),
    },
  ],
  chore: [
    {
      id: 'week',
      often: { type: 'every', n: 1, unit: 'week', from: 'done' },
      label: m.often_every_week,
    },
    {
      id: 'weeks-2',
      often: { type: 'every', n: 2, unit: 'week', from: 'done' },
      label: () => m.often_every_weeks({ count: 2 }),
    },
    {
      id: 'month',
      often: { type: 'every', n: 1, unit: 'month', from: 'done' },
      label: m.often_every_month,
    },
  ],
};

/** The same how often (weekdays in any order; all seven days = every day) */
export function sameOften(a: HabitOften, b: HabitOften): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'every' && b.type === 'every')
    return a.n === b.n && a.unit === b.unit && a.from === b.from;
  if (a.type !== 'times' || b.type !== 'times') return false;
  const days = (o: typeof a) =>
    o.per === 'day' && o.days && o.days.length < 7 ? [...o.days].sort().join() : '';
  return a.per === b.per && a.count === b.count && days(a) === days(b);
}

/** The preset a routine's how often is, if any */
export const presetOf = (kind: RoutineKind, often: HabitOften) =>
  OFTEN_PRESETS[kind].find((p) => sameOften(p.often, often));

/** How often as a kind can have it (Avoid counts times): the model's rules */
export const oftenFor = (kind: RoutineKind, often: HabitOften): HabitOften =>
  routineOf({ goal: { per: 'day', count: 1 }, kind, often }).often;

/**
 * How often after a switch of kind: kept where the new kind can have it as it is (3 times a week
 * becomes at most 3 a week), else, and from the old kind's default (a new routine's untouched
 * Every day), the new kind's first preset (Never, Every week).
 */
export function switchedOften(from: RoutineKind, to: RoutineKind, often: HabitOften): HabitOften {
  const first = OFTEN_PRESETS[to][0]!.often;
  if (sameOften(often, OFTEN_PRESETS[from][0]!.often)) return first;
  return sameOften(oftenFor(to, often), often) ? often : first;
}

const dayNames = (days: number[]) =>
  weekDays()
    .filter((d) => days.includes(d))
    .map((d) => weekdayName(d))
    .join(', ');

const everyLabel = (n: number, unit: Period) =>
  unit === 'day'
    ? m.often_every_days({ count: n })
    : unit === 'week'
      ? m.often_every_weeks({ count: n })
      : m.often_every_months({ count: n });

/** "Every day", "On weekdays", "3 times a month", "At most 2 a week", "Every 10 days, after it's done" */
export function oftenLabel(kind: RoutineKind, often: HabitOften): string {
  const preset = presetOf(kind, often);
  if (preset) return preset.label();
  if (often.type === 'every') {
    const every = everyLabel(often.n, often.unit);
    // (A chore counts from when it's done unless said otherwise; a Do routine on schedule.)
    if (kind === 'chore')
      return often.from === 'done' ? every : `${every} · ${m.repeat_on_schedule()}`;
    return often.from === 'done' ? m.often_after_done_label({ often: every }) : every;
  }
  const { count, per } = often;
  if (kind === 'avoid') {
    if (count === 0) return m.often_never();
    return per === 'day'
      ? m.often_at_most_day({ count })
      : per === 'week'
        ? m.often_at_most_week({ count })
        : m.often_at_most_month({ count });
  }
  if (per === 'week') return m.goal_label_weekly({ count });
  if (per === 'month') return m.often_times_month({ count });
  const days = often.days && often.days.length < 7 ? often.days : null;
  const times = m.often_times_day({ count });
  if (!days) return count === 1 ? m.goal_label_daily() : times;
  return count === 1 ? dayNames(days) : `${times} · ${dayNames(days)}`;
}

/** How many targets a day needs: "Twice a day" two; any longer period one */
export const targetsADay = (often: HabitOften) =>
  often.type === 'times' && often.per === 'day' ? Math.max(1, often.count) : 1;

/** The highest target this how often allows: a day's target × its count stays within a check-in */
export const maxTarget = (often: HabitOften) => Math.floor(MAX_DAY_AMOUNT / targetsADay(often));

/** The highest count a day can have with this target (Twice a day of 500 ml can't be) */
export const maxDayCount = (amount: HabitAmount) =>
  Math.max(1, Math.floor(MAX_DAY_AMOUNT / Math.max(1, amount.target)));

/** The amount, its target and step kept within what the how often allows */
export function fitAmount(amount: HabitAmount, often: HabitOften): HabitAmount {
  const target = Math.min(maxTarget(often), Math.max(1, Math.round(amount.target)));
  const step = Math.min(MAX_DAY_AMOUNT, Math.max(1, Math.round(amount.step)));
  return { target, unit: amount.unit.trim() || 'times', step };
}

/** A plain routine's amount: once */
export const isOnce = (a: HabitAmount) =>
  a.target === ONCE.target && a.unit === ONCE.unit && a.step === ONCE.step;

/** A unit's word for `count` of it ("1 page", "20 pages"); the user's own word as typed */
export function unitLabel(unit: string, count = 2): string {
  const known: Record<(typeof AMOUNT_UNITS)[number], () => string> = {
    times: () => m.amount_unit_times({ count }),
    pages: () => m.amount_unit_pages({ count }),
    min: m.amount_unit_min,
    km: m.amount_unit_km,
    glasses: () => m.amount_unit_glasses({ count }),
    ml: m.amount_unit_ml,
  };
  return (known as Record<string, () => string>)[unit]?.() ?? unit;
}

/** An amount in its unit: "20 pages", "1 h 30", "45 min" */
export function amountValue(n: number, unit: string): string {
  if (unit === 'min' && n >= 60) {
    const { h, m: min } = hoursMinutes(n);
    return min ? m.amount_hours_minutes({ h, m: min }) : m.amount_hours({ h });
  }
  return m.amount_value({ target: n, unit: unitLabel(unit, n) });
}

/** How much, for the row: "Once" for a plain routine, else the target in its unit */
export const amountLabel = (a: HabitAmount) =>
  isOnce(a) ? m.amount_once() : amountValue(a.target, a.unit);
