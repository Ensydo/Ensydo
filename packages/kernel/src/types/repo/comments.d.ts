import { type AttachmentEntry, type CommentPayload, type Via } from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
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
 * The comments on these items (deleted ones too), by their records: by index (a comment carries
 * its item's tag, StorageAdapter.childrenOf), unless `records` (all of them) are at hand. Read
 * from the items' spaces, a move or a purge opened a whole list per task (gtxA0Pmu).
 */
export declare function commentsOf(
  engine: SyncEngine,
  itemIds: string[],
  records?: LocalRecord[],
): Promise<LocalRecord[]>;
