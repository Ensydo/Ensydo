import type { ServerRecord } from '../protocol';
import { canonicalJson } from '../canonical';
import { normalize } from '../merge';
import type { Payload, Stamped } from '../schema';
import { currentTime } from '../host';

/** A record as a client keeps it locally. */
export interface LocalRecord {
  /** Record IDs are unique across spaces, so local storage is keyed by ID alone. */
  id: string;
  spaceId: string;
  keyId: string;
  /** Decrypted, merged payload; null until the record could be decrypted. */
  payload: Payload | null;
  /** seq of the last server version merged in; 0 if never synced. Sent as base_seq. */
  seq: number;
  /** Has local changes that aren't on the server yet. */
  dirty: boolean;
  /** Bumped on every local change, so a push can tell whether the record changed meanwhile. */
  rev: number;
  /** The last synced version, as far as three-way merges of text need it (mergeBase in merge.ts). */
  synced: Payload | null;
  /**
   * A server version that couldn't be merged yet: its list key isn't known yet, or it was
   * written by a newer client. Retried on every sync.
   */
  pending: ServerRecord | null;
}

/**
 * A record as read from local storage, with an item's two names of the start date made one
 * (`normalize`, docs/decisions.md). Stored records are like that already, unless a
 * client from before wrote to the same storage since (an old tab open next to a new one, an old
 * CLI binary): its change of `due` reads right too. Otherwise it costs a look at two small values.
 */
export function withStart<R extends LocalRecord | undefined>(r: R): R {
  const p = r?.payload;
  if (p?.type === 'template') return { ...r!, payload: normalize(p) };
  if (p?.type !== 'item') return r;
  const f = p.fields as Record<string, unknown>;
  const ts = (p as Stamped).ts ?? {};
  if (canonicalJson(f.start) === canonicalJson(f.due) && ts.start === ts.due) return r;
  return { ...r!, payload: normalize(p) };
}

/**
 * Tasks completed longer ago than this are "cold": the apps don't read them at start, only when
 * something shows them (a list's older completed tasks, Completed, a search, a link). See
 * docs/decisions/the-start-reads-only-what-the-first-screen-needs.md.
 */
export const COLD_DAYS = 7;

/** Items completed before this time (ISO) are cold */
export const coldCutoff = (now = currentTime()) =>
  new Date(now - COLD_DAYS * 24 * 60 * 60 * 1000).toISOString();

/**
 * The completion time a record is cold by: an item's `completedAt`, compared as a string with
 * `coldCutoff`, as the storage indexes do. What makes a record cold is its own data, which every
 * client writes (an old one too), so no flag can go stale.
 */
export function completedAtOf(r: LocalRecord | undefined): string | null {
  const p = r?.payload;
  if (p?.type !== 'item') return null;
  const at = (p.fields as { completedAt?: unknown }).completedAt;
  return typeof at === 'string' ? at : null;
}

export const isCold = (r: LocalRecord | undefined, cutoff: string) => {
  const at = completedAtOf(r);
  return at !== null && at < cutoff;
};

/**
 * Records the apps read after the first screen (ZnGKmo13): history chunks, and comments (of
 * tasks that aren't hot: a hot task's are read at start with it). Never cold: once read, they
 * stay.
 */
export const isLater = (r: LocalRecord | undefined) =>
  r?.payload?.type === 'log' || r?.payload?.type === 'comment';

/** What `StorageAdapter.hotOf` returns of a space: neither cold nor read later */
export const isHotRecord = (r: LocalRecord, cutoff: string) => !isLater(r) && !isCold(r, cutoff);

/** The task a comment is on (its `item`), if it's a comment */
export function commentTaskOf(r: LocalRecord | undefined): string | null {
  const p = r?.payload;
  return p?.type === 'comment' ? p.fields.item : null;
}

/** The parent task an item names, if any */
export function parentOf(r: LocalRecord | undefined): string | null {
  const p = r?.payload;
  if (p?.type !== 'item') return null;
  const parent = (p.fields as { parent?: unknown }).parent;
  return typeof parent === 'string' ? parent : null;
}

/**
 * The records the apps start with: all but the cold ones, with the cold ones that show next to
 * hot ones anyway: done subtasks of an open task (shown under it) and the parents of hot
 * subtasks (an open subtask of a long-done task shows under it, not on its own).
 */
