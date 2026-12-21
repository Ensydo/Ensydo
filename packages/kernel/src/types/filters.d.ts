import { DATE_PRESETS, NOBODY } from '../data/filters';
export { DATE_PRESETS, NOBODY };
import type { FilterDate, FilterRules } from './schema';
import type { Task, View } from './view';
/**
 * Saved filters: rules over a task's tags, list, priority, dates, assignee and status. Rules of
 * different kinds all have to hold; within one kind any value does (tags: every one with
 * `tagsAll`). A missing or empty kind doesn't narrow. Evaluated on the client; the server only
 * sees the encrypted record.
 */
export interface FilterContext {
  /** Today as YYYY-MM-DD */
  today: string;
  /** The user ID of whoever looks, for the "me" assignee */
  me?: string | null;
}
/**
 * A date against a preset. "Next 7 days" is today through the sixth day after, "later" what
 * comes after that; "overdue" is before today.
 */
export declare function dateMatches(
  date: string | null,
  preset: FilterDate,
  today: string,
): boolean;
/** The rules narrow something (a filter without rules would match every open task). */
export declare const hasRules: (rules: FilterRules) => boolean;
/**
 * An assignee filter's choice of one person: their tasks only (`in`) or everything but theirs
 * (`out`). The key `none` stands for nobody: `in` takes the unassigned tasks, `out` the assigned
 * ones.
 */
export type AssigneePick = 'in' | 'out';
/**
 * Whether a task assigned to `assignee` (null: nobody) passes the picks: assigned to one of the
 * people taken in (if any are), and to none of those left out.
 */
export declare function assigneeMatches(
  assignee: string | null,
  picks: ReadonlyMap<string, AssigneePick>,
): boolean;
/**
 * A saved filter's assignees as picks: `me`, `none` or a user ID; a leading `!` leaves them out
 * (`!me`: not assigned to me). The later of two entries for one key wins.
 */
export declare function parseAssignees(entries: readonly string[]): Map<string, AssigneePick>;
/** Picks as a saved filter's assignees (`parseAssignees` backwards) */
export declare const formatAssignees: (picks: ReadonlyMap<string, AssigneePick>) => string[];
/** The next state of a pick when it's chosen again: off → in → out → off */
export declare const cyclePick: (p: AssigneePick | undefined) => AssigneePick | undefined;
/** Whether a task satisfies the rules (the parent of a subtask isn't looked at). */
export declare function matchesFilter(task: Task, rules: FilterRules, ctx: FilterContext): boolean;
/** The tasks of the lists (not in the trash) that match, in the lists' order. */
export declare function filterTasks(view: View, rules: FilterRules, ctx: FilterContext): Task[];
