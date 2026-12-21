/**
 * The trash mark a pushed record carries (PushRecord.trashed, 5iguuKMi): the server notes since
 * when a record is in the trash (its own clock) and empties the trash itself past TRASH_DAYS
 * plus a margin, also where no app does it any more (the server's trash purge).
 *
 * The same records as the apps' own purge (repo/trash.ts purgeExpired): a list's own record,
 * tasks, sections, comments, habits and the rest with their own `deletedAt`, and what goes with
 * them: a task's comments and a habit's log and prefs. Those carry the mark of their task or
 * habit, so the engine pushes them again whenever that one goes into the trash or comes back out
 * (SyncEngine.writeMany), and the server never needs to know which task a comment belongs to.
 */
import type { Payload } from '../schema';
import type { LocalRecord } from './storage';
/** In the trash on its own: a list's own record, or a record of a type above, deleted. */
export declare function inTrash(r: Pick<LocalRecord, 'id' | 'spaceId' | 'payload'>): boolean;
/** The record whose trash this one follows: a comment's task, a habit log's or prefs' habit. */
export declare function trashParentId(r: Pick<LocalRecord, 'payload'>): string | undefined;
/**
 * Whether the record goes out marked trashed; `parent` is its trashParentId's record, if any.
 * A follower only in its parent's space: a list habit's prefs are in each member's personal
 * space, and only their own devices write those, so a restore elsewhere couldn't clear their
 * mark. Those wait for their own app's purge, as before.
 */
export declare function trashMark(
  r: Pick<LocalRecord, 'id' | 'spaceId' | 'payload'>,
  parent: LocalRecord | undefined,
): boolean;
/**
 * A write that takes a task or a habit into the trash or out of it: its comments, or its log and
 * prefs, must go out again with the new mark. A new record isn't one (what it has is new too).
 */
export declare function trashFlipped(before: Payload | null | undefined, after: Payload): boolean;
