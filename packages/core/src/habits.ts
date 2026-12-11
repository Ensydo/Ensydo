import { timeOf } from './merge';
import { routineOf, type Routine } from './routines';
import { isPersonalOnly } from './schema';
import type {
  HabitCheckin,
  HabitFields,
  HabitGoal,
  HabitLogFields,
  HabitMode,
  HabitPrefsFields,
  Stamped,
} from './schema';
import type { LocalRecord } from './sync/storage';

/** Habit statistics. Dates are local calendar dates (YYYY-MM-DD), compared as strings. */

/**
 * Check-ins by local date: how much (in the routine's unit), skipped, and in one person's days
 * (`byPerson`) whom they're credited to when it's someone else (`for`, a user ID; only there
 * when set).
 */
export type HabitDays = Record<string, { count: number; skipped: boolean; for?: string }>;

/**
 * What the statistics need of a habit. `routine` (kind, how often, how much, who: routines.ts)
 * is there for resolved habits; without it, `goal` stands for a plain Do routine.
 */
export type HabitData = {
  goal: HabitGoal;
  startDate: string;
  checkins: HabitDays;
  routine?: Routine;
};

type DayEntries = Record<string, HabitCheckin> | undefined;

/**
 * Day maps merged as a sync would: each day's count and skipped from whichever map set it last.
 * One person's check-ins come from several records (a log per year, a second log a restored
 * backup made), so they're read as one.
 */
export function mergeDays(maps: DayEntries[]): HabitDays {
  const best = new Map<
    string,
    { count: [number, string]; skipped: [boolean, string]; for: [string | null, string] }
  >();
  for (const map of maps)
    for (const [date, e] of Object.entries(map ?? {})) {
      const day = best.get(date) ?? { count: [0, ''], skipped: [false, ''], for: [null, ''] };
      const s = e as Stamped;
      const ct = timeOf(s, 'count');
      if (ct > day.count[1]) day.count = [e.fields.count ?? 0, ct];
      const st = timeOf(s, 'skipped');
      if (st > day.skipped[1]) day.skipped = [e.fields.skipped ?? false, st];
      const ft = timeOf(s, 'for');
      if (ft > day.for[1]) day.for = [e.fields.for ?? null, ft];
      best.set(date, day);
    }
  const out: HabitDays = {};
  for (const [date, d] of best)
    if (d.count[0] > 0 || d.skipped[0])
      out[date] = {
        count: d.count[0],
        skipped: d.skipped[0],
        ...(d.for[0] ? { for: d.for[0] } : {}),
      };
  return out;
}

/**
 * Everyone's days added up: a Together habit's (and a chore's) one track. Skipped when anyone
 * skipped it. Whom a day is credited to stays in `byPerson` (routines.ts, credits).
 */
export function sumDays(people: HabitDays[]): HabitDays {
  const out: HabitDays = {};
  for (const days of people)
    for (const [date, c] of Object.entries(days)) {
      const was = out[date] ?? { count: 0, skipped: false };
      out[date] = { count: was.count + c.count, skipped: was.skipped || c.skipped };
    }
  return out;
}

/** A habit's records: the habit, this user's habitPrefs for it, and its habitLogs. */
export interface HabitParts {
  id: string;
  spaceId: string;
  /** The list it's in (its space), null for a personal habit */
  listId: string | null;
  fields: HabitFields & {};
  /**
   * The habit record's timestamps (`t`, `ts`), when known: tell whether an older client changed
   * `goal` after `often` was written (routineOf)
   */
  stamps?: { t: string; ts?: Record<string, string> };
  prefs: Stamped<HabitPrefsFields> | null;
  logs: HabitLogFields[];
}

/** A habit as the apps show it, from its parts (`resolveHabit`). */
export interface ResolvedHabit {
  id: string;
  /** The personal space, or the list's */
  spaceId: string;
  /** The list it's in, null for a personal one */
  listId: string | null;
  fields: HabitFields;
  /** Kind, how often, how much and who (routines.ts); old habits: a Do routine of their goal */
  routine: Routine;
  /** In a list: whose check-ins count; a chore's are always everyone's ('together') */
  mode: HabitMode;
  /** Each of us: user IDs of who's in (in order of their IDs) */
  joined: string[];
  /** Whether this user takes part: their own habit, a Together one, or an Each one they joined */
  takesPart: boolean;
  /**
   * Whether this user checks it in themselves: their own habit, or one in a list they have
   * check-ins of their own in (not one they only watch). The streak reminder's (wfDP03qW).
   */
  mine: boolean;
  /** This user's own parts */
  reminders: string[];
  order: string;
  category: string | null;
  archivedAt: string | null;
  /** The track this user sees: their own; a Together habit's (or a chore's) adds up everyone's */
  data: HabitData & { routine: Routine };
  /** Each person's own days, by user ID (a personal habit's: only the owner's, under '') */
  byPerson: Record<string, HabitDays>;
}

