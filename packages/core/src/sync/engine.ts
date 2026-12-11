import { fromBase64, toBase64, utf8 } from '../encoding';
import { Hlc } from '../hlc';
import { DEVICE_ID_LENGTH, newDeviceId } from '../ids';
import { type BackupRecord } from '../backup';
import {
  deriveIdentity,
  deriveKemIdentity,
  deriveIdKey,
  deriveReminderKey,
  followRecordId,
  keyRecordId,
  generateKey,
  listIdKeyFor,
  notifyRecordId,
  habitPrefsRecordId,
  newApiKey,
  openApiKeyName,
  placementRecordId,
  ownerRecordId,
  personalAreaId,
  profileKeyRecordId,
  readRecordId,
  reminderSeenRecordId,
  settingsRecordId,
  KEY_BYTES,
  type SealedKey,
} from '../keys';
import {
  keepMovedOn,
  maxT,
  mergeBase,
  mergePayloads,
  normalize,
  oldProfileName,
  payloadsEqual,
  setFields,
} from '../merge';
import {
  IDENTITY_EPOCH,
  isOldDerivedId,
  MAX_CIPHERTEXT_BYTES,
  MAX_PAYLOAD_BYTES,
  MAX_PUSH_BYTES,
  MAX_PUSH_RECORDS,
  MAX_PUSH_SPACE_DELETES,
  type ForgetRecord,
  type Purge,
  type PurgedRecord,
  type PushRecord,
  type PushResponse,
  type ServerRecord,
  type SpaceInfo,
} from '../protocol';
import { encryptJson } from '../record-crypto';
import {
  appendEntries,
  chunkOpen,
  chunkRipe,
  HISTORY_HOLD_MS,
  itemEntries,
  listEntries,
  withVia,
} from '../history';
import { newId } from '../ids';
import {
  PAYLOAD_SCHEMA,
  isPersonalOnly,
  type LogEntry,
  type LogPayload,
  type Payload,
  type Via,
} from '../schema';
import type { LocalRecord, StorageAdapter } from './storage';
import { trashFlipped, trashMark, trashParentId } from './trash-mark';
import type { TrashContext } from './trash-sync';
import { openRecords, type OpenJob, type OpenResult } from './open';
import { changedSince, rejoinMoved, rescuedIds } from '../repo/moved';
import { canonicalId, mayNeedRekey } from '../rekey';
import { deriveOldIdKey, deriveOldReminderKey, oldPersonalAreaIds } from '../legacy-labels';
import { HttpError, type FileRef, type FileTransport, type Transport } from './transport';

/** A file to look for on the server, and the record it belongs to (filesToCheck) */
export type FileCheck = FileRef & { item: string };

export class RecordTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(
      `Too large to save (${Math.ceil(bytes / 1024)} KB, the limit is ${MAX_PAYLOAD_BYTES / 1024} KB)`,
    );
    this.name = 'RecordTooLargeError';
  }
}

/** Syncing needs the master key, which a locked engine doesn't have yet (see unlock). */
export class LockedError extends Error {
  constructor() {
    super('Locked');
    this.name = 'LockedError';
  }
}

/**
 * The local data is from a newer version of the app (a newer payload schema): this one can't read
 * it and leaves it as it is. Update the app.
 */
export class NewerDataError extends Error {
  constructor(readonly schema: number) {
    super(
      `The data on this device is from a newer version of the app (schema ${schema}): update the app to open it.`,
    );
    this.name = 'NewerDataError';
  }
}

export type SyncStatus = 'idle' | 'syncing' | 'error';

/** Where a record lives and which key encrypts it. */
export interface RecordRef {
  spaceId: string;
  id: string;
  keyId: string;
}

/**
 * A record this device had changed, and not pushed yet, when the server said it was purged (a
 * move elsewhere, Delete for good): kept here instead of dropped (repo/moved.ts brings a moved
 * task's over to where it went).
 */
export interface Rescued {
  id: string;
  spaceId: string;
  keyId: string;
  payload: Payload;
  /** Its last synced version (LocalRecord.synced) */
  synced: Payload | null;
  /** When it was kept (this device's clock, ms) */
  at: number;
  /**
   * Not changed here: kept as the task of a kept comment, so restoring the comment can make the
   * task again (repo/drafts.ts)
   */
  context?: true;
  /**
   * Only what other devices changed since a move here copied it (keepForMoved): it goes to the
   * copy, and is never a draft of its own (it isn't the whole record).
   */
  partial?: true;
  /**
   * A partial of what was changed here after a move here copied it (purge): kept apart from
   * other devices' partial of the same record, which keepForMoved replaces as newer versions come.
   */
  local?: true;
}

/**
 * A purge waiting to go out (META_PURGES): a move's names the records it copied them to
 * (`copies`, local only), and it goes once those are on the server (pushDeletions).
 */
type QueuedPurge = Purge & { copies?: string[] };

/** A record a move here copied and purged: as it was then, and its server version (seq) */
interface MoveBase {
  id: string;
  spaceId: string;
  seq: number;
  payload: Payload;
  /** Its last synced version (LocalRecord.synced): what text merges against */
  synced: Payload | null;
  /** The newest server version whose changes went to the copy already */
  seen?: Payload;
}

/** SyncEngine.pulled */
export interface PullStats {
  pages: number;
  /** Pages that brought no records */
  empty: number;
  records: number;
  applyMs: number;
  applyMaxMs: number;
}

/** A record a sync brought in, as it was here before (null: new here) and after merging */
export interface Received {
  spaceId: string;
  id: string;
  before: Payload | null;
  after: Payload;
  /** The server's sync position of this version (what seen records compare with: activity.ts) */
  seq?: number;
}

export interface SyncEngineOptions {
  storage: StorageAdapter;
  transport: Transport;
  /** Also the ID of the user's personal space. */
  userId: string;
  /** Without it the engine starts locked: local reads and writes work, syncing waits for unlock(). */
  masterKey?: Uint8Array;
  /** Wall clock for HLC timestamps; injectable for tests. */
  clock?: () => number;
  onStatus?: (status: SyncStatus, error?: unknown) => void;
  /** Opens records (open.ts), e.g. in a Web Worker; on this thread by default. */
  openRecords?: (jobs: OpenJob[]) => Promise<OpenResult[]>;
  /** Records a sync brought in (others' changes, never this device's own writes); see `onReceived` */
  onReceived?: (records: Received[]) => void;
  /**
   * After each sync: the lists whose changes the server left out because their owner's plan
   * doesn't sync (PushResponse.paused); empty once they go through again. Their records stay
   * dirty here.
   */
  onPaused?: (spaceIds: string[]) => void;
  /**
   * After each sync: the spaces whose changes the server left out because their owner's account
   * is at its storage limit (PushResponse.full; shared lists count for their owner); empty once
   * they go through again. Their records stay dirty here, like paused ones.
   */
  onFull?: (spaceIds: string[]) => void;
  /**
   * How long activity history collects on this device before it's pushed (history.ts): 0 for
   * short-lived clients (the CLI), which push it with their next sync.
   */
  historyHoldMs?: number;
  /**
   * What these edits come through, when not a person's own hand (`ensydo mcp`: 'mcp'): stamped on
   * the activity history's entries and on new comments (Via), so the app can say "via AI app".
   */
  via?: Via;
  /**
   * Awaited before merging what a sync brought, and between the steps of a big merge (never
   * inside a storage transaction): the app holds it while a motion plays, so the merge doesn't
   * take its frames (FexwPUA7). What's merged is read again after it, so an edit made meanwhile
   * is merged with, not over. `held`: how long this merge has waited in it already (ms), so the
   * app can hold one merge at most so long in all, not as long again for every step.
   */
  beforeMerge?: (held: number) => Promise<void>;
}

/** Records per openRecords call, so a worker hands results back in steps. */
const OPEN_BATCH = 500;
/** Merging this many records or more at once goes in steps (StorageAdapter.modifyInSteps) */
const MERGE_IN_STEPS = 100;

/** The page's turn between steps of a big merge: input, a frame (scheduler.yield where there) */
export const pauseForPage = (): Promise<void> => {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return scheduler?.yield
    ? scheduler.yield()
    : new Promise((done) =>
        setTimeout(function syncYield() {
          done();
        }, 0),
      );
};

const META_CURSORS = 'cursors';
/** A pull went through to its last page once (pulledAll): what this account has is here */
const META_PULLED = 'pulledAll';
/** The server's sync epoch the cursors and seqs belong to (PullResponse.epoch). */
const META_EPOCH = 'syncEpoch';
const META_SPACES = 'spaces';
/** The last pull's `shares` tag (PullResponse.shares) */
const META_SHARES = 'sharesTag';
/** The last pull's identity key generation (PullResponse.identity) */
const META_IDENTITY = 'identityEpoch';
/** Purges and space deletions not sent to the server yet (JSON arrays). */
const META_PURGES = 'purges';
const META_SPACE_DELETES = 'spaceDeletes';
/**
 * Purges and space deletions the server confirmed (sent from here or pulled), with the time this
 * device learned of them: a restored dump still has those records, so `restart` sends them again.
 */
const META_PURGE_LOG = 'purgeLog';
const META_SPACE_DELETE_LOG = 'spaceDeleteLog';
/** Records kept from a purge (Rescued, a JSON array; the web app's Drafts read it as it changes) */
export const META_RESCUED = 'rescued';
/**
 * Records purged here by a move and not purged on the server yet: the version the move copied
 * (MoveBase), so what other devices sync to them meanwhile goes to the copy (receive).
 */
const META_MOVE_BASES = 'moveBases';
/** What people write: the types whose unsynced changes a purge doesn't take along */
const RESCUED_TYPES = new Set<Payload['type']>(['item', 'comment', 'habit']);
/** The most kept at once; the oldest go first */
const MAX_RESCUED = 500;
/** How long that log holds an entry: longer than the server keeps its daily dumps (30). */
const DELETION_LOG_MS = 40 * 24 * 60 * 60 * 1000;
/**
 * Set by `restart`: the server may lack attachments uploaded since its dump (restoreFiles in
 * repo.ts uploads the ones cached here, then clears it).
 */
const META_FILES_AFTER_RESTART = 'filesAfterRestart';
/**
 * Files of records the server took only a while after the files were uploaded (FileCheck): the
 * server's cleanup may have deleted them meanwhile (cleanUpFiles, a day after an upload whose
 * record didn't follow), so restoreFiles asks for them and uploads them again (hlkvLLvN).
 */
const META_FILES_TO_CHECK = 'filesToCheck';
/**
 * How old an attachment of a record pushed for the first time must be (its `addedAt`) for its
 * file to be checked: well within the server's day of grace, so neither a clock that is off nor
 * a file attached to a record that waited hours is missed, and a fresh upload costs no request.
 */
const FILE_CHECK_AFTER_MS = 60 * 60 * 1000;
/**
 * The fingerprint of the reminder schedule last uploaded (the web app's uploadReminders): cleared
 * by `restart`, as the restored server has the dump's schedule again.
 */
export const META_REMINDERS_UPLOADED = 'remindersUploaded';
const META_DEVICE = 'deviceId';
/** Backups restored from another user: their spaces' IDs here (restoreBackup), by that user */
const META_MOVES = 'backupMoves';
/** In a backup's entry of META_MOVES: the list here one of its lists joined (restoreBackup's join) */
const joinedMark = (listId: string) => `joined:${listId}`;
/** The newest HLC timestamp seen, so starting doesn't scan every record for it. */
const META_CLOCK = 'clock';
/** The payload schema of the local data. */
const META_SCHEMA = 'payloadSchema';
/**
 * The local records' form within a payload schema: 1 since the start date has two names
 * (`start` and `due`, docs/decisions.md), so records stored before get `start` once.
 */
const META_LOCAL_FORMAT = 'localFormat';
const LOCAL_FORMAT = '1';
/**
 * The key derived record IDs of the personal space are keyed with (keys.ts deriveIdKey), kept like
 * the reminder key so a locked engine (the service worker) can work out IDs too: no weaker than
 * the records, which are stored decrypted next to it. (`idKey` held todo's, legacy-labels.ts: a
 * locked engine never works out IDs with it.)
 */
const META_ID_KEY = 'idKey2';
/**
 * '2' once every record here was moved off derived IDs of earlier generations (rekey; '1': off
 * legacy ones, before todo's labels went); later ones come in pulls
 */
const META_KEYED_IDS = 'keyedIds';
const KEYED_IDS = '2';
/**
 * Records moved off legacy derived IDs that the server still has (Forget: the seq this device saw,
 * and where it went): deleted there for good once their replacement is on the server.
 */
const META_FORGETS = 'forgets';
/**
 * Set once this device has pushed what it had in the trash with the trash mark (trash-mark.ts):
 * records trashed before the update, by an app that didn't send it (5iguuKMi).
 */
const META_TRASH_MARKS = 'trashMarks';
/** Set until the server dropped the personal space's tombstones under legacy IDs (pushForgets) */
const META_FORGET_TOMBSTONES = 'forgetTombstones';

/** The spaces as the last pull saw them (`SyncEngine.spaces`), without an engine (a service worker) */
export async function storedSpaces(storage: StorageAdapter): Promise<SpaceInfo[]> {
  const saved = await storage.getMeta(META_SPACES);
  return saved ? (JSON.parse(saved) as SpaceInfo[]) : [];
}

/** The ID key a device kept (SyncEngine.idKey), for code without an engine (the service worker). */
export async function storedIdKey(storage: StorageAdapter): Promise<Uint8Array | null> {
  const value = await storage.getMeta(META_ID_KEY);
  return value ? fromBase64(value) : null;
}

/**
 * How many changes here the server doesn't have yet, for code that asks before the local data
 * goes (logout, switching accounts): edits, and deletions for good and list deletions still
 * waiting to go out (the records are already gone here, only their queues remember them), and the
 * changes kept as Drafts (Rescued: a task or comment changed here and gone elsewhere; only this
 * device has them, tb3cyt05). Not the activity history waiting here, nor this device's entry in
 * the list of devices: neither is something the user would miss as a change.
 */
export async function unsyncedChanges(storage: StorageAdapter): Promise<number> {
  const queued = async <T>(key: string) => {
    const saved = await storage.getMeta(key);
    return saved ? (JSON.parse(saved) as T[]) : [];
  };
  const edits = (await storage.dirty()).filter(
    (r) => r.payload?.type !== 'log' && r.payload?.type !== 'device',
  ).length;
  // As repo/drafts.ts shows them: not what only goes to a moved copy, nor a task kept only as a
  // kept comment's context, nor a habit (its check-ins aren't kept).
  const drafts = (await queued<Rescued>(META_RESCUED)).filter(
    (k) => !k.partial && !k.context && (k.payload.type === 'item' || k.payload.type === 'comment'),
  ).length;
  return (
    edits + (await queued(META_PURGES)).length + (await queued(META_SPACE_DELETES)).length + drafts
  );
}

/** A record moved off its legacy derived ID, to delete on the server (META_FORGETS) */
interface Forget extends ForgetRecord {
  /** Its new ID; none for one that just went (a seen mark of an earlier epoch) */
  to?: string;
}
const MAX_PUSH_ROUNDS = 5;
/** Records `reencrypt` marks at a time: a few pushes' worth, so one sync doesn't take long */
const REENCRYPT_STEP = 1000;
/** History entries appended at a time (a chunk takes more until it's full: history.ts) */
const LOG_STEP = 50;

/** Builds a key ID: "<space id>:<version>". */
export const spaceKeyId = (spaceId: string, version: number) => `${spaceId}:${version}`;

export function parseKeyId(keyId: string): { spaceId: string; version: number } | undefined {
  const m = /^(.+):(\d+)$/.exec(keyId);
  return m ? { spaceId: m[1]!, version: Number(m[2]) } : undefined;
}

/**
 * Keeps local records in sync with the server: pulls and merges, pushes with the base_seq check,
 * merges and retries on conflicts. Space keys come from the key records in the personal space.
 */
export class SyncEngine {
  readonly storage: StorageAdapter;
  readonly hlc: Hlc;
  private readonly transport: Transport;
  private readonly userId: string;
  private masterKey: Uint8Array | undefined;
  private readonly onStatus?: SyncEngineOptions['onStatus'];
  private readonly openRecords: NonNullable<SyncEngineOptions['openRecords']>;
  private running: Promise<void> | undefined;
  private again = false;
  /**
   * Called with the records each sync step brought in and merged, after they're stored: what
   * activity notifications are worked out from (activity.ts). Settable after creation.
   */
  onReceived: SyncEngineOptions['onReceived'];
  private onPaused: SyncEngineOptions['onPaused'];
  private onFull: SyncEngineOptions['onFull'];
  /** Lists the server said are paused in this sync: not pushed again until the next one */
  private pausedSpaces = new Set<string>();
  /**
   * Purges of moved records whose newer version this device couldn't read in this sync (a key
   * version it doesn't have yet): not sent again until the next one (keepForMoved)
   */
  private heldPurges = new Set<string>();
  /** Spaces the server said are full in this sync: not pushed again until the next one either */
  private fullSpaces = new Set<string>();
  private readonly wall: () => number;
  private readonly historyHoldMs: number;
  /** See SyncEngineOptions.via */
  readonly via: Via | undefined;
  private readonly beforeMerge: (held: number) => Promise<void>;
  /** The log chunk this engine appends to, by list (history.ts) */
  private readonly openChunks = new Map<string, string>();
  /** History writes, one after the other */
  private logging: Promise<void> = Promise.resolve();
  /** The next push takes the history waiting on this device along */
  private flushNext = false;
  /**
   * A sync dropped a purged task, or brought one that was moved, or a comment or subtask of a
   * task that isn't here, or kept what was changed of a record it dropped: what a move left
   * behind is looked for after it (repo/moved.ts), around these IDs (the purged ones, a moved
   * task's former ones, the missing tasks, the kept ones). Only what names them is read, not
   * every record (QzSMKMke).
   */
  private movesToCheck = new Set<string>();
  /**
   * Records purged here until the server has the purge: a pull already on its way may bring one
   * back, and mustn't store it again (mergeStored; w8xUO174).
   */
  private purgedHere = new Set<string>();
  /**
   * Pulled pages since the last read, for the app's telemetry (apps/web telemetry-session.ts,
   * which reads and zeroes it): counts and times only. `applyMs`: storing and merging a page,
   * without the waits for motion (beforeMerge).
   */
  readonly pulled: PullStats = { pages: 0, empty: 0, records: 0, applyMs: 0, applyMaxMs: 0 };
  /** Waited in beforeMerge so far (ms) */
  private heldMs = 0;

