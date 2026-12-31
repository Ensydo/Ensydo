import type { ItemValues } from './repo';
import type { Task } from './view';

/** Tasks let go in a part of their list's page: a section, or the pinned ones */
export interface DroppedTasks {
  /** The dragged ones, in the order they were shown in */
  tasks: readonly (Pick<Task, 'id' | 'section' | 'pinnedAt'> & { completedAt?: string | null })[];
  /** The part's tasks in the order shown from before the drag (dragged ones of it included) */
  rows: readonly Pick<Task, 'id' | 'order' | 'pinnedAt'>[];
  /** The index they go to among the rows that aren't dragged */
  to: number;
  /** Into Pinned */
  pinned?: boolean;
  /** Else into this section (null: the tasks without one) */
  section?: string | null;
  /** In manual order: they take their place in it (sorted, the sorting places them) */
  manual?: boolean;
  /** A subtask dragged out of its parent: a task of its own */
  out?: boolean;
  now: number;
}
/**
 * The fields a drop changes, for `updateItems`: those of the dragged ones, and the order of others
 * when two had the same and the part had to be numbered anew. None: they're where they were.
 */
export declare function dropTasks(
  drop: DroppedTasks,
): { id: string; changes: Partial<ItemValues> }[];
/**
 * What puts a task on `date` (null: no date), keeping its time. One with only a deadline: that's
 * its date; a deadline before the new start moves along.
 */
export declare function dayChanges(
  task: Pick<Task, 'start' | 'deadline'>,
  date: string | null,
): Partial<ItemValues>;
/** The group of a grouped view a task is dropped into ({}: one that says nothing about it) */
export type IntoGroup =
  | { evening: true }
  /** A day (null: no date) */
  | { day: string | null }
  /** After the next seven days */
  | { later: true }
  | { priority: number }
  /** A tag as spelled in the heading (null: no tag) */
  | { tag: string | null }
  | Record<string, never>;
/** What a drop changes, and the day it puts the task on (null: no date) */
export interface DropFields {
  changes: Partial<ItemValues>;
  day?: string | null;
}
/**
 * The fields dropping a task into a group changes, dragged out of This Evening or Overdue. A note
 * takes no date and no evening.
 */
export declare function groupFields(
  task: Task,
  into: IntoGroup,
  from: { evening?: boolean; overdue?: boolean },
  today: string,
): DropFields;
/**
 * What a task takes from its new neighbour in a view sorted by date (never one that's passed:
 * today then) or priority; null when it has it, or is a note.
 */
export declare function adoptFields(
  task: Task,
  neighbour: Task,
  by: 'due' | 'priority',
  today: string,
): DropFields | null;
