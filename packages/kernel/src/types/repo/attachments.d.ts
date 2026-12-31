import {
  ATTACHMENT_TEXT_FILE,
  ATTACHMENT_TEXT_RECORD,
  ATTACHMENT_TEXT_VERSION,
} from '../../data/repo/attachments';
export { ATTACHMENT_TEXT_FILE, ATTACHMENT_TEXT_RECORD, ATTACHMENT_TEXT_VERSION };
import type { FileContents } from '../files';
import type { AttachmentEntry } from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { type FileRef } from '../sync/transport';
export type AttachmentValues = Required<Omit<AttachmentEntry['fields'], 'text' | 'textV'>>;
/**
 * Attaches a file to an item or a comment (`itemId`: either): encrypts, uploads (needs a
 * connection), then records it. Returns its ID.
 */
export declare function addAttachment(
  engine: SyncEngine,
  itemId: string,
  /**
   * `addedAt`: when it was picked (several picked together keep their order), else now.
   * `replaces`: the attachments it takes the place of (an edited picture's original), marked
   * removed in the same write, so nobody sees both, or neither.
   * `onProgress`: how much of it is uploaded (0 to 1), where the transport can tell.
   */
  file: {
    name: string;
    type: string;
    addedAt?: string;
    replaces?: string[];
    onProgress?: (fraction: number) => void;
  } & FileContents,
  now?: number,
): Promise<string>;
/**
 * Removes an attachment (deletedAt) or restores it (null). Only the entry changes: deleting the
 * file is up to the caller (files.delete once Undo is past), and deleteRemovedFiles deletes
 * what that missed.
 */
export declare const setAttachmentDeleted: (
  engine: SyncEngine,
  itemId: string,
  id: string,
  deletedAt: string | null,
  now?: number,
) => Promise<void>;
/** Text as kept: one space for runs of spaces, at most one empty line, no blanks at the ends. */
export declare function tidyText(text: string): string;
/** The start of `text` that fits in `bytes` UTF-8 bytes, cut between characters. */
export declare function clipText(text: string, bytes: number): string;
/**
 * Records an attachment's text (`''`: none found) and what was tried (`textV`), so search finds
 * what's in the file. Tidied and capped: a file's text to ATTACHMENT_TEXT_FILE, and to what's
 * left of ATTACHMENT_TEXT_RECORD after the record's other files. Text is read from the decrypted
 * file on the device: the server sees only the record grow. Returns the text kept.
 */
export declare function setAttachmentText(
  engine: SyncEngine,
  recordId: string,
  id: string,
  text: string,
  textV?: number,
  now?: number,
): Promise<string>;
/** Downloads and decrypts an attachment. */
export declare function readAttachment(
  engine: SyncEngine,
  spaceId: string,
  id: string,
  key: string,
): Promise<Uint8Array>;
/**
 * The files of every task and comment here that isn't removed: their list, ID, record and size
 * (bytes before encryption).
 */
export declare function attachmentRefs(records: LocalRecord[]): (FileRef & {
  item: string;
  size: number;
})[];
/**
 * The files of removed attachments (deletedAt more than REMOVED_GRACE_MS ago, or a tombstone) in
 * lists this user may delete files of (owner or editor, as the last pull said), unless the same
 * file is attached and not removed elsewhere here.
 */
export declare function removedFileRefs(
  records: LocalRecord[],
  roles: Map<string, string | null>,
  now?: number,
): FileRef[];
/**
 * Deletes the files of removed attachments that are still on the server (removedFileRefs; asked
 * with the server's `missing`): the delete right after a removal is best effort (offline, an
 * error), and an older build never sent it for a drawing saved over (aFGY0hzv). Without
 * `missing` (an older server), nothing: every file would count as gone. Returns how many were
 * deleted; a failed delete is tried again on the next run. Throws when the server can't be asked.
 */
export declare function deleteRemovedFiles(engine: SyncEngine, now?: number): Promise<number>;
/**
 * The files of the records here (attachmentRefs) that the server has no record of, in lists the
 * user may add files to. Without the server's `missing`, every file counts as missing.
 */
export declare function missingFiles(
  engine: SyncEngine,
  /** Only these (attachmentRefs' of some records); else every file here */
  of?: (FileRef & {
    item: string;
    size: number;
  })[],
): Promise<
  (FileRef & {
    item: string;
    size: number;
  })[]
>;
/**
 * Uploads again the attachments the server may have lost and `read` has (this device's encrypted
 * copies), in three cases:
 * - after a restart (a restored database, docs/architecture.md "Sync epoch"): every file of the
 *   records here the server has no record of, then clears the engine's mark;
 * - after a push the server took for records that waited (the engine's filesToCheck): their
 *   files, uploaded first, may have been cleaned up as orphans meanwhile (hlkvLLvN);
 * - after a move or a restored draft whose files the server didn't copy (also filesToCheck,
 *   8cg0xMcF).
 *
 * Null when there was nothing to do. Throws when the server can't be reached (the mark and the
 * list stay, so the next call tries again); files it refuses (no longer allowed, over the quota)
 * or fails to store are counted in `failed`, and when it failed (5xx) the mark or the file's
 * entry stays too: one error of its disk or bucket lost the file for good. A refusal is final: sent again with every sync, it would only cost the upload; but a
 * list that doesn't sync now (402) stops the round and keeps everything to do. Run it
 * after a sync, so their lists and records are on the server.
 */
export declare function restoreFiles(
  engine: SyncEngine,
  read: (id: string) => Promise<Uint8Array | undefined>,
): Promise<{
  uploaded: number;
  failed: number;
} | null>;
