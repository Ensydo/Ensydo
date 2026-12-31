import {
  pauseForPage,
  coldCutoff,
  commentTaskOf,
  completionDay,
  isCold,
  isLater,
  isHotRecord,
  isSealedRow,
  parentOf,
  startKey,
  withStart,
  type LocalRecord,
  type ModifyFn,
  type SealedRow,
  type StorageAdapter,
} from '@ensydo/kernel';
import Dexie, { type EntityTable, type Table } from 'dexie';
import { AT_REST, keyring, LATER_TAGGED, PLAIN_META, type Keyring, type Sealer } from './local-key';
import { writing } from './write-gate';
import { sealed as sealedStores } from './sealed-store';
import { diskFull, endWhenClosed } from './storage-full';

export interface CachedFile {
  id: string;
  data: Uint8Array;
  /** When it was last opened (ms), to drop the oldest first */
  at: number;
  /** Local mode: the only copy (no server has it), so it's never dropped to make room */
  keep?: boolean;
}

/**
 * An external calendar as last fetched on this device (#lib/workspace/calendars): its file and
 * what the server said, by the calendar record's ID. Not synced; deleted with the database.
 */
export interface CachedCalendar {
  id: string;
  /** The link it was fetched from: a changed link fetches again */
  url: string;
  body: string | null;
  /** calendarContentHash of the body (core), to tell an unchanged file without an ETag */
  hash?: string;
  etag?: string;
  lastModified?: string;
  /** When it was last fetched or checked (ms) */
  fetchedAt: number;
  /** Why the last attempt failed (a code), or null */
  error: string | null;
}

/**
 * A new task given up before it was added (Escape, closed without a title), as written: the next
 * new task starts from it (#lib/kept-draft). Not synced; deleted with the database.
 */
export interface StoredDraft {
  key: string;
  /** What was written, as plain values */
  draft: unknown;
  /** Its files, as picked */
  files: { name: string; type: string; lastModified: number; data: Blob }[];
  /** When it was kept (ms) */
  at: number;
}

/**
 * A preview of an attachment, made on this device from the decrypted file (#lib/previews): a
 * small picture (a photo's thumbnail, a video's first frame, a PDF's first page) and what's known
 * about it. By the attachment's ID (its contents never change). Not synced; deleted with the
 * database.
 */
export interface CachedPreview {
  id: string;
  /** A small JPEG, at most THUMB px on its longer side (a drawing's: an SVG) */
  thumb?: Blob;
  /** Pictures: the full picture's size in pixels (the viewer needs it) */
  width?: number;
  height?: number;
  /** PDFs: how many pages */
  pages?: number;
  /** Video and audio: length in seconds */
  duration?: number;
  /** Audio: the waveform, bars from 0 to 1 */
  peaks?: number[];
  /** Text: its first lines */
  lines?: string[];
  /** No preview could be made (an unknown format, too big): don't try again */
  none?: true;
}

interface Meta {
  key: string;
  value: string;
}

/**
 * A record as stored before version 11, in the clear: with flags for the sync engine's queries,
 * set only when true, so their indexes hold just those records (IndexedDB can't index booleans).
 * Read as they are until `sealAll` has sealed them (an old tab may still write one).
 */
type PlainRecord = LocalRecord & { d?: 1; p?: 1 };

/**
 * A stored record: sealed with the device's local key since version 11 (core's SealedRow: only
 * IDs, sync columns, the completion day and a keyed hash of the parent in the clear), or plain
 * from before.
 */
type StoredRecord = SealedRow | PlainRecord;

/** A plain record without its index flags (they're the stored form's) */
const unflagged = (r: PlainRecord): LocalRecord => {
  const { d: _d, p: _p, ...rest } = r;
  return rest;
};

/** The indexes of plain records from before (version 9): the cold ones, their parents */
const COMPLETED = 'payload.fields.completedAt';
const PARENT = 'payload.fields.parent';
/** The same of sealed records (version 11): the completion day, the parent's keyed hash */
const DAY = 'c';
const PARENT_TAG = 'pa';
/** Sealed records read after the first screen (version 12): history chunks and comments */
const LATER = 'l';
/**
 * What the start reads by (version 13, 6XlCkb0G): core's SealedRow `h`, the completion day or
 * "not completed" on every row without `l`
 */
const START = 'h';
/** Done subtasks by completion day and parent (version 13): the cold ones of open tasks */
const DONE_CHILD = `[${DAY}+${PARENT_TAG}]`;
/** Comments by task (version 13): those of the tasks a start reads */
const LATER_OF = `[${LATER}+${PARENT_TAG}]`;
/**
 * Up to this many parents, coldChildren looks up each one; more (a start: every open task),
 * it reads the done subtasks by day and picks: one lookup per parent through Dexie's cursor
 * (anyOf) cost ~0.4 ms each at 4× CPU, a whole second for 2,000 open tasks (6XlCkb0G).
 */
const FEW_PARENTS = 32;
/** Records sealed (or tagged) at a time by sealAll and tagLater: one transaction each */
const SEAL_PAGE = 500;
/** Records per read when the hot ones are read (DexieStorage.hot) */
const HOT_PAGE = 5000;

/**
 * A start's read (DexieStorage.hot): the records it kept, the rows it looked at, how long it took
 * and when it began (`performance.now()`)
 */
export type HotRead = { records: number; looked: number; ms: number; began: number };
const hotReads = new Set<(read: HotRead) => void>();
/** Calls `fn` after every hot read (the slow storage report, sync-loop); returns its stop */
export function onHotRead(fn: (read: HotRead) => void): () => void {
  hotReads.add(fn);
  return () => hotReads.delete(fn);
}

