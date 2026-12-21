import { PRIORITY_NAMES } from '../data/tasks';
export { PRIORITY_NAMES };
import { type Word } from './match';
import { Picks } from './picks';
import type { Due } from './schema';
import type { List, Section, Task, View } from './view';
/** Comments by others that this user hasn't read yet. */
export declare const unreadComments: (
  task: Task,
  me: string | undefined,
) => import('./view').Comment[];
/** The section a task shows in: its own, or none when it has none or its section is gone. */
export declare const sectionKey: (
  t: Pick<Task, 'section'>,
  known: ReadonlySet<string>,
) => string | null;
/**
 * A subtask in another section than its parent (3sjHeZGe, option D): it shows there as a row of
 * its own, its parent named on it ("↰ <parent>"), instead of under its parent. Only while both
 * are open: a completed one shows under its parent, and so do the open subtasks of a completed
 * task (in Completed, with it).
 */
export declare function isApart(
  t: Pick<Task, 'section' | 'completedAt'>,
  parent: Pick<Task, 'section' | 'completedAt'> | null | undefined,
  known: ReadonlySet<string>,
): boolean;
/**
 * The subtasks drawn under `parent` in a list grouped by section: those in its section (and the
 * completed ones). The others show in their own sections (`isApart`).
 */
export declare function subtasksWith<T extends Pick<Task, 'section' | 'completedAt'>>(
  parent: Pick<Task, 'section' | 'completedAt'>,
  kids: readonly T[],
  known: ReadonlySet<string>,
): readonly T[];
/**
 * Where a task's open subtasks in other sections are, for the line under it ("1 in Doing · 1 in
 * Review"): by section, in the list's order, those with one or more; empty when all are with it.
 */
export declare function subtasksAway(
  parent: Pick<Task, 'section' | 'completedAt'>,
  kids: readonly Pick<Task, 'section' | 'completedAt'>[],
  sections: readonly Section[],
): {
  section: Section | null;
  count: number;
}[];
/**
 * A list's open tasks grouped by section: those without one (or whose section is gone) first.
 * Top-level tasks, and subtasks in another section than their parent (`isApart`); the others
 * show under their parent.
 */
export declare function sectionGroups(list: List): {
  section: Section | null;
  tasks: Task[];
}[];
/**
 * Where a new task goes: after the last top-level task of the list's section `section` (null:
 * those without one), done ones too, so tasks added one after another keep the order they were
 * typed in (ZxXsCbuv).
 */
export declare function orderAtEnd(list: List, section?: string | null): string;
/** Whole days until something deleted at `deletedAt` is purged. */
export declare function daysLeft(deletedAt: string, trashDays: number, now?: number): number;
/** Share of a list's top-level tasks (not notes) that are done, 0..1; an empty list is 0. */
export declare function listProgress(list: Pick<List, 'open' | 'done'>): number;
/**
 * The date that matters for sorting and grouping by date: a deadline, or the start date (a
 * started task counts as today), whichever comes first.
 */
export declare function whenOf(t: Task, today?: string): Due | null;
/** A deadline that's passed: the only date shown red (a start date that's passed reads amber). */
export declare const missedDeadline: (t: Task, today?: string) => boolean;
/**
 * Overdue in Today: open and started on an earlier day, or past its deadline. A missed deadline
 * reads red, a start date that's passed amber (still a plan, not a promise broken).
 */
export declare const overdueTask: (t: Task, today?: string) => boolean;
/** The date a task has been overdue since: its start or its deadline, whichever came first. */
export declare const overdueSince: (t: Task) => Due | null;
/** Tags as they're compared: "#Work" and "work" are the same tag. */
export declare function tagKey(tag: string): string;
/**
 * Every tag on a task that isn't in the trash, with the number of open tasks carrying it, by
 * name. The spelling shown is the first one found.
 */