  private constructor(opts: SyncEngineOptions, hlc: Hlc) {
    this.storage = opts.storage;
    this.transport = opts.transport;
    this.userId = opts.userId;
    this.masterKey = opts.masterKey;
    this.onStatus = opts.onStatus;
    this.openRecords = opts.openRecords ?? openRecords;
    this.onReceived = opts.onReceived;
    this.onPaused = opts.onPaused;
    this.onFull = opts.onFull;
    this.wall = opts.clock ?? Date.now;
    this.historyHoldMs = opts.historyHoldMs ?? HISTORY_HOLD_MS;
    this.via = opts.via;
    this.beforeMerge = opts.beforeMerge ?? (async () => {});
    this.hlc = hlc;
  }

  /**
   * Merges incoming records into what's stored, telling `onReceived` what changed. Returns those
   * left out as purged here meanwhile (purgedHere).
   */
  private async mergeStored(
    ready: Map<string, { r: ServerRecord; payload: Payload | null }>,
  ): Promise<Set<string>> {
    // By ID: a storage transaction that's retried calls back again.
    const received = new Map<string, Received>();
    const purged = new Set<string>();
    const merge = (cur: LocalRecord | undefined, id: string) => {
      const { r, payload } = ready.get(id)!;
      // (Called again for a record when its write is retried, or done again: the last counts.)
      purged.delete(id);
      received.delete(id);
      // Purged here since this pull's records came (receive looked for queued purges before)
      if (!cur && this.purgedHere.has(id)) {
        purged.add(id);
        return undefined;
      }
      const next = this.mergeIncoming(cur, r, payload);
      if (next?.payload && next.payload !== cur?.payload)
        received.set(id, {
          spaceId: next.spaceId,
          id,
          // Not what another space held under the same ID (a squatted one, see mergeIncoming).
          before: (cur?.spaceId === next.spaceId && cur.payload) || null,
          after: next.payload,
          seq: r.seq,
        });
      return next;
    };
    const ids = [...ready.keys()];
    // (Before the merge reads what's stored: what's written meanwhile is merged with.)
    let held = 0;
    const hold = async () => {
      const began = this.wall();
      await this.beforeMerge(held);
      const waited = Math.max(0, this.wall() - began);
      held += waited;
      this.heldMs += waited;
    };
    await hold();
    // Many at once (a pulled page): in steps, so the app's main thread isn't held for the
    // whole page (a0A0osC8: ~200 ms frames per page on a phone catching up). (Each step reads
    // what's stored again as it writes: modifyInSteps.)
    if (ids.length >= MERGE_IN_STEPS && this.storage.modifyInSteps)
      await this.storage.modifyInSteps(ids, merge, () => pauseForPage().then(hold));
    else await this.storage.modify(ids, merge);
    await this.checkMoves([...received.values()]);
    // Only against a server that says which records it has in the trash: against an older one
    // every trashed record would look unmarked, and devices would push them to each other.
    if (received.size && this.serverMarks) {
      const { mod, ctx } = await this.trashSync();
      await mod.healTrashMarks(
        ctx,
        [...received.values()].map((x) => ({ ...x, trashed: !!ready.get(x.id)!.r.trashed })),
      );
    }
    for (const x of received.values()) {
      if (mayNeedRekey({ id: x.id, payload: x.after })) this.rekeyCandidates.add(x.id);
      // A list's ID key came (or changed), or someone's first member or habit log record: what
      // this device holds of the list's under other IDs is looked at again.
      const keyCame =
        x.after.type === 'list' &&
        !!x.after.fields.idKey &&
        (x.before?.type !== 'list' || x.before.fields.idKey !== x.after.fields.idKey);
      if (keyCame || (!x.before && (x.after.type === 'member' || x.after.type === 'habitLog')))
        this.rekeySpaces.add(x.spaceId);
    }
    if ([...received.values()].some((x) => x.after.type === 'key' || x.after.type === 'contact'))
      this.keysChanged();
    const replaced = [...received.values()].filter(
      (x) => x.after.type === 'key' && x.before?.type === 'key' && x.before.key !== x.after.key,
    );
    for (const x of replaced) if (x.after.type === 'key') await this.keyReplaced(x.after);
    if (received.size && this.onReceived) {
      try {
        this.onReceived([...received.values()]);
      } catch (e) {
        console.warn('onReceived failed', e);
      }
    }
    return purged;
  }

  /**
   * Whether records a sync brought need a look for what a move left behind (movesToCheck): a
   * moved task new here, or a comment or subtask new here whose task isn't.
   */
  private async checkMoves(received: Received[]): Promise<void> {
    const refs = new Set<string>();
    for (const { before, after: p } of received) {
      if (before) continue;
      if (p.type === 'item') for (const id of p.fields.formerIds ?? []) this.movesToCheck.add(id);
      const ref = p.type === 'comment' ? p.fields.item : p.type === 'item' ? p.fields.parent : null;
      if (ref && !this.movesToCheck.has(ref)) refs.add(ref);
    }
    if (!refs.size) return;
    const ids = [...refs];
    (await this.storage.getMany(ids)).forEach((r, i) => {
      if (!r) this.movesToCheck.add(ids[i]!);
    });
  }

  static async create(opts: SyncEngineOptions): Promise<SyncEngine> {
    // Local data from before schema 4 (a device not opened until the old formats
    // were dropped) can't be read any more: start over from the server. Data of a newer schema
    // (an older build opened after a newer one) isn't this build's to delete: its edits may not
    // have reached a server yet (0pTdpHbX).
    // All it reads, in one round: at an app start each read waits behind the early read of the
    // records (lib/app/boot), and one after the other they took 200–500 ms (2Qf6W0KK).
    const [stored, format, storedDevice, storedClock, rescued] = await Promise.all([
      opts.storage.getMeta(META_SCHEMA),
      opts.storage.getMeta(META_LOCAL_FORMAT),
      opts.storage.getMeta(META_DEVICE),
      opts.storage.getMeta(META_CLOCK),
      opts.storage.getMeta(META_RESCUED),
    ]);
    if (Number(stored) > PAYLOAD_SCHEMA) throw new NewerDataError(Number(stored));
    let saved = storedClock;
    if (stored !== String(PAYLOAD_SCHEMA)) {
      const old = (await opts.storage.all()).map((r) => r.id);
      if (old.length) {
        await opts.storage.remove(old);
        await opts.storage.setMeta(META_CURSORS, '{}');
        await opts.storage.setMeta(META_CLOCK, '');
        saved = '';
      }
      await opts.storage.setMeta(META_SCHEMA, String(PAYLOAD_SCHEMA));
    }
    if (format !== LOCAL_FORMAT) {
      const ids = (await opts.storage.all())
        .filter((r) => r.payload?.type === 'item' || r.payload?.type === 'template')
        .map((r) => r.id);
      await opts.storage.modify(ids, (cur) => {
        if (!cur?.payload) return undefined;
        const payload = normalize(cur.payload);
        return payloadsEqual(payload, cur.payload) ? undefined : { ...cur, payload };
      });
      await opts.storage.setMeta(META_LOCAL_FORMAT, LOCAL_FORMAT);
    }
    let device = storedDevice;
    if (device?.length !== DEVICE_ID_LENGTH) {
      device = await newDeviceId();
      await opts.storage.setMeta(META_DEVICE, device);
    }
    const hlc = new Hlc(device, opts.clock);
    // Never issue timestamps below ones already stored locally.
    if (saved) hlc.receive(saved);
    else for (const r of await opts.storage.all()) if (r.payload) hlc.receive(maxT(r.payload));
    const engine = new SyncEngine(opts, hlc);
    // (Stored already: written again only once it moved on.)
    if (saved) engine.savedClock = saved;
    if (opts.masterKey) engine.personalRekeyed = engine.rekeyPersonal();
    await engine.saveClock();
    // Kept records not brought over yet (repo/moved.ts): looked at again with the first sync.
    for (const id of rescuedIds(rescued ? (JSON.parse(rescued) as Rescued[]) : []))
      engine.movesToCheck.add(id);
    return engine;
  }

  private savedClock: string | undefined;

  /** Remembers the clock after local edits and merges (see create). */
  private async saveClock(): Promise<void> {
    const latest = this.hlc.latest();
    if (!latest || latest === this.savedClock) return;
    this.savedClock = latest;
    await this.storage.setMeta(META_CLOCK, latest);
  }

  /**
   * Moving the personal space's records off legacy derived IDs, started on unlock: reads of them
   * (personalRecord, keys) wait for it, so nothing reads the old IDs' absence as "none".
   */
  private personalRekeyed: Promise<void> | undefined;
  /** Records a sync brought that may belong under another ID (mayNeedRekey), by ID */
  private rekeyCandidates = new Set<string>();
  /** Lists whose records a sync brought may have moved others' (rekeyReceived) */
  private rekeySpaces = new Set<string>();

  /** The user's personal space: key records, later settings. */
  get personalSpace(): string {
    return this.userId;
  }

  /** Attachments on the server; throws where the transport has none. */
  get files(): FileTransport {
    if (!this.transport.files) throw new Error('No file storage');
    return this.transport.files;
  }

  get locked(): boolean {
    return !this.masterKey;
  }

  unlock(masterKey: Uint8Array): void {
    this.masterKey = masterKey;
    this.personalRekeyed ??= this.rekeyPersonal();
  }

  private idKeyCache: Promise<Uint8Array> | undefined;

  /**
   * The key the personal space's derived record IDs are made with (keys.ts deriveIdKey): from the
   * master key, or the copy kept here (META_ID_KEY) while locked; throws LockedError without both.
   */
  idKey(): Promise<Uint8Array> {
    if (this.idKeyCache) return this.idKeyCache;
    const masterKey = this.masterKey;
    const found = masterKey
      ? deriveIdKey(masterKey).then(async (key) => {
          const value = await toBase64(key);
          if ((await this.storage.getMeta(META_ID_KEY)) !== value)
            await this.storage.setMeta(META_ID_KEY, value);
          return key;
        })
      : this.storage.getMeta(META_ID_KEY).then((value) => {
          if (!value) throw new LockedError();
          return fromBase64(value);
        });
    this.idKeyCache = found;
    // Not kept when it failed: unlocking later has the master key.
    found.catch(() => {
      if (this.idKeyCache === found) this.idKeyCache = undefined;
    });
    return found;
  }

  /**
   * The ID key from before (todo's labels, legacy-labels.ts deriveOldIdKey), for finding what was
   * made with it and never moves (areas: their IDs are spaces'). Null while locked.
   */
  async oldIdKey(): Promise<Uint8Array | null> {
    return this.masterKey ? deriveOldIdKey(this.masterKey) : null;
  }

  /**
   * A list's ID key (ListFields.idKey): what its member and habit log record IDs are keyed with.
   * With `create`, one is set where the list has none yet and this device may write it, made from
   * this user's ID key and the list's ID, so their devices set the same one (members racing to
   * set different ones end up with the newer, and rekey moves what used the other). Null: no list
   * record here, or none set (and `create` couldn't).
   */
  async listIdKey(listId: string, { create = false } = {}): Promise<Uint8Array | null> {
    const read = async () => {
      const r = await this.storage.get(listId);
      return r?.spaceId === listId && r.payload?.type === 'list' ? r.payload : null;
    };
    const list = await read();
    if (!list) return null;
    if (list.fields.idKey) return fromBase64(list.fields.idKey);
    if (!create || !(await this.mayWrite())(listId)) return null;
    const keyId = await this.currentKeyId(listId);
    if (!keyId) return null;
    const idKey = await toBase64(await listIdKeyFor(await this.idKey(), listId));
    const clock = this.editClock();
    await this.write({ spaceId: listId, id: listId, keyId }, (cur) =>
      cur?.type === 'list' && !cur.fields.idKey ? setFields(cur, { idKey }, clock) : cur!,
    );
    const now = (await read())?.fields.idKey;
    return now ? fromBase64(now) : null;
  }

  /** A space's key for derived record IDs: the user's ID key, or the list's (listIdKey). */
  async spaceIdKey(spaceId: string, opts?: { create?: boolean }): Promise<Uint8Array | null> {
    return spaceId === this.personalSpace ? this.idKey() : this.listIdKey(spaceId, opts);
  }

  /**
   * Which spaces this device may write: the personal one, lists the last pull listed with write
   * access, and lists the server never listed (made here; one deleted or left is refused there).
   */
  private async mayWrite(): Promise<(spaceId: string) => boolean> {
    const listed = new Map((await this.spaces()).map((s) => [s.id, s.role]));
    return (id) => id === this.personalSpace || (listed.get(id) ?? 'owner') !== 'viewer';
  }

  private identityCache: Promise<{ publicKey: string; secretKey: Uint8Array }> | undefined;

  /** The user's sharing key pair (derived from the master key); needs the engine unlocked. */
  identity(): Promise<{ publicKey: string; secretKey: Uint8Array }> {
    if (!this.masterKey) throw new LockedError();
    return (this.identityCache ??= deriveIdentity(this.masterKey));
  }

  private kemIdentityCache: Promise<{ kemPublicKey: string; kemSecretKey: Uint8Array }> | undefined;

  /**
   * The user's post-quantum sharing key pair (deriveKemIdentity, oy3ABmLw); needs the engine
   * unlocked. Loads the KEM on first use.
   */
  kemIdentity(): Promise<{ kemPublicKey: string; kemSecretKey: Uint8Array }> {
    if (!this.masterKey) throw new LockedError();
    return (this.kemIdentityCache ??= deriveKemIdentity(this.masterKey));
  }

  /** Both key pairs, as openFromUser takes them */
  async shareIdentity() {
    const [x, kem] = await Promise.all([this.identity(), this.kemIdentity()]);
    return { ...x, ...kem };
  }

  private reminderKeyCache: Promise<Uint8Array> | undefined;

  /** The key reminder tokens are made with (derived from the master key); needs it unlocked. */
  reminderKey(): Promise<Uint8Array> {
    if (!this.masterKey) throw new LockedError();
    return (this.reminderKeyCache ??= deriveReminderKey(this.masterKey));
  }

  /**
   * The one tokens were made with before (todo's, legacy-labels.ts): a push or an email link sent
   * before still names its task with it. Needs the engine unlocked.
   */
  oldReminderKey(): Promise<Uint8Array> {
    if (!this.masterKey) throw new LockedError();
    return deriveOldReminderKey(this.masterKey);
  }

  /**
   * A new API key for this user (keys.ts `newApiKey`): the master key sealed under it, the name
   * sealed with the master key. Needs the engine unlocked.
   */
  newApiKey(name: string): ReturnType<typeof newApiKey> {
    if (!this.masterKey) throw new LockedError();
    return newApiKey(this.userId, this.masterKey, name);
  }

  /** An API key's name (ApiKeyInfo.name), or null if it doesn't open here. */
  apiKeyName(keyId: string, sealed: SealedKey): Promise<string | null> {
    if (!this.masterKey) throw new LockedError();
    return openApiKeyName(this.masterKey, keyId, sealed);
  }

  /** The spaces the user is in, with their role and member count, as of the last sync. */
  async spaces(): Promise<SpaceInfo[]> {
    return storedSpaces(this.storage);
  }

  /**
   * The last pull's tag of the shares waiting for this user (PullResponse.shares): it changes
   * whenever `GET /api/shares` would answer differently. Undefined from older servers.
   */
  async sharesTag(): Promise<string | undefined> {
    const saved = await this.storage.getMeta(META_SHARES);
    return (saved && (JSON.parse(saved) as string | null)) ?? undefined;
  }

  /**
   * The generation of identity keys the server holds, the newest its pulls said
   * (PullResponse.identity): 1 from servers before the identity reset, never above this
   * build's IDENTITY_EPOCH, and never lower than before: this build's on a device that hasn't
   * pulled yet, so a fresh device never takes a server's word for an older one (crypto review
   * Y-E). Contacts and member records pinned in an older one give way to the server's key once.
   */
  async identityEpoch(): Promise<number> {
    const saved = await this.storage.getMeta(META_IDENTITY);
    if (!saved) return IDENTITY_EPOCH;
    const n = Number(saved);
    return Math.min(Number.isInteger(n) && n > 1 ? n : 1, IDENTITY_EPOCH);
  }

  /** A space's key of a version, if this device has it (for passing it on to a new member). */
  spaceKey(spaceId: string, version: number): Promise<Uint8Array | undefined> {
    return this.keyFor(spaceKeyId(spaceId, version));
  }

