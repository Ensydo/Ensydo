import { keptEdits, type TypedDraft } from './kept-edits';
import { saving } from './saving';
import { sealed } from './sealed-store';
import type { EnsydoDb } from './storage';

/**
 * Comments written but not sent, one per task, as typed (Markdown): kept on this device in the
 * local database's `drafts` (beside the given-up new task, #lib/kept-draft), so one survives
 * closing the card, a reload or the app being killed, and the task opens with it again. Never
 * synced; gone once sent or emptied. Only the text: files picked for it aren't kept.
 */
const key = (taskId: string) => `comment:${taskId}`;

/** The comment kept for a task, or '' */
export async function commentDraft(db: EnsydoDb | null, taskId: string): Promise<string> {
  const row = db
    ? await sealed(db)
        .drafts.get(key(taskId))
        .catch(() => undefined)
    : undefined;
  return typeof row?.draft === 'string' ? row.draft : '';
}

/**
 * Keeps what's written for a task; empty (sent, or all of it deleted), keeps nothing. Writes go
 * in the order they're made, so the last one stays.
 */
export function keepCommentDraft(db: EnsydoDb | null, taskId: string, text: string): Promise<void> {
  if (!db) return Promise.resolve();
  const k = key(taskId);
  const at = Date.now();
  const draft = text.trim() ? text : null;
  const write: Promise<unknown> =
    draft === null
      ? sealed(db).drafts.delete(k)
      : sealed(db).drafts.put({ key: k, draft, files: [], at });
  // The last words typed right before the page goes (wfgdxuBA)
  keptEdits.noteDraft(db.name, { key: k, draft, at }, write);
  // A full disk or a private window: it's kept until the page goes.
  return saving(write).then(
    () => undefined,
    () => undefined,
  );
}

/** Saves one a page that went away was still saving, unless a newer one is there (kept-edits.ts). */
export const putKeptDraft =
  (db: EnsydoDb) =>
  async ({ key, draft, at }: TypedDraft): Promise<void> => {
    const row = await sealed(db).drafts.get(key);
    if (row && row.at > at) return;
    if (draft === null) await sealed(db).drafts.delete(key);
    else await sealed(db).drafts.put({ key, draft, files: [], at });
  };
