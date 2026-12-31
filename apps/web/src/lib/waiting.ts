import { HttpError, type SyncEngine } from '@ensydo/kernel';
import { isOpenKey, isPendingKey } from './drawing/drawing';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { sealed } from './sealed-store';
import type { EnsydoDb } from './storage';

/**
 * Files made or picked while the server couldn't take them wait on this device, in the `drafts`
 * table, until they're up: drawings (#lib/drawing/drawings), a new task's files and edited pictures
 * (#lib/waiting-files). Here is what both need: whose file it is by now, whether the server
 * refused it for good, and how many wait, for the question before logging out.
 */

/** Whose file it is: a task, or a comment (`taskId` its task, whose row shows the upload) */
export interface Owner {
  id: string;
  taskId: string;
  listId: string;
}

/** Where a new task's file waits */
export const fileKey = (ownerId: string, addedAt: string) => `file:${ownerId}:${addedAt}`;
/**
 * Where an edited picture waits. (Not under `file:`: a tab still on an older version takes one for
 * attached already, as the original has its `addedAt`, and would drop it.)
 */
export const pictureKey = (ownerId: string, at: string) => `picture:${ownerId}:${at}`;
export const isFileKey = (key: string) => key.startsWith('file:') || key.startsWith('picture:');

/** The keys of what waits (`is`: of which kind) */
export async function waitingKeys(
  db: EnsydoDb | null,
  is: (key: string) => boolean,
): Promise<string[]> {
  if (!db) return [];
  const keys = await sealed(db)
    .drafts.primaryKeys()
    .catch(() => []);
  return keys.filter((k): k is string => typeof k === 'string' && is(k));
}

/** How many files only this device has yet: logging out would lose them. */
export const countWaiting = async (db: EnsydoDb | null): Promise<number> =>
  (await waitingKeys(db, (k) => isPendingKey(k) || isOpenKey(k) || isFileKey(k))).length;

/**
 * Whose file it is now. A task moved to another list is a new record that names the old one in
 * `formerIds`. Its comments have new IDs that say nothing of the old ones, so a comment's file goes
 * on the task itself. Null when neither is here: the task was deleted for good, or its list was
 * left.
 *
 * In a list the user may only look at by now nothing can be attached (`viewed`). What they changed
 * in the task is a draft then, and its file waits for what becomes of that (`later`): restored,
 * it's a new task that names the old one.
 */
export async function ownerNow(
  engine: SyncEngine,
  owner: Owner,
): Promise<Owner | 'later' | 'viewed' | null> {
  const here = await engine.storage.get(owner.id);
  const spaces = await engine.spaces();
  const viewer = (listId: string) => spaces.some((s) => s.id === listId && s.role === 'viewer');
  // (One whose key hasn't come yet is still there.)
  if (here && !viewer(here.spaceId)) return { ...owner, listId: here.spaceId };
  let viewed = !!here;
  // Rare (the file waited while its task was moved), and after a frame: every record is read.
  for (const r of await engine.storage.all()) {
    if (r.payload?.type !== 'item') continue;
    const former = r.payload.fields.formerIds ?? [];
    if (!former.includes(owner.taskId)) continue;
    if (!viewer(r.spaceId)) return { id: r.id, taskId: r.id, listId: r.spaceId };
    viewed = true;
  }
  const ids = [owner.id, owner.taskId];
  if ((await engine.rescued()).some((k) => k.viewed !== undefined && ids.includes(k.id)))
    return 'later';
  return viewed ? 'viewed' : null;
}

/** The server said no and would again: no room, no access. Anything else is worth another try. */
export const refusedForGood = (err: unknown) =>
  err instanceof HttpError && err.status < 500 && ![401, 408, 429].includes(err.status);

/** How long to wait before trying again when the server didn't answer and no `online` came */
const RETRY_MS = 30_000;
const LONGEST_MS = 5 * 60_000;

/**
 * Until it's worth trying again: the browser is back online, or RETRY_MS later, twice that the
 * next time, … (`tried`: how often it was), as each try encrypts the whole file again.
 */
export const connection = (tried: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, Math.min(RETRY_MS * 2 ** (tried - 1), LONGEST_MS));
    addEventListener('online', done);
  });

/** What makes a new task in the Inbox for a file whose own task is gone (App's Launch) */
export type Adopt = (name: string) => Promise<Owner>;

/** Says that a file is on a new task, and why (`was`: as {@link ownerNow} said) */
export const tellAdopted = (was: 'viewed' | null, name: string) =>
  feedback.note(was ? m.attachment_adopted_viewed({ name }) : m.attachment_adopted({ name }));

/**
 * The new task a file got, where this device had no room to note it with the file: without this,
 * each sync would make another one.
 */
export const adopted = new Map<string, Owner>();

/** What the server refused since the page started: tried again at the next start, not each sync */
export const refused = new Set<string>();

/** One tab at a time does this for the file at `key`; where there are no locks, there's one tab. */
export const oneTab = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
  if (!navigator.locks) return run();
  let done!: T;
  await navigator.locks.request(`ensydo:adopting:${key}`, async () => {
    done = await run();
  });
  return done;
};
