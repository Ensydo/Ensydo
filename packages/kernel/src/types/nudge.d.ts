import { DEFAULT_NUDGE, MISSED_IN_A_ROW, NUDGE_ITEM } from '../data/nudge';
export { DEFAULT_NUDGE, MISSED_IN_A_ROW, NUDGE_ITEM };
import { type WeekStart } from './habits';
import type { SpaceInfo } from './protocol';
import type { LocalRecord } from './sync/storage';
/** On which days it comes */
export type NudgeDays = 'off' | 'daily' | 'weekdays';
export interface NudgeSetting {
  days: NudgeDays;
  /** "HH:mm", local wall-clock time */
  time: string;
}
/** The user's nudge setting, from their settings record (missing or unknown: the default) */
export declare function nudgeSettingOf(
  fields:
    | {
        overdueNudge?: string;
        overdueNudgeTime?: string;
      }
    | null
    | undefined,
): NudgeSetting;
/** The setting, from the records (the personal space's settings record) */
export declare function nudgeSetting(records: Iterable<LocalRecord>): NudgeSetting;
/** An overdue task: open and started on an earlier day, or past its deadline (Today's Overdue) */
export interface OverdueTask {
  id: string;
  spaceId: string;
  title: string;
  priority: number;
  /** The date it's been overdue since: its start or its deadline, whichever is earlier */
  since: string;
}
/** A routine behind: a chore past due, or a Do routine with its last due days missed */
export interface BehindRoutine {
  id: string;
  spaceId: string;
  name: string;
  /** 'due': a chore, `days` past its due date; 'missed': `days` due days missed in a row */
  why: 'due' | 'missed';
  days: number;
}
export interface Overdue {
  /** The oldest first, then higher priority */
  tasks: OverdueTask[];
  /** The longest behind first */
  routines: BehindRoutine[];
}
/**
 * (6p0xZrPZ) The lists this user only watches (a viewer: someone else's routine): nothing in them
 * is theirs to catch up on, so the nudge leaves them out.
 */
export declare function watchedLists(
  spaces: readonly Pick<SpaceInfo, 'id' | 'kind' | 'role'>[],
): ReadonlySet<string>;
/**
 * What's overdue on the morning of `date` ("YYYY-MM-DD"): open tasks started on an earlier day or
 * past their deadline, chores past due, Do routines with their last MISSED_IN_A_ROW due days
 * missed. For a later day, as if nothing were done or checked in until then.
 */
export declare function overdueOn(
  records: Iterable<LocalRecord>,
  date: string,
  weekStart?: WeekStart,
  /** The lists this user only watches (`watchedLists`): left out */
  watched?: ReadonlySet<string>,
): Overdue;
/** One morning's nudge: when, and the day */
export interface NudgeTime {
  at: Date;
  date: string;
}
/**
 * When the nudge comes after `now`, over the next `days` days (today's too, if its time is still
 * to come): on the days the setting picks, at its time, when something is overdue then (as the
 * records are now). Once something is, it stays so until it's done, so only the first such
 * morning is worked out; every later one has a nudge too.
 */
export declare function nudgeTimes(
  records: Iterable<LocalRecord>,
  now?: number,
  weekStart?: WeekStart,
  days?: number,
  setting?: NudgeSetting,
  /** The lists this user only watches (`watchedLists`): left out */
  watched?: ReadonlySet<string>,
): NudgeTime[];
/** A nudge with what's overdue that morning (the Android app's snapshot carries its text) */
export interface Nudge extends NudgeTime {
  overdue: Overdue;
}
/** `nudgeTimes`, each with what's overdue then */
export declare function nudges(
  records: Iterable<LocalRecord>,
  now?: number,
  weekStart?: WeekStart,
  days?: number,
  setting?: NudgeSetting,
  /** The lists this user only watches (`watchedLists`): left out */
  watched?: ReadonlySet<string>,
): Nudge[];
