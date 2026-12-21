import { type ItemFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
/**
 * Marks a task done. A repeating task with a due date moves to its next occurrence instead, and
 * a completed copy (without the rule and reminders) stays behind as the record of this one.
 * Returns the copy's ID for a repeating task, else null. A task whose repeat is paused or has
 * ended (last count, next date past `until`) is completed for good, rule kept. `cancelled`: closed
 * as "Won't do" instead (a repeating one leaves a won't-do copy of this occurrence behind).
 */
export declare function completeItem(
  engine: SyncEngine,
  id: string,
  now?: Date,
  cancelled?: boolean,
): Promise<string | null>;
/**
 * What completing a task at `now` changes on the task itself (completeItem), for its fields as
 * they are: done (or Won't do), or a repeating one moved on to its next occurrence (`copy`: then a
 * completed copy of this occurrence is made too, which isn't among these). For showing it before
 * it's stored (repo/shown.ts).
 */
export declare function completeChanges(
  fields: ItemFields,
  now: Date,
  cancelled?: boolean,
): {
  changes: Record<string, unknown>;
  copy: boolean;
};
/** What skipping this occurrence at `now` changes (skipItem); null: nothing, there's no next one */
export declare function skipChanges(fields: ItemFields, now: Date): Record<string, unknown> | null;
/**
 * Undo of completeItem's move to the next occurrence (done or Won't do): puts back what the move
 * changed (start, deadline, rule, snooze, the checklist's ticks) as `before`, the task's fields
 * read before it was completed, had them, and drops the completed `copy`.
 */
export declare function undoComplete(
  engine: SyncEngine,
  id: string,
  before: ItemFields,
  copy: string,
): Promise<void>;
/**
 * Skips this occurrence of a repeating task: the due date moves to the next one with no completed
 * copy. It counts toward a count limit. Returns false (nothing changed) when there is no next
 * occurrence: not repeating, paused, or the repeat would end.
 */
export declare function skipItem(engine: SyncEngine, id: string, now?: Date): Promise<boolean>;
