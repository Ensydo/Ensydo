import { AMOUNT_UNITS, MAX_DAY_AMOUNT, ONCE, ROUTINE_KINDS, WHO_MODES } from '../data/routines';
export { AMOUNT_UNITS, MAX_DAY_AMOUNT, ONCE, ROUTINE_KINDS, WHO_MODES };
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
import { type HabitData, type HabitDays, type WeekStart } from './habits';
import type { HabitAmount, HabitFields, HabitGoal } from './schema';
/** build = Do (Tun), avoid = Avoid (Aufhören), chore = Chore (Aufgabe) */
export type RoutineKind = (typeof ROUTINE_KINDS)[number];
export type Period = 'day' | 'week' | 'month';
/** How often, as the apps use it (stored loosely as `HabitOftenFields`). */
export type HabitOften =
  /** `count` times a `per` (on `days` only, 0 = Sunday, for `per: 'day'`); Avoid: at most */
  | {
      type: 'times';
      per: Period;
      count: number;
      days?: number[];
    }
  /** Once every `n` `unit`s: in blocks from the start date ('schedule') or after it's done */
  | {
      type: 'every';
      n: number;
      unit: Period;
      from: 'schedule' | 'done';
    };
export type WhoMode = (typeof WHO_MODES)[number];
/** Who does a chore in a shared list */
export type HabitWho =
  | {
      mode: 'anyone';
    }
  /** `members`: who's in, in the order shown (ties go to the first) */
  | {
      mode: 'turns';
      members: string[];
    }
  | {
      mode: 'one';
      person: string;
    };
export interface Routine {
  kind: RoutineKind;
  often: HabitOften;
  amount: HabitAmount;
  /** For chores in a list; null elsewhere (or not set) */
  who: HabitWho | null;
}
/** What the routine functions need: a resolved habit's `data` (`HabitData` with its routine). */
export type RoutineTrack = HabitData;
/** A sensible tap step for a unit (the editor's default; the user can change it). */
export declare function defaultStep(unit: string): number;
/** Minutes as hours and minutes, for "1 h 30" */
export declare const hoursMinutes: (min: number) => {
  h: number;
  m: number;
};
/**
 * The `goal` to store next to `often`, for clients that only know `goal`: the same goal where
 * the old shape has it, else the closest plain one. Avoid and chores come out as a plain daily
 * or weekly routine there (the best those clients can show).
 */
export declare function goalFor(kind: RoutineKind, often: HabitOften): HabitGoal;
/**
 * A habit's routine from its fields. Missing or unknown parts take their defaults: kind
 * 'build', how often from `goal`, once, anyone. `stamps` (the record's `t`/`ts`): a Do
 * routine's `goal` changed after its `often` (by a client that only knows `goal`) wins.
 * What a kind can't have is put right: Avoid counts times (a limit, 'every' becomes "never").
 * A chore takes any how often a Do routine can (chores needed more
 * options, like habits; before, always every N after it's done).
 */
export declare function routineOf(
  f: Pick<HabitFields, 'goal' | 'kind' | 'often' | 'amount' | 'who'>,
  stamps?: {
    t: string;
    ts?: Record<string, string>;
  },
): Routine;
/** Days from `a` to `b` (negative when `b` is before) */
export declare const daysBetween: (a: string, b: string) => number;
/** `n` months after `date`, on the same day or the month's last when it's shorter. */
export declare function addMonths(date: string, n: number): string;
/** `n` days, weeks or months after `date` */
export declare function addInterval(date: string, n: number, unit: Period): string;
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
export declare function periodOf(
  t: RoutineTrack,
  date: string,
  weekStart?: WeekStart,
): DateRange | null;
/**
 * How much of a day's goal is done: `amount` (in the unit) of `need`. For a goal of N times a
 * day, `need` is N × the target ("Twice a day" with 1 times: 2); otherwise one target. Avoid:
 * the day's slips against its limit (per day; 0 for longer limits: see `periodProgress`).
 * `fraction` (0–1) fills the ring.
 */
export declare function dayProgress(
  t: RoutineTrack,
  date: string,
): {
  amount: number;
  need: number;
  fraction: number;
};
/**
 * Where a period stands: Do: `times` done of `need` (skipped days lower it, like weeks did);
 * Avoid: `amount` slipped of the limit (`need`, in the unit), `met` while within it. Null for
 * routines without periods (every N after it's done). Counts days up to `upTo` only
 * (default: all).
 */
export declare function periodProgress(
  t: RoutineTrack,
  date: string,
  weekStart?: WeekStart,
  upTo?: string,
):
  | (DateRange & {
      times: number;
      amount: number;
      need: number;
      met: boolean;
    })
  | null;
/**
 * When a routine counted from its last time (a chore, or every N after it's done) is due next:
 * N days / weeks / months after the last time it was done before `before` (default: ever; for
 * Do a skipped day counts from there too), or its start when never done. Null for others.
 */
export declare function nextDueDate(t: RoutineTrack, before?: string): string | null;
/**
 * A chore's (or every-N-after-done routine's) due date against today: `in` days until it's due
 * (0: today, negative: that many days overdue, as "2 days overdue"). Null for others.
 */
export declare function dueIn(t: RoutineTrack, today: string): number | null;
/**
 * Whether the routine is something to do on `date` (Today's list): Do on its days, while its
 * period's goal isn't met by the days before (a weekly goal shows until it's met), or once it's
 * due; chores once due (counted from the days before, so the day it's done it stays, done);
 * Avoid never (it isn't a to-do). Days before it started aren't due.
 */
