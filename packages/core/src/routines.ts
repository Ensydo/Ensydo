/**
 * Routines (FLp1jgIl; spec: routines-spec.md on GJmdMsRM): habits get a kind,
 * richer goals, amounts and, for chores in shared lists, who does them.
 *
 * - **Kind** (`HabitFields.kind`): 'build' (Do: a tap = done, a day without = missed, streak),
 *   'avoid' (a tap = a slip, a day without one is kept by itself, "9 days without") or 'chore'
 *   (due again some time after it was last done, no streak).
 * - **How often** (`HabitFields.often`, a `HabitOften`): N times a day / week / month (on some
 *   weekdays), or every N days / weeks / months, on schedule or after it's done. For Avoid
 *   `times.count` is the limit ("Never" = 0).
 * - **How much** (`HabitFields.amount`): target + unit + tap step. Check-ins (`count`) are in the
 *   unit; "times" is the unit of a plain routine, so count and amount are one thing.
 * - **Who** (`HabitFields.who`): for a chore in a shared list, anyone / taking turns / one person.
 *   A check-in's `for` credits it to another member (each person still writes only their own
 *   habitLog).
 *
 * Old habits have none of these fields: `routineOf` reads them as a Do routine of their `goal`,
 * so nothing is rewritten and nothing changes for them (their "migration" is this reading). New
 * routines still write a `goal` (`goalFor`) that older clients (the Android app and the watch lag a
 * release behind) can show: at worst a plain routine. When such a client changes the goal of a
 * Do routine later, its `goal` is newer than `often` and wins.
 *
 * Every function takes a `RoutineTrack` (a resolved habit's `data`: routine, start date and the
 * check-ins it shows) and dates as local YYYY-MM-DD strings.
 */
import {
  firstDay,
  shiftDate,
  weekdayOf,
  weekOf,
  type HabitData,
  type HabitDays,
  type WeekStart,
} from './habits';
import { timeOf } from './merge';
import type { HabitAmount, HabitFields, HabitGoal, Stamped } from './schema';

export const ROUTINE_KINDS = ['build', 'avoid', 'chore'] as const;
/** build = Do (Tun), avoid = Avoid (Aufhören), chore = Chore (Aufgabe) */
export type RoutineKind = (typeof ROUTINE_KINDS)[number];

export type Period = 'day' | 'week' | 'month';

/** How often, as the apps use it (stored loosely as `HabitOftenFields`). */
export type HabitOften =
  /** `count` times a `per` (on `days` only, 0 = Sunday, for `per: 'day'`); Avoid: at most */
  | { type: 'times'; per: Period; count: number; days?: number[] }
  /** Once every `n` `unit`s: in blocks from the start date ('schedule') or after it's done */
  | { type: 'every'; n: number; unit: Period; from: 'schedule' | 'done' };

export const WHO_MODES = ['anyone', 'turns', 'one'] as const;
export type WhoMode = (typeof WHO_MODES)[number];
/** Who does a chore in a shared list */
export type HabitWho =
  | { mode: 'anyone' }
  /** `members`: who's in, in the order shown (ties go to the first) */
  | { mode: 'turns'; members: string[] }
  | { mode: 'one'; person: string };

export interface Routine {
  kind: RoutineKind;
  often: HabitOften;
  amount: HabitAmount;
  /** For chores in a list; null elsewhere (or not set) */
  who: HabitWho | null;
}

/** What the routine functions need: a resolved habit's `data` (`HabitData` with its routine). */
export type RoutineTrack = HabitData;

/** Units the editor offers; any other word is the user's own. Minutes show as time ("1 h 30"). */
export const AMOUNT_UNITS = ['times', 'pages', 'min', 'km', 'glasses', 'ml'] as const;

/**
 * The most a day's check-ins can hold (in the unit; HabitCheckinSchema's `count`). The editor
 * keeps target and step within it and logging stops there. 999 until 2026-11-30, too little for
 * 2000 ml (gqPyh2rP).
 */
export const MAX_DAY_AMOUNT = 99999;

/** Once: a plain routine's amount */
export const ONCE: Readonly<HabitAmount> = Object.freeze({ target: 1, unit: 'times', step: 1 });

/** A sensible tap step for a unit (the editor's default; the user can change it). */
export function defaultStep(unit: string): number {
  return ({ pages: 5, min: 5, ml: 250 } as Record<string, number>)[unit] ?? 1;
}

