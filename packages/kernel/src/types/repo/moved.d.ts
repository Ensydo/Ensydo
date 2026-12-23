import type { CommentPayload, ItemPayload, Payload } from '../schema';
import type { Rescued, SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
/**
 * A copy made by a move (`copy`) with the changes in `kept` that weren't synced, a version of
 * the record it was copied from: what's newer there than its last synced version (`synced`,
 * whose `t` is the newest time it had: mergeBase), stamped just after the copy's newest value; the
 * clock is asked only where that isn't an HLC time.
 *
 * A value of the copy no newer than the move (`formerIds`' time: when the copy was made) is one
 * the move took along (with the time it was written: movedPayload), so a change from `kept` wins
 * over it; one changed since wins if it's newer. Text merges line by line against the synced version;
 * entries keep their own times (a copy takes them along as they were), so they merge as always.
 */
export declare function mergeIntoMoved<P extends ItemPayload | CommentPayload>(
  copy: P,
  kept: P,
  synced: Payload | null,
  clock: (previous: string) => string,
): P;
/**
 * What a newer version of a record (`next`, from the server) brings that the version a move here
 * copied (`copied`, with `synced`, its last synced version) doesn't have, as a kept record for
 * mergeIntoMoved: values newer than the copied ones (last write wins, as a merge would), text
 * that differs (merged line by line against the synced text), entries that differ (merged entry
 * by entry). Null when there's nothing, or for records moves don't rejoin.
 */
export declare function changedSince(
  next: Payload,
  copied: Payload,
  synced: Payload | null,
): {
  payload: ItemPayload | CommentPayload;
  synced: Payload;
} | null;
/**
 * The ID of a record's copy under another task (movedRecordId), or the one from todo's label
 * from before the rename to Ensydo where this device has a copy under it already: one record, not two.
 */
export declare function movedIds(
  engine: SyncEngine,
): (recordId: string, underId: string) => Promise<string>;
/** Puts a comment under the task it was moved to, in that task's list: a copy, then a purge. */
export declare function moveComment(
  engine: SyncEngine,
  r: LocalRecord,
  to: {
    id: string;
    spaceId: string;
  },
): Promise<void>;
/** The IDs a kept record is about: its own, and a comment's task (what a move takes it to) */
export declare const rescuedIds: (kept: readonly Rescued[]) => string[];
/**
 * See the top of this file. With `ids` (what a sync found to look at: SyncEngine.movesToCheck),
 * it reads everything only when something around them was left behind (mayHaveLeftBehind): then
 * the live task each former ID went to is the same one on every device, whatever came when.
 */
export declare function rejoinMoved(engine: SyncEngine, ids?: ReadonlySet<string>): Promise<void>;