/** The longest a slice of `modifyInSteps` runs before the page gets its turn again (ms) */
const MODIFY_SLICE_MS = 8;
/**
 * Rows per `bulkPut` (putNamed): Dexie's change events name the rows a put wrote only when it
 * holds fewer than 50; from 50 on they say "everything", and every reader of the records (the
 * workspace, other tabs) reads all of them again (a0A0osC8: a whole start read after every
 * pulled page, long frames on phones).
 */
const PUT_NAMED = 49;

/** Writes rows in one transaction (the caller's, if any) so that change events name each one */
function putNamed(table: EnsydoDb['records'], rows: StoredRecord[]) {
  return table.db.transaction('rw', table, () => {
    const puts: Promise<unknown>[] = [];
    for (let at = 0; at < rows.length; at += PUT_NAMED)
      puts.push(table.bulkPut(rows.slice(at, at + PUT_NAMED)));
    return Promise.all(puts);
  });
}

/** Records per write of `modifyInSteps` */
const MODIFY_PART = 100;
/** Records per database read of `trashedOrFiled` */
const CLEAN_PAGE = 500;
/** Records per database read of `getManyInSteps` */
const READ_STEP = 50;
/** Sealed rows opened at once: a few hundred kB of text to parse */
const OPEN_ROWS = 200;

/** Whether the daily clean-ups look at a record (`trashedOrFiled`) */
function trashedOrFiled(r: LocalRecord): boolean {
  const fields = (r.payload as { fields?: Record<string, unknown> } | null)?.fields;
  return !!fields && (!!fields.deletedAt || !!fields.attachments);
}

/**
 * Whether a row is still the one read before: sealed rows by their nonce (every write seals with
 * a new one), plain ones (from before sealing, P2OTtf8o) never: their record is done again.
 */
function sameRow(a: StoredRecord | undefined, b: StoredRecord | undefined): boolean {
  if (!a || !b) return a === b;
  if (!isSealedRow(a) || !isSealedRow(b) || a.n.length !== b.n.length) return false;
  return a.n.every((x, i) => x === b.n[i]);
}

/**
 * The stored row each record read was opened from, as far as it can change (jwrTKxzX): its nonce
 * (every seal makes a new one) and the columns kept in the clear beside it. A read of the same row
 * again (`getMany`'s `known`) hands back the record it gave before, unopened: a read that changed
 * nothing builds and draws nothing (the view builder's caches go by the records' identity), and
 * decrypts nothing.
 */
type RowMark = Pick<SealedRow, 'n' | 'seq' | 'rev' | 'dirty' | 'keyId' | 'spaceId'>;
const openedFrom = new WeakMap<LocalRecord, RowMark>();

/** Whether `row` is still the one `rec` was opened from */
function sameAs(rec: LocalRecord, row: StoredRecord): boolean {
  const m = openedFrom.get(rec);
  return (
    !!m &&
    isSealedRow(row) &&
    m.seq === row.seq &&
    m.rev === row.rev &&
    m.dirty === row.dirty &&
    m.keyId === row.keyId &&
    m.spaceId === row.spaceId &&
    m.n.length === row.n.length &&
    m.n.every((x, i) => x === row.n[i])
  );
}

/**
 * Databases a start found rows without `h` or `l` in (DexieStorage.hot): tagLater gives them
 * theirs (`untaggedLeft` says so)
 */
const unstarted = new Set<string>();

/** A start read taking longer than this is reported (sync-loop's slow storage) */
export const SLOW_READ_MS = 3000;
/** Longer than this, the computer slept or the page was frozen meanwhile: not a read's time */
const SANE_READ_MS = 60_000;

/**
 * What the slow storage report says about a start read, or null when it's not one to report:
 * quick enough, or the page went to the background (`hidden`, visibility.ts) or slept meanwhile
 * (a waking laptop's read took its sleep). The records it kept and the rows it looked at, not
 * what's stored: most of that stays unread at start (ZnGKmo13).
 */
export function slowRead(read: HotRead, hidden: (since: number) => boolean): string | null {
  if (read.ms <= SLOW_READ_MS || read.ms > SANE_READ_MS || hidden(read.began)) return null;
  return `reading ${read.records} local records (of ${read.looked} looked at) took ${Math.round(read.ms)} ms`;
}

/**
 * The newest `version()` below. The desktop app copies its data before the first start of a build
 * with another one (apps/desktop/src/backups.ts; its build reads this line). Raise it with a new
 * version: storage.test.ts checks.
 */
export const DB_VERSION = 13;

/** How long a database that didn't open (a full disk) waits until it may be tried again */
export const REOPEN_MS = 1000;