/** Minutes as hours and minutes, for "1 h 30" */
export const hoursMinutes = (min: number) => ({ h: Math.floor(min / 60), m: min % 60 });

/** A goal of the old shape as `often`. */
export function oftenOfGoal(goal: HabitGoal): HabitOften {
  return {
    type: 'times',
    per: goal.per,
    count: goal.count,
    ...(goal.per === 'day' && goal.days ? { days: [...goal.days] } : {}),
  };
}

/**
 * The `goal` to store next to `often`, for clients that only know `goal`: the same goal where
 * the old shape has it, else the closest plain one. Avoid and chores come out as a plain daily
 * or weekly routine there (the best those clients can show).
 */
export function goalFor(kind: RoutineKind, often: HabitOften): HabitGoal {
  const count = (n: number) => Math.min(99, Math.max(1, n));
  if (kind === 'build' && often.type === 'times') {
    if (often.per === 'day')
      return { per: 'day', count: count(often.count), ...(often.days ? { days: often.days } : {}) };
    if (often.per === 'week') return { per: 'week', count: count(often.count) };
    return { per: 'week', count: count(Math.round((often.count * 7) / 30)) };
  }
  if (kind !== 'avoid' && often.type === 'every' && often.unit === 'day' && often.n === 1)
    return { per: 'day', count: 1 };
  if (kind === 'avoid') return { per: 'day', count: 1 };
  return { per: 'week', count: 1 };
}

const PERIODS: readonly string[] = ['day', 'week', 'month'];
const isPeriod = (x: unknown): x is Period => typeof x === 'string' && PERIODS.includes(x);

/** `often` as stored, checked: null when it's a shape this client doesn't know. */
function readOften(o: HabitFields['often']): HabitOften | null {
  if (!o) return null;
  if (o.type === 'times' && isPeriod(o.per) && o.count !== undefined)
    return {
      type: 'times',
      per: o.per,
      count: o.count,
      ...(o.per === 'day' && o.days ? { days: [...new Set(o.days)].sort() } : {}),
    };
  if (o.type === 'every' && isPeriod(o.unit) && o.n !== undefined)
    return { type: 'every', n: o.n, unit: o.unit, from: o.from === 'done' ? 'done' : 'schedule' };
  return null;
}

function readWho(w: HabitFields['who']): HabitWho | null {
  if (!w) return null;
  if (w.mode === 'turns') return { mode: 'turns', members: [...new Set(w.members ?? [])] };
  if (w.mode === 'one' && w.person) return { mode: 'one', person: w.person };
  return { mode: 'anyone' };
}

/**
 * A habit's routine from its fields. Missing or unknown parts take their defaults: kind
 * 'build', how often from `goal`, once, anyone. `stamps` (the record's `t`/`ts`): a Do
 * routine's `goal` changed after its `often` (by a client that only knows `goal`) wins.
 * What a kind can't have is put right: Avoid counts times (a limit, 'every' becomes "never").
 * A chore takes any how often a Do routine can ("chores need more
 * options, more like habits"; before, always every N after it's done).
 */
export function routineOf(
  f: Pick<HabitFields, 'goal' | 'kind' | 'often' | 'amount' | 'who'>,
  stamps?: { t: string; ts?: Record<string, string> },
): Routine {
  const kind: RoutineKind = (ROUTINE_KINDS as readonly string[]).includes(f.kind ?? '')
    ? (f.kind as RoutineKind)
    : 'build';
  let often = readOften(f.often);
  if (often && kind === 'build' && stamps) {
    const s = { ...stamps, fields: f } as Stamped;
    if (timeOf(s, 'goal') > timeOf(s, 'often')) often = null;
  }
  often ??= oftenOfGoal(f.goal);
  if (kind === 'avoid' && often.type !== 'times') often = { type: 'times', per: 'day', count: 0 };
  if (kind === 'avoid' && often.type === 'times' && often.days)
    often = { type: 'times', per: often.per, count: often.count };
  if (kind !== 'avoid' && often.type === 'times' && often.count < 1) often = { ...often, count: 1 };
  // Copies: a routine is the caller's to change (resolveHabit drops `who` outside lists).
  const amount = { ...(f.amount ?? ONCE) };
  return { kind, often, amount, who: kind === 'chore' ? readWho(f.who) : null };
}

/** The routine of a track (an unresolved one: a Do routine of its goal). */
const routineOfTrack = (t: RoutineTrack): Routine => t.routine ?? routineOf({ goal: t.goal });

// Dates -------------------------------------------------------------------------------------

