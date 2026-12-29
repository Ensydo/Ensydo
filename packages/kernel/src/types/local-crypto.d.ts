import { LocalDecryptionError, START_OPEN } from '../data/local-crypto';
export { LocalDecryptionError, START_OPEN };
import { type LocalRecord } from './sync/storage';
import { type Sodium } from './sodium';
/**
 * Encryption at rest of what a device keeps (docs/crypto-details.md, "The device's storage"): records and
 * other local values are stored sealed with the device's local key, a random key per local
 * database that never leaves the device (wrapped by the Keystore in the Android app, by the OS
 * keyring in the desktop app, and kept with the master key too). Synchronous once libsodium is
 * loaded (`localCrypto`), so storage can seal and open inside its database transactions.
 */
/** What a stored record shows without its key: the sync engine's indexes and flags. */
export interface SealedRow {
  id: string;
  spaceId: string;
  keyId: string;
  seq: number;
  rev: number;
  dirty: boolean;
  /** Dirty with a payload (an index; IndexedDB can't index booleans) */
  d?: 1;
  /** Has a pending server version */
  p?: 1;
  /** A completed item's completion day (UTC, YYYY-MM-DD): the index of cold records */
  c?: string;
  /**
   * A keyed hash (`parentTag`) of an item's parent, or of the task a comment is on: the index of
   * cold subtasks and of a task's comments
   */
  pa?: string;
  /**
   * Read after the first screen (`isLater`: a history chunk, or a comment, then with `pa`); no
   * dates, no content (docs/decisions/the-start-reads-only-what-the-first-screen-needs.md)
   */
  l?: 1;
  /**
   * What the start reads by (6XlCkb0G): the completion day `c` again, or `START_OPEN` on a row that
   * isn't completed; none on a row with `l`. Nothing new: just `c` and `l` as one index, so the
   * start reads the rows it keeps by a key range instead of looking at all of them.
   */
  h?: string;
  /** The format: 1 */
  v: 1;
  /** The nonce */
  n: Uint8Array;
  /** XChaCha20-Poly1305 of `{ payload, synced, pending, sent? }` as JSON */
  ct: Uint8Array;
}
/** The local key and the key its index hashes are made with. */
export interface LocalKey {
  key: Uint8Array;
  index: Uint8Array;
}
/** The day a completed item's completion time falls on, as the cold index keeps it. */
export declare const completionDay: (at: string) => string;
/**
 * A row's `h` (SealedRow) from what it shows already: its completion day `c`, whether it's read
 * later (`l`). Undefined for those, which the start doesn't read by this index.
 */
export declare const startKey: (row: { c?: string; l?: 1 }) => string | undefined;
/** Sealing and opening with a local key; get one with `localCrypto()`. */
export declare class LocalCrypto {
  private readonly s;
  constructor(s: Sodium);
  /** A new random local key (base64), for a database that has none yet. */
  newKey(): string;
  /** The local key from its stored form (base64); throws when it isn't one. */
  key(stored: string): LocalKey;
  /**
   * Tags made with each key, kept: a start makes one for every task it reads, twice (its comments,
   * its done subtasks), and every write of a subtask or comment one (a0A0osC8).
   */
  private readonly tags;
  /** The value an item's parent is indexed by: the same for the same parent, unreadable to others. */
  parentTag(k: LocalKey, parent: string): string;
  /** A record as stored: its content sealed, the sync engine's columns in the clear. */
  sealRecord(k: LocalKey, r: LocalRecord): SealedRow;
  /** A stored record, opened; throws LocalDecryptionError when the key or its place don't match. */
  openRecord(k: LocalKey, row: SealedRow): LocalRecord;
  /**
   * `openRecord` of many at once, in their order: a fraction of the time for each (zQK6zDIE).
   * A record's `synced` can be the very object its `payload` is: never change either in place.
   */
  openRows(k: LocalKey, rows: SealedRow[]): LocalRecord[];
  /** Bytes sealed for a place (`table` and the value's ID or key), as nonce ‖ ciphertext. */
  sealBytes(k: LocalKey, table: string, id: string, plain: Uint8Array): Uint8Array;
  openBytes(k: LocalKey, table: string, id: string, sealed: Uint8Array): Uint8Array;
  /** A string value (a meta value) sealed for its place, as a string. */
  sealString(k: LocalKey, table: string, id: string, value: string): string;
  /** Whether a stored string was sealed (`sealString`); values from before are plain. */
  isSealedString: (stored: string) => boolean;
  openString(k: LocalKey, table: string, id: string, stored: string): string;
  /** Any JSON-able value with bytes in it, sealed for its place. */
  sealJson(k: LocalKey, table: string, id: string, value: unknown): Uint8Array;
  openJson<T>(k: LocalKey, table: string, id: string, sealed: Uint8Array): T;
  private replacer;
  private reviver;
}
/** Whether a stored record row is sealed (`SealedRow`); rows from before are plain records. */
export declare const isSealedRow: (row: object) => row is SealedRow;
/** Loads libsodium (once) and gives the synchronous sealing functions. */
export declare function localCrypto(): Promise<LocalCrypto>;
