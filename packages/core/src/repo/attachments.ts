/**
 * A task's attachments: encrypted files, their references and restoring missing ones.
 * Split out of repo.ts, which re-exports all of them.
 */
import { decryptFile, encryptFile } from '../files';
import { typeByName } from '../file-types';
import { newId } from '../ids';
import type { AttachmentEntry, Stamped } from '../schema';
import { parseHlc } from '../hlc';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { HttpError, type FileRef } from '../sync/transport';
import { attachmentsOf } from '../view';
import { PRUNED, updateEntries } from './write';
import { currentTime } from '../host';

export type AttachmentValues = Required<Omit<AttachmentEntry['fields'], 'text' | 'textV'>>;

/**
 * Attaches a file to an item or a comment (`itemId`: either): encrypts, uploads (needs a
 * connection), then records it. Returns its ID.
 */
export async function addAttachment(
  engine: SyncEngine,
  itemId: string,
  /**
   * `addedAt`: when it was picked (several picked together keep their order), else now.
   * `onProgress`: how much of it is uploaded (0 to 1), where the transport can tell.
   */
  file: {
    name: string;
    type: string;
    data: Uint8Array;
    addedAt?: string;
    onProgress?: (fraction: number) => void;
  },
  now = currentTime(),
): Promise<string> {
  const record = await engine.storage.get(itemId);
  if (!record || (record.payload?.type !== 'item' && record.payload?.type !== 'comment'))
    throw new Error(`No item ${itemId}`);
  const id = await newId();
  const encrypted = await encryptFile(file.data);
  await engine.files.put(record.spaceId, id, itemId, encrypted.data, file.onProgress);
  const entry: AttachmentValues = {
    name: file.name.slice(0, 255),
    type: (file.type || typeByName(file.name)).slice(0, 255),
    size: file.data.length,
    key: encrypted.key,
    addedAt: file.addedAt ?? new Date(now).toISOString(),
    deletedAt: null,
  };
  await updateEntries(engine, itemId, 'attachments', { [id]: entry }, () => entry, now);
  return id;
}

/**
 * Removes an attachment (deletedAt) or restores it (null). Only the entry changes: deleting the
 * file is up to the caller (files.delete once Undo is past), and deleteRemovedFiles deletes
 * what that missed.
 */
export const setAttachmentDeleted = (
  engine: SyncEngine,
  itemId: string,
  id: string,
  deletedAt: string | null,
  now = currentTime(),
) => updateEntries(engine, itemId, 'attachments', { [id]: { deletedAt } }, () => null, now);

/** What the current way of reading files' text tries (schema.ts `textV`): 1 their own text, 2 OCR */
export const ATTACHMENT_TEXT_VERSION = 1;
/**
 * The most text kept per file and per record (all its files together), in UTF-8 bytes: the whole
 * record is encrypted and pushed again on every edit, and may be at most 512 KiB.
 */
export const ATTACHMENT_TEXT_FILE = 24 * 1024;
export const ATTACHMENT_TEXT_RECORD = 128 * 1024;

const utf8 = new TextEncoder();
const byteLength = (s: string) => utf8.encode(s).length;