const ms = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
/** Days from `a` to `b` (negative when `b` is before) */
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000);
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const monthIndex = (date: string) => +date.slice(0, 4) * 12 + +date.slice(5, 7) - 1;
const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (year: number, month0: number) =>
  new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

/** `n` months after `date`, on the same day or the month's last when it's shorter. */
export function addMonths(date: string, n: number): string {
  const i = monthIndex(date) + n;
  const year = Math.floor(i / 12);
  const month0 = i - year * 12;
  const day = Math.min(+date.slice(8, 10), daysIn(year, month0));
  return `${String(year).padStart(4, '0')}-${pad(month0 + 1)}-${pad(day)}`;
}

/** `n` days, weeks or months after `date` */
export function addInterval(date: string, n: number, unit: Period): string {
  if (unit === 'day') return shiftDate(date, n);
  if (unit === 'week') return shiftDate(date, 7 * n);
  return addMonths(date, n);
}

const monthEnd = (date: string) => shiftDate(addMonths(monthStart(date), 1), -1);

/** A stretch of days a goal is counted over, both ends included. */
export interface DateRange {
  start: string;
  end: string;
}

/**
 * The period of a routine `date` falls in: its day, week or month for 'times', its block of N
 * days / weeks / months from the start date's (day, week, month) for 'every' on schedule; null
 * for 'every … after it's done', which has no fixed periods.
 */
export function periodOf(
  t: RoutineTrack,
  date: string,
  weekStart: WeekStart = 1,
): DateRange | null {
  const o = routineOfTrack(t).often;
  if (o.type === 'times') {
    if (o.per === 'day') return { start: date, end: date };
    if (o.per === 'week') {
      const start = weekOf(date, weekStart);
      return { start, end: shiftDate(start, 6) };
    }
    return { start: monthStart(date), end: monthEnd(date) };
  }
  if (o.from === 'done') return null;
  const from = t.startDate;
  if (o.unit === 'month') {
    const k = Math.floor((monthIndex(date) - monthIndex(from)) / o.n);
    const start = addMonths(monthStart(from), k * o.n);
    return { start, end: shiftDate(addMonths(start, o.n), -1) };
  }
  const base = o.unit === 'week' ? weekOf(from, weekStart) : from;
  const len = o.unit === 'week' ? 7 * o.n : o.n;
  const start = shiftDate(base, Math.floor(daysBetween(base, date) / len) * len);
  return { start, end: shiftDate(start, len - 1) };
}

// Amounts -----------------------------------------------------------------------------------

const amountOn = (t: RoutineTrack, date: string) => t.checkins[date]?.count ?? 0;

/** How many times a day's amount makes: 40 pages with a target of 20 are 2 */
const timesIn = (amount: number, a: HabitAmount) => Math.floor(amount / a.target);

/** The days with check-ins, sorted */
const datesOf = (days: HabitDays) => Object.keys(days).sort();

/**
 * How much of a day's goal is done: `amount` (in the unit) of `need`. For a goal of N times a
 * day, `need` is N × the target ("Twice a day" with 1 times: 2); otherwise one target. Avoid:
 * the day's slips against its limit (per day; 0 for longer limits: see `periodProgress`).
 * `fraction` (0–1) fills the ring.
 */
export function dayProgress(
  t: RoutineTrack,
  date: string,
): { amount: number; need: number; fraction: number } {
  const r = routineOfTrack(t);
  const amount = amountOn(t, date);
  const o = r.often;
  if (r.kind === 'avoid') {
    const need = o.type === 'times' && o.per === 'day' ? o.count * r.amount.target : 0;
    return { amount, need, fraction: need ? Math.min(1, amount / need) : amount ? 1 : 0 };
  }
  const need = o.type === 'times' && o.per === 'day' ? o.count * r.amount.target : r.amount.target;
  return { amount, need, fraction: Math.min(1, amount / need) };
}

/**
 * Where a period stands: Do: `times` done of `need` (skipped days lower it, like weeks did);
 * Avoid: `amount` slipped of the limit (`need`, in the unit), `met` while within it. Null for
 * routines without periods (every N after it's done). Counts days up to `upTo` only
 * (default: all).
 */