  /** Key record IDs by space and version (each is a hash) */
  private keyRecordIds = new Map<string, Promise<string>>();
  private keyRecordId(spaceId: string, version: number): Promise<string> {
    const k = `${spaceId}:${version}`;
    let id = this.keyRecordIds.get(k);
    if (!id) {
      this.keyRecordIds.set(k, (id = keyRecordId(this, spaceId, version)));
      id.catch(() => this.keyRecordIds.delete(k));
    }
    return id;
  }
  /**
   * A record of the personal space by ID (a derived one: keyRecordId, settingsRecordId, ...), or
   * undefined if there is none. Only the personal space's: before IDs were keyed, a member of a
   * shared list could predict them and squat one there (docs/decisions.md). Waits
   * for the records under legacy IDs to have moved (rekeyPersonal).
   */
  async personalRecord(id: string): Promise<LocalRecord | undefined> {
    await this.personalRekeyed;
    const r = await this.storage.get(id);
    return r?.spaceId === this.personalSpace ? r : undefined;
  }

  /** The newest key version found per space, where the next search starts */
  private keyVersions = new Map<string, number>();

  /**
   * The key ID new writes in a space use: its newest key version, if this device knows it. The
   * search starts at the version found last time (rotated lists needn't go through every older
   * key on each write), but still checks that it's there and that no newer one is.
   */
  async currentKeyId(spaceId: string): Promise<string | undefined> {
    // Nothing is written with a key a profile share brought (keyFor, tD53bfvE).
    if (await this.profileSourced(spaceId)) return undefined;
    const has = async (version: number) => {
      const p = (await this.personalRecord(await this.keyRecordId(spaceId, version)))?.payload;
      return p?.type === 'key' && p.from !== 'profile';
    };
    const known = this.keyVersions.get(spaceId);
    let found: number | undefined;
    let version = known && (await has(known)) ? known + 1 : 1;
    if (version > 1) found = version - 1;
    for (; ; version++) {
      if (!(await has(version))) break;
      found = version;
    }
    if (found) this.keyVersions.set(spaceId, found);
    else this.keyVersions.delete(spaceId);
    return found ? spaceKeyId(spaceId, found) : undefined;
  }

  /** A fresh HLC timestamp for a local edit. */
  now(): string {
    return this.hlc.now();
  }

  /** A timestamp for a local edit that overwrites a value stamped `previous`; see Hlc.after. */
  after(previous: string): string {
    return this.hlc.after(previous);
  }

  /**
   * Timestamps for one edit, by the previous one of each value: the same for every value it
   * changes (so the record keeps one timestamp), unless a value's previous one is ahead of it (a
   * device whose clock was far ahead: see Hlc.after).
   */
  editClock(): (previous: string) => string {
    const t = this.now();
    return (previous) => (previous < t ? t : this.after(previous));
  }

  /** Applies a local change: `fn` gets the current payload (undefined if new) and returns the new one, synchronously. */
  write(ref: RecordRef, fn: (current: Payload | undefined) => Payload): Promise<void> {
    return this.writeMany([ref], (cur) => fn(cur));
  }

  /**
   * Like `write` for several records, in one storage transaction: either all changes land or none.
   * `history: false`: not in the activity history (a fix-up nobody made, run on every device).
   */
  async writeMany(
    refs: RecordRef[],
    fn: (current: Payload | undefined, ref: RecordRef) => Payload,
    { history: logged = true }: { history?: boolean } = {},
  ): Promise<void> {
    const byId = new Map(refs.map((r) => [r.id, r]));
    // What changed in tasks and lists, for the activity history; by ID, as a retried transaction calls back again.
    const history = new Map<string, { spaceId: string; entries: LogEntry[]; movedFrom?: string }>();
    const at = this.wall();
    let keysTouched = false;
    // Tasks and habits this write takes into the trash or out of it (by ID: may run twice).
    const flipped = new Map<string, { type: string; spaceId: string }>();
    await this.storage.modify([...byId.keys()], (stored, id) => {
      const { spaceId, keyId } = byId.get(id)!;
      let cur = stored;
      // Someone else's record under the ID of one of the user's own (a derived ID, squatted from
      // a shared list): the user's own record takes its place here (see mergeIncoming).
      const squatted = !!cur && cur.spaceId !== spaceId && spaceId === this.personalSpace;
      if (squatted) cur = undefined;
      if (cur && cur.spaceId !== spaceId) throw new Error(`Record ${id} is in another space`);
      const payload = normalize(fn(cur?.payload ?? undefined, byId.get(id)!));
      if (payload.type === 'key' || payload.type === 'contact') keysTouched = true;
      if (squatted && !isPersonalOnly(payload.type))
        throw new Error(`Record ${id} is in another space`);
      if (spaceId !== this.personalSpace && isPersonalOnly(payload.type))
        throw new Error(`A ${payload.type} record belongs in the personal space`);
      // Reject here rather than at push time: a record the server refuses would fail every sync.
      const bytes = utf8(JSON.stringify(payload)).length;
      if (bytes > MAX_PAYLOAD_BYTES) throw new RecordTooLargeError(bytes);
      if (trashFlipped(cur?.payload, payload)) flipped.set(id, { type: payload.type, spaceId });
      else flipped.delete(id);
      if (!logged) {
        // Not in the history.
      } else if (payload.type === 'item') {
        const entries = withVia(itemEntries(id, cur?.payload, payload, at), this.via);
        const former = payload.fields.formerIds;
        if (entries.length)
          history.set(id, {
            spaceId,
            entries,
            ...(!cur?.payload && former?.length ? { movedFrom: former.at(-1)! } : {}),
          });
      } else if (payload.type === 'list') {
        const entries = withVia(listEntries(id, cur?.payload, payload, at), this.via);
        if (entries.length) history.set(id, { spaceId, entries });
      }
      return {
        id,
        spaceId,
        keyId,
        payload,
        seq: cur?.seq ?? 0,
        dirty: true,
        rev: (cur?.rev ?? 0) + 1,
        synced: cur?.synced ?? null,
        pending: cur?.pending ?? null,
      };
    });
    await this.saveClock();
    if (keysTouched) this.keysChanged();
    if (flipped.size) await this.followTrash(flipped);
    // Written behind the edit (the app animates what it did right after): purges, syncs and
    // flushes wait for it (historyWritten).
    if (history.size) void this.log([...history.values()]);
  }

  /** What trash-sync.ts works with (loaded on first use, not with the app's start). */
  private async trashSync() {
    // Destructured, so the dead-code check (knip) sees what's used.
    const { followTrash, backfillTrashMarks, healTrashMarks } = await import('./trash-sync');
    const mod = { followTrash, backfillTrashMarks, healTrashMarks };
    const ctx: TrashContext = {
      storage: this.storage,
      personalSpace: this.personalSpace,
      roles: async () => new Map((await this.spaces()).map((s) => [s.id, s.role])),
      touch: (ids) => this.touch(ids),
    };
    return { mod, ctx };
  }

  /** Pushes the comments, logs and prefs of tasks and habits that went into the trash or out. */
  private async followTrash(flipped: Map<string, { type: string; spaceId: string }>) {
    const { mod, ctx } = await this.trashSync();
    await mod.followTrash(ctx, flipped);
  }

