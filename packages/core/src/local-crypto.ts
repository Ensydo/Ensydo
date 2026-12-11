import { commentTaskOf, completedAtOf, isLater, parentOf, type LocalRecord } from './sync/storage';
import { concat, fromUtf8, utf8 } from './encoding';
import { sodium, type Sodium } from './sodium';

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
  /** XChaCha20-Poly1305 of `{ payload, synced, pending }` as JSON */
  ct: Uint8Array;
}

export class LocalDecryptionError extends Error {
  constructor(what: string) {
    super(`The local ${what} could not be decrypted`);
    this.name = 'LocalDecryptionError';
  }
}

/** The local key and the key its index hashes are made with. */
export interface LocalKey {
  key: Uint8Array;
  index: Uint8Array;
}

const LOCAL_KEY_BYTES = 32;
/** Parent tags kept per key (LocalCrypto.parentTag), ~100 bytes each */
const MAX_TAGS = 50_000;
/** A meta value sealed with the local key starts with this (base64 of nonce ‖ ciphertext after) */
const VALUE_PREFIX = 'lk1:';

const recordAad = (id: string, spaceId: string) =>
  utf8(`ensydo local record v1\0${id}\0${spaceId}`);
const valueAad = (table: string, id: string) => utf8(`ensydo local value v1\0${table}\0${id}`);

/** Uint8Arrays in a JSON value (a pending record's ciphertext), as `{ $u8: base64 }` */
const U8 = '$u8';

/** The day a completed item's completion time falls on, as the cold index keeps it. */
export const completionDay = (at: string) => at.slice(0, 10);

/** `SealedRow.h` of a row that isn't completed: after every day, so a range from a day holds it */
export const START_OPEN = '~';

/**
 * A row's `h` (SealedRow) from what it shows already: its completion day `c`, whether it's read
 * later (`l`). Undefined for those, which the start doesn't read by this index.
 */
export const startKey = (row: { c?: string; l?: 1 }): string | undefined =>
  row.l ? undefined : (row.c ?? START_OPEN);

/** Sealing and opening with a local key; get one with `localCrypto()`. */
export class LocalCrypto {
  constructor(private readonly s: Sodium) {}

  /** A new random local key (base64), for a database that has none yet. */
  newKey(): string {
    return this.s.to_base64(
      this.s.randombytes_buf(LOCAL_KEY_BYTES),
      this.s.base64_variants.ORIGINAL,
    );
  }

  /** The local key from its stored form (base64); throws when it isn't one. */
  key(stored: string): LocalKey {
    const key = this.s.from_base64(stored, this.s.base64_variants.ORIGINAL);
    if (key.length !== LOCAL_KEY_BYTES) throw new Error('Not a local key');
    return { key, index: this.s.crypto_generichash(32, utf8('ensydo local index key'), key) };
  }

  /**
   * Tags made with each key, kept: a start makes one for every task it reads, twice (its comments,
   * its done subtasks), and every write of a subtask or comment one (a0A0osC8).
   */
  private readonly tags = new WeakMap<LocalKey, Map<string, string>>();

  /** The value an item's parent is indexed by: the same for the same parent, unreadable to others. */
  parentTag(k: LocalKey, parent: string): string {
    let tags = this.tags.get(k);
    if (!tags) this.tags.set(k, (tags = new Map()));
    let tag = tags.get(parent);
    if (tag === undefined) {
      tag = this.s.to_base64(
        this.s.crypto_generichash(16, utf8(`ensydo local parent\0${parent}`), k.index),
        this.s.base64_variants.ORIGINAL_NO_PADDING,
      );
      // (Bounded: an account's tasks, not every ID ever seen)
      if (tags.size >= MAX_TAGS) tags.clear();
      tags.set(parent, tag);
    }
    return tag;
  }