export function periodProgress(
  t: RoutineTrack,
  date: string,
  weekStart: WeekStart = 1,
  upTo?: string,
): (DateRange & { times: number; amount: number; need: number; met: boolean }) | null {
  const r = routineOfTrack(t);
  const range = periodOf(t, date, weekStart);
  if (!range) return null;
  let times = 0;
  let amount = 0;
  let skipped = 0;
  const end = upTo && upTo < range.end ? upTo : range.end;
  for (let d = range.start; d <= end; d = shiftDate(d, 1)) {
    const c = t.checkins[d];
    if (!c) continue;
    amount += c.count;
    times += timesIn(c.count, r.amount);
    if (c.skipped) skipped++;
  }
  const o = r.often;
  const count = o.type === 'times' ? o.count : 1;
  if (r.kind === 'avoid') {
    const need = count * r.amount.target;
    return { ...range, times, amount, need, met: amount <= need };
  }
  // A day's goal: skipping it is the day's; N times a week or month: a skipped day lowers it by
  // one (as weeks always did). A block of every N: only skipping all of it passes it.
  const len = daysBetween(range.start, range.end) + 1;
  const need =
    range.start === range.end
      ? count
      : o.type === 'every'
        ? skipped >= len
          ? 0
          : 1
        : Math.max(0, count - skipped);
  return { ...range, times, amount, need, met: times >= need };
}

// Due dates ---------------------------------------------------------------------------------

/** The last day it was done (its target reached), on or before `before`'s eve when given. */
export function lastDone(t: RoutineTrack, before?: string): string | null {
  const r = routineOfTrack(t);
  let last: string | null = null;
  for (const d of datesOf(t.checkins))
    if ((!before || d < before) && timesIn(amountOn(t, d), r.amount) >= 1) last = d;
  return last;
}

/**
 * The day the interval of an every-N-after-done routine runs from: the last day it was done,
 * or for Do, a skipped day after it (ill, on holiday: neither done nor missed, so the count
 * starts again from there).
 */
function lastAnchor(t: RoutineTrack, before?: string): string | null {
  const r = routineOfTrack(t);
  let last: string | null = null;
  for (const d of datesOf(t.checkins))
    if (
      (!before || d < before) &&
      (timesIn(amountOn(t, d), r.amount) >= 1 || (r.kind === 'build' && t.checkins[d]?.skipped))
    )
      last = d;
  return last;
}

/**
 * When a routine counted from its last time (a chore, or every N after it's done) is due next:
 * N days / weeks / months after the last time it was done before `before` (default: ever; for
 * Do a skipped day counts from there too), or its start when never done. Null for others.
 */
export function nextDueDate(t: RoutineTrack, before?: string): string | null {
  const o = routineOfTrack(t).often;
  if (o.type !== 'every' || o.from !== 'done') return null;
  const last = lastAnchor(t, before);
  return last ? addInterval(last, o.n, o.unit) : firstDay(t);
}

/**
 * A chore's (or every-N-after-done routine's) due date against today: `in` days until it's due
 * (0: today, negative: that many days overdue, as "2 days overdue"). Null for others.
 */
export function dueIn(t: RoutineTrack, today: string): number | null {
  const due = nextDueDate(t);
  return due === null ? null : daysBetween(today, due);
}

/**
 * Whether the routine is something to do on `date` (Today's list): Do on its days, while its
 * period's goal isn't met by the days before (a weekly goal shows until it's met), or once it's
 * due; chores once due (counted from the days before, so the day it's done it stays, done);
 * Avoid never (it isn't a to-do). Days before it started aren't due.
 */
export function isDueOn(t: RoutineTrack, date: string, weekStart: WeekStart = 1): boolean {
  const r = routineOfTrack(t);
  if (r.kind === 'avoid' || date < firstDay(t)) return false;
  const o = r.often;
  if (o.type === 'every' && o.from === 'done') return date >= nextDueDate(t, date)!;
  if (o.type === 'times' && o.per === 'day') return !o.days || o.days.includes(weekdayOf(date));
  return !periodProgress(t, date, weekStart, shiftDate(date, -1))!.met;
}

// Day states --------------------------------------------------------------------------------

export type RoutineDayState =
  /** Before it started, or after today */
  | 'none'
  /** Not a day it's due (or, in a longer period, nothing logged) */
  | 'off'
  | 'skipped'
  | 'done'
  /** Some, not enough (Do), or today not done yet ('open') */
  | 'partial'
  | 'open'
  | 'missed'
  /** Avoid: no slip */
  | 'kept'
  /** Avoid: slipped, but within the limit (still kept) */
  | 'slip'
  /** Avoid: over the limit (breaks the run; with "Never", any slip) */
  | 'over'
  /** Chore (or every N after done): past its due date, not done */
  | 'overdue';