  /** Marks records to be pushed again as they are (synced ones with a payload, in puts of 49). */
  private async touch(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 49)
      await this.storage.modify(ids.slice(i, i + 49), (cur) =>
        cur?.payload && !cur.dirty ? { ...cur, dirty: true, rev: cur.rev + 1 } : undefined,
      );
  }

  /** The server says which records it has in the trash (PullResponse.trash). */
  private serverMarks = false;

  /** Once per device, its trash goes out with the trash mark (trash-sync.ts). */
  private trashBackfilled = false;
  private async backfillTrashMarks(): Promise<void> {
    if (this.trashBackfilled) return;
    if (!(await this.storage.getMeta(META_TRASH_MARKS))) {
      const { mod, ctx } = await this.trashSync();
      await mod.backfillTrashMarks(ctx);
      await this.storage.setMeta(META_TRASH_MARKS, '1');
    }
    this.trashBackfilled = true;
  }

  /**
   * Gives a record made here and never synced the last synced version of the record it was made
   * from (a move's copy), as what text merges against. Copies other devices make of the same
   * record under the same ID (repo/moved.ts) then merge line by line, not last write wins.
   */
  async startFrom(id: string, synced: Payload | null): Promise<void> {
    if (!synced) return;
    await this.storage.modify([id], (cur) =>
      cur && cur.seq === 0 && !cur.synced && cur.payload?.type === synced.type
        ? { ...cur, synced }
        : undefined,
    );
  }

  /**
   * Has the next sync push the activity history waiting on this device (the app goes away).
   * Whether there is any.
   */
  async flushHistory(): Promise<boolean> {
    await this.historyWritten();
    const held = (await this.storage.dirty()).some((r) => r.payload?.type === 'log' && !r.seq);
    if (held) {
      this.flushNext = true;
      this.openChunks.clear();
    }
    return held;
  }

  /** Appends entries to the lists' log chunks (history.ts). Never fails the edit it's about. */
  /** Resolves once the history of the edits so far is stored. */
  historyWritten(): Promise<void> {
    return this.logging;
  }

  private log(
    changes: { spaceId: string; entries: LogEntry[]; movedFrom?: string }[],
  ): Promise<void> {
    const run = this.logging.then(async () => {
      try {
        const bySpace = new Map<string, LogEntry[]>();
        const add = (spaceId: string, e: LogEntry) => {
          const list = bySpace.get(spaceId) ?? [];
          list.push(e);
          bySpace.set(spaceId, list);
        };
        for (const c of changes) {
          // A moved task is a new record with the old ID in formerIds: "moved" here, "moved
          // out" there (the old record is still here: it's purged after the copy is made).
          const old = c.movedFrom ? await this.storage.get(c.movedFrom) : undefined;
          for (const e of c.entries) {
            if (old && old.spaceId !== c.spaceId && e.k === 'created') {
              add(c.spaceId, { ...e, k: 'moved', from: old.spaceId });
              add(old.spaceId, { ...e, item: old.id, k: 'movedOut', to: c.spaceId });
            } else add(c.spaceId, e);
          }
        }
        // In steps, so a big change (an import) fills several chunks, none too big to push.
        for (const [spaceId, entries] of bySpace)
          for (let i = 0; i < entries.length; i += LOG_STEP)
            await this.appendLog(spaceId, entries.slice(i, i + LOG_STEP));
      } catch (e) {
        console.warn('activity history not written', e);
      }
    });
    this.logging = run;
    return run;
  }

  private async appendLog(spaceId: string, entries: LogEntry[]): Promise<void> {
    const keyId = await this.currentKeyId(spaceId);
    if (!keyId) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      let id = this.openChunks.get(spaceId);
      if (!id) {
        id = await newId();
        this.openChunks.set(spaceId, id);
      }
      let full = false;
      let empty = false;
      await this.storage.modify([id], (cur) => {
        full = false;
        empty = false;
        const prev = cur?.payload;
        // Pushed (never changed after), or full: start another.
        if (cur && (cur.seq > 0 || prev?.type !== 'log' || !chunkOpen(prev))) {
          full = true;
          return undefined;
        }
        const base: LogPayload =
          prev?.type === 'log'
            ? prev
            : {
                type: 'log',
                schema: PAYLOAD_SCHEMA,
                by: this.userId,
                entries: [],
                t: this.hlc.now(),
              };
        const next: LogPayload = { ...base, entries: appendEntries(base.entries, entries) };
        if (!next.entries.length) {
          empty = true;
          return undefined;
        }
        return {
          id: id!,
          spaceId,
          keyId: cur?.keyId ?? keyId,
          payload: next,
          seq: 0,
          dirty: true,
          rev: (cur?.rev ?? 0) + 1,
          synced: null,
          pending: null,
        };
      });
      // Everything in it cancelled out (ticked and unticked): nothing to keep.
      if (empty) await this.storage.remove([id]);
      if (!full) return;
      this.openChunks.delete(spaceId);
    }
  }

  /**
   * Deletes records for good: here now, elsewhere with the next sync. Wins over concurrent edits,
   * unless they're a move's (`copied`: the records as the move copied them): then what other
   * devices sync to them before the purge reaches the server goes to their copies (receive,
   * pushDeletions, repo/moved.ts). Such a purge goes out only once the records the move made
   * (`copies`) are on the server: before that, another device would find the task gone with no
   * copy to bring its changes to (q5Nd8RtS).
   */
  async purge(
    ids: string[],
    { copied = [], copies = [] }: { copied?: LocalRecord[]; copies?: string[] } = {},
  ): Promise<void> {
    for (const id of ids) this.purgedHere.add(id);
    // A move's history looks up the record it was moved from.
    await this.historyWritten();
    const records = await Promise.all(ids.map((id) => this.storage.get(id)));
    // As copied, not as now: a sync may have merged in more since, which the copy doesn't have.
    const moved = new Map(copied.filter((r) => ids.includes(r.id)).map((r) => [r.id, r]));
    // Copied before its first push landed, which landed since: of the version that push sent,
    // as baseMovedOn makes it when the push lands after this. Without a base the purge would
    // throw away whatever other devices synced to it meanwhile (XI7eXG6V).
    const baseSeq = new Map<string, number>();
    for (const r of moved.values()) {
      const now = records.find((x) => x?.id === r.id);
      baseSeq.set(r.id, r.seq || (now?.spaceId === r.spaceId ? now.seq : 0));
    }
    if (moved.size) {
      const bases: MoveBase[] = [];
      for (const r of moved.values())
        if (r.payload && RESCUED_TYPES.has(r.payload.type))
          bases.push({
            id: r.id,
            spaceId: r.spaceId,
            seq: baseSeq.get(r.id)!,
            payload: r.payload,
            synced: r.synced,
          });
      const ids = new Set(bases.map((b) => b.id));
      if (bases.length)
        await this.updateQueue<MoveBase>(META_MOVE_BASES, (list) => [
          ...list.filter((b) => !ids.has(b.id)),
          ...bases,
        ]);
    }
    await this.updateQueue<QueuedPurge>(META_PURGES, (queue) => {
      for (const r of records) {
        // Queued even if never pushed: a push may be on its way right now.
        if (r && !queue.some((q) => q.id === r.id))
          queue.push({
            space_id: r.spaceId,
            id: r.id,
            // A move's purge: only of the version it copied (newer ones come back to it).
            ...(baseSeq.get(r.id) ? { base_seq: baseSeq.get(r.id)! } : {}),
            ...(copies.length ? { copies } : {}),
          });
      }
      return queue;
    });
    // Changed here since the move copied them (another tab, the user typing while a sync's move
    // ran): those changes go to the copy, like other devices' (keepForMoved; w8xUO174).
    await this.removeKeeping(
      records.filter((r) => r !== undefined),
      async (now) => {
        const at = this.wall();
        const kept: Rescued[] = [];
        for (const cur of now) {
          const was = moved.get(cur.id);
          if (!cur.payload || !was?.payload || cur.rev === was.rev) continue;
          const changed = changedSince(cur.payload, was.payload, was.synced);
          if (changed)
            kept.push({
              id: cur.id,
              spaceId: cur.spaceId,
              keyId: cur.keyId,
              ...changed,
              at,
              partial: true,
              local: true,
            });
        }
        if (!kept.length) return;
        await this.addRescued(kept);
      },
    );
  }

  /**
   * Removes records here, after `keep` kept what's to be kept of them; one changed meanwhile (an
   * edit landing while a sync drops it) goes through `keep` again as it is now, so that edit
   * isn't lost (w8xUO174).
   */
  private async removeKeeping(
    records: LocalRecord[],
    keep: (records: LocalRecord[]) => Promise<void>,
  ): Promise<void> {
    let next = records;
    while (next.length) {
      await keep(next);
      const changed = await this.storage.removeUnchanged(new Map(next.map((r) => [r.id, r.rev])));
      next = (await this.storage.getMany(changed)).filter((r) => r !== undefined);
    }
  }

  /** Keeps these, in place of what was kept of the same records before (a local partial apart) */
  private addRescued(kept: Rescued[]): Promise<void> {
    const key = (k: Rescued) => `${k.id}:${k.local ? 'local' : ''}`;
    const keys = new Set(kept.map(key));
    for (const id of rescuedIds(kept)) this.movesToCheck.add(id);
    return this.updateQueue<Rescued>(META_RESCUED, (list) =>
      [...list.filter((k) => !keys.has(key(k))), ...kept].slice(-MAX_RESCUED),
    );
  }

  /**
   * Deletes a list space with its records and keys: here now, elsewhere with the next sync. The
   * keys (records in the personal space) go once the server has deleted the space: it may refuse
   * (only the owner may delete), and the space then comes back and needs them.
   */
  async deleteSpace(spaceId: string): Promise<void> {
    if (spaceId === this.personalSpace) throw new Error("The personal space can't be deleted");
    await this.updateQueue<string>(META_SPACE_DELETES, (queue) =>
      queue.includes(spaceId) ? queue : [...queue, spaceId],
    );
    await this.dropSpace(spaceId);
    // A space the server doesn't have (never synced, or no server at all) is gone already.
    if (!(await this.spaces()).some((s) => s.id === spaceId)) await this.purgeKeys(spaceId);
  }

  /** A deleted list's key records, and whom the user took for its owner (members.ts). */
  private async purgeKeys(spaceId: string): Promise<void> {
    const keys: string[] = [];
    for (let version = 1; ; version++) {
      const id = await this.keyRecordId(spaceId, version);
      if (!(await this.personalRecord(id))) break;
      keys.push(id);
    }
    const owner = await ownerRecordId(this, spaceId);
    if (await this.personalRecord(owner)) keys.push(owner);
    const profile = await profileKeyRecordId(this, spaceId);
    if (await this.personalRecord(profile)) keys.push(profile);
    if (keys.length) await this.purge(keys);
    this.keysChanged();
  }

  private async queue<T>(key: string): Promise<T[]> {
    const saved = await this.storage.getMeta(key);
    return saved ? (JSON.parse(saved) as T[]) : [];
  }

  /**
   * Changes a queue in one storage transaction: purges, pushes and other tabs read and write the
   * same queues, and a plain read-then-write could drop what another one added meanwhile.
   */
  private updateQueue<T>(key: string, fn: (queue: T[]) => T[]): Promise<void> {
    return this.storage.updateMeta(key, (saved) => {
      const next = JSON.stringify(fn(saved ? (JSON.parse(saved) as T[]) : []));
      return next === (saved ?? '[]') ? undefined : next;
    });
  }

  /**
   * Drops a space's records here. `keep`: it went elsewhere (deleted on another device, or this
   * user left or was removed), so what was changed in it here and never synced is kept (Rescued),
   * as with a purge (70gVtpZq).
   */
  private async dropSpace(spaceId: string, keep = false): Promise<void> {
    const records = await this.storage.bySpace(spaceId);
    const going = new Set(records.map((r) => r.id));
    await this.removeKeeping(records, (now) =>
      keep ? this.keepChanged(now, going) : Promise.resolve(),
    );
  }

  /**
   * Drops local copies of records purged on the server; returns the ones it had. Changes made
   * here that the server didn't have are kept (Rescued), not dropped with them.
   */
  private async dropPurged(purged: PurgedRecord[]): Promise<Purge[]> {
    if (purged.length === 0) return [];
    const had: Purge[] = [];
    const records: LocalRecord[] = [];
    for (const p of purged) {
      const cur = await this.storage.get(p.id);
      if (cur?.spaceId !== p.space_id) continue;
      had.push({ space_id: p.space_id, id: p.id });
      records.push(cur);
      if (cur.payload?.type === 'item') this.movesToCheck.add(cur.id);
    }
    const going = new Set(had.map((h) => h.id));
    await this.removeKeeping(records, (now) => this.keepChanged(now, going));
    return had;
  }

  /**
   * Keeps (Rescued) what was changed here in these records, about to be dropped, and the task of
   * a kept comment if it goes too (`going`) and wasn't changed here: what the comment was on.
   */
  private async keepChanged(records: LocalRecord[], going: Set<string>): Promise<void> {
    const kept: Rescued[] = [];
    const at = this.wall();
    const lost: string[] = [];
    for (const cur of records)
      if (cur.dirty && cur.payload && RESCUED_TYPES.has(cur.payload.type)) {
        const { id, spaceId, keyId, payload, synced } = cur;
        kept.push({ id, spaceId, keyId, payload, synced, at });
      } else if (cur.dirty && cur.payload) lost.push(`${cur.id} (${cur.payload.type})`);
    // Drafts hold only tasks, comments and habits: say what else goes unsynced (IDs only).
    if (lost.length)
      console.warn(`dropping unsynced changes of ${lost.length}: ${lost.join(', ')}`);
    for (const { payload: p } of [...kept]) {
      if (p.type !== 'comment' || kept.some((o) => o.id === p.fields.item)) continue;
      const task = await this.storage.get(p.fields.item);
      if (task?.payload?.type !== 'item' || !going.has(task.id)) continue;
      const { id, spaceId, keyId, payload } = task;
      kept.push({ id, spaceId, keyId, payload, synced: task.synced ?? payload, at, context: true });
    }
    if (kept.length) await this.addRescued(kept);
  }

  /**
   * Records this device had changed when they were purged (a move elsewhere, Delete for good),
   * kept with those changes; repo/moved.ts brings a moved task's over to where it went.
   */
  rescued(): Promise<Rescued[]> {
    return this.queue<Rescued>(META_RESCUED);
  }

  /** Lets kept records go (rescued): brought over, or let go of by the user. */
  forgetRescued(ids: string[]): Promise<void> {
    const gone = new Set(ids);
    return this.updateQueue<Rescued>(META_RESCUED, (list) => list.filter((k) => !gone.has(k.id)));
  }

  /** Brings over what moves left behind, if a sync step found something to look at (movesToCheck). */
  private async rejoinMoved(): Promise<void> {
    if (!this.movesToCheck.size) return;
    const ids = this.movesToCheck;
    this.movesToCheck = new Set();
    try {
      await rejoinMoved(this, ids);
    } catch (e) {
      // Kept and left where they are: looked at again with the next sync that finds something.
      for (const id of ids) this.movesToCheck.add(id);
      console.warn('what a move left behind was not brought over', e);
    }
  }

  /**
   * Every record here encrypted as the server would store it, for a backup (backup.ts): all of
   * them, whatever a view has read. A server version that can't be read here (a newer client's)
   * goes in as it came. Records with neither (no key here yet) are left out and counted.
   */
  async backupRecords(): Promise<{ records: BackupRecord[]; skipped: number }> {
    if (!this.masterKey) throw new LockedError();
    const records: BackupRecord[] = [];
    let skipped = 0;
    let step = 0;
    for (const r of await this.storage.all()) {
      // Sodium is synchronous: let the page breathe now and then.
      if (++step % 500 === 0)
        await new Promise<void>((resolve) =>
          setTimeout(function syncBatchYield() {
            resolve();
          }, 0),
        );
      const profile = r.payload?.type === 'profile' && r.keyId === spaceKeyId(r.spaceId, 1);
      const key = r.payload
        ? ((await this.keyFor(r.keyId)) ?? (profile ? await this.profileKey(r.spaceId) : undefined))
        : undefined;
      if (key) {
        const address = { spaceId: r.spaceId, id: r.id, keyId: r.keyId };
        const ciphertext = await encryptJson(address, key, r.payload);
        records.push({ space_id: r.spaceId, id: r.id, key_id: r.keyId, ciphertext });
      } else if (r.pending) {
        const { space_id, id, key_id, ciphertext } = r.pending;
        records.push({ space_id, id, key_id, ciphertext });
      } else skipped++;
    }
    // Key records first: restoring needs them for everything else.
    records.sort((a, b) => Number(b.key_id === 'master') - Number(a.key_id === 'master'));
    return { records, skipped };
  }

  /**
   * Restores a backup's records (backup.ts) into this device's data, merged like a sync merges
   * the server's versions: nothing here is overwritten, newer values win field by field, and
   * whatever changed or is new goes out with the next sync. Needs the master key the backup was
   * made with (the engine's). `backup.userId` is the user who made it. For another user (a new
   * account: the server lost its data, or there was none) everything moves (`moveRecord`): the
   * personal space's records to this one's, under IDs derived from it, and each list to a new
   * space ID, as the server may still have the old one (another account's, or deleted, which a
   * push can't bring back); values naming the old user or spaces name the new ones.
   *
   * A list the user isn't in any more (left, removed, handed over and left, deleted), or for
   * another account one the user didn't own, comes back as a new list of the user's own
   * (HGEceSWA): same name, all its records, a new space ID and a new key, the user its owner;
   * the old list (someone else's, if anyone's) isn't touched, and nothing is pushed into a space
   * the server would refuse (that failed every push of the device for good). Whether the user is
   * still in a list is the last pull's word: before any (local mode) the lists keep their IDs.
   *
   * Left out: lists the user is still in but may only view (the list is still there to see),
   * profile spaces (the server makes a new one), records queued for purging here, and records
   * that can't be read (counted in `skipped`). `spaces` maps the backup's list IDs to the ones
   * they got here (attachments go to those).
   *
   * `opts.masterKey`: the master key the backup was made with, when it isn't this engine's (a
   * local profile's data added to an account that has keys of its own, VF8OYsDA): its records
   * are opened with it and kept here as this user's, so the next sync encrypts them under this
   * engine's key (the list keys stay: each list moves to a new space). `opts.join`: another
   * user's backup goes into an account that has data of its own, which it adds to and changes
   * nothing of: its settings stay out, and its Inbox's tasks and sections go into this account's
   * Inbox (under that Inbox's key) instead of making a second one, its "Personal" area's lists
   * into this account's "Personal" area the same way; those lists' own list, key, owner,
   * placement and notify records stay out. Without one of them here, the backup's comes as it is.
   * Restored again, it decides the same.
   */
  async restoreBackup(
    records: BackupRecord[],
    backup: { userId: string; spaces: Pick<SpaceInfo, 'id' | 'kind' | 'role'>[] },
    opts: { masterKey?: Uint8Array; join?: boolean } = {},
  ): Promise<{
    restored: number;
    unchanged: number;
    skipped: number;
    spaces: Record<string, string>;
    /** Joining: the backup's records that got new IDs here (theirs were taken), by their old ones */
    items: Record<string, string>;
  }> {
    if (!this.masterKey) throw new LockedError();
    // What the backup's own records (its key records among them) are opened with.
    const masterKey = opts.masterKey ?? this.masterKey;
    const from = backup.userId;
    const moving = from !== this.userId;
    const join = moving && !!opts.join;
    // Joining: the backup's Inbox and Personal area are found first, as what becomes of them
    // decides their key records'.
    const own = join ? await this.backupOwnLists(records, from, masterKey) : null;
    const listed = new Map((await this.spaces()).map((s) => [s.id, s]));
    // The server's word on which lists the user is in: none before the first pull.
    const pulled = (await this.storage.getMeta(META_SPACES)) != null;
    /** What becomes of a backup's space here: kept (moved, for another account), copied, or left out */
    const fate = async (spaceId: string): Promise<'keep' | 'copy' | null> => {
      if (spaceId === from) return 'keep';
      // A space the backup's device never synced was made there, by the user.
      const was = backup.spaces.find((s) => s.id === spaceId) ?? { kind: 'list', role: 'owner' };
      if (was.kind === 'profile') return null;
      if (moving) return was.role === 'owner' ? 'keep' : 'copy';
      const now = listed.get(spaceId);
      if (now) return now.kind === 'list' && now.role !== 'viewer' ? 'keep' : null;
      if (!pulled) return was.role === 'owner' ? 'keep' : null;
      // Made here since the last pull: not on the server yet.
      if ((await this.storage.get(spaceId))?.spaceId === spaceId) return 'keep';
      return 'copy';
    };
    // The backup's spaces and where they go here: for another account the same new ones each
    // time, so restoring it again (to retry its attachments) merges instead of copying.
    const moves = JSON.parse((await this.storage.getMeta(META_MOVES)) ?? '{}') as Record<
      string,
      Record<string, string>
    >;
    const moved = (moves[from] ??= {});
    /**
     * Joining: the backup's Inbox and Personal area that go into this account's (by their IDs),
     * with the key ID their records take there; decided once (joinedMark), so a restore again
     * decides the same.
     */
    const joined = new Map<string, string>();
    const joinKeys = new Map<string, string>();
    if (own) {
      const here = await this.ownLists();
      for (const [kind, fromList] of [
        ['inbox', own.inbox],
        ['area', own.area],
      ] as const) {
        if (!fromList) continue;
        const before = moved[fromList];
        let to: string | null = null;
        if (before) to = moved[joinedMark(fromList)] === before ? before : null;
        else if (here[kind] && (await this.currentKeyId(here[kind]))) {
          to = moved[fromList] = moved[joinedMark(fromList)] = here[kind];
        }
        const keyId = to && (await this.currentKeyId(to));
        if (!to || !keyId) continue;
        joined.set(fromList, to);
        joinKeys.set(fromList, keyId);
      }
    }
    /** A record of a backup's list itself that joins one here: left out (the one here stays) */
    const joinedOwn = (r: BackupRecord, p: Payload) =>
      (r.id === r.space_id && joined.has(r.id)) ||
      (p.type === 'key' && joined.has(p.spaceId)) ||
      ((p.type === 'owner' || p.type === 'placement' || p.type === 'notify') &&
        joined.has(p.fields.list));
    const spaces = new Map<string, string>([[from, this.personalSpace]]);
    /** The backup's lists that come back as new ones of the user's own (by their old IDs) */
    const copies = new Set<string>();
    const decided = new Set<string>([from]);
    for (const r of records) {
      if (decided.has(r.space_id)) continue;
      decided.add(r.space_id);
      const f = await fate(r.space_id);
      if (!f) continue;
      if (f === 'copy') copies.add(r.space_id);
      spaces.set(
        r.space_id,
        moving || f === 'copy' ? (moved[r.space_id] ??= await newId()) : r.space_id,
      );
    }
    if (moving || copies.size) await this.storage.setMeta(META_MOVES, JSON.stringify(moves));
    /**
     * Joining: what the backup's IDs become here. Its lists' records keep theirs, except one this
     * account has already in another space (a local profile restored from this account's backup,
     * VF8OYsDA), which gets a new one, so it comes over instead of being left out; values naming
     * it name the new one. Decided once, like the spaces.
     */
    const ids = new Map(spaces);
    const items: Record<string, string> = {};
    if (join) {
      const listed = records.filter(
        (r) => r.space_id !== from && r.id !== r.space_id && spaces.has(r.space_id),
      );
      const here = await this.storage.getMany(listed.map((r) => r.id));
      for (const [k, r] of listed.entries()) {
        const cur = here[k];
        if (!moved[r.id] && (!cur || cur.spaceId === spaces.get(r.space_id))) continue;
        const id = (moved[r.id] ??= await newId());
        items[r.id] = id;
        ids.set(r.id, id);
      }
      if (Object.keys(items).length) await this.storage.setMeta(META_MOVES, JSON.stringify(moves));
    }
    // Within the account only the copied lists' IDs change.
    const renamed = new Map([...copies].map((id) => [id, spaces.get(id)!]));
    const copiedTo = new Set(renamed.values());
    const purging = new Set((await this.queue<Purge>(META_PURGES)).map((p) => p.id));
    const deleting = new Set(await this.queue<string>(META_SPACE_DELETES));
    // The backup's list keys, from its key records: what its other records are opened with.
    const keys = new Map<string, Uint8Array>();
    let restored = 0;
    let unchanged = 0;
    let skipped = 0;
    const written: string[] = [];
    // Key records first: the others are opened with the keys in them.
    for (const group of [
      records.filter((r) => r.key_id === 'master'),
      records.filter((r) => r.key_id !== 'master'),
    ]) {
      const jobs: { r: BackupRecord; job: OpenJob }[] = [];
      for (const r of group) {
        const fits =
          r.key_id === 'master'
            ? r.space_id === from
            : parseKeyId(r.key_id)?.spaceId === r.space_id;
        const key =
          r.key_id === 'master'
            ? masterKey
            : (keys.get(r.key_id) ?? (moving ? undefined : await this.keyFor(r.key_id)));
        if (!fits || !spaces.has(r.space_id) || !key) {
          skipped++;
          continue;
        }
        const address = { spaceId: r.space_id, id: r.id, keyId: r.key_id };
        jobs.push({ r, job: { address, key, data: r.ciphertext } });
      }
      const opened: { r: BackupRecord; payload: Payload }[] = [];
      for (let start = 0; start < jobs.length; start += OPEN_BATCH) {
        const batch = jobs.slice(start, start + OPEN_BATCH);
        const results = await this.openRecords(batch.map((b) => b.job));
        results.forEach((res, k) => {
          if ('payload' in res) opened.push({ r: batch[k]!.r, payload: res.payload });
          else skipped++;
        });
      }
      const ready = new Map<string, { spaceId: string; keyId: string; payload: Payload }>();
      for (const { r, payload } of opened) {
        if (r.space_id !== from && isPersonalOnly(payload.type)) {
          skipped++;
          continue;
        }
        if (payload.type === 'key') {
          // A key of a list left out goes too.
          if (!spaces.has(payload.spaceId)) {
            skipped++;
            continue;
          }
          // A profile share's key opens no list's records (keyFor, tD53bfvE); a copy from an
          // app before then has lost its mark, not its place.
          const apart =
            payload.from === 'profile' ||
            r.id === (await profileKeyRecordId(this, payload.spaceId));
          if (!apart)
            keys.set(spaceKeyId(payload.spaceId, payload.version), await fromBase64(payload.key));
        }
        // Joining an account's data: its settings stay as they are, and the backup's Inbox goes
        // into the Inbox here (its key above still opens its tasks).
        if (joinedOwn(r, payload) || (join && payload.type === 'settings')) continue;
        // A copy gets a key of its own (below) and the user for its owner, and no members.
        if (
          (payload.type === 'key' && copies.has(payload.spaceId)) ||
          (payload.type === 'owner' && copies.has(payload.fields.list)) ||
          (payload.type === 'member' && copies.has(r.space_id))
        )
          continue;
        const next = moving
          ? await this.moveRecord(r, payload, from, ids)
          : renamed.size
            ? await this.renameRecord(r, payload, renamed)
            : { id: r.id, payload };
        if (!next || purging.has(next.id) || deleting.has(spaces.get(r.space_id)!)) {
          skipped++;
          continue;
        }
        const old = parseKeyId(r.key_id);
        const keyId = !old
          ? 'master'
          : joinKeys.has(old.spaceId)
            ? joinKeys.get(old.spaceId)!
            : copies.has(old.spaceId)
              ? spaceKeyId(spaces.get(old.spaceId)!, 1)
              : spaceKeyId(spaces.get(old.spaceId)!, old.version);
        // Its ID key, as a list made here would have: the old one is the other members' too.
        if (next.payload.type === 'list' && copiedTo.has(next.id))
          next.payload = {
            ...next.payload,
            fields: {
              ...next.payload.fields,
              idKey: await toBase64(await listIdKeyFor(await this.idKey(), next.id)),
            },
          };
        ready.set(next.id, { spaceId: spaces.get(r.space_id)!, keyId, payload: next.payload });
      }
      if (!ready.size) continue;
      for (const { payload } of ready.values()) this.hlc.receive(maxT(payload));
      // By ID: a storage transaction that's retried calls back again.
      const changed = new Set<string>();
      await this.storage.modify([...ready.keys()], (cur, id) => {
        const next = restoreOne(cur, ready.get(id)!, id);
        if (next) changed.add(id);
        else changed.delete(id);
        return next;
      });
      restored += changed.size;
      unchanged += ready.size - changed.size;
      written.push(...changed);
      await this.saveClock();
    }
    for (const id of copiedTo) await this.ownCopy(id);
    // A backup from before IDs were keyed has the legacy ones.
    await this.rekey((await this.storage.getMany(written)).filter((r) => !!r));
    spaces.delete(from);
    return { restored, unchanged, skipped, spaces: Object.fromEntries(spaces), items };
  }

  /**
   * The lists of a backup made by `from` that join this account's own (restoreBackup's join): its
   * Inbox (the list record marked as one that isn't deleted, the first by order, as the view picks
   * it) and its "Personal" area (ensurePersonalArea's, by its worked-out ID). Opens the backup's
   * key records and each list's own record for it, with `masterKey` (the backup's).
   */
  private async backupOwnLists(
    records: BackupRecord[],
    from: string,
    masterKey: Uint8Array,
  ): Promise<{ inbox: string | null; area: string | null }> {
    const open = async (jobs: OpenJob[]) => {
      const out: OpenResult[] = [];
      for (let start = 0; start < jobs.length; start += OPEN_BATCH)
        out.push(...(await this.openRecords(jobs.slice(start, start + OPEN_BATCH))));
      return out;
    };
    const job = (r: BackupRecord, key: Uint8Array): OpenJob => ({
      address: { spaceId: r.space_id, id: r.id, keyId: r.key_id },
      key,
      data: r.ciphertext,
    });
    const keys = new Map<string, Uint8Array>();
    const master = records.filter((r) => r.key_id === 'master' && r.space_id === from);
    for (const res of await open(master.map((r) => job(r, masterKey)))) {
      const p = 'payload' in res ? res.payload : null;
      if (p?.type === 'key' && p.from !== 'profile')
        keys.set(spaceKeyId(p.spaceId, p.version), await fromBase64(p.key));
    }
    const lists = records.filter(
      (r) => r.id === r.space_id && r.space_id !== from && keys.has(r.key_id),
    );
    const opened = (await open(lists.map((r) => job(r, keys.get(r.key_id)!)))).map((res, k) => ({
      id: lists[k]!.id,
      payload: 'payload' in res ? res.payload : null,
    }));
    const areas = await personalAreaIds(masterKey, from);
    return { inbox: firstInbox(opened), area: firstArea(opened, areas) };
  }

  /** This user's Inbox and "Personal" area here, as the app finds them, if there are */
  private async ownLists(): Promise<{ inbox: string | null; area: string | null }> {
    const lists = (await this.storage.listRecords()).filter((r) => r.id === r.spaceId);
    const oldKey = await this.oldIdKey();
    const areas = [
      await personalAreaId(this, this.personalSpace),
      ...(oldKey ? await oldPersonalAreaIds(oldKey, this.personalSpace) : []),
    ];
    return { inbox: firstInbox(lists), area: firstArea(lists, areas) };
  }

  /**
   * A list restored as a copy (restoreBackup), once its list record is here: a new key of its own
   * (version 1; the old one is known to whoever else was in it) and the user for its owner.
   * Nothing if it has both already (restored again).
   */
  private async ownCopy(listId: string): Promise<void> {
    const list = await this.storage.get(listId);
    if (list?.spaceId !== listId || list.payload?.type !== 'list') return;
    const keyRef = {
      spaceId: this.personalSpace,
      id: await this.keyRecordId(listId, 1),
      keyId: 'master',
    };
    if (!(await this.storage.get(keyRef.id))?.payload) {
      const key = await toBase64(await generateKey());
      const t = this.now();
      await this.write(
        keyRef,
        (cur) =>
          cur ?? { type: 'key', schema: PAYLOAD_SCHEMA, spaceId: listId, version: 1, key, t },
      );
    }
    const ownerId = await ownerRecordId(this, listId);
    if (!(await this.storage.get(ownerId))?.payload) {
      const t = this.editClock()('');
      await this.write(
        { spaceId: this.personalSpace, id: ownerId, keyId: 'master' },
        (cur) =>
          cur ?? {
            type: 'owner',
            schema: PAYLOAD_SCHEMA,
            t,
            fields: { list: listId, user: this.personalSpace },
          },
      );
    }
  }

  /**
   * A record of a backup restored into the same account where some lists come back as copies
   * (restoreBackup): values naming a copied list name its copy; the list's record takes the copy's
   * ID, and personal records whose ID is derived from a list (placements, notify marks) get the
   * copy's.
   */
  private async renameRecord(
    r: BackupRecord,
    payload: Payload,
    renamed: Map<string, string>,
  ): Promise<{ id: string; payload: Payload }> {
    const swap = (x: unknown): unknown =>
      typeof x === 'string'
        ? (renamed.get(x) ?? x)
        : Array.isArray(x)
          ? x.map(swap)
          : x && typeof x === 'object'
            ? Object.fromEntries(Object.entries(x).map(([k, val]) => [k, swap(val)]))
            : x;
    const p = swap(payload) as Payload;
    if (r.space_id !== this.personalSpace) return { id: renamed.get(r.id) ?? r.id, payload: p };
    if (
      (payload.type === 'placement' || payload.type === 'notify') &&
      (p.type === 'placement' || p.type === 'notify') &&
      renamed.has(payload.fields.list)
    ) {
      const id = p.type === 'placement' ? placementRecordId : notifyRecordId;
      return { id: await id(this, p.fields.list), payload: p };
    }
    return { id: r.id, payload: p };
  }

  /**
   * A record of a backup made under another user ID, as this user's (restoreBackup): values
   * equal to the old user or space IDs (assignee, createdBy, a list's parent, a placement's
   * list, a key's space, ...) become the new ones; a list's record takes its space's new ID, and
   * records whose ID is derived (keys, settings, placements, ...) get theirs from the new values.
   * Ones about the old server's users (contacts, agents, other users' lists and who's in a shared
   * list), sync positions (seen) and devices are dropped (null).
   */
  private async moveRecord(
    r: BackupRecord,
    payload: Payload,
    from: string,
    spaces: Map<string, string>,
  ): Promise<{ id: string; payload: Payload } | null> {
    const me = this.personalSpace;
    const swap = (x: unknown): unknown =>
      typeof x === 'string'
        ? (spaces.get(x) ?? x)
        : Array.isArray(x)
          ? x.map(swap)
          : x && typeof x === 'object'
            ? Object.fromEntries(Object.entries(x).map(([k, val]) => [k, swap(val)]))
            : x;
    const p = swap(payload) as Payload;
    // A habit's log, in any space: its ID is derived from the user's, which rekey works out
    // once it's in (in a list, with the list's ID key).
    if (p.type === 'habitLog') return { id: r.id, payload: p };
    // Who's in a shared list, by the old server's user IDs.
    if (p.type === 'member') return null;
    if (r.space_id !== from) return { id: spaces.get(r.id) ?? r.id, payload: p };
    const f = (p as { fields?: Record<string, unknown> }).fields ?? {};
    const str = (k: string) => (typeof f[k] === 'string' ? (f[k] as string) : null);
    switch (p.type) {
      // Addresses invited on the old server (invited) too: its pending shares aren't here.
      case 'contact':
      case 'agent':
      case 'seen':
      case 'looked':
      case 'device':
      case 'invited':
      case 'expected':
        return null;
      case 'key':
        // A profile's key, like the contact that names it, is about the old server's users.
        if (p.from === 'profile') return null;
        return { id: await keyRecordId(this, p.spaceId, p.version), payload: p };
      case 'settings':
        return { id: await settingsRecordId(this), payload: p };
      case 'owner':
        // Who owns another user's list is about the old server's users.
        if (str('user') !== me) return null;
      // falls through
      case 'placement':
      case 'notify': {
        const list = str('list');
        if (!list) return null;
        const id =
          p.type === 'placement'
            ? placementRecordId
            : p.type === 'owner'
              ? ownerRecordId
              : notifyRecordId;
        return { id: await id(this, list), payload: p };
      }
      case 'habitPrefs':
        return { id: await habitPrefsRecordId(this, p.fields.habit), payload: p };
      case 'read':
      case 'follow':
      case 'reminderSeen': {
        const item = str('item');
        if (!item) return null;
        const id =
          p.type === 'read'
            ? readRecordId
            : p.type === 'follow'
              ? followRecordId
              : reminderSeenRecordId;
        return { id: await id(this, item), payload: p };
      }
      default:
        // Records with random IDs (templates, habits, filters, ...).
        return { id: r.id, payload: p };
    }
  }

  /**
   * Whether a pull has gone through to its last page here once: until then this account's data
   * may be here only in part (restoreBackup's join needs its Inbox and Personal area known).
   */
  async pulledAll(): Promise<boolean> {
    return !!(await this.storage.getMeta(META_PULLED));
  }

  /** How far this device has pulled each space (server seq by space ID): what seen records hold. */
  async cursors(): Promise<Record<string, number>> {
    const saved = await this.storage.getMeta(META_CURSORS);
    return saved ? (JSON.parse(saved) as Record<string, number>) : {};
  }

  /** Pulls, then pushes until nothing is left. Calls during a sync fold into one follow-up run. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (!this.masterKey) return Promise.reject(new LockedError());
    this.running = (async () => {
      this.onStatus?.('syncing');
      try {
        this.pausedSpaces.clear();
        this.heldPurges.clear();
        this.fullSpaces.clear();
        await this.personalRekeyed;
        do {
          this.again = false;
          await this.pull();
          // Key records moved to their keyed IDs: once more, so what waited for them is read
          // (a first pull stores them under the old IDs, where keyFor doesn't look).
          const listsMoved = await this.rekeyLists();
          if ((await this.rekeyReceived()) || listsMoved) this.again = true;
          await this.rejoinMoved();
          await this.push();
          // A push that found records purged: once more, so their changes go where they went.
          if (this.movesToCheck.size) this.again = true;
        } while (this.again);
        this.onPaused?.([...this.pausedSpaces]);
        this.onFull?.([...this.fullSpaces]);
        this.onStatus?.('idle');
      } catch (err) {
        this.onStatus?.('error', err);
        throw err;
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  /**
   * Whether a sync would push something: edits, history, purges or list deletions made here.
   * Not records of lists the last sync found paused or full (they stay here until the plan syncs
   * or there's room), nor of lists the user may only view (`pushTargets`), nor history it holds
   * back still (`pushRecords`).
   */
  async hasChangesToPush(): Promise<boolean> {
    await this.historyWritten();
    if ((await this.queue(META_PURGES)).length || (await this.queue(META_SPACE_DELETES)).length)
      return true;
    const now = this.wall();
    const dirty = await this.storage.dirty();
    const { writable, unsure } = await this.pushTargets(dirty);
    return dirty.some((r) => {
      if (this.held(r.spaceId)) return false;
      // Not records in a list the user may only view; a sync settles the unsure ones.
      if (!writable(r.spaceId) && !unsure.includes(r.spaceId)) return false;
      const p = r.payload;
      return (
        !(p?.type === 'log' && r.seq === 0 && !this.flushNext) ||
        chunkRipe(p, now, this.historyHoldMs)
      );
    });
  }

  private async pull(): Promise<void> {
    const saved = await this.storage.getMeta(META_CURSORS);
    let cursors = saved ? (JSON.parse(saved) as Record<string, number>) : {};
    let known = Object.keys(cursors);
    let epoch = await this.storage.getMeta(META_EPOCH);
    let spaces: string[];
    let startedOver = false;
    for (;;) {
      const page = await this.transport.pull(cursors, epoch);
      if (page.trash) this.serverMarks = true;
      if (page.restart && !startedOver) {
        // Same epoch, but the server is behind this device: start over, this device only.
        startedOver = true;
        known = page.mirror ? await this.discard() : await this.restart(page.spaces);
        cursors = {};
        continue;
      }
      if (page.epoch && page.epoch !== epoch) {
        // The first epoch this device hears of: its cursors are from it (servers had one all
        // along, they just didn't say). A new one: the database went back in time.
        const restarted = epoch !== undefined;
        if (restarted) {
          // A mirror's database was replaced by a fresh copy: take it as it is.
          known = page.mirror ? await this.discard() : await this.restart(page.spaces, true);
          cursors = {};
        }
        epoch = page.epoch;
        await this.storage.setMeta(META_EPOCH, epoch);
        // That page answered cursors from before: ask again from the start.
        if (restarted) continue;
      }
      const [began, held] = [this.wall(), this.heldMs];
      await this.receive(page.records);
      await this.logPurges(await this.dropPurged(page.purged));
      const applied = Math.max(0, this.wall() - began - (this.heldMs - held));
      const p = this.pulled;
      p.pages++;
      if (!page.records.length) p.empty++;
      p.records += page.records.length;
      p.applyMs += applied;
      p.applyMaxMs = Math.max(p.applyMaxMs, applied);
      // Every page lists all the spaces the user is in. One this device knew (had a cursor for)
      // and that's gone now was deleted, or the user left or was removed: dropped before this
      // page's cursors, which no longer name it, are saved. So a pull that breaks off on a later
      // page, or a drop that fails, still finds it gone next time (0pTdpHbX). Owned ones were
      // deleted (an owner can't leave): remembered in case a restore brings them back.
      spaces = page.spaces.map((s) => s.id);
      const gone = known.filter((id) => !spaces.includes(id));
      if (gone.length) {
        const owned = new Set(
          (await this.spaces()).filter((s) => s.role === 'owner').map((s) => s.id),
        );
        for (const id of gone) await this.dropSpace(id, true);
        await this.logSpaceDeletes(gone.filter((id) => owned.has(id)));
      }
      await this.storage.setMeta(META_SPACES, JSON.stringify(page.spaces));
      // A server without the tag (rolled back) must not leave an old one behind.
      await this.storage.setMeta(META_SHARES, JSON.stringify(page.shares ?? null));
      // Never back down (crypto review Y-E): a server that says an older generation would keep a
      // silent key swap in reserve for every pin made meanwhile.
      const identity = Math.max(page.identity ?? 1, await this.identityEpoch());
      await this.storage.setMeta(META_IDENTITY, String(identity));
      // The server returns a cursor for every space the user is in; spaces left drop out.
      cursors = page.cursors;
      await this.storage.setMeta(META_CURSORS, JSON.stringify(cursors));
      known = Object.keys(cursors);
      if (!page.more) break;
    }
    await this.storage.setMeta(META_PULLED, '1');
    // Deletions queued for spaces the user isn't in (any more) can't go out, and needn't.
    await this.unqueueDeletions((space) => !spaces.includes(space));
    await this.retryPending();
  }

  /**
   * The server is a mirror (PullResponse.mirror) and its database was replaced by a new copy of
   * another server's: everything here goes, unsynced changes and the deletion logs too, and the
   * pull that follows brings the copy. Pushing them back, as `restart` does, would bring back
   * what the other server deleted since the last copy. Returns the spaces a pull may drop as gone
   * (none: nothing is left here).
   */
  private async discard(): Promise<string[]> {
    // History still being written for changes made here goes too.
    await this.logging;
    this.openChunks.clear();
    await this.storage.remove((await this.storage.all()).map((r) => r.id));
    await this.storage.setMeta(META_CURSORS, '{}');
    await this.storage.setMeta(META_SPACES, '[]');
    await this.storage.setMeta(META_PULLED, '');
    for (const key of [
      META_PURGES,
      META_SPACE_DELETES,
      META_PURGE_LOG,
      META_SPACE_DELETE_LOG,
      META_MOVE_BASES,
      META_FORGETS,
      META_FILES_AFTER_RESTART,
      META_FILES_TO_CHECK,
      // The copy has no reminder schedule: upload it again.
      META_REMINDERS_UPLOADED,
    ])
      await this.storage.setMeta(key, '');
    return [];
  }

  /**
   * The server's database went back in time (a restored dump, docs/architecture.md "Sync
   * epoch"): its seqs and the cursors here no longer match. Every record here starts over at seq
   * 0 and dirty, so the next pull merges the server's version in (by the fields' HLC times, not
   * the old synced base, which the server's older text would undo) and what the server lost or
   * has older goes out again; what's the same comes out clean. Spaces the server doesn't list:
   * kept here (pushed again, which creates them) where this user owned them, else dropped (their
   * owner pushes them again). Returns the spaces that a pull may drop as gone (none).
   */
  private async restart(listed: SpaceInfo[], newEpoch = false): Promise<string[]> {
    const before = await this.spaces();
    const now = new Set(listed.map((s) => s.id));
    // What was changed in them here and never synced is kept (Rescued), as with any drop the
    // server's word makes (crypto review Y-G).
    for (const s of before)
      if (!now.has(s.id) && s.role !== 'owner') await this.dropSpace(s.id, true);
    // Seen (and looked) marks hold seqs of the old history, above the new one's (zDck8KMp): deleted for good,
    // here and on the server, so news below them isn't taken as seen. The new epoch's marks get
    // other IDs (seenRecordId). Not on a restart within an epoch: its marks would keep their IDs.
    if (newEpoch) {
      const seen = (await this.storage.all()).filter(
        (r) => r.payload?.type === 'seen' || r.payload?.type === 'looked',
      );
      if (seen.length) await this.purge(seen.map((r) => r.id));
    }
    const ids = (await this.storage.all()).map((r) => r.id);
    await this.storage.modify(ids, (cur) =>
      cur
        ? {
            ...cur,
            seq: 0,
            synced: null,
            dirty: cur.payload ? true : cur.dirty,
            rev: cur.rev + 1,
          }
        : undefined,
    );
    await this.storage.setMeta(META_CURSORS, '{}');
    // The dump still has what was deleted for good since: queue it all again, so the pull leaves
    // it out and the next push deletes it once more (refused ones are just dropped).
    const purges = await this.deletionLog<Purge>(META_PURGE_LOG);
    await this.updateQueue<Purge>(META_PURGES, (queue) => {
      const queued = new Set(queue.map((p) => p.id));
      return [
        ...queue,
        ...purges.filter((p) => !queued.has(p.id)).map(({ space_id, id }) => ({ space_id, id })),
      ];
    });
    const deletes = (await this.deletionLog<{ id: string }>(META_SPACE_DELETE_LOG)).map(
      (d) => d.id,
    );
    await this.updateQueue<string>(META_SPACE_DELETES, (queue) => [
      ...queue,
      ...deletes.filter((id) => !queue.includes(id)),
    ]);
    // Legacy derived IDs the dump may have again come in the full pull and are moved and
    // forgotten once more, at the seqs it has now; so are its tombstones under them.
    await this.storage.setMeta(META_FORGETS, '[]');
    await this.storage.setMeta(META_FORGET_TOMBSTONES, '1');
    // The dump has no row for files uploaded since: they 404 until a device uploads them again.
    await this.storage.setMeta(META_FILES_AFTER_RESTART, '1');
    // The server's reminder schedule is the dump's: upload it again (gP07sTwa).
    await this.storage.setMeta(META_REMINDERS_UPLOADED, '');
    return [];
  }

  /** The server's sync epoch this device's seqs belong to; undefined before it heard of one. */
  async epoch(): Promise<string | undefined> {
    return (await this.storage.getMeta(META_EPOCH)) || undefined;
  }

  /** Whether attachments may be missing on the server since a restart (restoreFiles, repo.ts). */
  async filesAfterRestart(): Promise<boolean> {
    return (await this.storage.getMeta(META_FILES_AFTER_RESTART)) === '1';
  }

  /** The attachments restoreFiles could upload are back on the server. */
  async filesRestored(): Promise<void> {
    await this.storage.setMeta(META_FILES_AFTER_RESTART, '');
  }

  /** Files whose record reached the server late, to look for there (META_FILES_TO_CHECK). */
  filesToCheck(): Promise<FileCheck[]> {
    return this.queue<FileCheck>(META_FILES_TO_CHECK);
  }

  /** These files were looked for (restoreFiles): off the list. */
  filesChecked(ids: string[]): Promise<void> {
    const done = new Set(ids);
    return this.updateQueue<FileCheck>(META_FILES_TO_CHECK, (queue) =>
      queue.filter((f) => !done.has(f.id)),
    );
  }

  /**
   * After a push the server took: the files of records it got for the first time whose
   * attachments were added a while ago (FILE_CHECK_AFTER_MS). Uploaded before their record, they
   * were on the server without one all that time (a refused or paused push, a list at its quota,
   * an app too old to sync) and its cleanup may have deleted them (hlkvLLvN).
   */
  private async checkFilesOf(pushed: LocalRecord[]): Promise<void> {
    const before = this.wall() - FILE_CHECK_AFTER_MS;
    const checks: FileCheck[] = [];
    for (const r of pushed) {
      const p = r.payload;
      if (r.seq !== 0 || (p?.type !== 'item' && p?.type !== 'comment')) continue;
      for (const [id, { fields: a }] of Object.entries(p.fields.attachments ?? {})) {
        const added = Date.parse(a.addedAt);
        if (!a.deletedAt && !(added > before)) checks.push({ space: r.spaceId, id, item: r.id });
      }
    }
    if (!checks.length) return;
    const ids = new Set(checks.map((c) => c.id));
    await this.updateQueue<FileCheck>(META_FILES_TO_CHECK, (queue) => [
      ...queue.filter((f) => !ids.has(f.id)),
      ...checks,
    ]);
  }

  /** The deletion log `key` holds, without entries older than DELETION_LOG_MS. */
  private async deletionLog<T>(key: string): Promise<(T & { at: number })[]> {
    const since = this.wall() - DELETION_LOG_MS;
    return (await this.queue<T & { at: number }>(key)).filter((e) => e.at >= since);
  }

  /** Adds entries to a deletion log (the newest time wins for an ID), pruning old ones. */
  private async addToLog<T extends { id: string }>(key: string, entries: T[]): Promise<void> {
    if (entries.length === 0) return;
    const at = this.wall();
    const since = at - DELETION_LOG_MS;
    const ids = new Set(entries.map((e) => e.id));
    await this.updateQueue<T & { at: number }>(key, (log) => [
      ...log.filter((e) => e.at >= since && !ids.has(e.id)),
      ...entries.map((e) => ({ ...e, at })),
    ]);
  }

  private logPurges(purges: Purge[]): Promise<void> {
    return this.addToLog(META_PURGE_LOG, purges);
  }

  private logSpaceDeletes(ids: string[]): Promise<void> {
    return this.addToLog(
      META_SPACE_DELETE_LOG,
      ids.map((id) => ({ id })),
    );
  }

  private async push(): Promise<void> {
    await this.historyWritten();
    const flush = this.flushNext;
    await this.pushRecords(flush);
    if (flush) this.flushNext = false;
    await this.pushForgets();
  }

  /**
   * Moves the personal space's records off legacy derived IDs, once (later ones come in pulls:
   * rekeyReceived). Never throws: reads of the personal space wait for it.
   */
  private async rekeyPersonal(): Promise<void> {
    try {
      if ((await this.storage.getMeta(META_KEYED_IDS)) === KEYED_IDS) return;
      await this.rekey(await this.storage.bySpace(this.personalSpace));
    } catch (err) {
      console.warn('moving records to keyed IDs failed', err);
    }
  }

  /**
   * The lists' member and habit log records too, once, after the first pull: a list may have its
   * ID key from another member's device already, which this one would otherwise race.
   */
  private async rekeyLists(): Promise<boolean> {
    if ((await this.storage.getMeta(META_KEYED_IDS)) === KEYED_IDS) return false;
    const movedKeys = await this.rekey(await this.storage.all());
    await this.storage.setMeta(META_KEYED_IDS, KEYED_IDS);
    // The personal space's tombstones under legacy IDs go too, once this device has pulled.
    await this.storage.setMeta(META_FORGET_TOMBSTONES, '1');
    return movedKeys;
  }

  /**
   * The records a sync step brought that may belong elsewhere (receive): under legacy IDs (from
   * a device that hasn't moved them yet, or a forget that came back), and the member and habit
   * log records of lists whose ID key or such records came in (a viewer's old copies go once
   * the new ones are here).
   */
  private async rekeyReceived(): Promise<boolean> {
    if (!this.rekeyCandidates.size && !this.rekeySpaces.size) return false;
    const ids = [...this.rekeyCandidates];
    const spaces = [...this.rekeySpaces];
    this.rekeyCandidates.clear();
    this.rekeySpaces.clear();
    const records = new Map<string, LocalRecord>();
    for (const r of await this.storage.getMany(ids)) if (r) records.set(r.id, r);
    for (const space of spaces)
      for (const r of await this.storage.bySpace(space)) records.set(r.id, r);
    return await this.rekey([...records.values()]);
  }

  /**
   * Moves records to the IDs they belong under (rekey.ts canonicalId): those under legacy derived
   * IDs (unkeyed hashes of public values the server could work out and match between people) to
   * keyed ones, and a list's member and habit log records to where its ID key puts them. Each is
   * merged into the record there (written, if there's none), then removed here, and deleted on
   * the server for good once its replacement is there (pushForgets): nothing goes before its
   * content is in the new one. A tombstone would keep the old ID, so those of earlier generations
   * are forgotten, not purged. In lists this device may only view, it writes nothing: an old copy goes once the
   * new one has come from someone who may. True if a key record moved (records waiting for its
   * key can be read now).
   */
  private async rekey(records: LocalRecord[]): Promise<boolean> {
    const todo = records.filter((r) => r.payload && mayNeedRekey(r));
    if (!todo.length) return false;
    let movedKeys = false;
    const lists = new Set(
      todo.filter((r) => r.spaceId !== this.personalSpace).map((r) => r.spaceId),
    );
    const listKeys = new Map<string, Uint8Array | null>();
    // Where member and habit log records still have legacy IDs, the list gets an ID key first.
    for (const id of lists) {
      const legacy = todo.some((r) => r.spaceId === id && isOldDerivedId(r.id));
      listKeys.set(id, await this.listIdKey(id, { create: legacy }));
    }
    if (!this.masterKey) throw new LockedError();
    const ctx = {
      personalSpace: this.personalSpace,
      idKey: await this.idKey(),
      oldIdKey: await deriveOldIdKey(this.masterKey),
      epoch: await this.epoch(),
      listIdKey: (id: string) => Promise.resolve(listKeys.get(id) ?? null),
    };
    const writable = await this.mayWrite();
    for (const r of todo) {
      const payload = r.payload!;
      const to = await canonicalId(ctx, { spaceId: r.spaceId, id: r.id, payload });
      if (to === null || to === r.id) continue;
      const canWrite = writable(r.spaceId);
      if (to !== 'drop') {
        if (canWrite) {
          const keyId =
            r.spaceId === this.personalSpace
              ? r.keyId
              : ((await this.currentKeyId(r.spaceId)) ?? r.keyId);
          await this.storage.modify([to], (cur) =>
            restoreOne(cur, { spaceId: r.spaceId, keyId, payload }, to),
          );
          if (payload.type === 'key') movedKeys = true;
        } else {
          const there = await this.storage.get(to);
          if (!(there?.spaceId === r.spaceId && there.seq > 0)) continue;
        }
      }
      if (r.seq > 0 && canWrite) {
        if (isOldDerivedId(r.id)) {
          const forget: Forget = {
            space_id: r.spaceId,
            id: r.id,
            seq: r.seq,
            ...(to !== 'drop' ? { to } : {}),
          };
          await this.updateQueue<Forget>(META_FORGETS, (queue) => [
            ...queue.filter((f) => f.id !== r.id),
            forget,
          ]);
        } else {
          await this.updateQueue<Purge>(META_PURGES, (queue) =>
            queue.some((q) => q.id === r.id)
              ? queue
              : [...queue, { space_id: r.spaceId, id: r.id }],
          );
        }
      }
      await this.storage.remove([r.id]);
    }
    await this.saveClock();
    return movedKeys;
  }

  /**
   * Moves dirty records under legacy derived IDs before a push: written after this device moved
   * its records (rekeyPersonal), by a build from before keyed IDs on the same storage (an old tab
   * left open next to an updated one, DWeeKF6U). The server refuses them in the personal space,
   * which stopped every push for good; moved, their changes go out under the keyed IDs. Never
   * throws: one that can't move stays here, and the push leaves it out. True if any moved.
   */
  private async rekeyDirty(dirty: LocalRecord[]): Promise<boolean> {
    // Only the personal space's: a list's wait for a pull (rekeyLists), and the server takes them.
    const legacy = dirty.filter(
      (r) => r.spaceId === this.personalSpace && isOldDerivedId(r.id) && mayNeedRekey(r),
    );
    if (!legacy.length) return false;
    try {
      await this.rekey(legacy);
    } catch (err) {
      console.warn('moving records to keyed IDs failed', err);
    }
    return true;
  }

  /**
   * Deletes records moved off legacy IDs (rekey) on the server, once their replacements are there
   * (pushed: a seq and nothing unsent), and once the personal space's tombstones under legacy
   * IDs up to this device's cursor. A record written since the seq this device saw comes back as
   * a conflict and is moved again (its changes go to the new record too).
   */
  private async pushForgets(): Promise<void> {
    const forget = this.transport.forget?.bind(this.transport);
    if (!forget) return;
    const queue = await this.queue<Forget>(META_FORGETS);
    const targets = new Map(
      (await this.storage.getMany(queue.flatMap((f) => (f.to ? [f.to] : [])))).flatMap((r) =>
        r ? [[r.id, r]] : [],
      ),
    );
    const ready = queue.filter((f) => {
      if (!f.to) return true;
      const r = targets.get(f.to);
      // Gone here (purged since, or its space): nothing to wait for.
      return !r || (r.seq > 0 && !r.dirty);
    });
    let tombstones = (await this.storage.getMeta(META_FORGET_TOMBSTONES)) === '1';
    while (ready.length || tombstones) {
      const batch = ready.splice(0, MAX_PUSH_RECORDS);
      const cursor = (await this.cursors())[this.personalSpace];
      let res;
      try {
        res = await forget({
          records: batch.map(({ space_id, id, seq }) => ({ space_id, id, seq })),
          ...(tombstones && cursor ? { tombstones: cursor } : {}),
        });
      } catch (err) {
        // A server from before forgetting (a release's app can come out before its server is
        // deployed): the old records stay there and in the queue, for when it can.
        if (err instanceof HttpError && err.status === 404) return;
        throw err;
      }
      const done = new Set([...res.forgotten.map((f) => f.id), ...res.conflicts.map((c) => c.id)]);
      await this.updateQueue<Forget>(META_FORGETS, (q) => q.filter((f) => !done.has(f.id)));
      if (tombstones) {
        await this.storage.setMeta(META_FORGET_TOMBSTONES, '');
        tombstones = false;
      }
      // Written since: back here, moved again with its changes, and forgotten in another round.
      if (res.conflicts.length) {
        await this.receive(res.conflicts);
        await this.rekeyReceived();
        this.again = true;
      }
    }
  }

  /**
   * Which spaces a push may send dirty records of: the personal space, the spaces the last pull
   * listed (not those the user may only view), and lists made here that never reached the server
   * (nothing in them came from it). The server refuses a push with a record in a space the user
   * can't write as a whole (403), so one stray record would stop every change from syncing. A
   * space neither listed nor new here holds records from the server (a list deleted, or one the
   * user was removed from, that a pull broken off before 0pTdpHbX's fix left behind; or one
   * pushed since the last pull): `unsure`, for the next pull to say whether it's still there.
   */
  private async pushTargets(
    dirty: LocalRecord[],
  ): Promise<{ writable: (spaceId: string) => boolean; unsure: string[] }> {
    const listed = new Map((await this.spaces()).map((s) => [s.id, s.role]));
    const fresh = new Map<string, boolean>();
    for (const r of dirty)
      if (r.spaceId !== this.personalSpace && !listed.has(r.spaceId) && !fresh.has(r.spaceId))
        fresh.set(r.spaceId, !(await this.storage.bySpace(r.spaceId)).some((x) => x.seq > 0));
    return {
      writable: (id) =>
        id === this.personalSpace ||
        (listed.has(id) ? listed.get(id) !== 'viewer' : fresh.get(id) === true),
      unsure: [...fresh].flatMap(([id, isNew]) => (isNew ? [] : [id])),
    };
  }

  /** Whether the server left this space's records out in this sync (paused or full): they wait. */
  private held(spaceId: string): boolean {
    return this.pausedSpaces.has(spaceId) || this.fullSpaces.has(spaceId);
  }

  private async pushRecords(flush: boolean): Promise<void> {
    await this.backfillTrashMarks();
    await this.pushDeletions();
    await this.pushRecordRounds(flush);
    // Moves' purges that waited for their copies, pushed just now.
    await this.pushDeletions();
  }

  private async pushRecordRounds(flush: boolean): Promise<void> {
    const now = this.wall();
    for (let round = 0; round < MAX_PUSH_ROUNDS; round++) {
      let dirty = await this.storage.dirty();
      if (await this.rekeyDirty(dirty)) dirty = await this.storage.dirty();
      const { writable, unsure } = await this.pushTargets(dirty);
      if (unsure.length) {
        // Known to the pull that follows within this sync: it drops them if they're gone, and
        // lists them (so they go out) if not.
        await this.knowSpaces(unsure);
        this.again = true;
      }
      const prepared: { record: PushRecord; local: LocalRecord }[] = [];
      const keyReady = new Map<string, boolean>();
      const newest = new Map<string, string | undefined>();
      // Comments' tasks and habit records' habits, for their trash mark.
      const dirtyById = new Map(dirty.map((r) => [r.id, r]));
      const parentOf = async (id: string) => dirtyById.get(id) ?? (await this.storage.get(id));
      for (const local of dirty) {
        if (this.held(local.spaceId) || !writable(local.spaceId)) continue;
        // One rekeyDirty couldn't move: the server would refuse the whole push for it.
        if (local.spaceId === this.personalSpace && isOldDerivedId(local.id)) continue;
        const keyId = await this.pushKeyId(local, newest);
        let ready = keyReady.get(keyId);
        if (ready === undefined) keyReady.set(keyId, (ready = await this.keyOnServer(keyId)));
        if (!ready) continue;
        // Activity history waits on the device a while, so it goes as a few records a day.
        const p = local.payload;
        if (p?.type === 'log' && local.seq === 0 && !flush) {
          if (!chunkRipe(p, now, this.historyHoldMs)) continue;
          if (this.openChunks.get(local.spaceId) === local.id)
            this.openChunks.delete(local.spaceId);
        }
        const of = trashParentId(local);
        const trashed = trashMark(local, of ? await parentOf(of) : undefined);
        const record = await this.encryptForPush(local, keyId, trashed);
        if (record) prepared.push({ record, local });
      }
      // Only records whose list key is unknown yet are left: nothing to do until a pull brings it.
      if (prepared.length === 0) return;
      // Split by count and by size, so no request exceeds the server's limits.
      let batch: typeof prepared = [];
      let bytes = 0;
      for (const p of prepared) {
        const size = p.record.ciphertext.length;
        if (batch.length && (batch.length >= MAX_PUSH_RECORDS || bytes + size > MAX_PUSH_BYTES)) {
          await this.pushBatch(batch);
          batch = [];
          bytes = 0;
        }
        batch.push(p);
        bytes += size;
      }
      if (batch.length) await this.pushBatch(batch);
    }
  }

  /** Sends queued purges and space deletions. */
  private async pushDeletions(): Promise<void> {
    for (;;) {
      const queued = await this.queue<QueuedPurge>(META_PURGES);
      const waiting = await this.copiesNotPushed(queued);
      const purges = queued
        .filter((p) => !this.heldPurges.has(p.id) && !waiting.has(p.id))
        .slice(0, MAX_PUSH_RECORDS)
        .map(({ copies: _, ...p }) => p);
      const spaces = (await this.queue<string>(META_SPACE_DELETES)).slice(
        0,
        MAX_PUSH_SPACE_DELETES,
      );
      if (purges.length === 0 && spaces.length === 0) return;
      const res = await this.transport.push({ records: [], purges, delete_spaces: spaces });
      // A move's purge of a record written since the version it copied: what changed goes to
      // the copy, and the purge goes again, of the version now known. One whose newer version
      // this device can't read yet waits for the next sync, of the version it copied.
      const unread = await this.keepForMoved(res.conflicts);
      for (const id of unread) this.heldPurges.add(id);
      const again = new Map(res.conflicts.map((r) => [r.id, r.seq]));
      await this.updateQueue<Purge>(META_PURGES, (queue) =>
        queue.map((p) =>
          again.has(p.id) && !unread.has(p.id) ? { ...p, base_seq: again.get(p.id)! } : p,
        ),
      );
      // Purges queued meanwhile stay queued.
      const sentPurges = new Set(purges.filter((p) => !again.has(p.id)).map((p) => p.id));
      for (const id of sentPurges) this.purgedHere.delete(id);
      await this.updateQueue<Purge>(META_PURGES, (queue) =>
        queue.filter((p) => !sentPurges.has(p.id)),
      );
      await this.updateQueue<MoveBase>(META_MOVE_BASES, (list) =>
        list.filter((b) => !sentPurges.has(b.id)),
      );
      await this.updateQueue<string>(META_SPACE_DELETES, (queue) =>
        queue.filter((id) => !spaces.includes(id)),
      );
      const refused = new Set(res.refused ?? []);
      await this.logPurges(purges.filter((p) => sentPurges.has(p.id) && !refused.has(p.space_id)));
      await this.logSpaceDeletes(spaces.filter((id) => !refused.has(id)));
      await this.dropDeleted(res, spaces);
      if (res.refused?.length) await this.refetch(res.refused);
    }
  }

  /**
   * Of these queued purges, the moves' whose copies aren't all on the server yet: a copy here at
   * seq 0, or one moved on from here before it got there (its own purge waits for its copies).
   */
  private async copiesNotPushed(queue: QueuedPurge[]): Promise<Set<string>> {
    const byId = new Map(queue.map((p) => [p.id, p]));
    const known = new Map<string, boolean>();
    const unpushed = async (id: string, seen: Set<string>): Promise<boolean> => {
      if (known.has(id)) return known.get(id)!;
      if (seen.has(id)) return false;
      seen.add(id);
      const r = await this.storage.get(id);
      let result: boolean;
      if (r) result = r.seq === 0;
      else {
        const copies = byId.get(id)?.copies ?? [];
        result = false;
        for (const c of copies) if (await unpushed(c, seen)) result = true;
      }
      known.set(id, result);
      return result;
    };
    const waiting = new Set<string>();
    for (const p of queue) {
      if (!p.copies) continue;
      for (const c of p.copies)
        if (await unpushed(c, new Set([p.id]))) {
          waiting.add(p.id);
          break;
        }
    }
    return waiting;
  }

  /** Drops queued purges and space deletions in the spaces `gone` picks. */
  private async unqueueDeletions(gone: (spaceId: string) => boolean): Promise<void> {
    await this.updateQueue<Purge>(META_PURGES, (queue) => queue.filter((p) => !gone(p.space_id)));
    await this.updateQueue<MoveBase>(META_MOVE_BASES, (list) =>
      list.filter((b) => !gone(b.spaceId)),
    );
    await this.updateQueue<string>(META_SPACE_DELETES, (queue) => queue.filter((id) => !gone(id)));
  }

  /**
   * The server refused this device's purges or deletion in these spaces (it may not write or
   * delete them): they're gone here but not there, so pull those spaces again from the start,
   * within this sync.
   */
  private async refetch(spaceIds: string[]): Promise<void> {
    const saved = await this.storage.getMeta(META_CURSORS);
    const cursors = saved ? (JSON.parse(saved) as Record<string, number>) : {};
    // Kept at 0 rather than removed, so a space left meanwhile is still dropped by the pull.
    for (const id of spaceIds) if (id in cursors) cursors[id] = 0;
    await this.storage.setMeta(META_CURSORS, JSON.stringify(cursors));
    this.again = true;
  }

  /**
   * Drops the spaces a push says were deleted. `asked`: the deletions this push sent; any other
   * was deleted elsewhere (records pushed into it), on the server's word: what was changed in it
   * here is kept (see dropSpace), and its key and owner records stay while the last pull still
   * listed it (crypto review Y-G: purged, they'd be gone on every device of the user's).
   */
  private async dropDeleted(res: PushResponse, asked: string[] = []): Promise<void> {
    await this.logPurges(await this.dropPurged(res.purged));
    const listed = new Set((await this.spaces()).map((s) => s.id));
    for (const id of res.deleted_spaces) {
      const own = asked.includes(id);
      await this.dropSpace(id, !own);
      // Queued here; pushDeletions sends them next.
      if (own || !listed.has(id)) await this.purgeKeys(id);
      else console.warn(`space ${id} said deleted while still listed: its keys stay`);
    }
  }

  /**
   * The key a record goes out under: the newest version of its list's key this device has, once
   * that one is on the server, where the record was written or pulled under an older one (a
   * device that wrote offline before a rotation, or merged an older version from the server and
   * pushes the result), so nothing goes back under a key a former member holds (YVQr8X52). Never
   * an older version than its own; the personal space's records keep the master key.
   */
  private async pushKeyId(
    r: LocalRecord,
    newest: Map<string, string | undefined>,
  ): Promise<string> {
    if (r.spaceId === this.personalSpace) return r.keyId;
    if (!newest.has(r.spaceId)) {
      const keyId = await this.currentKeyId(r.spaceId);
      newest.set(r.spaceId, keyId && (await this.keyOnServer(keyId)) ? keyId : undefined);
    }
    const keyId = newest.get(r.spaceId);
    const own = parseKeyId(r.keyId);
    if (!keyId || (own?.spaceId === r.spaceId && own.version >= parseKeyId(keyId)!.version))
      return r.keyId;
    return keyId;
  }

  /** Returns undefined for records that can't be pushed (yet). */
  private async encryptForPush(
    r: LocalRecord,
    keyId = r.keyId,
    trashed = false,
  ): Promise<PushRecord | undefined> {
    const key = await this.keyFor(keyId);
    if (!key) return undefined; // list key not known yet; retried later
    const ciphertext = await encryptJson({ spaceId: r.spaceId, id: r.id, keyId }, key, r.payload);
    if (ciphertext.length > MAX_CIPHERTEXT_BYTES) {
      // Can't happen for records written through write(); skip it so it can't block the rest.
      console.warn(`record ${r.id} is too large to push`);
      return undefined;
    }
    const record: PushRecord = {
      space_id: r.spaceId,
      id: r.id,
      key_id: keyId,
      ciphertext,
      base_seq: r.seq,
    };
    // Keys are never overwritten on the server (docs/decisions.md).
    if (r.payload?.type === 'key') record.create_only = true;
    if (trashed) record.trashed = true;
    return record;
  }

  private async pushBatch(batch: { record: PushRecord; local: LocalRecord }[]): Promise<void> {
    const sent = new Map(batch.map((b) => [b.record.id, b]));
    const records = batch.map((b) => b.record);
    if (records.length === 0) return;
    const res = await this.transport.push({ records });
    for (const id of res.paused ?? []) this.pausedSpaces.add(id);
    for (const id of res.full ?? []) this.fullSpaces.add(id);
    const seqs = new Map(res.accepted.map((a) => [a.id, a.seq]));
    await this.storage.modify([...seqs.keys()], (cur, id) => {
      const { local: pushed, record } = sent.get(id)!;
      if (!cur) return undefined;
      const unchanged = cur.rev === pushed.rev;
      return {
        ...cur,
        // The key it went out under (pushKeyId), which the server's copy has now
        keyId: record.key_id,
        seq: seqs.get(id)!,
        synced: pushed.payload && mergeBase(pushed.payload),
        dirty: unchanged ? false : cur.dirty,
      };
    });
    await this.baseMovedOn(seqs);
    await this.checkFilesOf(batch.filter((b) => seqs.has(b.record.id)).map((b) => b.local));
    await this.knowSpaces(res.accepted.map((a) => a.space_id));
    await this.receive(res.conflicts);
    await this.dropDeleted(res);
  }

  /**
   * A move here copied some of the records a push just stored, while that push was on its way
   * (MoveBase.seq 0, a purge without base_seq): the version stored is the one it copied, so the
   * purge goes only of that one from now on. Newer versions other devices write come back to the
   * copy (keepForMoved), rather than going with an unconditional purge.
   */
  private async baseMovedOn(seqs: Map<string, number>): Promise<void> {
    const early = (await this.queue<MoveBase>(META_MOVE_BASES)).filter(
      (b) => b.seq === 0 && seqs.has(b.id),
    );
    if (!early.length) return;
    const ids = new Set(early.map((b) => b.id));
    await this.updateQueue<MoveBase>(META_MOVE_BASES, (list) =>
      list.map((b) => (b.seq === 0 && ids.has(b.id) ? { ...b, seq: seqs.get(b.id)! } : b)),
    );
    await this.updateQueue<Purge>(META_PURGES, (queue) =>
      queue.map((p) =>
        ids.has(p.id) && p.base_seq === undefined ? { ...p, base_seq: seqs.get(p.id)! } : p,
      ),
    );
  }

  /**
   * Gives spaces without a cursor one at 0 (the same pull as none): a list this push made on the
   * server is then known to the next pull, which drops it should it be deleted before (0pTdpHbX).
   */
  private async knowSpaces(ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.storage.updateMeta(META_CURSORS, (saved) => {
      const cursors = saved ? (JSON.parse(saved) as Record<string, number>) : {};
      const added = ids.filter((id) => !(id in cursors));
      if (!added.length) return undefined;
      for (const id of added) cursors[id] = 0;
      return JSON.stringify(cursors);
    });
  }

  /** Decrypts server records and merges them into local storage. */
  private async receive(records: ServerRecord[]): Promise<void> {
    if (records.length === 0) return;
    // Key records first: everything else needs them.
    const ordered = [...records].sort(
      (a, b) => Number(b.key_id === 'master') - Number(a.key_id === 'master'),
    );
    const purging = new Set((await this.queue<Purge>(META_PURGES)).map((p) => p.id));
    const deleting = new Set(await this.queue<string>(META_SPACE_DELETES));
    // Deleted here, and the server doesn't know yet: don't bring it back.
    const wanted = ordered.filter((r) => !purging.has(r.id) && !deleting.has(r.space_id));
    await this.keepForMoved(ordered.filter((r) => purging.has(r.id) && r.ciphertext));
    // Written per group (a big one in parts, mergeStored), not per record: each write makes the
    // app re-read what it changed. Key records first: the others are decrypted with the keys in
    // them.
    await this.mergeAll(wanted.filter((r) => r.key_id === 'master'));
    await this.mergeAll(wanted.filter((r) => r.key_id !== 'master'));
  }

  /**
   * Newer versions of records a move here purged, which the server still has: what other
   * devices changed since the version the move copied is kept (Rescued) for rejoinMoved to bring
   * to the copy, as if it had been changed here. Otherwise the purge would throw it away.
   */
  private async keepForMoved(records: ServerRecord[]): Promise<Set<string>> {
    const unread = new Set<string>();
    if (!records.length) return unread;
    const bases = new Map((await this.queue<MoveBase>(META_MOVE_BASES)).map((b) => [b.id, b]));
    const newer = records.filter((r) => {
      const base = bases.get(r.id);
      return base && base.spaceId === r.space_id && r.seq > base.seq;
    });
    if (!newer.length) return unread;
    const payloads = await this.decryptAll(newer);
    const at = this.wall();
    // Changes still waiting to go to the copy are replaced by these: then from what was copied.
    // What was changed here after the copy (local) stays apart.
    const waiting = new Set((await this.rescued()).filter((k) => !k.local).map((k) => k.id));
    const kept: Rescued[] = [];
    const seen = new Map<string, Payload>();
    newer.forEach((r, i) => {
      const payload = payloads[i];
      // Not readable here yet (written under a key version this device doesn't have yet): its
      // purge waits until it is (heldPurges), or what was changed there would be lost.
      if (!payload) {
        unread.add(r.id);
        return;
      }
      const base = bases.get(r.id)!;
      const from = !waiting.has(r.id) && base.seen;
      const changed = from
        ? changedSince(payload, from, mergeBase(from))
        : changedSince(payload, base.payload, base.synced);
      seen.set(r.id, payload);
      if (changed)
        kept.push({
          id: r.id,
          spaceId: r.space_id,
          keyId: r.key_id,
          ...changed,
          at,
          partial: true,
        });
    });
    const seqs = new Map(newer.filter((r) => !unread.has(r.id)).map((r) => [r.id, r.seq]));
    await this.updateQueue<MoveBase>(META_MOVE_BASES, (list) =>
      list.map((b) =>
        seqs.has(b.id) ? { ...b, seq: seqs.get(b.id)!, seen: seen.get(b.id) ?? b.seen } : b,
      ),
    );
    await this.updateQueue<Purge>(META_PURGES, (queue) =>
      queue.map((p) => (seqs.has(p.id) && p.base_seq ? { ...p, base_seq: seqs.get(p.id)! } : p)),
    );
    if (!kept.length) return unread;
    await this.addRescued(kept);
    return unread;
  }

  private async mergeAll(records: ServerRecord[]): Promise<void> {
    if (!records.length) return;
    const payloads = await this.decryptAll(records);
    const incoming = new Map<string, { r: ServerRecord; payload: Payload | null }>();
    records.forEach((r, i) => incoming.set(r.id, { r, payload: payloads[i]! }));
    const purged = await this.mergeStored(incoming);
    // A move here may have copied them: what's newer goes to the copy, as receive does.
    if (purged.size)
      await this.keepForMoved(records.filter((r) => purged.has(r.id) && r.ciphertext));
    await this.saveClock();
  }

  private async retryPending(): Promise<void> {
    // Key records first, as in receive: the others may need the keys in them.
    const pending = (await this.storage.pending()).map((l) => l.pending!);
    for (const group of [
      pending.filter((r) => r.key_id === 'master'),
      pending.filter((r) => r.key_id !== 'master'),
    ]) {
      // Together, not one by one: a first sync can leave thousands here (their list's key came
      // later), and every write makes the app read again what it changed.
      const ready = new Map<string, { r: ServerRecord; payload: Payload }>();
      const payloads = await this.decryptAll(group);
      group.forEach((r, i) => {
        if (payloads[i]) ready.set(r.id, { r, payload: payloads[i] });
      });
      if (!ready.size) continue;
      await this.mergeStored(ready);
    }
    await this.saveClock();
  }

  /** The master key only encrypts the personal space; a space key only its own space. */
  private keyFits(spaceId: string, keyId: string): boolean {
    if (keyId === 'master') return spaceId === this.personalSpace;
    return parseKeyId(keyId)?.spaceId === spaceId;
  }

  /**
   * Payloads of server records, in order; null where one can't be merged yet (unknown key, newer
   * schema) or never (tampered with: kept pending, so it isn't lost silently).
   */
  private async decryptAll(records: ServerRecord[]): Promise<(Payload | null)[]> {
    const out: (Payload | null)[] = records.map(() => null);
    const jobs: { i: number; job: OpenJob }[] = [];
    const failed: { r: ServerRecord; reason: string }[] = [];
    /** Opened with a profile share's key: only a profile record may come out (profileKey). */
    const profileOnly = new Set<number>();
    let kinds: Map<string, string> | undefined;
    for (const [i, r] of records.entries()) {
      if (!this.keyFits(r.space_id, r.key_id)) {
        console.warn(`record ${r.id} uses key ${r.key_id}, which doesn't belong to its space`);
        continue;
      }
      let key = await this.keyFor(r.key_id);
      if (!key && r.key_id === spaceKeyId(r.space_id, 1)) {
        kinds ??= new Map((await this.spaces()).map((s) => [s.id, s.kind]));
        // Only where the server lists a profile: never a list's records (tD53bfvE).
        if (kinds.get(r.space_id) === 'profile') key = await this.profileKey(r.space_id);
        if (key) profileOnly.add(i);
      }
      if (!key) continue;
      // Failed with this very key before: not opened again (an unpacking bomb costs every time).
      if (sameBytes(this.unopenable.get(`${r.id}:${r.seq}`), key)) continue;
      const address = { spaceId: r.space_id, id: r.id, keyId: r.key_id };
      jobs.push({ i, job: { address, key, data: r.ciphertext } });
    }
    for (let start = 0; start < jobs.length; start += OPEN_BATCH) {
      const batch = jobs.slice(start, start + OPEN_BATCH);
      const results = await this.openRecords(batch.map((b) => b.job));
      results.forEach((res, k) => {
        const { i } = batch[k]!;
        if ('payload' in res) {
          if (!profileOnly.has(i) || res.payload.type === 'profile') out[i] = res.payload;
          else
            console.warn(`record ${records[i]!.id} is a ${res.payload.type} under a profile key`);
        } else if (res.error === 'decrypt') {
          const r = records[i]!;
          failed.push({ r, reason: res.reason });
          this.unopenable.set(`${r.id}:${r.seq}`, batch[k]!.job.key);
        }
      });
    }
    if (failed.length) await this.warnUnreadable(failed);
    return out;
  }

  /**
   * Record versions (`id:seq`) that failed to decrypt or unpack, with the key they were tried
   * with: tried again only once that key ID holds another key (crypto review Y-C).
   */
  private unopenable = new Map<string, Uint8Array>();

  /** Records told about already (`id:seq`): a pending one is tried again on every sync. */
  private toldUnreadable = new Set<string>();

  /**
   * Says which records can't be decrypted, and why, once per version of each: the reason, the
   * key (its version) and the kind of space, never their content.
   */
  private async warnUnreadable(failed: { r: ServerRecord; reason: string }[]) {
    const fresh = failed.filter(({ r }) => !this.toldUnreadable.has(`${r.id}:${r.seq}`));
    if (!fresh.length) return;
    const kinds = new Map((await this.spaces()).map((s) => [s.id, s.kind]));
    for (const { r, reason } of fresh) {
      this.toldUnreadable.add(`${r.id}:${r.seq}`);
      const key = r.key_id === 'master' ? 'master key' : `key v${parseKeyId(r.key_id)?.version}`;
      const space =
        r.space_id === this.personalSpace ? 'personal' : (kinds.get(r.space_id) ?? 'unknown');
      console.warn(
        `record ${r.id} failed to decrypt: ${reason} (${key}, ${space} space, seq ${r.seq})`,
      );
    }
  }

  private mergeIncoming(
    cur: LocalRecord | undefined,
    r: ServerRecord,
    payload: Payload | null,
  ): LocalRecord | undefined {
    if (r.space_id !== this.personalSpace && payload && isPersonalOnly(payload.type)) {
      // Keys, settings and the like live only in the personal space, which only the user's own
      // devices can write: this one was put into a shared space by someone else.
      console.warn(`record ${r.id} is a ${payload.type} record outside the personal space`);
      return cur?.spaceId === r.space_id && cur.pending ? { ...cur, pending: null } : undefined;
    }
    if (cur && cur.spaceId !== r.space_id) {
      if (r.space_id === this.personalSpace) {
        // Only the user's own devices write the personal space, so its record is the real one:
        // the other was squatted under a predictable ID (docs/decisions.md).
        console.warn(`record ${r.id} exists in two spaces, keeping the personal one`);
        cur = undefined;
      } else {
        // IDs are unique across spaces; a clash means someone else picked the same ID. Ignore it.
        console.warn(`record ${r.id} exists in two spaces, ignoring the copy in ${r.space_id}`);
        return undefined;
      }
    }
    if (cur && r.seq <= cur.seq) {
      // Already merged (e.g. our own push coming back); drop a stale pending copy.
      return cur.pending && cur.pending.seq <= cur.seq ? { ...cur, pending: null } : undefined;
    }
    if (!payload) {
      return cur
        ? { ...cur, pending: r }
        : {
            id: r.id,
            spaceId: r.space_id,
            keyId: r.key_id,
            payload: null,
            seq: 0,
            dirty: false,
            rev: 0,
            synced: null,
            pending: r,
          };
    }
    this.hlc.receive(maxT(payload));
    // A key on the server is the one in use: a different local one (made by this device for
    // the same version before it had synced) gives way, never the other way round
    // (docs/decisions.md, "A key on the server never changes"). One that already reached the
    // server stays: the server's copy then replaced it, which an honest server never does
    // (create_only, `fixed`), and taking it would re-encrypt everything under a key from
    // elsewhere (crypto review Y-A).
    if (payload.type === 'key' && cur?.payload?.type === 'key' && cur.payload.key !== payload.key) {
      if (cur.seq > 0 && !cur.dirty) {
        console.warn(`key record ${r.id} differs from the server's, keeping the one synced here`);
        return cur.pending ? { ...cur, pending: null } : undefined;
      }
      console.warn(`key record ${r.id} differs from the server's, taking the server's`);
    }
    const merged =
      payload.type !== 'key' && cur?.payload && cur.payload.type === payload.type
        ? keepMovedOn(mergePayloads(cur.payload, payload, cur.synced), cur.payload, payload, () =>
            this.editClock(),
          )
        : payload;
    // New here (nothing to merge with): the same object, no need to compare.
    const dirty = merged !== payload && !payloadsEqual(merged, payload);
    return {
      id: r.id,
      spaceId: r.space_id,
      keyId: r.key_id,
      payload: merged,
      seq: r.seq,
      dirty,
      rev: (cur?.rev ?? 0) + (dirty ? 1 : 0),
      synced: mergeBase(payload),
      pending: null,
    };
  }

  /**
   * A list's records under an older version of its key than the newest this device has (written
   * before a key rotation, or pulled so), once the newest is on the server: what `reencrypt`
   * marks. Only records this device has read and has nothing unsent or unopened of.
   */
  private async staleRecords(spaceId: string): Promise<LocalRecord[]> {
    if (spaceId === this.personalSpace) return [];
    const keyId = await this.currentKeyId(spaceId);
    const newest = keyId ? parseKeyId(keyId)?.version : undefined;
    if (!keyId || !newest || !(await this.keyOnServer(keyId))) return [];
    return (await this.storage.bySpace(spaceId)).filter((r) => {
      const own = parseKeyId(r.keyId);
      return (
        r.spaceId === spaceId &&
        !!r.payload &&
        !r.pending &&
        !r.dirty &&
        r.seq > 0 &&
        own?.spaceId === spaceId &&
        own.version < newest
      );
    });
  }

  /** How many of a list's records are under an older key version than its newest (reencrypt). */
  async staleKeyCount(spaceId: string): Promise<number> {
    return (await this.staleRecords(spaceId)).length;
  }

  /**
   * Has the next sync push up to `max` of a list's records under older key versions again,
   * under the newest (YVQr8X52): after a key rotation, so nothing of the list stays under a key a
   * former member holds. The content doesn't change; each goes out with the `base_seq` check
   * like an edit, so a newer version from elsewhere is merged first. The caller makes sure every
   * member holds the newest key (nesting.ts reencryptLists). Returns how many it marked.
   */
  async reencrypt(spaceId: string, max = REENCRYPT_STEP): Promise<number> {
    const keyId = await this.currentKeyId(spaceId);
    const ids = (await this.staleRecords(spaceId)).slice(0, max).map((r) => r.id);
    if (!keyId || !ids.length) return 0;
    const marked = new Set<string>();
    await this.storage.modify(ids, (cur, id) => {
      // As found above, unless a sync or an edit came in between.
      if (!cur?.payload || cur.dirty || cur.pending || cur.spaceId !== spaceId) return undefined;
      const own = parseKeyId(cur.keyId);
      if (own?.spaceId !== spaceId || own.version >= parseKeyId(keyId)!.version) return undefined;
      marked.add(id);
      return { ...cur, keyId, dirty: true, rev: cur.rev + 1 };
    });
    return marked.size;
  }

  private spaceKeys = new Map<string, Uint8Array>();

  /**
   * The server had another key under a key record's ID than this device (both made the same
   * version before syncing): this device now uses the server's. What it wrote under that key ID
   * goes out again, encrypted with the new key (the plaintext is here), so nothing it wrote is
   * left under a key no other device has.
   */
  private async keyReplaced(key: { spaceId: string; version: number }): Promise<void> {
    const keyId = spaceKeyId(key.spaceId, key.version);
    this.spaceKeys.delete(keyId);
    const ids = (await this.storage.bySpace(key.spaceId))
      .filter((r) => r.keyId === keyId && r.payload && !r.dirty)
      .map((r) => r.id);
    if (!ids.length) return;
    await this.storage.modify(ids, (cur) =>
      cur?.payload && cur.keyId === keyId && !cur.dirty
        ? { ...cur, dirty: true, rev: cur.rev + 1 }
        : undefined,
    );
  }

  /**
   * Whether a space key's record is on the server (pushed or pulled), so records encrypted with
   * it may go out: one under a key that may still lose to another device's (see mergeIncoming)
   * waits for the next round.
   */
  private async keyOnServer(keyId: string): Promise<boolean> {
    if (keyId === 'master') return true;
    const parsed = parseKeyId(keyId);
    if (!parsed) return false;
    const r = await this.personalRecord(await this.keyRecordId(parsed.spaceId, parsed.version));
    return !!r && r.seq > 0 && !r.dirty;
  }

  /**
   * The key of a list (or of this user's own profile) to read and write that space's records
   * with. Never one a profile share brought (tD53bfvE): those are stored apart
   * (profileKeyRecordId, profileKey) and serve only to read a profile.
   */
  private async keyFor(keyId: string): Promise<Uint8Array | undefined> {
    if (keyId === 'master') return this.masterKey;
    const cached = this.spaceKeys.get(keyId);
    if (cached) return cached;
    const parsed = parseKeyId(keyId);
    if (!parsed) return undefined;
    const r = await this.personalRecord(await this.keyRecordId(parsed.spaceId, parsed.version));
    const key = await this.keyIn(r, parsed);
    // Brought by a profile share before such keys were stored apart (profileSourced).
    if (!key || r?.payload?.type !== 'key' || r.payload.from === 'profile') return undefined;
    if (await this.profileSourced(parsed.spaceId)) return undefined;
    this.spaceKeys.set(keyId, key);
    return key;
  }

  /** The key in a key record, if it's one for this space and version, of the right length. */
  private async keyIn(
    r: LocalRecord | undefined,
    parsed: { spaceId: string; version: number },
  ): Promise<Uint8Array | undefined> {
    const p = r?.payload;
    // The key record must say it's for this space and version: the server picks the record IDs
    // it hands out, so don't trust the ID alone.
    if (
      r?.spaceId !== this.personalSpace ||
      r.keyId !== 'master' ||
      p?.type !== 'key' ||
      p.spaceId !== parsed.spaceId ||
      p.version !== parsed.version
    ) {
      return undefined;
    }
    const key = await fromBase64(p.key);
    // A key of another length (one a sender made up) would throw in every push: none instead,
    // so only that list's records wait (audit 01-03).
    return key.length === KEY_BYTES ? key : undefined;
  }

  /** Profile keys by key ID (profileKey), apart from spaceKeys: they never serve keyFor. */
  private profileKeys = new Map<string, Uint8Array>();
  /** The spaces contact records name as profiles, and those with a profile key stored apart (profileSourced) */
  private profileSpaces: Promise<{ named: Set<string>; apart: Set<string> }> | undefined;

  /**
   * The key a profile share brought for a space (account.ts receiveShares), to read the profile
   * record in it: the one stored apart (profileKeyRecordId), else, from before those, the
   * space's version 1 when a contact names the space as their profile (profileSourced). The
   * server picks the space a share names and holds the key of a sender it made up, so such a
   * key opens nothing but a profile record, in a space the server lists as a profile, and
   * nothing is written with it (tD53bfvE).
   */
  async profileKey(spaceId: string): Promise<Uint8Array | undefined> {
    const keyId = spaceKeyId(spaceId, 1);
    const cached = this.profileKeys.get(keyId);
    if (cached) return cached;
    const at = { spaceId, version: 1 };
    const apart = await this.personalRecord(await profileKeyRecordId(this, spaceId));
    let key =
      apart?.payload?.type === 'key' && apart.payload.from === 'profile'
        ? await this.keyIn(apart, at)
        : undefined;
    if (!key && (await this.profileSourced(spaceId)))
      key = await this.keyIn(await this.personalRecord(await this.keyRecordId(spaceId, 1)), at);
    if (key) this.profileKeys.set(keyId, key);
    return key;
  }

  /**
   * Whether this space's key records (where list keys are) may hold a key a profile share
   * brought: so before such keys were stored apart (tD53bfvE), and still on devices
   * with an app from before then. Told apart by the contact record that names the space as their
   * profile (setContactProfile, written only when a profile share is taken; the server can't
   * write the personal space) without saying its key was stored apart (oldProfileName: one
   * that says so may name a real list, which a fresh device the server held this user's records
   * back from took a profile share for, YfK36e1f), unless a profile key stored apart for it differs from the space's
   * version 1 (the share came later, and the key records came another way: joining the list). A
   * profile key stored apart that is the same as version 1 means version 1 came with a profile
   * share too (taken again since). Such a space serves no list: its key can be the server's, of
   * a sender it made up. Real lists aren't named as profiles: an honest server refuses profile
   * shares for them, and so does receiveShares for the lists the device knows (mayBeProfile).
   */
  async profileSourced(spaceId: string): Promise<boolean> {
    if (!this.profileSpaces) {
      const found = (async () => {
        const named = new Set<string>();
        const apart = new Set<string>();
        for (const r of await this.storage.bySpace(this.personalSpace)) {
          const p = r.payload;
          // Named by an app from before profile keys were stored apart (oldProfileName).
          const old = p?.type === 'contact' ? oldProfileName(p) : null;
          if (old) named.add(old);
          if (p?.type === 'key' && p.from === 'profile') apart.add(p.spaceId);
        }
        return { named, apart };
      })();
      this.profileSpaces = found;
      found.catch(() => {
        if (this.profileSpaces === found) this.profileSpaces = undefined;
      });
    }
    const { named, apart } = await this.profileSpaces;
    if (!named.has(spaceId) && !apart.has(spaceId)) return false;
    const kept = (await this.personalRecord(await profileKeyRecordId(this, spaceId)))?.payload;
    if (kept?.type === 'key' && kept.from === 'profile') {
      const first = (await this.personalRecord(await this.keyRecordId(spaceId, 1)))?.payload;
      return first?.type === 'key' && first.key === kept.key;
    }
    return named.has(spaceId);
  }

  /** A contact or key record changed: what keyFor, profileKey and profileSourced found may have. */
  private keysChanged(): void {
    this.spaceKeys.clear();
    this.profileKeys.clear();
    this.profileSpaces = undefined;
  }
}

