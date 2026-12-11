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
  // A full disk or a private window: it's kept until the page goes.
  return saving<unknown>(
    text.trim()
      ? sealed(db).drafts.put({ key: k, draft: text, files: [], at: Date.now() })
      : sealed(db).drafts.delete(k),
  ).then(
    () => undefined,
    () => undefined,
  );
}
