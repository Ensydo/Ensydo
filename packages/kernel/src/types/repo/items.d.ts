import { type ChecklistEntry, type ItemFields, type ItemPayload } from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { Task } from '../view';
export type ItemValues = Required<ItemFields>;
export declare function createItem(
  engine: SyncEngine,
  listId: string,
  values: Partial<ItemValues> & {
    title: string;
    order: string;
  },
  /**
   * Chosen ahead, by whoever needs to refer to it before it exists (the extension's popup). A task
   * that's there already under it stays as it is.
   */
  id?: string,
  /** Its checklist's lines by their IDs, each with an `order`: written with the task, in one go */
  lines?: Record<string, Partial<ChecklistValues>>,
): Promise<string>;
/**
 * The ID of what's there of a task added under `id`: `id` itself, else that of the task it was
 * moved to; undefined where it's nowhere. Reads every record when nothing is under it: before
 * adding, ask `addedBefore`.
 */
export declare function addedAs(engine: SyncEngine, id: string): Promise<string | undefined>;
/**
 * `addedAs` for adding one that may have been added before (`createItem` only looks under the ID
 * itself): undefined also counts as a try, so call it right before adding. Only a second try looks
 * for a moved one, which reads every record.
 */
export declare function addedBefore(engine: SyncEngine, id: string): Promise<string | undefined>;
/** A new item's payload as `createItem` writes it, made by the user `me`, its values stamped `t` */
export declare const itemPayload: (
  me: string,
  values: Partial<ItemValues> & {
    title: string;
    order: string;
  },
  t: string,
) => ItemPayload;
/**
 * Changes a task. Put into another section, it takes along the subtasks that are with it
 * (`withSubtasksAlong`), in the same write. `was`: the description its `body` was typed over;
 * what came into it since stays, merged line by line. (Not with a `section`.)
 */
export declare const updateItem: (
  engine: SyncEngine,
  id: string,
  changes: Partial<ItemValues>,
  was?: string,
) => Promise<void>;
/**
 * Changes several items in one write: all of them land, or none (with `withSubtasksAlong`;
 * `along: false` writes only these, e.g. an Undo putting back what a move changed).
 */
export declare const updateItems: (
  engine: SyncEngine,
  updates: {
    id: string;
    changes: Partial<ItemValues>;
  }[],
  {
    along,
  }?: {
    along?: boolean;
  },
) => Promise<void>;
/**
 * A task put into another section takes along the subtasks that are with it (3sjHeZGe, option
 * D): those in the section it leaves, theirs with them, and so on, and the completed ones (shown
 * under it wherever their section). Those in another section stay where they are, and so does
 * what's under them; so does a subtask the updates move themselves. The section is all they
 * change: a completed one stays completed (unlike `itemChanges` for the task itself).
 */
export declare function withSubtasksAlong(
  engine: SyncEngine,
  updates: {
    id: string;
    changes: Partial<ItemValues>;
  }[],
): Promise<
  {
    id: string;
    changes: Partial<ItemValues>;
  }[]
>;
/** What `subtasksAlong` reads of a task: `section` null where it's one the list doesn't have */
export interface AlongTask {
  id: string;
  section: string | null;
  completedAt: string | null;
}
/**
 * `withSubtasksAlong` on tasks at hand: the web app shows what a move stores before it's stored
 * (the view's tasks and subtasks), the write works it out from storage. `kidsOf`: the subtasks a
 * task shows (task-tree.ts), not those in the trash.
 */
export declare function subtasksAlong<
  U extends {
    id: string;
    changes: Partial<ItemValues>;
  },
>(
  updates: U[],
  taskOf: (id: string) => AlongTask | undefined,
  kidsOf: (id: string) => readonly AlongTask[],
): (
  | U
  | {
      id: string;
      changes: Partial<ItemValues>;
    }
)[];
export type ChecklistValues = Required<ChecklistEntry['fields']>;
/** Changes lines of a task's checklist; a new line needs an `order`. */
export declare const updateChecklist: (
  engine: SyncEngine,
  id: string,
  changes: Record<string, Partial<ChecklistValues>>,
  now?: number,
) => Promise<void>;
/** Moves an item to the trash. */
export declare const deleteItem: (engine: SyncEngine, id: string) => Promise<void>;
/**
 * Makes up the ID of a moved copy, given the old record's ID and what it goes under (its parent's
 * or item's copy, else the list): random for a move, derived where every device that makes it
 * must make the same one (repo/moved.ts).
 */