export declare function isDueOn(t: RoutineTrack, date: string, weekStart?: WeekStart): boolean;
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
export declare function routineDayState(
  t: RoutineTrack,
  date: string,
  today: string,
  weekStart?: WeekStart,
): RoutineDayState;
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
  onTime: {
    count: number;
    of: number;
  } | null;
}
/** A routine's numbers for its card and details (streak / days without, totals, on time). */
export declare function routineStats(
  t: RoutineTrack,
  today: string,
  weekStart?: WeekStart,
): RoutineStats;
/**
 * Where + was let go for a new routine: right before or after one, or in a category, after its
 * last. `category` with a routine: among which category's it's shown ('': none's, or on Today,
 * which shows every list's in one block): the new one is the user's own, in that category.
 * Without: in a list, and the new one goes into the routine's.
 */
export type RoutineSpot =
  { routine: string; before: boolean; category?: string } | { category: string };
/** A new routine's place: its list (null: the user's own), its category and its order key */
export interface RoutinePlace {
  listId: string | null;
  category: string | null;
  order: string;
}
/**
 * The place `spot` stands for among the view's habits (in their order); `lists`: the IDs of those a
 * new routine can go into. Null when the routine it was let go by is gone: the new one goes to the
 * end.
 */
export declare function placeAt(
  habits: readonly {
    id: string;
    listId?: string | null;
    category?: string | null;
    order: string;
  }[],
  lists: readonly string[],
  spot: RoutineSpot,
): RoutinePlace | null;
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
export declare function credits(
  byPerson: Record<string, HabitDays>,
  amount?: HabitAmount,
): Credit[];
/** Who did it last and when ("Last: Sam, 25 days ago"), or null when nobody has. */
export declare function lastBy(h: {
  byPerson: Record<string, HabitDays>;
  routine: Routine;
}): Credit | null;
/**
 * Whose turn a chore is: Taking turns: whoever of those in did it longest ago (never counts as
 * longest ago; ties go to the first in `members`' order), so doing it for someone on their turn
 * (`for`) moves it on and doing it yourself on theirs doesn't. Always one person: them.
 * Anyone (or no one in): null. `inList`: the list's members now, when known: someone who left
 * it (or a routine moved from another list) gets no turn.
 */
export declare function turnOf(
  h: {
    byPerson: Record<string, HabitDays>;
    routine: Routine;
  },
  inList?: readonly string[],
): string | null;
/** What a tap needs of a habit as the view resolves it. */
export interface TappedHabit {
  listId?: string | null;
  mode?: string;
  routine: Routine;
  data: RoutineTrack;
  byPerson: Record<string, HabitDays>;
}
/**
 * What a day's check-in becomes. `for`: whom it's for (null: the user); absent: as it is. `own` and
 * `tapped`: an Undo's, how much of the day was the user's before the tap and after it
 * (`dayAsItWas`).
 */
export interface DayChange {
  count: number;
  skipped: boolean;
  for?: string | null;
  own?: number;
  tapped?: number;
}
/**
 * What a tap on the ring writes for a day. Do and chores: one step more, and back to nothing once
 * the goal is reached (as counts started over). Avoid: one step of slips more (asked first, see
 * `tapPlan`). Never past MAX_DAY_AMOUNT. A chore's tap is done by the user (`for: null`): `for`
 * stays on the day until set again.
 */
export declare function tapChange(h: TappedHabit, date: string): DayChange;
/**
 * A calendar's tap on a plain routine's day (counted in times): not done → done (with the day's
 * whole count) → skipped → nothing; a chore done → nothing (it has no skipped days).
 */
export declare function cycleDay(h: TappedHabit, date: string): DayChange;
/**
 * What a tap on a day of a routine's history does: a plain once-a-day routine cycles
 * (`cycleDay`); counts, amounts and Avoid's slips open the day's Add sheet ('edit').
 */
export declare function dayTap(h: TappedHabit, date: string): DayChange | 'edit';
/**
 * What a tap on a routine's ring does: Avoid asks "Log a slip" first; a chore in a list shared
 * with others asks "Who did it?" when it completes the day on someone else's turn; anything else
 * writes, and a chore completed by the user in a shared list says so in a toast ("Done by you ·
 * Change"). `people`: the list's, the user first.
 */
export type TapPlan =
  { ask: 'slip' } | { ask: 'who'; turn: string } | { write: DayChange; toast: boolean };
export declare function tapPlan(
  h: TappedHabit,
  date: string,
  me: string,
  people?: readonly string[],
): TapPlan;
/**
 * Whose turn it is once `member` is credited for `date`: the "Who did it?" choices say what
 * happens to the turn.
 */
export declare function turnAfter(
  h: TappedHabit,
  date: string,
  member: string,
  me: string,
  people?: readonly string[],
): string | null;
/**
 * The day as the habit has it before a tap on its ring (`tapChange`), as the toast's Undo writes it
 * back: its count and skip, whom the user `me`'s own check-in was for when it's `credited` (else
 * `for` stays as it is then), and how much of it was theirs before the tap and after it: what
 * others, or the user on another device, check in meanwhile stays.
 */
export declare function dayAsItWas(
  h: TappedHabit,
  date: string,
  me: string,
  credited?: boolean,
): DayChange;