/**
 * How a day went, for the month grid. Do: done / partial / skipped / off / open / missed (as
 * `dayState` in habits.ts, for any goal shape; days of a longer period are done, partial or
 * 'none' as weeks were). Avoid: kept, slip or over. Chores: done, open (due today), overdue,
 * or off.
 */
export function routineDayState(
  t: RoutineTrack,
  date: string,
  today: string,
  weekStart: WeekStart = 1,
): RoutineDayState {
  if (date > today || date < firstDay(t)) return 'none';
  const r = routineOfTrack(t);
  const o = r.often;
  const c = t.checkins[date];
  const amount = c?.count ?? 0;
  if (r.kind === 'avoid') {
    if (!amount) return 'kept';
    return periodProgress(t, date, weekStart, date)!.met ? 'slip' : 'over';
  }
  if (o.type === 'every' && o.from === 'done') {
    if (timesIn(amount, r.amount) >= 1) return 'done';
    if (c?.skipped && r.kind === 'build') return 'skipped';
    if (amount > 0) return 'partial';
    if (date < nextDueDate(t, date)!) return 'off';
    if (date === today) return 'open';
    return r.kind === 'chore' ? 'overdue' : 'missed';
  }
  if (o.type === 'times' && o.per === 'day') {
    if (timesIn(amount, r.amount) >= o.count) return 'done';
    if (c?.skipped) return 'skipped';
    if (o.days && !o.days.includes(weekdayOf(date))) return 'off';
    if (amount > 0) return 'partial';
    return date === today ? 'open' : 'missed';
  }
  if (timesIn(amount, r.amount) >= 1) return 'done';
  if (c?.skipped) return 'skipped';
  return amount > 0 ? 'partial' : 'none';
}

// Streaks -----------------------------------------------------------------------------------

export type StreakUnit = 'day' | 'week' | 'month' | 'interval' | 'time';

export interface RoutineStats {
  /**
   * Do: periods in a row that met the goal (days, weeks, months, blocks of N, or for every N
   * after done: times done on time), up to today. Avoid: days kept in a row up to today
   * ("9 days without"). Chores: null (no streak).
   */
  streak: number | null;
  best: number | null;
  /** What the streak counts: Avoid: 'day'; every N after done: 'time' */
  unit: StreakUnit | null;
  /** All check-ins, in the unit (Avoid: all slips) */
  total: number;
  /** Chores (and every N after done): times done by their due date, of all times done */
  onTime: { count: number; of: number } | null;
}

/** Streaks of a periodic Do routine (times a day / week / month, every N on schedule). */
function periodRuns(t: RoutineTrack, today: string, ws: WeekStart) {
  const r = routineOfTrack(t);
  const o = r.often;
  let current = 0;
  let best = 0;
  const first = firstDay(t);
  if (o.type === 'times' && o.per === 'day') {
    for (let d = first; d <= today; d = shiftDate(d, 1)) {
      const s = routineDayState(t, d, today, ws);
      if (s === 'done') current++;
      else if ((s === 'missed' || s === 'partial') && d !== today) current = 0;
      best = Math.max(best, current);
    }
    return { current, best };
  }
  const firstPeriod = periodOf(t, first, ws)!.start;
  const thisPeriod = periodOf(t, today, ws)!.start;
  for (
    let p = periodOf(t, first, ws)!;
    p.start <= today;
    p = periodOf(t, shiftDate(p.end, 1), ws)!
  ) {
    const { met } = periodProgress(t, p.start, ws)!;
    if (met) current++;
    // The first (partial) period and this one (still going) don't break a streak.
    else if (p.start !== firstPeriod && p.start !== thisPeriod) current = 0;
    best = Math.max(best, current);
  }
  return { current, best };
}

/** Times done of an every-N-after-done routine, each with whether it was on time. */
function doneTimes(t: RoutineTrack): { date: string; onTime: boolean }[] {
  const r = routineOfTrack(t);
  const o = r.often as Extract<HabitOften, { type: 'every' }>;
  const out: { date: string; onTime: boolean }[] = [];
  let due = firstDay(t);
  let started = false;
  for (const d of datesOf(t.checkins)) {
    if (d < firstDay(t)) continue;
    if (timesIn(amountOn(t, d), r.amount) < 1) {
      // A skipped day (Do) on or before its due date starts the count again from there.
      if (r.kind === 'build' && t.checkins[d]?.skipped && (!started || d <= due))
        due = addInterval(d, o.n, o.unit);
      continue;
    }
    // Before its first due date (its start) nothing is late; after, it's on time by the due date.
    out.push({ date: d, onTime: !started || d <= due });
    started = true;
    due = addInterval(d, o.n, o.unit);
  }
  return out;
}

