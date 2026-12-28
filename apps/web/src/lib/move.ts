import Dexie, { type EntityTable } from 'dexie';
import type { BackupManifest, Me, RecoverySlot, SyncEngine } from '@ensydo/kernel';
import { keepLeftLocal, knownMe, leftLocal } from './app/records';
import { keptEdits } from './kept-edits';
import {
  LOCAL_KEYS_META,
  openLocalMasterKey,
  type LocalKeys,
  type LockedLocalKeys,
} from './local-keys';
import { DexieStorage, dbName, deleteUserDbs, EnsydoDb } from './storage';

/**
 * Local mode's "Start syncing" (docs/decisions.md, step 4): the local profile's data
 * moves into a new account as a backup. Signing in may leave the page (the Android app's
 * browser), so what's moving waits here until it's in: the local profile (to go back to), and
 * the encrypted backup in a database of its own. The local data stays until the
 * move is done, and with it the profile's keys: the backup opens with its master key, kept on
 * this device as local mode keeps it (moveKeys), so nothing is asked after the login.
 */
const MOVE_KEY = 'ensydo:move';

export interface PendingMove {
  /** The local profile the data comes from */
  me: Me & { local?: boolean };
  at: number;
  /**
   * The records are in this account (its user ID), some attachments aren't on the server yet:
   * they're uploaded from the backup after a sync (App.finishMove), and only then the backup and
   * the local profile go.
   */
  filesInto?: string;
  /**
   * The user chose to add the data to this account (its user ID), which has data of its own
   * (VF8OYsDA): set before the restore starts, so a start cut short (closed, reloaded) goes on with
   * it instead of asking again. The local profile and the backup stay until it's done.
   */
  adding?: string;
  /**
   * `adding` is Start syncing's move into a new account (restoreNew), not one into an account with
   * data of its own: going on with it brings everything, its settings too (no join).
   */
  addingNew?: boolean;
}

class MoveDb extends Dexie {
  backups!: EntityTable<{ id: string; blob: Blob }, 'id'>;
  constructor() {
    super('pending-move');
    this.version(1).stores({ backups: 'id' });
  }
}

export function pendingMove(): PendingMove | null {
  try {
    return JSON.parse(localStorage.getItem(MOVE_KEY) ?? 'null') as PendingMove | null;
  } catch {
    return null;
  }
}

/** Local data waits to move into an account (not only its attachments, `filesInto`) */
export function moveWaiting(): boolean {
  const move = pendingMove();
  return !!move && !move.filesInto;
}

/** The records moved into `userId`'s account; the backup stays for the attachments left. */
export function moveFilesLeft(userId: string) {
  const move = pendingMove();
  if (move) localStorage.setItem(MOVE_KEY, JSON.stringify({ ...move, filesInto: userId }));
}

/**
 * `userId`'s account is logged out of here before the server has all the records moved into it:
 * no longer only attachments left. The next login there goes on with the Add from the backup.
 */
export function moveRecordsLeft(userId: string) {
  const move = pendingMove();
  if (move?.filesInto !== userId) return;
  delete move.filesInto;
  localStorage.setItem(MOVE_KEY, JSON.stringify({ ...move, adding: userId }));
}

/** The data is being added to `userId`'s account (`adding`), a new one (`addingNew`) or not. */
export function moveAdding(userId: string, addingNew = false) {
  const move = pendingMove();
  if (move) localStorage.setItem(MOVE_KEY, JSON.stringify({ ...move, adding: userId, addingNew }));
}

/** Keeps the backup to move and the profile it's from. */
export async function keepMove(me: PendingMove['me'], backup: Blob) {
  // Moving (again): its data and keys are what the backup comes from and opens with.
  profileStays(me.id);
  await oneAtATime(async () => {
    // An earlier move's leftovers first: deleted later, they'd take this backup along.
    await dropNoted();
    const db = new MoveDb();
    try {
      await db.backups.put({ id: 'backup', blob: backup });
    } finally {
      db.close();
    }
    localStorage.setItem(MOVE_KEY, JSON.stringify({ me, at: Date.now() } satisfies PendingMove));
  });
}

/** The local profile's keys a move's backup opens with (moveKeys) */
export interface MoveKeys {
  masterKey: Uint8Array;
  /** Its recovery slot: the one the backup carries */
  recovery: RecoverySlot;
  /** Whether that slot's recovery key was shown to the user (LocalKeys) */
  recoveryKnown: boolean;
}

const sameSlot = (a: RecoverySlot, b: RecoverySlot) =>
  a.nonce === b.nonce && a.ciphertext === b.ciphertext && a.labels === b.labels;

/**
 * The keys of a local profile kept in its database on this device as local mode keeps them
 * (local-keys.ts: as they are in a browser, wrapped by the vault in the apps). Null when they
 * can't be had here: the profile's database or keys are gone, a profile from the time of the
 * lock, a vault that doesn't open them.
 */
export async function profileKeys(profileId: string): Promise<MoveKeys | null> {
  const name = dbName(profileId);
  if (!(await Dexie.exists(name).catch(() => false))) return null;
  const db = new EnsydoDb(name);
  try {
    // A plain meta value (local-key.ts PLAIN_META): no storage key needed.
    const kept = (await db.meta.get(LOCAL_KEYS_META))?.value;
    if (!kept) return null;
    const keys = JSON.parse(kept) as LocalKeys | LockedLocalKeys;
    if ('blob' in keys) return null;
    const masterKey = await openLocalMasterKey(keys);
    return masterKey && { masterKey, recovery: keys.recovery, recoveryKnown: keys.recoveryKnown };
  } catch (err) {
    console.warn("the local profile's keys don't open:", (err as Error).message);
    return null;
  } finally {
    db.close();
  }
}

