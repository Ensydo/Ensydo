import { app } from './app.svelte.js';
import { attachmentBlob, formatSize, type Attachment } from './attachments.js';
import { feedback } from './feedback.svelte.js';
import { m } from './i18n';
import { editImage } from './image-editor.svelte.js';
import { replacePicture } from './waiting-files.js';

/**
 * Edits an attached picture (from the viewer's Edit button, w0R3Voru): decrypted, opened in the
 * editor, and a saved edit is attached in its place (its `addedAt`, so it keeps its spot) and the
 * original removed, with Undo. Offline it waits on this device (#lib/waiting-files). `owner` is the
 * task or the comment the picture is on (`taskId`: the task either way, its row shows the upload).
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
  if (!edited) return null;
  // (Not known yet: the server says.)
  const limits = app.me?.files;
  if (limits && edited.blob.size > limits.maxFileBytes)
    return m.attachment_too_big_size({ name: edited.name, max: formatSize(limits.maxFileBytes) });
  await replacePicture(
    engine,
    owner,
    old,
    new File([edited.blob], edited.name, { type: edited.type }),
  );
  return null;
}

/**
 * Edits a picture of a task still being written (kd9MZyzq): the same editor, and the edited
 * copy (as `output` names it) is the file it'll be attached with. Null when nothing was saved.
 */
export async function editLocal(file: File): Promise<File | null> {
  const edited = await editImage(file, file.type, file.name);
  return edited && new File([edited.blob], edited.name, { type: edited.type });
}