/** A routine's numbers for its card and details (streak / days without, totals, on time). */
export function routineStats(
  t: RoutineTrack,
  today: string,
  weekStart: WeekStart = 1,
): RoutineStats {
  const r = routineOfTrack(t);
  const o = r.often;
  const total = Object.values(t.checkins).reduce((n, c) => n + c.count, 0);
  if (r.kind === 'avoid') {
    let current = 0;
    let best = 0;
    for (let d = firstDay(t); d <= today; d = shiftDate(d, 1)) {
      current = routineDayState(t, d, today, weekStart) === 'over' ? 0 : current + 1;
      best = Math.max(best, current);
    }
    return { streak: current, best, unit: 'day', total, onTime: null };
  }
  // A chore has no streak (what's done is what counts): when it's due, and how often on time.
  if (r.kind === 'chore' && !(o.type === 'every' && o.from === 'done'))
    return { streak: null, best: null, unit: null, total, onTime: null };
  if (o.type === 'every' && o.from === 'done') {
    const times = doneTimes(t);
    const onTime = { count: times.filter((x) => x.onTime).length, of: times.length };
    if (r.kind === 'chore') return { streak: null, best: null, unit: null, total, onTime };
    let current = 0;
    let best = 0;
    for (const x of times) {
      current = x.onTime ? current + 1 : 1;
      best = Math.max(best, current);
    }
    // Overdue now (not today's due date: that's still open) ends it.
    if (today > nextDueDate(t)!) current = 0;
    return { streak: current, best, unit: 'time', total, onTime };
  }
  const { current, best } = periodRuns(t, today, weekStart);
  const unit: StreakUnit = o.type === 'times' ? o.per : o.n === 1 ? o.unit : 'interval';
  return { streak: current, best, unit, total, onTime: null };
}

// Who ---------------------------------------------------------------------------------------

/** Someone's credit for a day: who it counts for (a check-in's `for`, else whose log it is). */
export interface Credit {
  date: string;
  member: string;
  /** Whose log it's in: who logged it */
  by: string;
}

/**
 * Every day someone did the routine (their target reached), credited to whom it counts for: a
 * check-in's `for`, else the person whose log it is. `byPerson`: a resolved habit's. Sorted by
 * date (then member).
 */
export function credits(byPerson: Record<string, HabitDays>, amount: HabitAmount = ONCE): Credit[] {
  const out: Credit[] = [];
  for (const [by, days] of Object.entries(byPerson))
    for (const [date, c] of Object.entries(days))
      if (timesIn(c.count, amount) >= 1) out.push({ date, member: c.for ?? by, by });
  return out.sort((a, b) =>
    a.date === b.date
      ? a.member < b.member
        ? -1
        : a.member > b.member
          ? 1
          : 0
      : a.date < b.date
        ? -1
        : 1,
  );
}

/** Who did it last and when ("Last: Kathi, 25 days ago"), or null when nobody has. */
export function lastBy(h: {
  byPerson: Record<string, HabitDays>;
  routine: Routine;
}): Credit | null {
  const all = credits(h.byPerson, h.routine.amount);
  return all.at(-1) ?? null;
}

/**
 * Whose turn a chore is: Taking turns: whoever of those in did it longest ago (never counts as
 * longest ago; ties go to the first in `members`' order), so doing it for someone on their turn
 * (`for`) moves it on and doing it yourself on theirs doesn't. Always one person: them.
 * Anyone (or no one in): null. `inList`: the list's members now, when known: someone who left
 * it (or a routine moved from another list) gets no turn.
 */
export function turnOf(
  h: { byPerson: Record<string, HabitDays>; routine: Routine },
  inList?: readonly string[],
): string | null {
  const who = h.routine.who;
  if (!who || who.mode === 'anyone') return null;
  if (who.mode === 'one') return who.person;
  const last = new Map<string, string>();
  for (const c of credits(h.byPerson, h.routine.amount)) last.set(c.member, c.date);
  let turn: string | null = null;
  for (const m of who.members)
    if (!inList || inList.includes(m))
      if (turn === null || (last.get(m) ?? '') < (last.get(turn) ?? '')) turn = m;
  return turn;
}
