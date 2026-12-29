import { keptEdits } from './kept-edits';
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

/**
 * The comment kept for a task, or ''. `formerIds`: the IDs it had before (a move to another list
 * gives it a new one); of what's kept under them all, the last written counts.
 */
export async function commentDraft(
  db: EnsydoDb | null,
  taskId: string,
  formerIds: readonly string[] = [],
): Promise<string> {
  if (!db) return '';
  const keys = [taskId, ...formerIds].map(key);
  let rows: ({ draft: unknown; at: number } | undefined)[];
  let since: number;
  do {
    // (Not from before the last letters, whose write is on its way, nor from before it was sent
    // while this was read.)
    since = writes;
    await Promise.allSettled(keys.map((k) => writing.get(rowOf(db, k))));
    rows = await Promise.all(
      keys.map((k) =>
        sealed(db)
          .drafts.get(k)
          .catch(() => undefined),
      ),
    );
  } while (since !== writes);
  const newest = rows.reduce((a, b) => (b && (!a || b.at > a.at) ? b : a), undefined);
  return typeof newest?.draft === 'string' ? newest.draft : '';
}

/**
 * Keeps what's written for a task; empty (sent, or all of it deleted), keeps nothing, under the
 * IDs it had before neither (else that came back). Writes go in the order they're made, so the
 * last one stays.
 */
export async function keepCommentDraft(
  db: EnsydoDb | null,
  taskId: string,
  text: string,
  formerIds: readonly string[] = [],
): Promise<void> {
  if (text.trim()) return store(db, key(taskId), text);
  await Promise.all([taskId, ...formerIds].map((id) => store(db, key(id), null)));
}

/** Told of a comment sent from a field that may be closed by now, its draft gone */
type Sent = (taskIds: readonly string[], body: string) => void;
const sentListeners = new Set<Sent>();
export function onCommentSent(listener: Sent): () => void {
  sentListeners.add(listener);
  return () => sentListeners.delete(listener);
}

/**
 * The comment written for a task was sent, its files uploaded: its draft goes, unless something
 * else was written since. Also from a field that opened with it meanwhile (`onCommentSent`): the
 * sent text stayed there, to be sent twice.
 */
export async function dropSentDraft(
  db: EnsydoDb | null,
  taskId: string,
  body: string,
  otherIds: readonly string[] = [],
): Promise<void> {
  if (!body) return; // (Files alone: no draft is kept of them.)
  if ((await commentDraft(db, taskId, otherIds)).trim() === body)
    await keepCommentDraft(db, taskId, '', otherIds);
  for (const tell of sentListeners) tell([taskId, ...otherIds], body);
}

/** How many writes were begun: whether one was while something was read */
let writes = 0;
/** When each row was last written here (`dropSavedEdit`) */
const written = new Map<string, number>();
/** Each row's last write, until it's done: the next one waits for it */
const writing = new Map<string, Promise<unknown>>();
const rowOf = (db: EnsydoDb, k: string) => `${db.name} ${k}`;

/** Writes go in the order they're made; null keeps nothing. */
function store(db: EnsydoDb | null, k: string, draft: unknown): Promise<void> {
  // (Closed: logged out, with a field still open. Nothing of it stays.)
  if (!db || db.hasBeenClosed()) return Promise.resolve();
  const at = Date.now();
  written.set(k, at);
  writes++;
  // (A put seals first: a delete right behind it was done before it, and the row stayed.)
  const row = rowOf(db, k);
  const run = (): Promise<unknown> =>
    draft === null
      ? sealed(db).drafts.delete(k)
      : sealed(db).drafts.put({ key: k, draft, files: [], at });
  const write = (writing.get(row) ?? Promise.resolve()).then(run, run);
  writing.set(row, write);
  const done = () => {
    if (writing.get(row) === write) writing.delete(row);
  };
  write.then(done, done);
  // The last words typed right before the page goes (wfgdxuBA)
  keptEdits.noteDraft(db.name, { key: k, draft, at }, write);
  // A full disk or a private window: it's kept until the page goes.
  return saving(write).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * A comment being edited and not saved, kept the same way, until it's saved or cancelled. `was`
 * is its text before: a task moved to another list has copies of its comments under new IDs.
 */
export interface CommentEdit {
  /** The task and comment it was written for */
  taskId: string;
  id: string;
  was: string;
  text: string;
}
const editsOf = (taskId: string) => `comment-edit:${taskId}:`;
/** Its row in `drafts` */
export const editKey = (e: { taskId: string; id: string }) => editsOf(e.taskId) + e.id;

export const keepCommentEdit = (db: EnsydoDb | null, e: CommentEdit): Promise<void> =>
  store(db, editKey(e), e.text === e.was ? null : e);
export const dropCommentEdit = (
  db: EnsydoDb | null,
  e: { taskId: string; id: string },
): Promise<void> => store(db, editKey(e), null);

/** Its text saved at `at` is stored: drops it, unless it was edited again since, here or in another tab. */
export async function dropSavedEdit(
  db: EnsydoDb | null,
  e: { taskId: string; id: string },
  at: number,
): Promise<void> {
  if (!db) return;
  const k = editKey(e);
  const row = await sealed(db)
    .drafts.get(k)
    .catch(() => undefined);
  if (Math.max(row?.at ?? 0, written.get(k) ?? 0) <= at) await store(db, k, null);
}

/** The edits kept for a task, under the IDs it had before too (`formerIds`) */
export async function commentEdits(
  db: EnsydoDb | null,
  taskIds: readonly string[],
): Promise<CommentEdit[]> {
  if (!db) return [];
  const { drafts } = sealed(db);
  const keys = await drafts.primaryKeys().catch(() => []);
  const rows = await Promise.all(
    keys
      .filter((k) => taskIds.some((id) => k.startsWith(editsOf(id))))
      .map((k) => drafts.get(k).catch(() => undefined)),
  );
  return rows
    .filter((r) => r !== undefined)
    .sort((a, b) => a.at - b.at)
    .map((r) => r.draft as CommentEdit);
}

/**
 * The comment of `mine` (those of task `taskId`) an edit is of by now: itself, or, when its task
 * moved to another list, its copy there
 */
export const editedComment = <C extends { id: string; body: string }>(
  e: CommentEdit,
  taskId: string,
  mine: readonly C[],
): C | undefined =>
  mine.find((c) => c.id === e.id) ??
  (e.taskId === taskId ? undefined : mine.find((c) => c.body === e.was));
