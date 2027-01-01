import type { SyncEngine } from '@ensydo/kernel';
import type { CommentEdit } from './comment-drafts';
import { hasContent, type DraftContents } from './kept-draft.svelte';
import { sealed } from './sealed-store';
import type { EnsydoDb } from './storage';

/**
 * Whether something was written here and not added yet, which logging out deletes (tCnzQpJp): a new
 * task given up or still being written (kept-draft), a comment or a comment's edit not sent
 * (comment-drafts). No empty one, and none of a task that's gone: it shows nowhere. What can't be
 * read (a row that doesn't unseal, a database that fails) counts: better asked once too often.
 */
export async function halfWritten(
  db: EnsydoDb | null,
  engine: SyncEngine | null,
): Promise<boolean> {
  if (!db) return false;
  try {
    return await find(db, engine);
  } catch {
    // (Not reported: the error may quote what was written.)
    return true;
  }
}

async function find(db: EnsydoDb, engine: SyncEngine | null): Promise<boolean> {
  const { drafts } = sealed(db);
  const keys = await drafts.primaryKeys();
  // (Its files are in rows of their own.)
  if (keys.includes('new:files') || keys.includes('new:drawing')) return true;
  /** The task and comment each of them is for */
  const of: string[][] = [];
  for (const key of keys) {
    const comment = key.startsWith('comment:');
    const edit = key.startsWith('comment-edit:');
    if (key !== 'new' && !comment && !edit) continue;
    const row = await drafts.get(key);
    if (!row) continue; // (Sent or deleted meanwhile.)
    if (key === 'new') {
      if (row.files.length || hasContent(row.draft as DraftContents, [])) return true;
    } else if (comment) {
      if (String(row.draft).trim()) of.push([key.slice('comment:'.length)]);
    } else {
      const e = row.draft as CommentEdit;
      if (e.text !== e.was) of.push([e.taskId, e.id]);
    }
  }
  if (!of.length || !engine) return of.length > 0;
  for (const ids of of)
    if ((await Promise.all(ids.map((id) => engine.storage.get(id)))).every(Boolean)) return true;
  // A task moved to another list has a new ID, and names the one it had.
  const gone = new Set(of.map(([task]) => task!));
  for (const r of await engine.storage.all())
    if (r.payload?.type === 'item' && r.payload.fields.formerIds?.some((id) => gone.has(id)))
      return true;
  return false;
}