/**
 * The Inbox among these lists' records: one marked as the Inbox that isn't deleted, the first by
 * order, then ID (as view.ts inboxIdOf picks it).
 */
function firstInbox(lists: { id: string; payload?: Payload | null }[]): string | null {
  let best: { id: string; order: string } | null = null;
  for (const { id, payload: p } of lists) {
    if (p?.type !== 'list' || !p.fields.inbox || p.fields.deletedAt) continue;
    if (!best || p.fields.order < best.order || (p.fields.order === best.order && id < best.id))
      best = { id, order: p.fields.order };
  }
  return best?.id ?? null;
}

/** Of these lists' records, the first of `ids` that is an area that isn't deleted */
function firstArea(
  lists: { id: string; payload?: Payload | null }[],
  ids: string[],
): string | null {
  for (const id of ids) {
    const p = lists.find((l) => l.id === id)?.payload;
    if (p?.type === 'list' && p.fields.kind === 'area' && !p.fields.deletedAt) return id;
  }
  return null;
}

/** The "Personal" area's IDs a user with `masterKey` may have (ensurePersonalArea's, earlier labels') */
async function personalAreaIds(masterKey: Uint8Array, personalSpace: string): Promise<string[]> {
  return [
    await personalAreaId(await deriveIdKey(masterKey), personalSpace),
    ...(await oldPersonalAreaIds(await deriveOldIdKey(masterKey), personalSpace)),
  ];
}