/** Text as kept: one space for runs of spaces, at most one empty line, no blanks at the ends. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The start of `text` that fits in `bytes` UTF-8 bytes, cut between characters. */
export function clipText(text: string, bytes: number): string {
  if (bytes <= 0) return '';
  if (text.length * 3 <= bytes) return text;
  const encoded = utf8.encode(text);
  if (encoded.length <= bytes) return text;
  let end = bytes;
  // Not inside a character: continuation bytes are 10xxxxxx.
  while (end > 0 && (encoded[end]! & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(encoded.subarray(0, end));
}

/**
 * Records an attachment's text (`''`: none found) and what was tried (`textV`), so search finds
 * what's in the file. Tidied and capped: a file's text to ATTACHMENT_TEXT_FILE, and to what's
 * left of ATTACHMENT_TEXT_RECORD after the record's other files. Text is read from the decrypted
 * file on the device: the server sees only the record grow. Returns the text kept.
 */
export async function setAttachmentText(
  engine: SyncEngine,
  recordId: string,
  id: string,
  text: string,
  textV = ATTACHMENT_TEXT_VERSION,
  now = currentTime(),
): Promise<string> {
  const record = await engine.storage.get(recordId);
  const p = record?.payload;
  if (p?.type !== 'item' && p?.type !== 'comment') throw new Error(`No item ${recordId}`);
  const entries = p.fields.attachments ?? {};
  if (!entries[id]) throw new Error(`No attachment ${id}`);
  const others = Object.entries(entries)
    .filter(([other, a]) => other !== id && !a.fields.deletedAt)
    .reduce((n, [, a]) => n + byteLength(a.fields.text ?? ''), 0);
  const kept = clipText(
    tidyText(text),
    Math.min(ATTACHMENT_TEXT_FILE, ATTACHMENT_TEXT_RECORD - others),
  ).trimEnd();
  await updateEntries(
    engine,
    recordId,
    'attachments',
    { [id]: { text: kept, textV } },
    () => null,
    now,
  );
  return kept;
}

/** Downloads and decrypts an attachment. */
export async function readAttachment(
  engine: SyncEngine,
  spaceId: string,
  id: string,
  key: string,
): Promise<Uint8Array> {
  return decryptFile(await engine.files.get(spaceId, id), key);
}

/**
 * The files of every task and comment here that isn't removed: their list, ID, record and size
 * (bytes before encryption).
 */
export function attachmentRefs(
  records: LocalRecord[],
): (FileRef & { item: string; size: number })[] {
  const refs: (FileRef & { item: string; size: number })[] = [];
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'item' && p?.type !== 'comment') continue;
    for (const a of attachmentsOf(p.fields.attachments))
      refs.push({ space: r.spaceId, id: a.id, item: r.id, size: a.size || 0 });
  }
  return refs;
}

/**
 * How long an attachment has been removed before its file is deleted by the sweep (deleteRemovedFiles): past any Undo
 * (a drawing's edit is undone by restoring the versions it replaced).
 */
const REMOVED_GRACE_MS = 60 * 60 * 1000;

/**
 * Removed before `cutoff` by both its `deletedAt` and its stamp's clock (an HLC: at least the
 * newest time the removing device had seen), so a device whose clock runs late can't make a
 * removal look old while its Undo is still open.
 */
function removedBefore(entry: Stamped<AttachmentEntry['fields']>, cutoff: number) {
  const stamp = entry.ts?.deletedAt ?? entry.t;
  return Date.parse(entry.fields.deletedAt!) < cutoff && parseHlc(stamp).wall < cutoff;
}

/**
 * The files of removed attachments (deletedAt more than REMOVED_GRACE_MS ago, or a tombstone) in
 * lists this user may delete files of (owner or editor, as the last pull said), unless the same
 * file is attached and not removed elsewhere here.
 */
export function removedFileRefs(
  records: LocalRecord[],
  roles: Map<string, string | null>,
  now = currentTime(),
): FileRef[] {
  const cutoff = now - REMOVED_GRACE_MS;
  const live = new Set(attachmentRefs(records).map((r) => `${r.space}/${r.id}`));
  const out = new Map<string, FileRef>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'item' && p?.type !== 'comment') continue;
    const role = roles.get(r.spaceId);
    if (role !== 'owner' && role !== 'editor') continue;
    for (const [id, entry] of Object.entries(p.fields.attachments ?? {})) {
      const deletedAt = entry.fields.deletedAt;
      if (!deletedAt || !(deletedAt === PRUNED || removedBefore(entry, cutoff))) continue;
      const key = `${r.spaceId}/${id}`;
      if (!live.has(key)) out.set(key, { space: r.spaceId, id });
    }
  }
  return [...out.values()];
}

/**
 * Deletes the files of removed attachments that are still on the server (removedFileRefs; asked
 * with the server's `missing`): the delete right after a removal is best effort (offline, an
 * error), and an older build never sent it for a drawing saved over (aFGY0hzv). Without
 * `missing` (an older server), nothing: every file would count as gone. Returns how many were
 * deleted; a failed delete is tried again on the next run. Throws when the server can't be asked.
 */
export async function deleteRemovedFiles(engine: SyncEngine, now = currentTime()): Promise<number> {
  const missing = engine.files.missing?.bind(engine.files);
  if (!missing) return 0;
  const roles = new Map<string, string | null>((await engine.spaces()).map((s) => [s.id, s.role]));
  roles.set(engine.personalSpace, 'owner');
  // Every record, not a view's (which leaves completed tasks out): a file still attached to any
  // of them must stay, and IDs can be shared within a list (an older app's duplicates).
  const refs = removedFileRefs(await engine.storage.all(), roles, now);
  let deleted = 0;
  for (let i = 0; i < refs.length; i += MISSING_BATCH) {
    const batch = refs.slice(i, i + MISSING_BATCH);
    const gone = new Set((await missing(batch)).map((f) => `${f.space}/${f.id}`));
    for (const ref of batch) {
      if (gone.has(`${ref.space}/${ref.id}`)) continue;
      try {
        await engine.files.delete(ref.space, ref.id);
        deleted++;
      } catch (err) {
        // Refused or failed: the next run asks again.
        if (!(err instanceof HttpError)) throw err;
      }
    }
  }
  return deleted;
}