export class EnsydoDb extends Dexie {
  records!: EntityTable<StoredRecord, 'id'>;
  meta!: EntityTable<Meta, 'key'>;
  /** Attachments as downloaded (still encrypted), so they open offline and load once */
  files!: EntityTable<CachedFile, 'id'>;
  calendars!: EntityTable<CachedCalendar, 'id'>;
  drafts!: EntityTable<StoredDraft, 'key'>;
  previews!: EntityTable<CachedPreview, 'id'>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({ records: 'id', meta: 'key', vault: 'key' });
    // v0.1: new data formats, and the server dropped all v0.0 data. Start from scratch,
    // keeping only the device ID.
    this.version(2)
      .stores({ records: 'id', meta: 'key', vault: null })
      .upgrade(async (tx) => {
        await tx.table('records').clear();
        await tx.table('meta').where('key').notEqual('deviceId').delete();
      });
    // v0.2: new list fields (payload schema 3); the server dropped all records. Keep the keys
    // and the session binding, drop records and sync state.
    this.version(3)
      .stores({ records: 'id', meta: 'key' })
      .upgrade(async (tx) => {
        await tx.table('records').clear();
        await tx.table('meta').where('key').anyOf('cursors', 'purges', 'spaceDeletes').delete();
      });
    // Attachments cache.
    this.version(4).stores({ records: 'id', meta: 'key', files: 'id, at' });
    // Records of one space without scanning all of them.
    this.version(5).stores({ records: 'id, spaceId', meta: 'key', files: 'id, at' });
    // External calendars as fetched.
    this.version(6).stores({
      records: 'id, spaceId',
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
    });
    // Dirty and pending records by index, not by reading every record on each sync.
    this.version(7)
      .stores({
        records: 'id, spaceId, d, p',
        meta: 'key',
        files: 'id, at',
        calendars: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table('records')
          .toCollection()
          .modify((r: PlainRecord) => {
            if (r.dirty && r.payload) r.d = 1;
            if (r.pending) r.p = 1;
          });
      });
    // A new task given up before it was added.
    this.version(8).stores({
      records: 'id, spaceId, d, p',
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
    });
    // Cold records (completed more than 30 days ago) by index, so a start reads only the others
    // (core's readHot). On the records' own data, not a flag of ours: a tab or
    // service worker of an older version writes that right too, and opens this version as is
    // (Dexie opens a database at its installed version).
    this.version(9).stores({
      records: `id, spaceId, d, p, ${COMPLETED}, [spaceId+${COMPLETED}], ${PARENT}`,
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
    });
    // Previews of attachments.
    this.version(10).stores({
      records: `id, spaceId, d, p, ${COMPLETED}, [spaceId+${COMPLETED}], ${PARENT}`,
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
      previews: 'id',
    });
    // Records sealed with the device's local key (P2OTtf8o, docs/crypto-details.md "The device's
    // storage"): the indexes of sealed records. Plain ones from before stay in the old indexes
    // until DexieStorage.sealAll has sealed them, a page per transaction, after the app started
    // (the Keystore can't be asked inside an upgrade). A tab of the version before closes and
    // reloads on this upgrade (boot.svelte.ts, versionchange).
    this.version(11).stores({
      records: `id, spaceId, d, p, ${DAY}, [spaceId+${DAY}], ${PARENT_TAG}, ${COMPLETED}, [spaceId+${COMPLETED}], ${PARENT}`,
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
      previews: 'id',
    });
    // Records read after the first screen by index (ZnGKmo13): history chunks and comments carry
    // a marker (core's SealedRow `l`). Rows sealed before have none until DexieStorage.tagLater
    // gave it to them, after the app started; until then they're read at start, as before.
    this.version(12).stores({
      records: `id, spaceId, d, p, ${DAY}, [spaceId+${DAY}], ${PARENT_TAG}, ${LATER}, ${COMPLETED}, [spaceId+${COMPLETED}], ${PARENT}`,
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
      previews: 'id',
    });
    // The start reads by index (6XlCkb0G): the rows it keeps by `h` (core's startKey: `c` and
    // `l` as one value, nothing new readable), done subtasks and comments by parent. Rows written
    // since have `h`; rows from before get it from DexieStorage.tagLater after the first screen,
    // copied from what they show (no opening, no sealing). Until every row has `h` or `l`, the
    // start reads all of them, as before (DexieStorage.hot). Building the indexes is all this
    // upgrade does: rewriting every row here too doubled the first start after it (6XlCkb0G,
    // 14k rows: ~1 s for the indexes, ~1 s more for the rows, at desktop speed).
    this.version(13).stores({
      records: `id, spaceId, d, p, ${DAY}, [spaceId+${DAY}], ${PARENT_TAG}, ${LATER}, ${START}, ${DONE_CHILD}, ${LATER_OF}, ${COMPLETED}, [spaceId+${COMPLETED}], ${PARENT}`,
      meta: 'key',
      files: 'id, at',
      calendars: 'id',
      drafts: 'key',
      previews: 'id',
    });
    // What runs when a full disk closes the database ends with it.
    this.use({
      stack: 'dbcore',
      name: 'end-when-closed',
      create: (down) => ({
        ...down,
        transaction(stores, mode, options) {
          const tx = down.transaction(stores, mode, options);
          endWhenClosed(tx as IDBTransaction);
          return tx;
        },
      }),
    });
    // A logout elsewhere deletes the database: closed for good then, whoever opened it (the service
    // worker and the desktop's quick add too). Dexie's default lets the next read or write open it
    // again, so a change that waited for the logout (write-gate.ts) made a new one with only itself
    // in it. After another tab's upgrade opening it again is right.
    this.on('versionchange', (e) => {
      if (e.newVersion) return;
      this.close({ disableAutoOpen: true });
      return false;
    });
    // When the start's database is open, its upgrades included: the "app start" span's `db`
    // (telemetry-start). Once a page load: the first database opened is the start's.
    this.on('ready', () => {
      if (!performance.getEntriesByName('ensydo:db', 'mark').length) performance.mark('ensydo:db');
    });
  }

  /**
   * A full disk closes the database, and opening it again fails too. Dexie then refuses
   * everything until the page loads again: after `REOPEN_MS` the next read or write may open it
   * once more, so the app goes on by itself when there's room. (Not at once: Dexie's own retry
   * would open it over and over.)
   */
  override open() {
    const opened = super.open();
    opened.then(
      () => diskFull(false),
      () =>
        setTimeout(() => {
          // Not one closed on purpose meanwhile (a logout, another tab's upgrade).
          if (this.hasFailed() && !this.hasBeenClosed()) this.close({ disableAutoOpen: false });
        }, REOPEN_MS),
    );
    return opened;
  }
}

/**
 * What's cold for this page (core's coldCutoff): fixed when it loads, so the first read, the
 * reads after it and the counts of older tasks agree. A task that turns cold while the page is
 * open just stays.
 */
export const startCutoff = coldCutoff();

/** One database per user, so a different login never sees another user's data. */
export const dbName = (userId: string) => `ensydo-${userId}`;

/**
 * Deletes a user's database and leaves it deleted: a read or write still under way (a queue that
 * hung, native/queue.ts) fails instead of opening it again.
 */
