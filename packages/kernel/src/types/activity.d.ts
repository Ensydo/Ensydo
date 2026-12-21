import type { SettingsFields } from './schema';
import type { Received } from './sync/engine';
import type { LocalRecord } from './sync/storage';
import type { Task, View } from './view';
/**
 * Activity notifications (docs/decisions.md): each device works them out from what a
 * sync brings in, so the server learns nothing new. Who hears what: the assignee when someone
 * else assigns them; a task's followers on someone else's comment; whoever assigned a task when
 * it's done; with "All activity", every new task, comment and completion by someone else.
 */
export type ActivityKind = 'assigned' | 'comment' | 'completed' | 'added';
export interface Activity {
  /** The same on every device for the same event: notified once per device by it */
  key: string;
  kind: ActivityKind;
  listId: string;
  itemId: string;
  /** For a comment */
  commentId?: string;
  /** For `completed`: closed as "Won't do" */
  cancelled?: boolean;
  /** Who did it (a user ID), when known */
  by: string | null;
  /** When it happened (ms) */
  at: number;
  /** The space and server seq of the record it came in (seen records cover it: isSeen) */
  space?: string;
  seq?: number;
}
/** What this user wants to hear about, where a list doesn't say otherwise */
export interface ActivityPrefs {
  assigned: boolean;
  comments: boolean;
  completed: boolean;
  all: boolean;
}
/** The defaults from the synced settings: everything but All activity is on. */
export declare function activityPrefs(f: Partial<SettingsFields> | undefined): ActivityPrefs;
/**
 * Whether this user follows a task: on purpose (follow records), else when it concerns them
 * (assigned to them or by them, made by them, or they commented on it).
 */
export declare function follows(view: View, task: Task, me: string): boolean;
/**
 * The events in records a sync brought in, for this user (`me`), as of `view` (after them).
 * Only events at or after `since` (ms): a first sync or a device back after days brings in old
 * news, which isn't worth a notification.
 */
export declare function activityFrom(
  received: Received[],
  view: View,
  me: string,
  prefs: ActivityPrefs,
  since?: number,
): Activity[];
/**
 * The events since `since` (ms) in the records as they are now, newest first: for a device that
 * asks after the fact (the CLI's `ensydo activity`) rather than as syncs bring them in. Each record
 * counts as just arrived, and a done task as just done.
 */
export declare function recentActivity(
  records: Iterable<LocalRecord>,
  view: View,
  me: string,
  prefs: ActivityPrefs,
  since: number,
): Activity[];
/**
 * Whether the user has seen an event on some device (docs/decisions.md): its record
 * is at or before the seen mark of its space. Events without a sync position (never synced)
 * aren't covered.
 */
export declare function isSeen(
  e: Pick<Activity, 'space' | 'seq'>,
  seen: ReadonlyMap<string, number>,
): boolean;
