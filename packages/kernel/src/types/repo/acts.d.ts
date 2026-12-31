import { type ItemFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
/** A finished task, with what `undoFinish` needs. */
export type Finished = {
  id: string;
  /** What finishing a repeating one changed, as it was before; empty for one that didn't move on */
  was: Partial<ItemFields>;
  /** The completed copy a repeating one left behind as it moved on to its next occurrence */
  copy: string | null;
  /** Those fields as finishing it left them; null: not read, its Undo puts back all of them */
  left: Partial<ItemFields> | null;
};
/** Finishes a task (completeItem): done, or `cancelled` as "Won't do". */
export declare function finishItem(
  engine: SyncEngine,
  id: string,
  now?: Date,
  cancelled?: boolean,
): Promise<Finished>;
/**
 * Undoes `finishItem`: open again, or a repeating one that moved on put back, its completed copy
 * dropped. What was changed again since (on another device, say) stays; a task deleted for good
 * since is left out.
 */
export declare function undoFinish(engine: SyncEngine, done: readonly Finished[]): Promise<void>;
/** What a task had before a move to another list, as its Undo puts it back. */
export type BeforeMove = {
  section?: string | null;
  parent?: string | null;
  /** It was a note */
  note?: true;
  /** The move made it a note */
  kind?: 'task';
  /** The move dropped them: they aren't in that list */
  assignee?: string;
  assignedBy?: string | null;
};
/** A task moved to another list with its subtasks: where it was. */
export type MovedTree = {
  /** Its ID in the list it was moved to */
  copy: string;
  /** The list it was in, and its parent there */
  list: string;
  parent: string | null;
  /** What each had, by its ID now */
  was: [id: string, before: BeforeMove][];
};
/**
 * Moves a task with its subtasks to another list (moveTree): into a `notebook` they become notes,
 * and an assignee who isn't among its `members` is dropped. `earlier`: what earlier moves changed
 * (`MovedTree.was`), which this one takes back where it can: the section, a note that was a task,
 * an assignee who is a member here. With its section it's an Undo: a task stays one in a notebook
 * too, and what was a note is one again. So moving `tree.copy` back into `tree.list` under `tree.parent`
 * with `tree.was` undoes a move. The copies are written with all of that in one go; `moved` is
 * called with each task's ID before and after, and the originals go after that.
 *
 * Returns the task's new ID and what undoes it (null: it was in that list already and is gone).
 */
export declare function moveToList(
  engine: SyncEngine,
  id: string,
  to: {
    list: string;
    parent?: string | null;
    members?: readonly string[];
    notebook?: boolean;
  },
  earlier?: readonly (readonly [id: string, before: BeforeMove])[],
  moved?: (from: string, to: string) => Promise<void> | void,
): Promise<{ id: string; tree: MovedTree | null }>;