/**
 * A backup's version of a record (restoreBackup) merged into the one here; undefined where that
 * changes nothing. New ones are dirty with seq 0, so they're pushed like records made offline.
 */
function restoreOne(
  cur: LocalRecord | undefined,
  next: { spaceId: string; keyId: string; payload: Payload },
  id: string,
): LocalRecord | undefined {
  const { spaceId, keyId, payload } = next;
  // Another space's record under the same ID: leave it be (see mergeIncoming).
  if (cur && cur.spaceId !== spaceId) return undefined;
  if (!cur?.payload) {
    return {
      id,
      spaceId,
      keyId,
      payload,
      seq: cur?.seq ?? 0,
      dirty: true,
      rev: (cur?.rev ?? 0) + 1,
      synced: cur?.synced ?? null,
      pending: cur?.pending ?? null,
    };
  }
  if (cur.payload.type !== payload.type) return undefined;
  // The key here may be the one in use on the server; a key never changes (see mergeIncoming).
  if (payload.type === 'key') return undefined;
  const merged = mergePayloads(cur.payload, payload, cur.synced);
  if (payloadsEqual(merged, cur.payload)) return undefined;
  return { ...cur, payload: merged, dirty: true, rev: cur.rev + 1 };
}

/** Whether two keys hold the same bytes (`a` missing: no). */
function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