/**
 * The keys of the local profile a move comes from (profileKeys), so the move's backup opens
 * without the recovery key: only if the backup carries the profile's own recovery slot (it was
 * made from this profile: same master key). Null otherwise, or when the keys can't be had here;
 * then the recovery key opens the backup.
 */
export async function moveKeys(
  move: PendingMove,
  manifest: BackupManifest,
): Promise<MoveKeys | null> {
  const keys = await profileKeys(move.me.id);
  return keys && sameSlot(keys.recovery, manifest.recovery) ? keys : null;
}

/** The backup that's moving, if any */
export async function moveBackup(): Promise<Blob | null> {
  if (!pendingMove()) return null;
  const db = new MoveDb();
  try {
    return (await db.backups.get('backup'))?.blob ?? null;
  } finally {
    db.close();
  }
}

/**
 * The move is over: done (`done`: the local profile's data is deleted, it's in the account now)
 * or given up (it stays, to go back to).
 */
export async function forgetMove(done: boolean) {
  const move = pendingMove();
  if (move && done) {
    // (Still kept as logged out of when the page went away as its move was made.)
    if (leftLocal()?.id === move.me.id) keepLeftLocal(null);
    // Noted before the move is forgotten: a page closed or reloaded meanwhile goes on (dropMoved).
    localStorage.setItem(MOVED_KEY, move.me.id);
  } else if (move) profileStays(move.me.id);
  localStorage.removeItem(MOVE_KEY);
  await oneAtATime(async () => {
    // (Unless another tab keeps a new one meanwhile.)
    if (!pendingMove()) await Dexie.delete('pending-move').catch(() => {});
    await dropNoted();
  });
}

/**
 * The local profile that still has to go from this device: its data is in the account now, or the
 * user chose Delete (or made nothing in it). Never one in use again (profileStays, dropNoted).
 */
const MOVED_KEY = 'ensydo:moved';

/** The local profile `id` is in use again (gone back to, or moving again): nothing deletes it. */
export function profileStays(id: string) {
  if (localStorage.getItem(MOVED_KEY) === id) localStorage.removeItem(MOVED_KEY);
}

/** Keeping a move and deleting one's leftovers, one at a time across the tabs */
function oneAtATime(fn: () => Promise<void>): Promise<void> {
  // (Without the API, e.g. on a page that isn't secure: in this tab as it comes.)
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('ensydo:move', fn) : fn();
}

/**
 * Deletes what's left of a moved local profile (forgetMove), also after a page that closed before
 * it was all gone: nothing else would ever delete it.
 */
export async function dropMoved() {
  if (localStorage.getItem(MOVED_KEY)) await oneAtATime(dropNoted);
}

async function dropNoted() {
  const id = localStorage.getItem(MOVED_KEY);
  if (!id) return;
  // The last guard: the profile the app is in, or that Continue opens, is never deleted.
  if (knownMe()?.id === id || leftLocal()?.id === id) return profileStays(id);
  const move = pendingMove();
  // (Its move isn't forgotten yet: finishMove ends it.)
  if (move?.me.id === id) return;
  try {
    if (!move) await Dexie.delete('pending-move');
    // (Another tab went back to it meanwhile.)
    if (localStorage.getItem(MOVED_KEY) !== id) return;
    await deleteUserDbs(dbName(id));
    keptEdits.forget(dbName(id));
  } catch (err) {
    // Still noted: tried again after the next sync.
    return console.warn("the moved local profile isn't deleted yet:", (err as Error).message);
  }
  // Gone: nothing left to note.
  localStorage.removeItem(MOVED_KEY);
}

/** In a local profile's own database: core's `meta::MOVED_INTO`, sealed like its other values. */
const MOVED_INTO = 'movedInto';
type MovedInto = Record<string, Record<string, string>>;

async function withProfile<T>(profileId: string, fn: (s: DexieStorage) => Promise<T>) {
  const name = dbName(profileId);
  if (!(await Dexie.exists(name).catch(() => false))) return null;
  const db = new EnsydoDb(name);
  try {
    return await fn(new DexieStorage(db));
  } finally {
    db.close();
  }
}

const movedInto = async (s: DexieStorage) =>
  JSON.parse((await s.getMeta(MOVED_INTO)) ?? '{}') as MovedInto;

/**
 * Before the account `userId` is logged out of: the IDs an Add cut short gave the local profile's
 * lists there are kept with the profile, as they go with the account's data. Added again later,
 * the lists would be there twice (NTAfPqfC).
 */
export async function keepMovedIds(engine: SyncEngine, userId: string) {
  const move = pendingMove();
  if (move?.adding !== userId) return;
  const ids = await engine.movedIds(move.me.id);
  if (!ids) return;
  await withProfile(move.me.id, async (s) =>
    s.setMeta(MOVED_INTO, JSON.stringify({ ...(await movedInto(s)), [userId]: ids })),
  );
}

/** Before an Add of the profile into the account `userId`: what keepMovedIds kept. */
export async function knowMovedIds(engine: SyncEngine, userId: string, profileId: string) {
  // One that can't be read (the profile's local key lost with the vault) doesn't stop the Add: the
  // lists come again, nothing worse. A store that can't be written does, as it would right after.
  const kept = await withProfile(profileId, movedInto).catch(() => null);
  const ids = kept?.[userId];
  if (ids) await engine.rememberMoved(profileId, ids);
}