export declare function allTags(view: View): {
  tag: string;
  open: number;
}[];
/**
 * Open tasks with a tag or a tag inside it ("work" includes "work/meeting"), by due date (tasks
 * without one last), then priority.
 */
export declare function taggedTasks(view: View, tag: string, today?: string): Task[];
/** The task has the tag or a tag inside it ("work" includes "work/meeting"): in the tag's view. */
export declare function taggedWithin(t: Task, tag: string): boolean;
/**
 * Open tasks assigned to a user, by due date. `member` says whether they're in a task's list (an
 * assignee who isn't, left on a task moved out of a shared list, doesn't count).
 */
export declare function assignedTasks(
  view: View,
  userId: string,
  member?: (listId: string, userId: string) => boolean,
  today?: string,
): Task[];
/** Adds a tag unless the task has it already (in any spelling). */
export declare function withTag(tags: string[], tag: string): string[];
/** In Today: started (start date today or earlier), or the deadline is today or past. */
export declare const inToday: (t: Task, today?: string) => boolean;
/** Open tasks for today (see inToday), by date. */
export declare function todayTasks(view: View, today?: string): Task[];
/** Open tasks not in Today yet that start or have a deadline later, by date. */
export declare function upcomingTasks(view: View, today?: string): Task[];
/** In Upcoming: not in Today yet, and starts or has a deadline later. */
export declare const inUpcoming: (t: Task, today?: string) => boolean;
/** Open tasks that can be done now: started or without a start date, and not put off to Someday. */
export declare function anytimeTasks(view: View, today?: string): Task[];
/**
 * Every open note of every list, the most recently changed first (`touched`; ties by ID): the
 * Notes view (1Gbh2nbZ). Notes in archived lists stay out, as their
 * tasks do from the other views.
 */
export declare function noteTasks(view: View): Task[];
/** In Someday: put off, without a start date that's come. */
export declare const inSomeday: (t: Task, today?: string) => boolean;
/** Open tasks put off to Someday (without a start date that's come). */
export declare function somedayTasks(view: View, today?: string): Task[];
/**
 * The completed tasks of every list that `keep` takes, newest first: what a view of tasks
 * (Upcoming, Someday, a tag, …) shows under its Completed filter, as a list does (oA7g6iFw).
 */
export declare function doneTasks(
  view: View,
  keep?: (t: Task) => boolean,
  /**
   * Names what `keep` depends on (the view, the day): with one, a list's completed tasks are
   * looked at again only when they changed, and the same ones come back as the same array (Picks).
   */
  key?: string,
  picks?: Picks,
): Task[];
/**
 * Today's completed tasks, newest first: those of Today's (started or due by today) completed
 * today. One done on an earlier day was that day's, not today's (oA7g6iFw).
 */
export declare function todayDone(view: View, today?: string): Task[];
/** Every open task, grouped by list in the sidebar's order (lists without open tasks left out). */
export declare function allGroups(view: View): {
  list: List;
  tasks: Task[];
}[];
/**
 * Completed tasks of every list (not archived), newest first, grouped by the day completed; the
 * won't-do ones instead with `cancelled`.
 */
export declare function completedGroups(
  view: View,
  cancelled?: boolean,
): {
  day: string;
  tasks: Task[];
}[];
/**
 * Tasks of every list (open ones and recently done), most recently changed first; of the same
 * time, in their lists' order. The first `limit` picked in one pass: sorting all of them took
 * 7–14 ms of every read of a 10k-task account at 4× CPU (the phone's Go to card, JSixEdrs). Each
 * list's own first `limit` is kept until its tasks change, so after an edit only that list is
 * walked again: walking all of them took 5–8 ms of every open, close and check off at 20,000 tasks
 * (the Go to card is kept built, hcelZL42).
 */
export declare function recentTasks(view: View, limit?: number): Task[];
/** Lists (any, e.g. the archived too) whose name has every word of the query (match.ts). */
export declare function searchLists<
  T extends {
    name: string;
  },