/**
 * A personal value from habitPrefs. Habits from before them kept these in the habit record:
 * foldOldHabits (repo.ts) moved them over, so they aren't read there.
 */
const personal = <K extends 'reminders' | 'order' | 'category' | 'archivedAt'>(
  parts: HabitParts,
  name: K,
): HabitPrefsFields[K] | undefined => parts.prefs?.fields[name];

/**
 * A habit with its check-ins and this user's parts. `me` is this user's ID (their personal
 * space): an Each-of-us habit shows their track. A personal habit's check-ins are all its
 * owner's, whoever's log they're in.
 */
export function resolveHabit(parts: HabitParts, me: string | null): ResolvedHabit {
  const f = parts.fields;
  const listId = parts.listId;
  const routine = routineOf(f, parts.stamps);
  // Who does it only means something in a list.
  if (!listId) routine.who = null;
  // A chore has one track, whoever does it (Who says whose turn it is).
  const mode: HabitMode = listId && routine.kind !== 'chore' ? (f.mode ?? 'together') : 'together';
  const joined = Object.entries(f.joined ?? {})
    .filter(([, j]) => j.fields.on)
    .map(([user]) => user)
    .sort();
  const logsOf = new Map<string, DayEntries[]>();
  for (const log of parts.logs) {
    const user = listId ? log.user : '';
    logsOf.set(user, [...(logsOf.get(user) ?? []), log.days]);
  }
  const byPerson: Record<string, HabitDays> = {};
  for (const [user, maps] of logsOf) byPerson[user] = mergeDays(maps);
  const checkins = !listId
    ? (byPerson[''] ?? {})
    : mode === 'together'
      ? sumDays(Object.values(byPerson))
      : (byPerson[me ?? ''] ?? {});
  return {
    id: parts.id,
    spaceId: parts.spaceId,
    listId,
    fields: f,
    routine,
    mode,
    joined,
    takesPart: !listId || mode === 'together' || (!!me && joined.includes(me)),
    mine: !listId || (!!me && Object.keys(byPerson[me] ?? {}).length > 0),
    reminders: personal(parts, 'reminders') ?? [],
    order: personal(parts, 'order') ?? f.order,
    category: personal(parts, 'category') ?? null,
    archivedAt: personal(parts, 'archivedAt') ?? null,
    data: { goal: f.goal, startDate: f.startDate, checkins, routine },
    byPerson,
  };
}

/**
 * Every habit among the records, resolved (`resolveHabit`), by ID; those in the trash too.
 * `me` defaults to the space of a personal-only record among them (habitPrefs, reminderSeen,
 * ...: only ever in the user's personal space); without one, every habit reads as personal.
 */
export function resolveHabits(
  records: Iterable<LocalRecord>,
  me?: string | null,
): Map<string, ResolvedHabit> {
  const habits = new Map<string, Omit<HabitParts, 'prefs' | 'logs' | 'listId'>>();
  const prefs = new Map<string, Stamped<HabitPrefsFields>>();
  const logs = new Map<string, { spaceId: string; fields: HabitLogFields }[]>();
  let personalSpace: string | null = me ?? null;
  for (const r of records) {
    const p = r.payload;
    if (p && personalSpace === null && isPersonalOnly(p.type)) personalSpace = r.spaceId;
    if (p?.type === 'habit')
      habits.set(r.id, { id: r.id, spaceId: r.spaceId, fields: p.fields, stamps: p });
    else if (p?.type === 'habitPrefs') {
      prefs.set(p.fields.habit, p);
    } else if (p?.type === 'habitLog')
      logs.set(p.fields.habit, [
        ...(logs.get(p.fields.habit) ?? []),
        { spaceId: r.spaceId, fields: p.fields },
      ]);
  }
  const out = new Map<string, ResolvedHabit>();
  for (const h of habits.values())
    out.set(
      h.id,
      resolveHabit(
        {
          ...h,
          listId: personalSpace === null || h.spaceId === personalSpace ? null : h.spaceId,
          prefs: prefs.get(h.id) ?? null,
          // Only logs in the habit's own space: anyone can name a habit in theirs (Y-D).
          logs: (logs.get(h.id) ?? []).filter((l) => l.spaceId === h.spaceId).map((l) => l.fields),
        },
        personalSpace,
      ),
    );
  return out;
}

const parse = (date: string) =>
  Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The date `n` days after `date` (before, when negative). */
export const shiftDate = (date: string, n: number) => format(parse(date) + n * 86_400_000);
/** 0 = Sunday */
export const weekdayOf = (date: string) => new Date(parse(date)).getUTCDay();
/** 1: weeks start on Monday, 0: on Sunday (a synced setting) */
export type WeekStart = 0 | 1;
/** The first day of `date`'s week: its Monday, or its Sunday */
export const weekOf = (date: string, start: WeekStart = 1) =>
  shiftDate(date, -((weekdayOf(date) + 7 - start) % 7));

