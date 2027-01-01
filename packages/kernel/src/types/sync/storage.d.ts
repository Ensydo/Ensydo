import { COLD_DAYS } from '../../data/sync/storage';
export { COLD_DAYS };
import {
  MemoryStorage,
  withStart,
  isCold,
  completedAtOf,
  parentOf,
  commentTaskOf,
  isHotRecord,
  isLater,
  coldCutoff,
  readHot,
} from '../../shell/sync/storage';
export {
  MemoryStorage,
  withStart,
  isCold,
  completedAtOf,
  parentOf,
  commentTaskOf,
  isHotRecord,
  isLater,
  coldCutoff,
  readHot,
};
import type { LocalKey, SealedRow } from '../local-crypto';
import type { ServerRecord } from '../protocol';
import type { Payload } from '../schema';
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
  /**
   * Texts and sets of the versions sent since `synced` that no answer came for, oldest first:
   * the server may have one of them. `push`: the push it went out in (PushRequest.push_id). One
   * under an ID of no push (storage.rs `NO_PUSH`) stands for a server that may have had the record
   * before this device wrote it (a backup's, or a server that started over). Left out where there
   * are none
   */
  sent?: { push: string; version: Payload }[];
}
export type Modify = (current: LocalRecord | undefined) => LocalRecord | undefined;
/** A record to store, still in the kernel: sealed there, once, not taken to JS and back first */
export interface SealableRecord {
  seal(key: LocalKey): SealedRow;
}

/**
 * What `modifyInSteps` calls for each record. A storage that seals what it writes passes
 * `sealable`: the engine then answers with a SealableRecord (other callers with a record still).
 */
export interface ModifyFn {
  (current: LocalRecord | undefined, id: string): LocalRecord | undefined;
  (
    current: LocalRecord | undefined,
    id: string,
    sealable: true,
  ): LocalRecord | SealableRecord | undefined;
}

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
  /**
   * The records with a `deletedAt` or attachments, or more: what the daily clean-ups look at
   * (`purgeExpired`, `deleteRemovedFiles`). May be read over a while, not in one moment: they
   * look again before they delete. Optional: without it, `all`.
   */
  trashedOrFiled?(): Promise<LocalRecord[]>;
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
  modifyInSteps?(ids: string[], fn: ModifyFn, pause: () => Promise<void>): Promise<void>;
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
