/**
 * Comments on a task.
 * Split out of repo.ts, which re-exports all of them.
 */
import { encryptFile } from '../files';
import { typeByName } from '../file-types';
import { newId } from '../ids';
import {
  FIELD_DEFAULTS,
  PAYLOAD_SCHEMA,
  type CommentFields,
  type AttachmentEntry,
  type CommentPayload,
  type Via,
} from '../schema';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { fresh, keyIdFor, updateFields } from './write';
import type { AttachmentValues } from './attachments';
import { currentDate } from '../host';

/**
 * Comments a task. Files are uploaded under the comment's ID first (needs a connection), so
 * nobody sees the comment without them; `attachments` carries over files already there (moving
 * a task). Returns the comment's ID.
 */
export async function createComment(
  engine: SyncEngine,
  itemId: string,
  values: {
    body: string;
    author: string;
    createdAt?: string;
    /** Came through an AI app (default: the engine's, SyncEngineOptions.via) */
    via?: Via;
    files?: { name: string; type: string; data: Uint8Array }[];
    attachments?: Record<string, AttachmentEntry>;
    id?: string;
    /** How much of `files` is uploaded, all together (0 to 1), where the transport can tell */
    onProgress?: (fraction: number) => void;
  },
): Promise<string> {
  const item = await engine.storage.get(itemId);
  if (item?.payload?.type !== 'item') throw new Error(`No item ${itemId}`);
  const id = values.id ?? (await newId());
  const createdAt = values.createdAt ?? currentDate().toISOString();
  const uploaded: Record<string, AttachmentValues> = {};
  const total = (values.files ?? []).reduce((n, f) => n + f.data.length, 0);
  let before = 0;
  // Each file its own time, in the order sent (as tasks' picked files): the app reads drawings
  // with the same `addedAt` as versions of one drawing.
  const at = (i: number) => {
    const ms = Date.parse(createdAt);
    return i && Number.isFinite(ms) ? new Date(ms + i).toISOString() : createdAt;
  };
  for (const [i, file] of (values.files ?? []).entries()) {
    const fileId = await newId();
    const encrypted = await encryptFile(file.data);
    const onProgress =
      values.onProgress &&
      ((done: number) => values.onProgress!((before + done * file.data.length) / (total || 1)));
    await engine.files.put(item.spaceId, fileId, id, encrypted.data, onProgress);
    before += file.data.length;
    uploaded[fileId] = {
      name: file.name.slice(0, 255),
      type: (file.type || typeByName(file.name)).slice(0, 255),
      size: file.data.length,
      key: encrypted.key,
      addedAt: at(i),
      deletedAt: null,
    };
  }
  const t = engine.now();
  const attachments: Record<string, AttachmentEntry> = { ...values.attachments };
  for (const [fileId, a] of Object.entries(uploaded))
    attachments[fileId] = fresh(a, t, FIELD_DEFAULTS.attachments) as AttachmentEntry;
  const payload = commentPayload(
    {
      item: itemId,
      body: values.body,
      author: values.author,
      createdAt,
      attachments,
      ...((values.via ?? engine.via) ? { via: values.via ?? engine.via } : {}),
    },
    t,
  );
  await engine.write(
    { spaceId: item.spaceId, id, keyId: await keyIdFor(engine, item.spaceId) },
    () => payload,
  );
  return id;
}

/** A new comment's payload as `createComment` writes it, its values stamped `t` */
export const commentPayload = (
  values: {
    item: string;
    body: string;
    author: string;
    createdAt: string;
    attachments?: Record<string, AttachmentEntry>;
    via?: Via;
  },
  t: string,
): CommentPayload => ({
  type: 'comment',
  schema: PAYLOAD_SCHEMA,
  ...fresh<CommentFields>(
    { ...values, attachments: values.attachments ?? {} },
    t,
    FIELD_DEFAULTS.comment,
  ),
});

/** Edits a comment's text. */
export const editComment = (
  engine: SyncEngine,
  id: string,
  body: string,
  editedAt = currentDate().toISOString(),
) => updateFields(engine, 'comment', id, { body, editedAt });

/** Deletes a comment (restorable by setting `deletedAt` back to null; purged after TRASH_DAYS). */
export const deleteComment = (engine: SyncEngine, id: string, deletedAt: string | null) =>
  updateFields(engine, 'comment', id, { deletedAt });

/**
 * The comments on these items (deleted ones too), by their records: by index (a comment carries
 * its item's tag, StorageAdapter.childrenOf), unless `records` (all of them) are at hand. Read
 * from the items' spaces, a move or a purge opened a whole list per task (gtxA0Pmu).
 */
export async function commentsOf(engine: SyncEngine, itemIds: string[], records?: LocalRecord[]) {
  const ids = new Set(itemIds);
  const pool = records ?? (await engine.storage.childrenOf([...ids]));
  return pool.filter((r) => r.payload?.type === 'comment' && ids.has(r.payload.fields.item));
}