export async function readHot(
  storage: StorageAdapter,
  cutoff: string,
  /** Leave out what can be read after the first screen (`StorageAdapter.hot`) */
  defer = false,
): Promise<LocalRecord[]> {
  const records = await storage.hot(cutoff, defer);
  const ids = new Set(records.map((r) => r.id));
  let added = records;
  while (added.length) {
    const open = added.filter((r) => r.payload?.type === 'item' && !completedAtOf(r));
    const parents = [...new Set(added.map(parentOf))].filter(
      (id): id is string => !!id && !ids.has(id),
    );
    const found = [
      ...(open.length
        ? await storage.coldChildren(
            cutoff,
            open.map((r) => r.id),
          )
        : []),
      ...(parents.length ? await storage.getMany(parents) : []).filter(
        (r): r is LocalRecord => !!r,
      ),
    ];
    added = [];
    for (const r of found)
      if (!ids.has(r.id)) {
        ids.add(r.id);
        added.push(r);
      }
    records.push(...added);
  }
  return records;
}

export type Modify = (current: LocalRecord | undefined) => LocalRecord | undefined;

/**
 * Local storage of the sync engine: Dexie on the web, SQLite in the CLI, memory in tests.
 * `modify` must be atomic and call `fn` synchronously per record, so no edit slips in between.
 */