  /** A record as stored: its content sealed, the sync engine's columns in the clear. */
  sealRecord(k: LocalKey, r: LocalRecord): SealedRow {
    const s = this.s;
    const n = s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    // A pending version's ciphertext is the only bytes in a record: encoded by hand, so plain
    // JSON (no replacer or reviver, which cost more than the decryption) does the rest.
    const pending = r.pending && {
      ...r.pending,
      ciphertext: { [U8]: s.to_base64(r.pending.ciphertext, s.base64_variants.ORIGINAL) },
    };
    const body = { payload: r.payload, synced: r.synced, pending };
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
      utf8(JSON.stringify(body)),
      recordAad(r.id, r.spaceId),
      null,
      n,
      k.key,
    );
    const at = completedAtOf(r);
    const parent = parentOf(r) ?? commentTaskOf(r);
    return {
      id: r.id,
      spaceId: r.spaceId,
      keyId: r.keyId,
      seq: r.seq,
      rev: r.rev,
      dirty: r.dirty,
      ...(r.dirty && r.payload ? { d: 1 as const } : {}),
      ...(r.pending ? { p: 1 as const } : {}),
      ...(at !== null ? { c: completionDay(at) } : {}),
      ...(parent !== null ? { pa: this.parentTag(k, parent) } : {}),
      ...(isLater(r) ? { l: 1 as const } : { h: at !== null ? completionDay(at) : START_OPEN }),
      v: 1,
      n,
      ct,
    };
  }

  /** A stored record, opened; throws LocalDecryptionError when the key or its place don't match. */
  openRecord(k: LocalKey, row: SealedRow): LocalRecord {
    let plain: Uint8Array;
    try {
      plain = this.s.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        row.ct,
        recordAad(row.id, row.spaceId),
        row.n,
        k.key,
      );
    } catch {
      throw new LocalDecryptionError('record');
    }
    const body = JSON.parse(fromUtf8(plain)) as Pick<LocalRecord, 'payload' | 'synced'> & {
      pending:
        | (Omit<NonNullable<LocalRecord['pending']>, 'ciphertext'> & {
            ciphertext: { [U8]: string };
          })
        | null;
    };
    return {
      id: row.id,
      spaceId: row.spaceId,
      keyId: row.keyId,
      seq: row.seq,
      rev: row.rev,
      dirty: row.dirty,
      payload: body.payload,
      synced: body.synced,
      pending: body.pending && {
        ...body.pending,
        ciphertext: this.s.from_base64(
          body.pending.ciphertext[U8],
          this.s.base64_variants.ORIGINAL,
        ),
      },
    };
  }

  /** Bytes sealed for a place (`table` and the value's ID or key), as nonce ‖ ciphertext. */
  sealBytes(k: LocalKey, table: string, id: string, plain: Uint8Array): Uint8Array {
    const s = this.s;
    const n = s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    return concat(
      n,
      s.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, valueAad(table, id), null, n, k.key),
    );
  }

  openBytes(k: LocalKey, table: string, id: string, sealed: Uint8Array): Uint8Array {
    const nb = this.s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
    try {
      return this.s.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        sealed.subarray(nb),
        valueAad(table, id),
        sealed.subarray(0, nb),
        k.key,
      );
    } catch {
      throw new LocalDecryptionError(table);
    }
  }

  /** A string value (a meta value) sealed for its place, as a string. */
  sealString(k: LocalKey, table: string, id: string, value: string): string {
    return (
      VALUE_PREFIX +
      this.s.to_base64(this.sealBytes(k, table, id, utf8(value)), this.s.base64_variants.ORIGINAL)
    );
  }

  /** Whether a stored string was sealed (`sealString`); values from before are plain. */
  isSealedString = (stored: string) => stored.startsWith(VALUE_PREFIX);

  openString(k: LocalKey, table: string, id: string, stored: string): string {
    const bytes = this.s.from_base64(
      stored.slice(VALUE_PREFIX.length),
      this.s.base64_variants.ORIGINAL,
    );
    return fromUtf8(this.openBytes(k, table, id, bytes));
  }

  /** Any JSON-able value with bytes in it, sealed for its place. */
  sealJson(k: LocalKey, table: string, id: string, value: unknown): Uint8Array {
    return this.sealBytes(k, table, id, utf8(JSON.stringify(value, this.replacer)));
  }

  openJson<T>(k: LocalKey, table: string, id: string, sealed: Uint8Array): T {
    return JSON.parse(fromUtf8(this.openBytes(k, table, id, sealed)), this.reviver) as T;
  }

  private replacer = (_key: string, value: unknown) =>
    value instanceof Uint8Array
      ? { [U8]: this.s.to_base64(value, this.s.base64_variants.ORIGINAL) }
      : value;

  private reviver = (_key: string, value: unknown) =>
    value !== null &&
    typeof value === 'object' &&
    U8 in value &&
    Object.keys(value).length === 1 &&
    typeof (value as Record<string, unknown>)[U8] === 'string'
      ? this.s.from_base64((value as Record<string, string>)[U8]!, this.s.base64_variants.ORIGINAL)
      : value;
}

/** Whether a stored record row is sealed (`SealedRow`); rows from before are plain records. */
export const isSealedRow = (row: object): row is SealedRow => (row as { v?: unknown }).v === 1;

let loaded: Promise<LocalCrypto> | undefined;

/** Loads libsodium (once) and gives the synchronous sealing functions. */
export function localCrypto(): Promise<LocalCrypto> {
  return (loaded ??= sodium().then((s) => new LocalCrypto(s)));
}