export async function dropDb(db: EnsydoDb) {
  db.close({ disableAutoOpen: true });
  await db.delete();
}

/**
 * Everything this device keeps of a user's data: their database (`name`, dbName), search by
 * meaning's index of it (lib/meaning/db.ts), and Ask's key and what it sent (lib/ai/store.ts).
 */
export async function deleteUserDbs(name: string) {
  await EnsydoDb.delete(name);
  await EnsydoDb.delete(`${name}-meaning`);
  await EnsydoDb.delete(`${name}-ai`);
}

export class DexieStorage implements StorageAdapter {
  private readonly keys: Keyring;

  constructor(
    readonly db: EnsydoDb,
    keys?: Keyring,
  ) {
    this.keys = keys ?? keyring(db);
  }

  /**
   * The local key and libsodium. Without awaiting once loaded: reads in a liveQuery must await
   * only Dexie's own promises, or the query loses track of what it read.
   */
  private sealer(): Sealer | Promise<Sealer> {
    return this.keys.now() ?? this.keys.get();
  }

  /** A stored record as the engine sees it; sealed ones opened (throws when they don't open). */
  private read({ c, k }: Sealer, row: StoredRecord): LocalRecord {
    if (!isSealedRow(row)) return withStart(unflagged(row));
    return this.opened(row, c.openRecord(k, row));
  }
  private opened(row: SealedRow, content: LocalRecord): LocalRecord {
    // The notes of its last synced version, mostly the same: one string for both, not a large
    // account's text twice in memory.
    const fields = (p: LocalRecord['payload']) =>
      (p as { fields?: { body?: unknown } } | null | undefined)?.fields;
    const [now, base] = [fields(content.payload), fields(content.synced)];
    if (now && base && now !== base && now.body && now.body === base.body) base.body = now.body;
    const rec = withStart(content);
    const { n, seq, rev, dirty, keyId, spaceId } = row;
    openedFrom.set(rec, { n, seq, rev, dirty, keyId, spaceId });
    return rec;
  }
  /** `read` of many, opened OPEN_ROWS at once: each on its own takes 2.5 times as long. */
  private readRows({ c, k }: Sealer, rows: StoredRecord[]): LocalRecord[] {
    const out: LocalRecord[] = [];
    for (let at = 0; at < rows.length; at += OPEN_ROWS) {
      const some = rows.slice(at, at + OPEN_ROWS);
      const sealed = some.filter((r) => isSealedRow(r));
      const opened = sealed.length ? c.openRows(k, sealed) : [];
      let next = 0;
      for (const row of some)
        out.push(
          row === sealed[next]
            ? this.opened(sealed[next]!, opened[next++]!)
            : withStart(unflagged(row as PlainRecord)),
        );
    }
    return out;
  }
  private readAll(s: Sealer, rows: StoredRecord[]): LocalRecord[] {
    return this.opening(() => this.readRows(s, rows));
  }
  /**
   * `readAll` in steps of READ_STEP, with `pause` between them once a slice took MODIFY_SLICE_MS:
   * opening thousands at once (all older tasks: ~20k records, 0.8 s on a desktop) is a long frame.
   */
  private async readAllInSteps(
    s: Sealer,
    rows: StoredRecord[],
    pause?: () => Promise<void>,
  ): Promise<LocalRecord[]> {
    if (!pause || rows.length <= READ_STEP) return this.readAll(s, rows);
    const out: LocalRecord[] = [];
    let until = performance.now() + MODIFY_SLICE_MS;
    for (let at = 0; at < rows.length; at += READ_STEP) {
      if (at && performance.now() >= until) {
        await pause();
        until = performance.now() + MODIFY_SLICE_MS;
      }
      for (const r of this.readAll(s, rows.slice(at, at + READ_STEP))) out.push(r);
    }
    return out;
  }
  private readSome(
    s: Sealer,
    rows: (StoredRecord | undefined)[],
    known?: (id: string) => LocalRecord | undefined,
  ): (LocalRecord | undefined)[] {
    return this.opening(() => {
      const out = rows.map((r) => {
        const was = r && known?.(r.id);
        return was && sameAs(was, r) ? was : undefined;
      });
      const left = rows.flatMap((r, i) => (r && !out[i] ? [i] : []));
      this.readRows(
        s,
        left.map((i) => rows[i]!),
      ).forEach((r, at) => (out[left[at]!] = r));
      return out;
    });
  }
  /**
   * ms spent opening (decrypting) records in reads so far, for the "data read" span
   * (workspace/read-span). Timed per batch: one record takes less than the clock's resolution.
   */
  openMs = 0;
  private opening<T>(fn: () => T): T {
    const began = performance.now();
    try {
      return fn();
    } finally {
      this.openMs += performance.now() - began;
    }
  }

