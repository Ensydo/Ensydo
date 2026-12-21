import { addAttachment, setAttachmentDeleted } from '@ensydo/kernel';
import { app } from './app.svelte.js';
import { attachmentBlob, fileErrorMessage, formatSize, type Attachment } from './attachments.js';
import { feedback } from './feedback.svelte.js';
import { m } from './i18n';
import { editImage } from './image-editor.svelte.js';
import { startUpload } from './uploads.svelte.js';

/**
 * Edits an attached picture (from the viewer's Edit button, w0R3Voru): decrypted, opened in the
 * editor, and a saved edit is attached in its place (its `addedAt`, so it keeps its spot) and the
 * original removed, with Undo. Its file goes from the server when Undo does. `owner` is the task
 * or the comment the picture is on (`taskId`: the task either way, its row shows the upload).
 * Resolves with what went wrong, or null.
 */
export async function editAttached(
  owner: { id: string; taskId: string; listId: string },
  old: Attachment,
): Promise<string | null> {
  const engine = app.engine;
  if (!engine) return null;
  let source: Blob;
  try {
    source = await attachmentBlob(engine, app.db, owner.listId, old);
  } catch {
    feedback.warn({ key: 'attachment', message: m.attachment_load_failed() });
    return null;
  }
  const edited = await editImage(source, old.type, old.name);
  const limits = app.me?.files;
  if (!edited || !limits) return null;
  if (edited.blob.size > limits.maxFileBytes)
    return m.attachment_too_big_size({ name: edited.name, max: formatSize(limits.maxFileBytes) });
  const { id: ownerId, listId } = owner;
  // A row while it goes up, not a second tile beside the one it replaces (and a comment's would
  // be in the task's grid).
  const coming = startUpload(owner.taskId, edited.name);
  try {
    const id = await addAttachment(engine, ownerId, {
      name: edited.name,
      type: edited.type,
      data: new Uint8Array(await edited.blob.arrayBuffer()),
      addedAt: old.addedAt,
      onProgress: coming.progress,
    });
    coming.done(id);
    await setAttachmentDeleted(engine, ownerId, old.id, new Date().toISOString());
    app.changed();
    feedback.undoable(
      m.picture_edited(),
      async () => {
        await setAttachmentDeleted(engine, ownerId, id, new Date().toISOString());
        await setAttachmentDeleted(engine, ownerId, old.id, null);
        app.changed();
        await engine.files.delete(listId, id).catch(() => undefined);
      },
      // Best effort, as for a removed one.
      { commit: () => engine.files.delete(listId, old.id).catch(() => undefined) },
    );
    return null;
  } catch (err) {
    return fileErrorMessage(err);
  } finally {
    coming.done();
  }
}

/**
 * Edits a picture of a task still being written (kd9MZyzq): the same editor, and the edited
 * copy (as `output` names it) is the file it'll be attached with. Null when nothing was saved.
 */
export async function editLocal(file: File): Promise<File | null> {
  const edited = await editImage(file, file.type, file.name);
  return edited && new File([edited.blob], edited.name, { type: edited.type });
}