export interface StorageAdapter {
  get(id: string): Promise<LocalRecord | undefined>;
  /** Several records by ID, in that order (undefined where missing) */
  getMany(ids: string[]): Promise<(LocalRecord | undefined)[]>;
  all(): Promise<LocalRecord[]>;
  /**
   * All records but the cold ones (`isCold`), by index: what an app starts with (see readHot).
   * With `defer`, it may also leave out records read after the first screen (`isLater`: history
   * chunks, comments of tasks it doesn't return) that it can tell without opening them; the web's
   * storage does (DexieStorage.later), the others return them.
   */
  hot(cutoff: string, defer?: boolean): Promise<LocalRecord[]>;
  /** The cold records (`isCold`), of one space or all */
  cold(cutoff: string, spaceId?: string): Promise<LocalRecord[]>;
  /** How many records of a space (or all) are cold (an index count) */
  coldCount(cutoff: string, spaceId?: string): Promise<number>;
  /** Cold records that name one of these tasks as their parent */
  coldChildren(cutoff: string, parents: string[]): Promise<LocalRecord[]>;
  /**
   * The records that name one of these as theirs, by index: subtasks (`parentOf`) and comments
   * (`commentTaskOf`), of any space, deleted ones too. What a walk down a task's tree reads
   * instead of its whole space (gtxA0Pmu).
   */
  childrenOf(parents: string[]): Promise<LocalRecord[]>;
  /** The records of one space (indexed). */
  bySpace(spaceId: string): Promise<LocalRecord[]>;
  /**
   * The lists' own records (a list's ID is its space's): what quick add needs for "~list" and
   * the Inbox, without opening any task (boJce3yp).
   */
  listRecords(): Promise<LocalRecord[]>;
  /**
   * A space's records but the cold ones (`isCold`) and those read later (`isLater`: comments,
   * history): its list, sections, open and recently done tasks, as the view has them; what a new
   * task's place at the end needs (boJce3yp). Rows it can tell apart without opening them it
   * doesn't open.
   */
  hotOf(spaceId: string, cutoff: string): Promise<LocalRecord[]>;
  /** Records with dirty = true and a payload. */
  dirty(): Promise<LocalRecord[]>;
  /** Records with a pending server version. */
  pending(): Promise<LocalRecord[]>;
  /** Reads, transforms and writes records atomically. Returning undefined leaves a record as is. */
  modify(
    ids: string[],
    fn: (current: LocalRecord | undefined, id: string) => LocalRecord | undefined,
  ): Promise<void>;
  /**
   * `modify` for many records, its work in slices with `pause` between them (the app's main
   * thread stays free: a pulled page holds up to 2,000), written in parts, each atomic: a record
   * written meanwhile is done again from what's stored then, so `fn` may run twice for it.
   * Optional: without it, `modify`.
   */
  modifyInSteps?(
    ids: string[],
    fn: (current: LocalRecord | undefined, id: string) => LocalRecord | undefined,
    pause: () => Promise<void>,
  ): Promise<void>;
  /** Deletes records; missing IDs are ignored. */
  remove(ids: string[]): Promise<void>;
  /**
   * Deletes each record whose `rev` is still the one given, atomically: one changed here
   * meanwhile stays, and its ID is returned, so a caller that kept what it had can keep that too.
   * Missing ones count as deleted.
   */
  removeUnchanged(revs: Map<string, number>): Promise<string[]>;
  getMeta(key: string): Promise<string | undefined>;
  setMeta(key: string, value: string): Promise<void>;
  /**
   * Reads, transforms and writes a meta value atomically (`fn` runs synchronously in one
   * transaction), so two writers of the same queue can't lose each other's changes. Returning
   * undefined leaves the value as is.
   */
  updateMeta(key: string, fn: (current: string | undefined) => string | undefined): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryStorage implements StorageAdapter {
  private records = new Map<string, LocalRecord>();
  private meta = new Map<string, string>();

  // structuredClone, not JSON: pending records hold their ciphertext as bytes.
  private clone = <T>(x: T): T => (x === undefined ? x : structuredClone(x));

  async get(id: string) {
    return withStart(this.clone(this.records.get(id)));
  }
  async getMany(ids: string[]) {
    return Promise.all(ids.map((id) => this.get(id)));
  }
  async all() {
    return this.every();
  }
  /** What the other adapters read by index: not through `all`, so a test can count what reads all */
  private every() {
    return [...this.records.values()].map((r) => withStart(this.clone(r)));
  }
  async hot(cutoff: string) {
    return this.every().filter((r) => !isCold(r, cutoff));
  }
  async cold(cutoff: string, spaceId?: string) {
    return this.every().filter(
      (r) => isCold(r, cutoff) && (spaceId === undefined || r.spaceId === spaceId),
    );
  }
  async coldCount(cutoff: string, spaceId?: string) {
    return (await this.cold(cutoff, spaceId)).length;
  }
  async coldChildren(cutoff: string, parents: string[]) {
    const of = new Set(parents);
    return (await this.cold(cutoff)).filter((r) => of.has(parentOf(r) ?? ''));
  }
  async childrenOf(parents: string[]) {
    const of = new Set(parents);
    return [...this.records.values()]
      .filter((r) => of.has(parentOf(r) ?? commentTaskOf(r) ?? ''))
      .map((r) => withStart(this.clone(r)));
  }
  async bySpace(spaceId: string) {
    return [...this.records.values()]
      .filter((r) => r.spaceId === spaceId)
      .map((r) => withStart(this.clone(r)));
  }
  async listRecords() {
    return [...this.records.values()]
      .filter((r) => r.id === r.spaceId && r.payload?.type === 'list')
      .map((r) => withStart(this.clone(r)));
  }
  async hotOf(spaceId: string, cutoff: string) {
    return [...this.records.values()]
      .filter((r) => r.spaceId === spaceId && isHotRecord(r, cutoff))
      .map((r) => withStart(this.clone(r)));
  }
  async dirty() {
    return this.every().filter((r) => r.dirty && r.payload);
  }
  async pending() {
    return this.every().filter((r) => r.pending);
  }
  async modify(
    ids: string[],
    fn: (current: LocalRecord | undefined, id: string) => LocalRecord | undefined,
  ) {
    // All or nothing, like a database transaction: write only once every `fn` returned.
    const next = ids.map((id) => fn(withStart(this.clone(this.records.get(id))), id));
    ids.forEach((id, i) => {
      const r = next[i];
      if (r) this.records.set(id, this.clone(r));
    });
  }
  async remove(ids: string[]) {
    for (const id of ids) this.records.delete(id);
  }
  async removeUnchanged(revs: Map<string, number>) {
    const changed: string[] = [];
    for (const [id, rev] of revs) {
      const cur = this.records.get(id);
      if (cur && cur.rev !== rev) changed.push(id);
      else this.records.delete(id);
    }
    return changed;
  }
  async getMeta(key: string) {
    return this.meta.get(key);
  }
  async setMeta(key: string, value: string) {
    this.meta.set(key, value);
  }
  async updateMeta(key: string, fn: (current: string | undefined) => string | undefined) {
    const next = fn(this.meta.get(key));
    if (next !== undefined) this.meta.set(key, next);
  }
  async clear() {
    this.records.clear();
    this.meta.clear();
  }
}