  // Each read with `withStart`: a tab from an older version may have written here meanwhile.
  async get(id: string) {
    const s = await this.sealer();
    const row = await this.db.records.get(id);
    return row && this.read(s, row);
  }
  /**
   * `known`: the records the caller has (as read here before): one whose stored row is the same
   * still comes back as that very object, not opened again (`openedFrom`). Only for records
   * nobody changes in place.
   */
  async getMany(ids: string[], known?: (id: string) => LocalRecord | undefined) {
    const s = this.keys.now() ?? (await this.keys.get());
    return this.readSome(s, await this.db.records.bulkGet(ids), known);
  }
  /**
   * `getMany` for many records (what a pulled page changed), in pages of READ_STEP with `pause`
   * between them once a slice took MODIFY_SLICE_MS: opening thousands at once is a long frame.
   */
  async getManyInSteps(
    ids: string[],
    pause: () => Promise<void>,
    known?: (id: string) => LocalRecord | undefined,
  ) {
    const out: (LocalRecord | undefined)[] = [];
    let until = performance.now() + MODIFY_SLICE_MS;
    for (let at = 0; at < ids.length; at += READ_STEP) {
      if (at && performance.now() >= until) {
        await pause();
        until = performance.now() + MODIFY_SLICE_MS;
      }
      out.push(...(await this.getMany(ids.slice(at, at + READ_STEP), known)));
    }
    return out;
  }
  /** `pause`: opened in steps, the page's turn between them (readAllInSteps) */
  async all(pause?: () => Promise<void>) {
    const s = this.keys.now() ?? (await this.keys.get());
    return this.readAllInSteps(s, await this.db.records.toArray(), pause);
  }
  async hot(cutoff: string, defer = false) {
    const began = performance.now();
    // The rows are read while the key loads (libsodium, and the Keystore in the Android app: at
    // a start, as long as the read itself), and opened once both are there.
    const key = Promise.resolve(this.keys.now() ?? this.keys.get());
    key.catch(() => {}); // awaited below, after the read
    const records = this.db.records;
    const day = completionDay(cutoff);
    // By index (version 13): every row has `h` or `l`. The kept ones from the cutoff's day on by
    // `h` (cold ones aren't looked at), and either every later one (history, comments) or, with
    // defer, the comments alone, to keep the hot tasks'. The counts tell whether every row really
    // has one: plain rows from before sealing and rows an older version of the app wrote since
    // don't (they'd be missed), so then all rows are looked at, as before, and tagLater gives
    // them theirs.
    // The counts go through the whole account (~0.2 s at 20,000 tasks, more than the read), so
    // the rows are opened meanwhile, and given up when the counts don't add up.
    let gotRows: (rows: StoredRecord[][]) => void;
    const rows = new Promise<StoredRecord[][]>((ok) => (gotRows = ok));
    const tagged = this.db.transaction('r', records, async () => {
      const [, all, starts, laters] = await Promise.all([
        Promise.all([
          records.where(START).aboveOrEqual(day).toArray(),
          defer
            ? records.where(LATER_OF).between([1, Dexie.minKey], [1, Dexie.maxKey]).toArray()
            : records.where(LATER).equals(1).toArray(),
        ]).then((read) => gotRows(read)),
        records.count(),
        records.orderBy(START).count(),
        records.orderBy(LATER).count(),
      ]);
      return starts + laters === all;
    });
    tagged.catch(() => {}); // awaited below, after the rows
    const [kept, later] = await Promise.race([rows, tagged.then(() => rows)]);
    const s = await key;
    const keep = this.keeper(s, cutoff, defer);
    keep.add(kept!);
    keep.add(later!);
    let looked = kept!.length + later!.length;
    let hot = keep.done();
    if (!(await tagged)) {
      unstarted.add(this.db.name);
      looked = 0;
      const keep = this.keeper(s, cutoff, defer);
      hot = await this.db.transaction('r', records, async () => {
        let after: string | null = null;
        for (;;) {
          const page: StoredRecord[] = await (after === null
            ? records.limit(HOT_PAGE).toArray()
            : records.where(':id').above(after).limit(HOT_PAGE).toArray());
          looked += page.length;
          // What stays in memory is only what's kept.
          keep.add(page);
          if (page.length < HOT_PAGE) break;
          after = page[page.length - 1]!.id;
        }
        return keep.done();
      });
    }
    const read = { records: hot.length, looked, ms: performance.now() - began, began };
    for (const fn of hotReads) fn(read);
    return hot;
  }
  /**
   * Of the rows a start looks at (`add`), the records it keeps (`done`): not cold (a sealed row
   * completed before the cutoff's day isn't opened; one of that day is, to tell), and with defer
   * no history and only the hot tasks' comments, which a sealed row tells by its marker and its
   * task's tag without being opened.
   */
  private keeper(s: Sealer, cutoff: string, defer: boolean) {
    const day = completionDay(cutoff);
    const hot: LocalRecord[] = [];
    const comments: SealedRow[] = [];
    return {
      add: (rows: StoredRecord[]) =>
        this.opening(() => {
          const open = rows.filter((row) => {
            if (!isSealedRow(row)) return true;
            if (row.c !== undefined && row.c < day) return false;
            if (!defer || !row.l) return true;
            if (row.pa !== undefined) comments.push(row);
            return false;
          });
          for (const r of this.readRows(s, open)) if (!isCold(r, cutoff)) hot.push(r);
        }),
      done: () => {
        if (comments.length)
          this.opening(() => {
            const tags = new Set<string>();
            for (const r of hot) if (r.payload?.type === 'item') tags.add(s.c.parentTag(s.k, r.id));
            const kept = comments.filter((row) => tags.has(row.pa!));
            for (const r of this.readRows(s, kept)) hot.push(r);
          });
        return hot;
      },
    };
  }
  /**
   * What `hot(…, true)` may have left out: the records read after the first screen (core's
   * isLater) that carry their marker, of one space or all. The comments of hot tasks too.
   */
  async later(spaceId?: string, pause?: () => Promise<void>) {
    const s = await this.sealer();
    const rows = await this.db.records.where(LATER).equals(1).toArray();
    return this.readAllInSteps(
      s,
      spaceId === undefined ? rows : rows.filter((r) => r.spaceId === spaceId),
      pause,
    );
  }
  /** The IDs of those (`later`), to read them a few at a time (getMany) */
  async laterIds(): Promise<string[]> {
    return (await this.db.records.where(LATER).equals(1).primaryKeys()) as string[];
  }
  /** The comments on these tasks that `hot(…, true)` may have left out */
  async laterOf(tasks: string[]) {
    if (!tasks.length) return [];
    const s = await this.sealer();
    const of = new Set(tasks);
    const rows = await this.db.records
      .where(PARENT_TAG)
      .anyOf(tasks.map((t) => s.c.parentTag(s.k, t)))
      .toArray();
    return this.readAll(
      s,
      rows.filter((r) => isSealedRow(r) && r.l),
    ).filter((r) => of.has(commentTaskOf(r) ?? ''));
  }
  /** Rows that may be cold: sealed ones completed on the cutoff's day or before, and plain ones */
  private async maybeCold(cutoff: string, spaceId?: string): Promise<StoredRecord[]> {
    const day = completionDay(cutoff);
    const records = this.db.records;
    const [sealed, plain] = await Promise.all(
      spaceId === undefined
        ? [
            records.where(DAY).belowOrEqual(day).toArray(),
            records.where(COMPLETED).below(cutoff).toArray(),
          ]
        : [
            records
              .where(`[spaceId+${DAY}]`)
              .between([spaceId, ''], [spaceId, day], true, true)
              .toArray(),
            records
              .where(`[spaceId+${COMPLETED}]`)
              .between([spaceId, ''], [spaceId, cutoff])
              .toArray(),
          ],
    );
    return [...sealed, ...plain];
  }
  /** `pause`: opened in steps, the page's turn between them (readAllInSteps) */
  async cold(cutoff: string, spaceId?: string, pause?: () => Promise<void>) {
    const s = await this.sealer();
    // The indexes hold any string; what counts is isCold (an item's).
    const rows = await this.maybeCold(cutoff, spaceId);
    return (await this.readAllInSteps(s, rows, pause)).filter((r) => isCold(r, cutoff));
  }
  async coldCount(cutoff: string, spaceId?: string) {
    const day = completionDay(cutoff);
    const records = this.db.records;
    // Sealed ones before the cutoff's day by the index alone; that day's are opened to tell.
    const [before, plain, edge] = await Promise.all(
      spaceId === undefined
        ? [
            records.where(DAY).below(day).count(),
            records.where(COMPLETED).below(cutoff).count(),
            records.where(DAY).equals(day).toArray(),
          ]
        : [
            records.where(`[spaceId+${DAY}]`).between([spaceId, ''], [spaceId, day]).count(),
            records
              .where(`[spaceId+${COMPLETED}]`)
              .between([spaceId, ''], [spaceId, cutoff])
              .count(),
            records.where(`[spaceId+${DAY}]`).equals([spaceId, day]).toArray(),
          ],
    );
    if (!edge.length) return before + plain;
    const s = await this.sealer();
    return before + plain + this.readAll(s, edge).filter((r) => isCold(r, cutoff)).length;
  }
  async coldChildren(cutoff: string, parents: string[]) {
    const s = await this.sealer();
    const of = new Set(parents);
    const tags = parents.map((p) => s.c.parentTag(s.k, p));
    const records = this.db.records;
    const day = completionDay(cutoff);
    const [sealed, plain] = await Promise.all([
      // Many (a start's open tasks): every subtask done by the cutoff's day, by one key range,
      // the parents' picked by tag. A few: each parent's own.
      parents.length > FEW_PARENTS
        ? records
            .where(DONE_CHILD)
            .between([Dexie.minKey, Dexie.minKey], [day, Dexie.maxKey])
            .toArray()
            .then((rows) => {
              const wanted = new Set(tags);
              return rows.filter((r) => isSealedRow(r) && wanted.has(r.pa!));
            })
        : records.where(PARENT_TAG).anyOf(tags).toArray(),
      records.where(PARENT).anyOf(parents).toArray(),
    ]);
    return this.readAll(s, [...sealed, ...plain]).filter(
      (r) => isCold(r, cutoff) && of.has(parentOf(r) ?? ''),
    );
  }
  async childrenOf(parents: string[]) {
    if (!parents.length) return [];
    const s = await this.sealer();
    const of = new Set(parents);
    const mine = (r: LocalRecord) => of.has(parentOf(r) ?? commentTaskOf(r) ?? '');
    // Plain rows from before sealing have no tag, and their comments no index: until sealAll is
    // done (once per device), read them all.
    if (await this.plainLeft()) return (await this.all()).filter(mine);
    const rows = await this.db.records
      .where(PARENT_TAG)
      .anyOf(parents.map((p) => s.c.parentTag(s.k, p)))
      .toArray();
    // (The tag is a hash: what counts is the record's own parent.)
    return this.readAll(s, rows).filter(mine);
  }
  async bySpace(spaceId: string, pause?: () => Promise<void>) {
    const s = await this.sealer();
    const rows = await this.db.records.where('spaceId').equals(spaceId).toArray();
    return this.readAllInSteps(s, rows, pause);
  }
  /** What a list's whole history is read with ("You often buy"): nobody waits for it */
  bySpaceInSteps(spaceId: string) {
    return this.bySpace(spaceId, pauseForPage);
  }
  async listRecords() {
    // Every space's ID from the index alone, then those records: a list's ID is its space's.
    const ids = (await this.db.records.orderBy('spaceId').uniqueKeys()) as string[];
    return (await this.getMany(ids)).filter(
      (r): r is LocalRecord => r?.id === r?.spaceId && r?.payload?.type === 'list',
    );
  }
  async hotOf(spaceId: string, cutoff: string) {
    const s = await this.sealer();
    const day = completionDay(cutoff);
    const rows = await this.db.records.where('spaceId').equals(spaceId).toArray();
    // Sealed rows tell the cold ones (`c`, their completion day) and comments and history (`l`)
    // without opening; plain ones and rows an older app wrote are opened and picked after.
    return this.readAll(
      s,
      rows.filter((r) => !isSealedRow(r) || (!r.l && !(r.c && r.c < day))),
    ).filter((r) => isHotRecord(r, cutoff));
  }
  /**
   * The records with a `deletedAt` or attachments: what core's daily clean-ups look at (the
   * trash, files no task has). Every record is opened to tell, in pages and in steps with the
   * page's turn between them: `all` for them was two frames of over 3 s at 19,000 tasks on a
   * slow computer, a day's first ones (zQK6zDIE).
   */
  async trashedOrFiled(pause: () => Promise<void> = pauseForPage) {
    const s = await this.sealer();
    const records = this.db.records;
    const found: LocalRecord[] = [];
    let after: string | null = null;
    for (;;) {
      const page: StoredRecord[] = await (after === null
        ? records.limit(CLEAN_PAGE).toArray()
        : records.where(':id').above(after).limit(CLEAN_PAGE).toArray());
      for (const r of await this.readAllInSteps(s, page, pause))
        if (trashedOrFiled(r)) found.push(r);
      if (page.length < CLEAN_PAGE) return found;
      after = page[page.length - 1]!.id;
      await pause();
    }
  }
  async dirty() {
    const s = await this.sealer();
    return this.readAll(s, await this.db.records.where('d').equals(1).toArray());
  }
  async pending() {
    const s = await this.sealer();
    return this.readAll(s, await this.db.records.where('p').equals(1).toArray());
  }
  /** A transaction on `table`, never while a logout closes the database (write-gate.ts) */
  private write<T>(table: Table, run: () => Promise<T>): Promise<T> {
    return writing(this.db, () => this.db.transaction('rw', table, run));
  }
  async modify(
    ids: string[],
    fn: (cur: LocalRecord | undefined, id: string) => LocalRecord | undefined,
  ) {
    const s = await this.sealer();
    // Sealing is synchronous, so the read, `fn` and the write stay one transaction.
    await this.write(this.db.records, async () => {
      const current = this.readSome(s, await this.db.records.bulkGet(ids));
      const next: SealedRow[] = [];
      ids.forEach((id, i) => {
        const r = fn(current[i], id);
        if (r) next.push(s.c.sealRecord(s.k, r));
      });
      await putNamed(this.db.records, next);
    });
  }
  /**
   * `modify` for many records (a pulled page holds up to 2,000), without long frames: in parts
   * of MODIFY_PART, each opened, passed to `fn` and sealed in slices of MODIFY_SLICE_MS outside
   * its write, with `pause` between them (the page's turn: input, a frame), then written in a
   * transaction of its own (IndexedDB's own copying of 2,000 rows alone was a ~150 ms frame).
   * Each write looks at its rows again first: one written meanwhile (an edit here while the
   * slices ran) is done again from it there, as `modify` would have. So `fn` may be called
   * twice for a record; the last call counts. Atomic per part, not for all of them.
   */
  async modifyInSteps(ids: string[], fn: ModifyFn, pause: () => Promise<void>) {
    const s = await this.sealer();
    const step = (row: StoredRecord | undefined, id: string) => {
      const r = fn(row && this.read(s, row), id, true);
      if (!r) return null;
      return 'seal' in r ? r.seal(s.k) : s.c.sealRecord(s.k, r);
    };
    for (let at = 0; at < ids.length; at += MODIFY_PART) {
      if (at) await pause();
      const part = ids.slice(at, at + MODIFY_PART);
      const before = await this.db.records.bulkGet(part);
      /** The sealed next version, or null: left as is */
      const next: (SealedRow | null)[] = [];
      while (next.length < part.length) {
        const until = performance.now() + MODIFY_SLICE_MS;
        do next.push(step(before[next.length], part[next.length]!));
        while (next.length < part.length && performance.now() < until);
        if (next.length < part.length) await pause();
      }
      await this.write(this.db.records, async () => {
        const now = await this.db.records.bulkGet(part);
        const put: SealedRow[] = [];
        part.forEach((id, i) => {
          const sealed = sameRow(before[i], now[i]) ? next[i] : step(now[i], id);
          if (sealed) put.push(sealed);
        });
        await putNamed(this.db.records, put);
      });
    }
  }
  remove(ids: string[]) {
    return writing(this.db, () => this.db.records.bulkDelete(ids));
  }
  removeUnchanged(revs: Map<string, number>) {
    return this.write(this.db.records, async () => {
      const ids = [...revs.keys()];
      const current = await this.db.records.bulkGet(ids);
      const changed = ids.filter((id, i) => current[i] && current[i].rev !== revs.get(id));
      await this.db.records.bulkDelete(ids.filter((id) => !changed.includes(id)));
      return changed;
    });
  }
  /** A stored meta value as written: sealed ones opened, plain ones (from before) as they are */
  private readMeta({ c, k }: Sealer, key: string, value: string | undefined) {
    if (value === undefined || PLAIN_META.has(key) || !c.isSealedString(value)) return value;
    return c.openString(k, 'meta', key, value);
  }
  private writeMeta({ c, k }: Sealer, key: string, value: string): Meta {
    return { key, value: PLAIN_META.has(key) ? value : c.sealString(k, 'meta', key, value) };
  }
  async getMeta(key: string) {
    const value = (await this.db.meta.get(key))?.value;
    if (value === undefined || PLAIN_META.has(key)) return value;
    return this.readMeta(await this.sealer(), key, value);
  }
  async setMeta(key: string, value: string) {
    const row = PLAIN_META.has(key)
      ? { key, value }
      : this.writeMeta(await this.sealer(), key, value);
    await writing(this.db, () => this.db.meta.put(row));
  }
  async updateMeta(key: string, fn: (current: string | undefined) => string | undefined) {
    const s = await this.sealer();
    // IndexedDB runs overlapping rw transactions one at a time, across tabs too.
    await this.write(this.db.meta, async () => {
      const next = fn(this.readMeta(s, key, (await this.db.meta.get(key))?.value));
      if (next !== undefined) await this.db.meta.put(this.writeMeta(s, key, next));
    });
  }
  async clear() {
    await this.db.transaction('rw', this.db.records, this.db.meta, async () => {
      await this.db.records.clear();
      await this.db.meta.clear();
    });
    // Its local key went with the meta: the next write makes a new one.
    this.keys.forget();
  }