>(lists: T[], query: string): T[];
/** The tags to show for a query: those whose name has what's typed (with or without its #). */
export declare function searchTags<
  T extends {
    tag: string;
  },
>(tags: T[], query: string): T[];
/**
 * What search reads of a task: core's `Task` and the CLI's own (apps/cli view.ts) both have it.
 * Ties go to the recently changed (`touched`, HLC) or, done ones, recently completed.
 */
export interface Searchable {
  title: string;
  body: string;
  tags: string[];
  completedAt: string | null;
  touched?: string;
  checklist: {
    text: string;
  }[];
  /** Files: their names, and their text where read (lIxlBTvj) */
  attachments: {
    name: string;
    text?: string;
  }[];
  comments: {
    body: string;
    attachments?: {
      name: string;
      text?: string;
    }[];
  }[];
}
/** The parts of a task search looks in, best first: title, tags, description, comments */
export declare function searchFields(t: Searchable): [string, string, string, string];
/**
 * Gets a task ready for search ahead of time (folds its text, kept while the task object is the
 * same), so the first letter typed needn't fold every task (X5I8Y5Dw). Cheap once done: the app
 * calls it for every task in idle moments.
 */
export declare function prepareSearch(t: Searchable): void;
/**
 * About how many places outside its title the words are in a task (comments, description,
 * checklist, files, tags), at most `cap` (match.ts `countHits`): the found task's "+N".
 */
export declare function countMatches(t: Searchable, words: Word[], cap?: number): number;
/**
 * Tasks whose title, description, checklist, file names, tags or comments contain every word of
 * the query (match.ts: any case and accents, ß, umlauts as ae/oe/ue; a typo per long word when
 * nothing matches without), open ones first, best matches first (`score`), then the recently
 * changed, then in the given order. With the words as used, typos allowed or not, for marking
 * them (apps/web search-hits.ts). Runs on the decrypted local data: the server can't search.
 */
export declare function searchTasks<T extends Searchable>(
  tasks: T[],
  query: string,
): {
  tasks: T[];
  words: Word[];
};
/** `searchTasks` over a view's lists, open and done */
export declare function search(view: View, query: string): Task[];
/**
 * New order keys after moving task `id` to position `to` among `tasks` (in display order); `id`
 * may come from elsewhere (another section). Usually one key between the new neighbours; if they
 * tie (two devices added tasks at the same spot), every task gets a fresh key.
 */
export declare function reorder(
  tasks: readonly {
    id: string;
    order: string;
  }[],
  id: string,
  to: number,
): {
  id: string;
  order: string;
}[];
/** Pinned tasks, in the order they were pinned. */
export declare function pinnedTasks<T extends Pick<Task, 'id' | 'pinnedAt'>>(tasks: T[]): T[];
type RowTask = Pick<Task, 'id' | 'order' | 'pinnedAt' | 'section' | 'parent' | 'completedAt'>;
/** A row of a list as the app shows it by default (see `listRows`). */
export interface ListRow<T> {
  /** The section's ID; null for the pinned tasks and those without a section */
  section: string | null;
  pinned: boolean;
  /** 0 for a top-level task, 1 for its subtasks, and so on */
  depth: number;
  task: T;
  /** A subtask shown in its own section, away from its parent (`isApart`): the parent's ID */
  apart?: string;
}
/**
 * A list's tasks (any subset of them) in the app's default layout, grouped by section in manual
 * order: pinned tasks first in the order they were pinned, then those without a section (or
 * whose section is gone), then each section's. Subtasks follow their parent, open ones first,
 * each by order; one whose parent isn't among `tasks` is shown at the top level, and an open one
 * in another section than its open parent in its own section, with `apart` (`isApart`).
 */
export declare function listRows<T extends RowTask>(
  sections: readonly Pick<Section, 'id'>[],
  tasks: T[],
): ListRow<T>[];
export {};
