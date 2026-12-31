import { type AttachmentEntry, type CommentPayload, type Via } from '../schema';
import type { SyncEngine } from '../sync/engine';
/**
 * Comments a task. Files are uploaded under the comment's ID first (needs a connection), so
 * nobody sees the comment without them; `attachments` carries over files already there (moving
 * a task). Returns the comment's ID.
 */
export declare function createComment(
  engine: SyncEngine,
  itemId: string,
  values: {
    body: string;
    author: string;
    createdAt?: string;
    /** Came through an AI app (default: the engine's, SyncEngineOptions.via) */
    via?: Via;
    files?: {
      name: string;
      type: string;
      data: Uint8Array;
    }[];
    attachments?: Record<string, AttachmentEntry>;
    id?: string;
    /** How much of `files` is uploaded, all together (0 to 1), where the transport can tell */
    onProgress?: (fraction: number) => void;
  },
): Promise<string>;
/** A new comment's payload as `createComment` writes it, its values stamped `t` */
export declare const commentPayload: (
  values: {
    item: string;
    body: string;
    author: string;
    createdAt: string;
    attachments?: Record<string, AttachmentEntry>;
    via?: Via;
  },
  t: string,
) => CommentPayload;
/** Edits a comment's text. `was`: the text it was typed over; what came into it since stays. */
export declare const editComment: (
  engine: SyncEngine,
  id: string,
  body: string,
  editedAt?: string,
  was?: string,
) => Promise<void>;
/** Deletes a comment (restorable by setting `deletedAt` back to null; purged after TRASH_DAYS). */
export declare const deleteComment: (
  engine: SyncEngine,
  id: string,
  deletedAt: string | null,
) => Promise<void>;
/**
 * A comment as it was shown: with its task and when it was written, it's also found on a task that
 * was moved to another list since (it has a new ID there). `body` tells it from another one written
 * at the same moment.
 */
export interface CommentShown {
  id: string;
  task?: string;
  createdAt?: string;
  body?: string;
}
/**
 * Saves an edit of the user's own comment. `was`: the text it was typed over; what came into it
 * since stays, and text that wasn't changed from it writes nothing. Fails for one that isn't here
 * any more or isn't theirs.
 */
export declare function saveCommentEdit(
  engine: SyncEngine,
  comment: CommentShown,
  typed: string,
  was?: string,
  editedAt?: string,
): Promise<void>;
/** Deletes the user's own comment, or brings it back (null). Fails as `saveCommentEdit`. */
export declare function setCommentGone(
  engine: SyncEngine,
  comment: CommentShown,
  deletedAt: string | null,
): Promise<void>;