export type CopyIds = (oldId: string, underId: string) => Promise<string>;
/**
 * Moves an item to another list: items are encrypted with their list's key, so it's a copy plus a
 * purge. Its assignee stays only if they're in that list too: not in a list that isn't shared, nor
 * in a shared one whose `members` (user IDs, when the caller knows them) don't include them.
 */
export declare function moveItem(
  engine: SyncEngine,
  id: string,
  listId: string,
  members?: readonly string[],
): Promise<string>;
/** A task's subtasks, theirs, and so on (not those in the trash). */
export declare function descendantIds(engine: SyncEngine, id: string): Promise<string[]>;
/**
 * Moves a task to the trash with its subtasks, in one write. Returns their IDs, the task's
 * first (setting `deletedAt` back to null on them restores them).
 */
export declare function trashTree(engine: SyncEngine, id: string): Promise<string[]>;
/**
 * Takes a task out of the trash. One whose list is itself in the trash goes to the user's Inbox,
 * all its subtasks along (a move: new IDs, `moved` as `moveTree`'s); the list stays deleted.
 * `inbox`: that Inbox, or null when the task is back in its list. Null: it isn't in the trash.
 * Throws, with nothing changed, when it can't go there (a view-only list, its files offline).
 */
export declare function restoreItem(
  engine: SyncEngine,
  id: string,
  moved?: (from: string, to: string) => Promise<void> | void,
): Promise<{ id: string; inbox: string | null } | null>;
/**
 * Moves a task with its subtasks to another list (under `parent` there, or at the top). Moving
 * makes copies with new IDs (`moveItem`), so the subtasks are pointed at their parent's copy.
 * `moved` is called with each task's ID before and after. Returns the task's new ID.
 *
 * All copies are written in one go, once their files are copied, and the old records are purged
 * right after `moved`, so no subtask is ever left without its parent meanwhile (which
 * repo/moved.ts would take for one a move left behind). If a step fails, the copies are purged
 * instead and the tree stays where it was.
 */
export declare function moveTree(
  engine: SyncEngine,
  id: string,
  listId: string,
  parent?: string | null,
  moved?: (from: string, to: string) => Promise<void> | void,
  /** The people of the list it goes to, when known (moveItem) */
  members?: readonly string[],
  /** Random by default (CopyIds) */
  ids?: CopyIds,
): Promise<string>;
/**
 * What a change to a task also changes: put into a section, a completed task is open again (it
 * shows there, not under Completed); moved to another day, it's no longer "This Evening".
 */
export declare function itemChanges(
  task: Pick<Task, 'completedAt' | 'evening' | 'start'>,
  changes: Partial<ItemValues>,
): Partial<ItemValues>;
/** Changes a task, with what that also changes (`itemChanges`). */
export declare function changeItem(
  engine: SyncEngine,
  id: string,
  changes: Partial<ItemValues>,
): Promise<void>;
/**
 * Duplicates a task with its subtasks, right below it (in its section, under its parent). The
 * copies are open, without comments; files come along when they can be copied on the server
 * (that needs a connection). The copies are written in one go. Returns the copy's ID, those of
 * all tasks made (it and its subtasks' copies) and whether files were left behind.
 *
 * A top-level task's next one is among all its list's tasks: `next`, the order of the next task
 * shown at the top after it (null: none) as the caller sees it, saves reading them (gtxA0Pmu).
 */
export declare function duplicateItem(
  engine: SyncEngine,
  id: string,
  {
    next: nextTop,
  }?: {
    next?: string | null;
  },
): Promise<{
  id: string;
  ids: string[];
  filesLeft: boolean;
}>;