/** Files asked about at a time (the server's limit) */
const MISSING_BATCH = 500;

/**
 * The files of the records here (attachmentRefs) that the server has no record of, in lists the
 * user may add files to. Without the server's `missing`, every file counts as missing.
 */
export async function missingFiles(
  engine: SyncEngine,
  /** Only these (attachmentRefs' of some records); else every file here */
  of?: (FileRef & { item: string; size: number })[],
): Promise<(FileRef & { item: string; size: number })[]> {
  const refs = of ?? attachmentRefs(await engine.storage.all());
  const out: (FileRef & { item: string; size: number })[] = [];
  for (let i = 0; i < refs.length; i += MISSING_BATCH) {
    const batch = refs.slice(i, i + MISSING_BATCH);
    const asked = batch.map(({ space, id }) => ({ space, id }));
    const missing = new Set(
      (await (engine.files.missing?.(asked) ?? asked)).map((f) => `${f.space}/${f.id}`),
    );
    out.push(...batch.filter((ref) => missing.has(`${ref.space}/${ref.id}`)));
  }
  return out;
}

/**
 * Uploads again the attachments the server may have lost and `read` has (this device's encrypted
 * copies), in two cases:
 * - after a restart (a restored database, docs/architecture.md "Sync epoch"): every file of the
 *   records here the server has no record of, then clears the engine's mark;
 * - after a push the server took for records that waited (the engine's filesToCheck): their
 *   files, uploaded first, may have been cleaned up as orphans meanwhile (hlkvLLvN).
 *
 * Null when there was nothing to do. Throws when the server can't be reached (the mark and the
 * list stay, so the next call tries again); files it refuses (no longer allowed, over the quota)
 * or fails to store are counted in `failed`, and when it failed (5xx) the mark or the file's
 * entry stays too: one error of its disk or bucket lost the file for good. A refusal is final: sent again with every sync, it would only cost the upload; but a
 * list that doesn't sync now (402) stops the round and keeps everything to do. Run it
 * after a sync, so their lists and records are on the server.
 */
export async function restoreFiles(
  engine: SyncEngine,
  read: (id: string) => Promise<Uint8Array | undefined>,
): Promise<{ uploaded: number; failed: number } | null> {
  const restart = await engine.filesAfterRestart();
  const checks = await engine.filesToCheck();
  if (!restart && !checks.length) return null;
  const out = { uploaded: 0, failed: 0 };
  /** Files a 5xx kept from the server: asked about again with the next call */
  const again = new Set<string>();
  /**
   * The server said its list doesn't sync now (402: the owner's plan ended, a lapsed trial whose
   * server copy was deleted, tkyAb8oM): nothing more goes up this round, and everything stays to
   * do, for when there's a plan again.
   */
  let paused = false;
  const upload = async (ref: FileRef & { item: string }) => {
    if (paused) {
      again.add(ref.id);
      return;
    }
    const data = await read(ref.id);
    if (!data) return;
    try {
      await engine.files.put(ref.space, ref.id, ref.item, data);
      out.uploaded++;
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      // 409: another device was first.
      if (err.status === 409) return;
      if (err.status === 402) {
        paused = true;
        again.add(ref.id);
        return;
      }
      out.failed++;
      if (err.status >= 500) again.add(ref.id);
    }
  };
  if (restart) {
    for (const ref of await missingFiles(engine)) await upload(ref);
    if (!again.size) await engine.filesRestored();
  }
  const ids = new Set(checks.map((c) => c.id));
  // After a restart every missing file went up just now, these too.
  if (ids.size && !restart) {
    // Where the files are now: a record removed or moved since takes its files along.
    const refs = attachmentRefs(await engine.storage.all()).filter((r) => ids.has(r.id));
    for (const ref of await missingFiles(engine, refs)) await upload(ref);
  }
  if (ids.size) await engine.filesChecked([...ids].filter((id) => !again.has(id)));
  return out;
}
