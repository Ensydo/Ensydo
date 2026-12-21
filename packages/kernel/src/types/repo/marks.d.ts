import { type NotifyLevel } from '../schema';
import type { SyncEngine } from '../sync/engine';
/** Notes that the user has read a task's comments up to `at` (now by default). */
export declare function markRead(engine: SyncEngine, itemId: string, at?: string): Promise<void>;
/**
 * Notes that the user has seen activity up to these sync positions (space → seq): only spaces
 * where that's further than known, so a mark that didn't move writes (and syncs) nothing.
 */
export declare function markSeen(engine: SyncEngine, marks: Record<string, number>): Promise<void>;
/**
 * Notes that the user has looked at these spaces' news in Updates › For you up to these sync
 * positions (space → seq), as markSeen.
 */
export declare function markLooked(
  engine: SyncEngine,
  marks: Record<string, number>,
): Promise<void>;
/**
 * Puts this device on the user's list of their own devices (own-edits.ts): its device ID and
 * kind (`ua`, a coarse name like "Android app"), written once and again only when the kind
 * changes (true: written). The server sees one more opaque record in the personal space.
 */
export declare function registerDevice(engine: SyncEngine, kind: string): Promise<boolean>;
/** Notes that the user has seen a task's reminder due at `at` (ms), and any before it. */
export declare function markReminderSeen(
  engine: SyncEngine,
  itemId: string,
  at: number,
): Promise<void>;
/** Follows a task (true) or not (false) on purpose, whatever the defaults say (activity.ts). */
export declare function setFollow(engine: SyncEngine, itemId: string, on: boolean): Promise<void>;
/** How much of a list's activity this user is notified of ('default': as the settings say). */
export declare function setNotifyLevel(
  engine: SyncEngine,
  listId: string,
  level: NotifyLevel,
): Promise<void>;
