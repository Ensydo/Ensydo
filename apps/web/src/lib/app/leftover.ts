import { isSealedRow, LocalDecryptionError } from '@ensydo/kernel';
import { keyring, type Sealer } from '../local-key';
import type { EnsydoDb } from '../storage';

/**
 * What an earlier login left behind and nothing can open any more: a database whose records are
 * sealed with a local key that's gone. (The extension's background page made one when it went on
 * after a sign-out had deleted the database, native/background-lock.ts.) Every login after it
 * ended on "The local record could not be decrypted".
 */

/** Meta values that hold changes on their way to the server (core's `unsyncedChanges`) */
const QUEUES = ['purges', 'spaceDeletes', 'rescued'];

/**
 * Whether this database is such a leftover, after a start that couldn't open something in it:
 * null when any of its records opens. `unsent`: it may hold changes the server never got.
 */
export async function leftoverOf(db: EnsydoDb): Promise<{ unsent: boolean } | null> {
  const s = await keyring(db).get();
  const rows = await db.records.toArray();
  if (rows.some((row) => !isSealedRow(row) || opens(() => s.c.openRecord(s.k, row)) !== undefined))
    return null;
  // (What the sync engine needs to know of a row stays readable beside its sealed content.)
  if (rows.some((row) => row.dirty) || (await db.drafts.count()) > 0) return { unsent: true };
  const queues = await db.meta.bulkGet(QUEUES);
  return { unsent: queues.some((q) => q !== undefined && !emptyList(s, q.key, q.value)) };
}

/** Undefined when the key doesn't open it; any other error says nothing about it, and is thrown. */
function opens<T>(open: () => T): T | undefined {
  try {
    return open();
  } catch (err) {
    if (err instanceof LocalDecryptionError) return undefined;
    throw err;
  }
}

/** An unreadable one is empty when it's as long as a sealed `[]`: sealing keeps the length. */
function emptyList({ c, k }: Sealer, key: string, value: string): boolean {
  if (!c.isSealedString(value)) return value === '' || value === '[]';
  const plain = opens(() => c.openString(k, 'meta', key, value));
  if (plain !== undefined) return plain === '' || plain === '[]';
  return value.length <= c.sealString(k, 'meta', key, '[]').length;
}
