import type { Rescued, SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
/** One thing changed here, as a draft's row tells it */
export type DraftChange =
  | {
      what: 'title';
      title: string;
    }
  /** The description: the lines added here (in order) and how many went */
  | {
      what: 'body';
      added: string[];
      removed: number;
    }
  | {
      what: 'checklist';
      count: number;
    }
  | {
      what: 'files';
      count: number;
    }
  | {
      what: 'completed';
    }
  | {
      what: 'reopened';
    }
  | {
      what: 'dates';
    }
  | {
      what: 'tags';
    }
  | {
      what: 'priority';
    }
  | {
      what: 'other';
    }
  /** Kept records it takes along */
  | {
      what: 'comments';
      count: number;
    }
  | {
      what: 'subtasks';
      count: number;
    }
  /** A comment kept on its own: what it says */
  | {
      what: 'comment';
      body: string;
    };
export interface Draft {
  /** The kept task's ID, or a comment's when only that was kept */
  id: string;
  type: 'item' | 'comment';
  /** The list it was in */
  spaceId: string;
  /** The task's title (a comment's: the title of its task, '' when that's not known) */
  title: string;
  /** When this device kept it (ms) */
  at: number;
  /** When it was last changed here (ms; null when that isn't known) */
  changedAt: number | null;
  changes: DraftChange[];
  /** The kept records that go with it: its comments and subtasks, theirs, and so on */
  with: string[];
  /**
   * Comments on it that are still here: written here after it was gone elsewhere, they were
   * synced, but nothing shows them without their task
   */
  left: string[];
  /** A comment's task, by ID */
  item?: string;
  /** Kept because the user may only look at its list: the task itself is still there */
  viewed?: true;
}
/**
 * What happened to a draft's task, from the list's history: moved away, or deleted for good;
 * viewed: nothing, but the user may only look at its list
 */
export interface DraftFate {
  how: 'moved' | 'deleted' | 'viewed';
  /** Who did it, when the history tells (moving logs it; a delete for good only the delete before) */
  by: string | null;
  /** moved: the list it went to */
  to?: string;
}
/**
 * The drafts in what the engine kept, newest first: one per kept task with its kept comments and
 * subtasks (which were changed or added here too) and the comments left on it in `records` (the
 * local ones), and one per comment kept without its task. (Kept habits aren't drafts: a habit is
 * its check-ins, which aren't kept.)
 */
export declare function drafts(rescued: Rescued[], records?: Iterable<LocalRecord>): Draft[];
/** What happened to a draft's task, from the history in its list's records (`records`) */
export declare function draftFate(records: Iterable<LocalRecord>, draft: Draft): DraftFate;
/**
 * Makes a draft a task again (a new one, IDs aren't reused after a purge): in the list it was in
 * if that's still there and this user can write it, else in the Inbox (`inboxId`), with the
 * comments and subtasks kept with it. A comment kept on its own goes back on its task if that's
 * still here, else on a task made for it. Then the draft is gone. Returns the task's ID.
 */
export declare function restoreDraft(
  engine: SyncEngine,
  id: string,
  inboxId: string,
): Promise<string>;
/**
 * Lets a draft go, with what was kept along with it: gone from this device for good (it never
 * reached the server). Comments left on it are deleted for good everywhere.
 */
export declare function letGoDraft(engine: SyncEngine, id: string): Promise<void>;
