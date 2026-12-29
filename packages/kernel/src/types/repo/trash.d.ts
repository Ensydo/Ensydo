import type { SyncEngine } from '../sync/engine';
/** Deletes items for good, with their comments. */
export declare const purgeItems: (engine: SyncEngine, ids: string[]) => Promise<void>;
/**
 * The records of `ids` that are in the trash, of type `kind`. A Delete forever waits for its Undo
 * to go: ask right before the purge, or what was restored meanwhile is deleted too.
 */
export declare const trashedOf: (
  engine: SyncEngine,
  kind: 'item' | 'list',
  ids: string[],
) => Promise<string[]>;
/**
 * Undo of a copy the app made, `made` its records' ids, the copy's own first: deleted for good
 * while it's as it was made, else (someone wrote in it since) moved to the trash.
 */
export declare const takeBackCopy: (engine: SyncEngine, made: string[]) => Promise<void>;
/** Deletes a list, its items and its keys for good. */
export declare const purgeList: (engine: SyncEngine, id: string) => Promise<void>;
/**
 * Purges what has been in the trash for more than TRASH_DAYS (any device may; twice is
 * harmless). Only where the user may: a shared list's owner deletes it, its editors purge in
 * it; the rest waits for them. Spaces the server doesn't know yet (never synced) are the user's.
 *
 * `deletedAt` is the deleting device's clock, so the trash also has to have been seen here for
 * TRASH_DAYS, by this device's clock: a device whose clock is a month ahead (purging) or behind
 * (deleting) can't empty everyone's trash at once. Records first seen now wait their days.
 */
export declare function purgeExpired(engine: SyncEngine, now?: number): Promise<number>;
