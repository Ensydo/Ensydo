import { type Routine } from './routines';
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
export type HabitDays = Record<
  string,
  {
    count: number;
    skipped: boolean;
    for?: string;
  }
>;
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
export declare function mergeDays(maps: DayEntries[]): HabitDays;
/**
 * Everyone's days added up: a Together habit's (and a chore's) one track. Skipped when anyone
 * skipped it. Whom a day is credited to stays in `byPerson` (routines.ts, credits).
 */
export declare function sumDays(people: HabitDays[]): HabitDays;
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
  stamps?: {
    t: string;
    ts?: Record<string, string>;
  };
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
  data: HabitData & {
    routine: Routine;
  };
  /** Each person's own days, by user ID (a personal habit's: only the owner's, under '') */
  byPerson: Record<string, HabitDays>;
}
/**
 * A habit with its check-ins and this user's parts. `me` is this user's ID (their personal
 * space): an Each-of-us habit shows their track. A personal habit's check-ins are all its
 * owner's, whoever's log they're in.
 */
export declare function resolveHabit(parts: HabitParts, me: string | null): ResolvedHabit;
/**
 * Every habit among the records, resolved (`resolveHabit`), by ID; those in the trash too.
 * `me` defaults to the space of a personal-only record among them (habitPrefs, reminderSeen,
 * ...: only ever in the user's personal space); without one, every habit reads as personal.
 */
export declare function resolveHabits(
  records: Iterable<LocalRecord>,
  me?: string | null,
): Map<string, ResolvedHabit>;
/** The date `n` days after `date` (before, when negative). */
export declare const shiftDate: (date: string, n: number) => string;
/** 0 = Sunday */
export declare const weekdayOf: (date: string) => number;
/** 1: weeks start on Monday, 0: on Sunday (a synced setting) */
export type WeekStart = 0 | 1;
/** The first day of `date`'s week: its Monday, or its Sunday */
export declare const weekOf: (date: string, start?: WeekStart) => string;
/** Where its history starts: the start date, or an earlier day filled in later. */
export declare function firstDay(h: HabitData): string;
/** Whether the habit is to be done on `date` (weekly goals: any day). */
export declare function isDue(goal: HabitGoal, date: string): boolean;
/** How many check-ins make a day done: a weekly goal's days count with one. */
export declare const dayTarget: (goal: HabitGoal) => number;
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
export declare function dayState(h: HabitData, date: string, today: string): DayState;
/** Check-ins in the week starting on `first`, and the goal for it (lowered by skipped days). */
export declare function weekProgress(
  h: HabitData,
  first: string,
): {
  count: number;
  target: number;
};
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
export declare function habitStats(h: HabitData, today: string, start?: WeekStart): HabitStats;
export {};