const starts = new WeakMap<HabitData, string>();
/** Where its history starts: the start date, or an earlier day filled in later. */
export function firstDay(h: HabitData): string {
  let first = starts.get(h);
  if (first === undefined) {
    first = h.startDate;
    for (const [date, c] of Object.entries(h.checkins))
      if (date < first && (c.count > 0 || c.skipped)) first = date;
    starts.set(h, first);
  }
  return first;
}

/** Whether the habit is to be done on `date` (weekly goals: any day). */
export function isDue(goal: HabitGoal, date: string): boolean {
  return goal.per === 'week' || !goal.days || goal.days.includes(weekdayOf(date));
}

/** How many check-ins make a day done: a weekly goal's days count with one. */
export const dayTarget = (goal: HabitGoal) => (goal.per === 'day' ? goal.count : 1);

export type DayState =
  /** Before the habit started, or after today */
  | 'none'
  /** Not due that day (a weekly goal's days are always due) */
  | 'off'
  | 'skipped'
  | 'done'
  /** Some check-ins, not enough (or today, not done yet) */
  | 'partial'
  | 'open'
  | 'missed';

/** How a day went. Today isn't missed yet: it's open. */
export function dayState(h: HabitData, date: string, today: string): DayState {
  if (date > today) return 'none';
  const c = h.checkins[date];
  const count = c?.count ?? 0;
  if (date < firstDay(h)) return 'none';
  if (count >= dayTarget(h.goal)) return 'done';
  if (c?.skipped) return 'skipped';
  if (!isDue(h.goal, date)) return 'off';
  if (count > 0) return 'partial';
  if (h.goal.per === 'week') return 'none';
  return date === today ? 'open' : 'missed';
}

/** Check-ins in the week starting on `first`, and the goal for it (lowered by skipped days). */
export function weekProgress(h: HabitData, first: string): { count: number; target: number } {
  let count = 0;
  let skipped = 0;
  for (let i = 0; i < 7; i++) {
    const c = h.checkins[shiftDate(first, i)];
    count += c?.count ?? 0;
    if (c?.skipped) skipped++;
  }
  return { count, target: Math.max(0, h.goal.count - skipped) };
}

type Run = { current: number; best: number };

/** Streaks in days (daily goals) or weeks (weekly goals). */
function runs(h: HabitData, today: string, start: WeekStart): Run {
  let current = 0;
  let best = 0;
  const first = firstDay(h);
  if (h.goal.per === 'week') {
    const startWeek = weekOf(first, start);
    const thisWeek = weekOf(today, start);
    for (let w = startWeek; w <= thisWeek; w = shiftDate(w, 7)) {
      const { count, target } = weekProgress(h, w);
      if (count >= target) current++;
      // The first (partial) week and this one (still going) don't break a streak.
      else if (w !== startWeek && w !== thisWeek) current = 0;
      best = Math.max(best, current);
    }
    return { current, best };
  }
  for (let d = first; d <= today; d = shiftDate(d, 1)) {
    const state = dayState(h, d, today);
    if (state === 'done') current++;
    else if (state === 'missed' || state === 'partial') {
      if (d !== today) current = 0;
    }
    best = Math.max(best, current);
  }
  return { current, best };
}

export type HabitStats = {
  /** Days (or weeks, for weekly goals) in a row that met the goal, up to today */
  streak: number;
  best: number;
  unit: 'day' | 'week';
  /** All check-ins */
  total: number;
  /** Share of the last 30 days (12 weeks) that met the goal, 0–1; null without any yet */
  rate: number | null;
};

export function habitStats(h: HabitData, today: string, start: WeekStart = 1): HabitStats {
  const { current, best } = runs(h, today, start);
  const total = Object.values(h.checkins).reduce((n, c) => n + c.count, 0);
  let met = 0;
  let counted = 0;
  if (h.goal.per === 'week') {
    const thisWeek = weekOf(today, start);
    for (let i = 0; i < 12; i++) {
      const w = shiftDate(thisWeek, -7 * i);
      if (shiftDate(w, 6) < firstDay(h)) break;
      const { count, target } = weekProgress(h, w);
      if (count >= target) met++;
      else if (w === thisWeek) continue;
      counted++;
    }
  } else {
    for (let i = 0; i < 30; i++) {
      const state = dayState(h, shiftDate(today, -i), today);
      if (state === 'done') met++;
      else if (state !== 'missed' && state !== 'partial') continue;
      if (i === 0 && state !== 'done') continue;
      counted++;
    }
  }
  return {
    streak: current,
    best,
    unit: h.goal.per,
    total,
    rate: counted ? met / counted : null,
  };
}