  /** Whether records or meta values from before version 11 may still be plain here */
  async plainLeft(): Promise<boolean> {
    return (await this.db.meta.get(AT_REST))?.value !== '1';
  }

  /**
   * Seals every record and meta value still plain (from before version 11, or an old tab's
   * write), a page per transaction: each page's plain rows are replaced by their sealed form in
   * the same transaction that read them, so nothing is ever only half written or dropped, and an
   * edit meanwhile waits for the page. Safe to run again (and in two tabs at once). Then marks the
   * database done (AT_REST).
   */
  async sealAll(): Promise<number> {
    const s = await this.sealer();
    const records = this.db.records;
    let sealed = 0;
    let after: string | null = null;
    for (;;) {
      const from: string | null = after;
      const page: StoredRecord[] = await this.db.transaction('rw', records, async () => {
        const rows: StoredRecord[] = await (from === null
          ? records.limit(SEAL_PAGE).toArray()
          : records.where(':id').above(from).limit(SEAL_PAGE).toArray());
        const plain = rows.filter((r): r is PlainRecord => !isSealedRow(r));
        if (plain.length)
          await putNamed(
            records,
            plain.map((r) => s.c.sealRecord(s.k, unflagged(r))),
          );
        sealed += plain.length;
        return rows;
      });
      if (page.length < SEAL_PAGE) break;
      after = page[page.length - 1]!.id;
    }
    // Previews, drafts and calendars (sealed-store.ts)
    for (const store of Object.values(sealedStores(this.db))) sealed += await store.sealAll();
    await this.db.transaction('rw', this.db.meta, async () => {
      const plain = (await this.db.meta.toArray()).filter(
        (m) => !PLAIN_META.has(m.key) && !s.c.isSealedString(m.value),
      );
      await this.db.meta.bulkPut(plain.map((m) => this.writeMeta(s, m.key, m.value)));
      await this.db.meta.put({ key: AT_REST, value: '1' });
    });
    return sealed;
  }

