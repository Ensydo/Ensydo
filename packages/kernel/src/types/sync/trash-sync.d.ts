/**
 * Keeping the server's trash marks right (trash-mark.ts, 5iguuKMi): what the engine does around
 * them beyond the push itself. Loaded on first use, not with the app's start.
 */
import type { SpaceRole } from '../protocol';
import type { Payload } from '../schema';
import type { StorageAdapter } from './storage';
export interface TrashContext {
  storage: StorageAdapter;
  personalSpace: string;
  /** This user's role per space, as the last pull said */
  roles(): Promise<Map<string, SpaceRole>>;
  /** Marks records to be pushed again as they are */
  touch(ids: string[]): Promise<void>;
}
/**
 * Marks the comments of tasks, and the log and prefs of habits, that went into the trash or came
 * back out, to be pushed again with their parent's mark: a restored task's comments must lose
 * theirs, or the server would empty them from the trash with the rest.
 */
export declare function followTrash(
  ctx: TrashContext,
  flipped: Map<
    string,
    {
      type: string;
      spaceId: string;
    }
  >,
): Promise<void>;
/**
 * Once per device: what's in the trash goes out again with the mark, so the server can empty it
 * (records trashed before the mark, or by an app without it). Only records it has synced, in
 * spaces it may write; the rest goes out with the mark when it's pushed anyway.
 */
export declare function backfillTrashMarks(ctx: TrashContext): Promise<void>;
/** A pulled record (or a push's conflict) as merged: before and after, and the server's mark. */
export interface ReceivedMark {
  id: string;
  spaceId: string;
  before: Payload | null;
  after: Payload;
  /** The server's mark on the version that came (PushRecord.trashed) */
  trashed: boolean;
}
/**
 * After a pull: puts right what the server's marks say wrong (5iguuKMi). A task or habit restored
 * elsewhere (an app without the mark doesn't push its comments again) takes its comments, log and
 * prefs out of the trash here; and a record that came marked differently from what it is here (a
 * conflict that kept the server's copy, a record pushed before the mark) goes out again with the
 * right one. Records whose copy here isn't clean yet go out anyway, with the mark of then.
 */
export declare function healTrashMarks(ctx: TrashContext, received: ReceivedMark[]): Promise<void>;