  /**
   * Whether sealed records from before version 12 may still lack their `l` marker, or a start
   * found rows with neither `l` nor `h` (written by an older version of the app since)
   */
  async untaggedLeft(): Promise<boolean> {
    return unstarted.has(this.db.name) || (await this.db.meta.get(LATER_TAGGED))?.value !== '1';
  }

  /**
   * Gives the sealed records read after the first screen (core's isLater: history chunks,
   * comments) that were sealed before version 12 their marker (and a comment its task's `pa`),
   * a page per transaction like sealAll: each page's rows are opened and sealed again, as they
   * are, in the transaction that read them, so nothing is ever lost or half written and an edit
   * meanwhile waits for the page. Completed items are skipped unopened (they're items). Safe to
   * run again, and to stop anywhere: what's untagged is still read at start. Then marks the
   * database done (LATER_TAGGED). `pause` runs between pages (the app waits for an idle moment).
   * Plain rows are sealAll's (sealing gives them the marker): run that first. Rows without `h`
   * (from before version 13, or an older version of the app wrote them since: the start then
   * looks at every row, DexieStorage.hot) get it here too, from their own `c` and `l`, unopened
   * once the later ones are known to carry their marker.
   */
  async tagLater(pause: () => Promise<void> = async () => {}): Promise<number> {
    const s = await this.sealer();
    const records = this.db.records;
    /** Every later row has its marker already: the others only need their `h` */
    const tagged = (await this.db.meta.get(LATER_TAGGED))?.value === '1';
    let changed = 0;
    let after: string | null = null;
    for (;;) {
      const from: string | null = after;
      const page: StoredRecord[] = await this.db.transaction('rw', records, async () => {
        const rows: StoredRecord[] = await (from === null
          ? records.limit(SEAL_PAGE).toArray()
          : records.where(':id').above(from).limit(SEAL_PAGE).toArray());
        const next: SealedRow[] = [];
        for (const row of rows) {
          if (!isSealedRow(row) || row.l) continue;
          // A completed item, or any row once every later one has its marker, isn't one:
          // without `h` (from before version 13, or an older version wrote it), it gets it as is.
          if (row.c !== undefined || tagged) {
            if (row.h === undefined) next.push({ ...row, h: startKey(row) });
            continue;
          }
          // As stored (no withStart): only the row's index columns change.
          const r = s.c.openRecord(s.k, row);
          if (isLater(r)) next.push(s.c.sealRecord(s.k, r));
          else if (row.h === undefined) next.push({ ...row, h: startKey(row) });
        }
        if (next.length) await putNamed(records, next);
        changed += next.length;
        return rows;
      });
      if (page.length < SEAL_PAGE) break;
      after = page[page.length - 1]!.id;
      await pause();
    }
    await this.db.meta.put({ key: LATER_TAGGED, value: '1' });
    unstarted.delete(this.db.name);
    return changed;
  }
}

/** A node of Dexie's RangeSet (an interval tree), as its change events carry it */
type KeyRange = { from?: unknown; to?: unknown; l?: KeyRange | null; r?: KeyRange | null };

/** Whether Dexie's change event has the stored spaces of this database in it (`storedSpaces`) */
export function spacesIn(parts: Record<string, unknown>, db: string): boolean {
  const part = parts[`idb://${db}/meta/`];
  if (!part) return false;
  const keys = keysOf(part);
  return !keys || keys.includes('spaces');
}

/**
 * The record IDs a change event names, or null when it names a range of them (a clear, a delete
 * by range): then everything has to be read. Walks the tree itself, since events from other
 * tabs arrive as plain objects.
 */
export function keysOf(set: unknown): string[] | null {
  const keys: string[] = [];
  const stack = [set as KeyRange];
  while (stack.length) {
    const node = stack.pop();
    if (!node || !('from' in node)) continue;
    if (typeof node.from !== 'string' || node.from !== node.to) return null;
    keys.push(node.from);
    if (node.l) stack.push(node.l);
    if (node.r) stack.push(node.r);
  }
  return keys;
}
