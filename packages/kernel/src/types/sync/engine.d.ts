import {
  LockedError,
  LookOnlyError,
  META_REMINDERS_UPLOADED,
  META_LOOK_ONLY,
  META_RESCUED,
  NewerDataError,
  RecordTooLargeError,
} from '../../data/sync/engine';
export {
  LockedError,
  LookOnlyError,
  META_LOOK_ONLY,
  META_REMINDERS_UPLOADED,
  META_RESCUED,
  NewerDataError,
  RecordTooLargeError,
};
import { pauseForPage } from '../../shell/sync/engine';
export { pauseForPage };
import { Hlc } from '../hlc';
import { type BackupRecord } from '../backup';
import { newApiKey, type SealedKey } from '../keys';
import { type SpaceInfo } from '../protocol';
import { type Payload, type Via } from '../schema';
import type { LocalRecord, StorageAdapter } from './storage';
import { type OpenJob, type OpenResult } from './open';
import { type FileRef, type FileTransport, type Transport } from './transport';
/** A file to look for on the server, and the record it belongs to (filesToCheck) */
export type FileCheck = FileRef & {
  item: string;
  /** When a move put it there ahead of its record (ms) */
  since?: number;
};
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
  /** A partial's: the records the move here made, where the changes go first */
  copies?: string[];
  /**
   * Kept because the user may only look at its list, where the record is still, as the others
   * have it: false until it was taken out there, then true
   */
  viewed?: boolean;
}
/** What couldn't go out of a list the user may only look at (TZUZD20X) */
export interface LookOnly {
  spaceId: string;
  /** The records kept as drafts (`rescued`): tasks and comments */
  kept: string[];
  /** The changed records no draft shows (a routine, a check-in, a section, the list's name): ID → type */
  lost: Record<string, string>;
  /** Whether something moved into it, or out of it, or deleted there is back where it was */
  back: boolean;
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
  /**
   * Opens records (open.ts: `openRecords` or `openRecordsPacked`), e.g. in a Web Worker; on this
   * thread by default. Called again before the last call's answer is there: two at a time.
   */
  openRecords?: (jobs: OpenJob[]) => Promise<OpenResult[] | Uint8Array>;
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
   * After each sync that got through: how many changes (records, deletions for good) the server
   * refused by themselves. They stay here and are sent again once edited, after an hour or after
   * a restart; everything else syncs.
   */
  onRefused?: (count: number) => void;
  /**
   * After a sync that got through: the lists the user may only look at (now) with changes made
   * here that couldn't go out, until `forgetLookOnly` says they were told.
   */
  onLookOnly?: (lists: LookOnly[]) => void;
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
/** The spaces as the last pull saw them (`SyncEngine.spaces`), without an engine (a service worker) */
export declare function storedSpaces(storage: StorageAdapter): Promise<SpaceInfo[]>;
/** The ID key a device kept (SyncEngine.idKey), for code without an engine (the service worker). */
export declare function storedIdKey(storage: StorageAdapter): Promise<Uint8Array | null>;
/**
 * How many changes here the server doesn't have yet, for code that asks before the local data
 * goes (logout, switching accounts): edits, and deletions for good and list deletions still
 * waiting to go out (the records are already gone here, only their queues remember them), and the
 * changes kept as Drafts (Rescued: a task or comment changed here and gone elsewhere; only this
 * device has them, tb3cyt05). Not the activity history waiting here, nor this device's entry in
 * the list of devices: neither is something the user would miss as a change.
 */
export declare function unsyncedChanges(storage: StorageAdapter): Promise<number>;
/** Builds a key ID: "<space id>:<version>". */
export declare const spaceKeyId: (spaceId: string, version: number) => string;
export declare function parseKeyId(keyId: string):
  | {
      spaceId: string;
      version: number;
    }
  | undefined;
/**
 * Keeps local records in sync with the server: pulls and merges, pushes with the base_seq check,
 * merges and retries on conflicts. Space keys come from the key records in the personal space.
 */
export declare class SyncEngine {
  readonly storage: StorageAdapter;
  readonly hlc: Hlc;
  private readonly transport;
  private readonly userId;
  private masterKey;
  private readonly onStatus?;
  private readonly openRecords;
  private running;
  private again;
  /**
   * Called with the records each sync step brought in and merged, after they're stored: what
   * activity notifications are worked out from (activity.ts). Settable after creation.
   */
  onReceived: SyncEngineOptions['onReceived'];
  private onPaused;
  private onFull;
  /** Lists the server said are paused in this sync: not pushed again until the next one */
  private pausedSpaces;
  /**
   * Purges of moved records whose newer version this device couldn't read in this sync (a key
   * version it doesn't have yet): not sent again until the next one (keepForMoved)
   */
  private heldPurges;
  /** Spaces the server said are full in this sync: not pushed again until the next one either */
  private fullSpaces;
  private readonly wall;
  private readonly historyHoldMs;
  /** See SyncEngineOptions.via */
  readonly via: Via | undefined;
  private readonly beforeMerge;
  /** The log chunk this engine appends to, by list (history.ts) */
  private readonly openChunks;
  /** History writes, one after the other */
  private logging;
  /** The next push takes the history waiting on this device along */
  private flushNext;
  /**
   * A sync dropped a purged task, or brought one that was moved, or a comment or subtask of a
   * task that isn't here, or kept what was changed of a record it dropped: what a move left
   * behind is looked for after it (repo/moved.ts), around these IDs (the purged ones, a moved
   * task's former ones, the missing tasks, the kept ones). Only what names them is read, not
   * every record (QzSMKMke).
   */
  private movesToCheck;
  /**
   * Records purged here until the server has the purge: a pull already on its way may bring one
   * back, and mustn't store it again (mergeStored; w8xUO174).
   */
  private purgedHere;
  /**
   * Pulled pages since the last read, for the app's telemetry (apps/web telemetry-session.ts,
   * which reads and zeroes it): counts and times only. `applyMs`: storing and merging a page,
   * without the waits for motion (beforeMerge).
   */
  readonly pulled: PullStats;
  /** Waited in beforeMerge so far (ms) */
  private heldMs;
  private constructor();
  /**
   * Merges incoming records into what's stored, telling `onReceived` what changed. Returns those
   * left out as purged here meanwhile (purgedHere).
   */
  private mergeStored;
  /**
   * Whether records a sync brought need a look for what a move left behind (movesToCheck): a
   * moved task new here, or a comment or subtask new here whose task isn't.
   */
  private checkMoves;
  static create(opts: SyncEngineOptions): Promise<SyncEngine>;
  private savedClock;
  /** Remembers the clock after local edits and merges (see create). */
  private saveClock;
  /**
   * Moving the personal space's records off legacy derived IDs, started on unlock: reads of them
   * (personalRecord, keys) wait for it, so nothing reads the old IDs' absence as "none".
   */
  private personalRekeyed;
  /** Records a sync brought that may belong under another ID (mayNeedRekey), by ID */
  private rekeyCandidates;
  /** Lists whose records a sync brought may have moved others' (rekeyReceived) */
  private rekeySpaces;
  /** The user's personal space: key records, later settings. */
  get personalSpace(): string;
  /** Attachments on the server; throws where the transport has none. */
  get files(): FileTransport;
  get locked(): boolean;
  unlock(masterKey: Uint8Array): void;
  private idKeyCache;
  /**
   * The key the personal space's derived record IDs are made with (keys.ts deriveIdKey): from the
   * master key, or the copy kept here (META_ID_KEY) while locked; throws LockedError without both.
   */
  idKey(): Promise<Uint8Array>;
  /**
   * The ID key from before (todo's labels, legacy-labels.ts deriveOldIdKey), for finding what was
   * made with it and never moves (areas: their IDs are spaces'). Null while locked.
   */
  oldIdKey(): Promise<Uint8Array | null>;
  /**
   * A list's ID key (ListFields.idKey): what its member and habit log record IDs are keyed with.
   * With `create`, one is set where the list has none yet and this device may write it, made from
   * this user's ID key and the list's ID, so their devices set the same one (members racing to
   * set different ones end up with the newer, and rekey moves what used the other). Null: no list
   * record here, or none set (and `create` couldn't).
   */
  listIdKey(
    listId: string,
    {
      create,
    }?: {
      create?: boolean | undefined;
    },
  ): Promise<Uint8Array | null>;
  /** A space's key for derived record IDs: the user's ID key, or the list's (listIdKey). */
  spaceIdKey(
    spaceId: string,
    opts?: {
      create?: boolean;
    },
  ): Promise<Uint8Array | null>;
  /**
   * Which spaces this device may write: the personal one, lists the last pull listed with write
   * access, and lists the server never listed (made here; one deleted or left is refused there).
   */
  private mayWrite;
  private identityCache;
  /** The user's sharing key pair (derived from the master key); needs the engine unlocked. */
  identity(): Promise<{
    publicKey: string;
    secretKey: Uint8Array;
  }>;
  private kemIdentityCache;
  /**
   * The user's post-quantum sharing key pair (deriveKemIdentity, oy3ABmLw); needs the engine
   * unlocked. Loads the KEM on first use.
   */
  kemIdentity(): Promise<{
    kemPublicKey: string;
    kemSecretKey: Uint8Array;
  }>;
  /** Both key pairs, as openFromUser takes them */
  shareIdentity(): Promise<{
    kemPublicKey: string;
    kemSecretKey: Uint8Array;
    publicKey: string;
    secretKey: Uint8Array;
  }>;
  private reminderKeyCache;
  /** The key reminder tokens are made with (derived from the master key); needs it unlocked. */
  reminderKey(): Promise<Uint8Array>;
  /**
   * The one tokens were made with before (todo's, legacy-labels.ts): a push or an email link sent
   * before still names its task with it. Needs the engine unlocked.
   */
  oldReminderKey(): Promise<Uint8Array>;
  /**
   * A new API key for this user (keys.ts `newApiKey`): the master key sealed under it, the name
   * sealed with the master key. Needs the engine unlocked.
   */
  newApiKey(name: string): ReturnType<typeof newApiKey>;
  /** An API key's name (ApiKeyInfo.name), or null if it doesn't open here. */
  apiKeyName(keyId: string, sealed: SealedKey): Promise<string | null>;
  /** The spaces the user is in, with their role and member count, as of the last sync. */
  spaces(): Promise<SpaceInfo[]>;
  /**
   * The last pull's tag of the shares waiting for this user (PullResponse.shares): it changes
   * whenever `GET /api/shares` would answer differently. Undefined from older servers.
   */
  sharesTag(): Promise<string | undefined>;
  /**
   * The generation of identity keys the server holds, the newest its pulls said
   * (PullResponse.identity): 1 from servers before the identity reset, never above this
   * build's IDENTITY_EPOCH, and never lower than before: this build's on a device that hasn't
   * pulled yet, so a fresh device never takes a server's word for an older one.
   * Contacts and member records pinned in an older one give way to the server's key once.
   */
  identityEpoch(): Promise<number>;
  /** A space's key of a version, if this device has it (for passing it on to a new member). */
  spaceKey(spaceId: string, version: number): Promise<Uint8Array | undefined>;
  /** Key record IDs by space and version (each is a hash) */
  private keyRecordIds;
  private keyRecordId;
  /**
   * A record of the personal space by ID (a derived one: keyRecordId, settingsRecordId, ...), or
   * undefined if there is none. Only the personal space's: before IDs were keyed, a member of a
   * shared list could predict them and squat one there (docs/decisions.md). Waits
   * for the records under legacy IDs to have moved (rekeyPersonal).
   */
  personalRecord(id: string): Promise<LocalRecord | undefined>;
  /** The newest key version found per space, where the next search starts */
  private keyVersions;
  /**
   * The key ID new writes in a space use: its newest key version, if this device knows it. The
   * search starts at the version found last time (rotated lists needn't go through every older
   * key on each write), but still checks that it's there and that no newer one is.
   */
  currentKeyId(spaceId: string): Promise<string | undefined>;
  /** A fresh HLC timestamp for a local edit. */
  now(): string;
  /** A timestamp for a local edit that overwrites a value stamped `previous`; see Hlc.after. */
  after(previous: string): string;
  /**
   * Timestamps for one edit, by the previous one of each value: the same for every value it
   * changes (so the record keeps one timestamp), unless a value's previous one is ahead of it (a
   * device whose clock was far ahead: see Hlc.after).
   */
  editClock(): (previous: string) => string;
  /** Applies a local change: `fn` gets the current payload (undefined if new) and returns the new one, synchronously. */
  write(ref: RecordRef, fn: (current: Payload | undefined) => Payload): Promise<void>;
  /**
   * Like `write` for several records, in one storage transaction: either all changes land or none.
   * `history: false`: not in the activity history (a fix-up nobody made, run on every device).
   */
  writeMany(
    refs: RecordRef[],
    fn: (current: Payload | undefined, ref: RecordRef) => Payload,
    {
      history: logged,
    }?: {
      history?: boolean;
    },
  ): Promise<void>;
  /** What trash-sync.ts works with (loaded on first use, not with the app's start). */
  private trashSync;
  /** Pushes the comments, logs and prefs of tasks and habits that went into the trash or out. */
  private followTrash;
  /** Marks records to be pushed again as they are (synced ones with a payload, in puts of 49). */
  private touch;
  /** The server says which records it has in the trash (PullResponse.trash). */
  private serverMarks;
  /** Once per device, its trash goes out with the trash mark (trash-sync.ts). */
  private trashBackfilled;
  private backfillTrashMarks;
  /**
   * Has the next sync push the activity history waiting on this device (the app goes away).
   * Whether there is any.
   */
  flushHistory(): Promise<boolean>;
  /** Appends entries to the lists' log chunks (history.ts). Never fails the edit it's about. */
  /** Resolves once the history of the edits so far is stored. */
  historyWritten(): Promise<void>;
  private log;
  private appendLog;
  /**
   * Deletes records for good: here now, elsewhere with the next sync. Wins over concurrent edits,
   * unless they're a move's (`copied`: the records as the move copied them): then what other
   * devices sync to them before the purge reaches the server goes to their copies (receive,
   * pushDeletions, repo/moved.ts). Such a purge goes out only once the records the move made
   * (`copies`) are on the server: before that, another device would find the task gone with no
   * copy to bring its changes to (q5Nd8RtS).
   */
  purge(
    ids: string[],
    {
      copied,
      copies,
    }?: {
      copied?: LocalRecord[];
      copies?: string[];
    },
  ): Promise<void>;
  /**
   * Removes records here, after `keep` kept what's to be kept of them; one changed meanwhile (an
   * edit landing while a sync drops it) goes through `keep` again as it is now, so that edit
   * isn't lost (w8xUO174).
   */
  private removeKeeping;
  /** Keeps these, in place of what was kept of the same records before (a local partial apart) */
  private addRescued;
  /**
   * Deletes a list space with its records and keys: here now, elsewhere with the next sync. The
   * keys (records in the personal space) go once the server has deleted the space: it may refuse
   * (only the owner may delete), and the space then comes back and needs them.
   */
  deleteSpace(spaceId: string): Promise<void>;
  /** A deleted list's key records, and whom the user took for its owner (members.ts). */
  private purgeKeys;
  private queue;
  /**
   * Changes a queue in one storage transaction: purges, pushes and other tabs read and write the
   * same queues, and a plain read-then-write could drop what another one added meanwhile.
   */
  private updateQueue;
  /**
   * Drops a space's records here. `keep`: it went elsewhere (deleted on another device, or this
   * user left or was removed), so what was changed in it here and never synced is kept (Rescued),
   * as with a purge (70gVtpZq).
   */
  private dropSpace;
  /**
   * Drops local copies of records purged on the server; returns the ones it had. Changes made
   * here that the server didn't have are kept (Rescued), not dropped with them.
   */
  private dropPurged;
  /**
   * Keeps (Rescued) what was changed here in these records, about to be dropped, and the task of
   * a kept comment if it goes too (`going`) and wasn't changed here: what the comment was on.
   */
  private keepChanged;
  /**
   * Records this device had changed when they were purged (a move elsewhere, Delete for good),
   * kept with those changes; repo/moved.ts brings a moved task's over to where it went.
   */
  rescued(): Promise<Rescued[]>;
  /** Lets kept records go (rescued): brought over, or let go of by the user. */
  forgetRescued(ids: string[]): Promise<void>;
  /** Lists the user may only look at with changes that couldn't go out, still to be told */
  lookOnly(): Promise<LookOnly[]>;
  /** The user was told these; what came since stays to be told. */
  forgetLookOnly(told: LookOnly[]): Promise<void>;
  /** Brings over what moves left behind, if a sync step found something to look at (movesToCheck). */
  private rejoinMoved;
  /**
   * Every record here encrypted as the server would store it, for a backup (backup.ts): all of
   * them, whatever a view has read. A server version that can't be read here (a newer client's)
   * goes in as it came. Records with neither (no key here yet) are left out and counted.
   */
  backupRecords(): Promise<{
    records: BackupRecord[];
    skipped: number;
  }>;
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
  restoreBackup(
    records: BackupRecord[],
    backup: {
      userId: string;
      spaces: Pick<SpaceInfo, 'id' | 'kind' | 'role'>[];
    },
    opts?: {
      masterKey?: Uint8Array;
      join?: boolean;
    },
  ): Promise<{
    restored: number;
    unchanged: number;
    skipped: number;
    spaces: Record<string, string>;
    /** Joining: the backup's records that got new IDs here (theirs were taken), by their old ones */
    items: Record<string, string>;
  }>;
  /**
   * The ID a backup's record has here in the list `spaceId`: its own, or the one it came back
   * under because the server had deleted it for good; null if it's not here.
   */
  restoredAs(id: string, spaceId: string): Promise<string | null>;
  /** The IDs a restore of `from`'s backup gave its lists and records here, by their old ones. */
  movedIds(from: string): Promise<Record<string, string> | null>;
  /**
   * What movedIds gave in an earlier store of this account (gone with a log-out), for the next
   * restoreBackup of `from`'s backup: it merges into the same lists instead of making them again.
   * A list deleted since (in the trash too), shared or handed over is made again.
   */
  rememberMoved(from: string, ids: Record<string, string>): Promise<void>;
  /**
   * The lists of a backup made by `from` that join this account's own (restoreBackup's join): its
   * Inbox (the list record marked as one that isn't deleted, the first by order, as the view picks
   * it) and its "Personal" area (ensurePersonalArea's, by its worked-out ID). Opens the backup's
   * key records and each list's own record for it, with `masterKey` (the backup's).
   */
  private backupOwnLists;
  /** This user's Inbox and "Personal" area here, as the app finds them, if there are */
  private ownLists;
  /**
   * A list restored as a copy (restoreBackup), once its list record is here: a new key of its own
   * (version 1; the old one is known to whoever else was in it) and the user for its owner.
   * Nothing if it has both already (restored again).
   */
  private ownCopy;
  /**
   * A record of a backup restored into the same account where some lists come back as copies
   * (restoreBackup): values naming a copied list name its copy; the list's record takes the copy's
   * ID, and personal records whose ID is derived from a list (placements, notify marks) get the
   * copy's.
   */
  private renameRecord;
  /**
   * A record of a backup made under another user ID, as this user's (restoreBackup): values
   * equal to the old user or space IDs (assignee, createdBy, a list's parent, a placement's
   * list, a key's space, ...) become the new ones; a list's record takes its space's new ID, and
   * records whose ID is derived (keys, settings, placements, ...) get theirs from the new values.
   * Ones about the old server's users (contacts, agents, other users' lists and who's in a shared
   * list), sync positions (seen) and devices are dropped (null).
   */
  private moveRecord;
  /**
   * Whether a pull has gone through to its last page here once: until then this account's data
   * may be here only in part (restoreBackup's join needs its Inbox and Personal area known).
   */
  pulledAll(): Promise<boolean>;
  /** How far this device has pulled each space (server seq by space ID): what seen records hold. */
  cursors(): Promise<Record<string, number>>;
  /** Pulls, then pushes until nothing is left. Calls during a sync fold into one follow-up run. */
  sync(): Promise<void>;
  /**
   * Whether a sync would push something: edits, history, purges or list deletions made here.
   * Not records of lists the last sync found paused or full (they stay here until the plan syncs
   * or there's room), nor of lists the user may only view (`pushTargets`), nor history it holds
   * back still (`pushRecords`).
   */
  hasChangesToPush(): Promise<boolean>;
  private pull;
  /**
   * The server's database went back in time (a restored dump, docs/architecture.md "Sync
   * epoch"): its seqs and the cursors here no longer match. Every record here starts over at seq
   * 0 and dirty, so the next pull merges the server's version in (by the fields' HLC times, not
   * the old synced base, which the server's older text would undo) and what the server lost or
   * has older goes out again; what's the same comes out clean. Spaces the server doesn't list:
   * kept here (pushed again, which creates them) where this user owned them, else dropped (their
   * owner pushes them again). Returns the spaces that a pull may drop as gone (none).
   */
  private restart;
  /** The server's sync epoch this device's seqs belong to; undefined before it heard of one. */
  epoch(): Promise<string | undefined>;
  /** Whether attachments may be missing on the server since a restart (restoreFiles, repo.ts). */
  filesAfterRestart(): Promise<boolean>;
  /** The attachments restoreFiles could upload are back on the server. */
  filesRestored(): Promise<void>;
  /** Files whose record reached the server late, to look for there (META_FILES_TO_CHECK). */
  filesToCheck(): Promise<FileCheck[]>;
  /**
   * After a push the server took: the files of records it got for the first time whose
   * attachments were added a while ago (FILE_CHECK_AFTER_MS). Uploaded before their record, they
   * were on the server without one all that time (a refused or paused push, a list at its quota,
   * an app too old to sync) and its cleanup may have deleted them (hlkvLLvN).
   */
  private checkFilesOf;
  /** The deletion log `key` holds, without entries older than DELETION_LOG_MS. */
  private deletionLog;
  /** Adds entries to a deletion log (the newest time wins for an ID), pruning old ones. */
  private addToLog;
  private logPurges;
  private logSpaceDeletes;
  private push;
  /**
   * Moves the personal space's records off legacy derived IDs, once (later ones come in pulls:
   * rekeyReceived). Never throws: reads of the personal space wait for it.
   */
  private rekeyPersonal;
  /**
   * The lists' member and habit log records too, once, after the first pull: a list may have its
   * ID key from another member's device already, which this one would otherwise race.
   */
  private rekeyLists;
  /**
   * The records a sync step brought that may belong elsewhere (receive): under legacy IDs (from
   * a device that hasn't moved them yet, or a forget that came back), and the member and habit
   * log records of lists whose ID key or such records came in (a viewer's old copies go once
   * the new ones are here).
   */
  private rekeyReceived;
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
  private rekey;
  /**
   * Moves dirty records under legacy derived IDs before a push: written after this device moved
   * its records (rekeyPersonal), by a build from before keyed IDs on the same storage (an old tab
   * left open next to an updated one, DWeeKF6U). The server refuses them in the personal space,
   * which stopped every push for good; moved, their changes go out under the keyed IDs. Never
   * throws: one that can't move stays here, and the push leaves it out. True if any moved.
   */
  private rekeyDirty;
  /**
   * Deletes records moved off legacy IDs (rekey) on the server, once their replacements are there
   * (pushed: a seq and nothing unsent), and once the personal space's tombstones under legacy
   * IDs up to this device's cursor. A record written since the seq this device saw comes back as
   * a conflict and is moved again (its changes go to the new record too).
   */
  private pushForgets;
  /**
   * Which spaces a push may send dirty records of: the personal space, the spaces the last pull
   * listed (not those the user may only view), and lists made here that never reached the server
   * (nothing in them came from it). The server refuses a push with a record in a space the user
   * can't write as a whole (403), so one stray record would stop every change from syncing. A
   * space neither listed nor new here holds records from the server (a list deleted, or one the
   * user was removed from, that a pull broken off before 0pTdpHbX's fix left behind; or one
   * pushed since the last pull): `unsure`, for the next pull to say whether it's still there.
   */
  private pushTargets;
  /** Whether the server left this space's records out in this sync (paused or full): they wait. */
  private held;
  private pushRecords;
  private pushRecordRounds;
  /** Sends queued purges and space deletions. */
  private pushDeletions;
  /**
   * Of these queued purges, the moves' whose copies aren't all on the server yet: a copy here at
   * seq 0, or one moved on from here before it got there (its own purge waits for its copies).
   */
  private copiesNotPushed;
  /** Drops queued purges and space deletions in the spaces `gone` picks. */
  private unqueueDeletions;
  /**
   * The server refused this device's purges or deletion in these spaces (it may not write or
   * delete them): they're gone here but not there, so pull those spaces again from the start,
   * within this sync.
   */
  private refetch;
  /**
   * Drops the spaces a push says were deleted. `asked`: the deletions this push sent; any other
   * was deleted elsewhere (records pushed into it), on the server's word: what was changed in it
   * here is kept (see dropSpace), and its key and owner records stay while the last pull still
   * listed it (purged, they'd be gone on every device of the user's).
   */
  private dropDeleted;
  /**
   * The key a record goes out under: the newest version of its list's key this device has, once
   * that one is on the server, where the record was written or pulled under an older one (a
   * device that wrote offline before a rotation, or merged an older version from the server and
   * pushes the result), so nothing goes back under a key a former member holds (YVQr8X52). Never
   * an older version than its own; the personal space's records keep the master key.
   */
  private pushKeyId;
  /** Returns undefined for records that can't be pushed (yet). */
  private encryptForPush;
  private pushBatch;
  /**
   * A move here copied some of the records a push just stored, while that push was on its way
   * (MoveBase.seq 0, a purge without base_seq): the version stored is the one it copied, so the
   * purge goes only of that one from now on. Newer versions other devices write come back to the
   * copy (keepForMoved), rather than going with an unconditional purge.
   */
  private baseMovedOn;
  /**
   * Gives spaces without a cursor one at 0 (the same pull as none): a list this push made on the
   * server is then known to the next pull, which drops it should it be deleted before (0pTdpHbX).
   */
  private knowSpaces;
  /** Decrypts server records and merges them into local storage. */
  private receive;
  /**
   * Newer versions of records a move here purged, which the server still has: what other
   * devices changed since the version the move copied is kept (Rescued) for rejoinMoved to bring
   * to the copy, as if it had been changed here. Otherwise the purge would throw it away.
   */
  private keepForMoved;
  private mergeAll;
  private retryPending;
  /** The master key only encrypts the personal space; a space key only its own space. */
  private keyFits;
  /**
   * Payloads of server records, in order; null where one can't be merged yet (unknown key, newer
   * schema) or never (tampered with: kept pending, so it isn't lost silently).
   */
  private decryptAll;
  /**
   * Record versions (`id:seq`) that failed to decrypt or unpack, with the key they were tried
   * with: tried again only once that key ID holds another key.
   */
  private unopenable;
  /** Records told about already (`id:seq`): a pending one is tried again on every sync. */
  private toldUnreadable;
  /**
   * Says which records can't be decrypted, and why, once per version of each: the reason, the
   * key (its version) and the kind of space, never their content.
   */
  private warnUnreadable;
  private mergeIncoming;
  /**
   * A list's records under an older version of its key than the newest this device has (written
   * before a key rotation, or pulled so), once the newest is on the server: what `reencrypt`
   * marks. Only records this device has read and has nothing unsent or unopened of.
   */
  private staleRecords;
  /** How many of a list's records are under an older key version than its newest (reencrypt). */
  staleKeyCount(spaceId: string): Promise<number>;
  /**
   * Has the next sync push up to `max` of a list's records under older key versions again,
   * under the newest (YVQr8X52): after a key rotation, so nothing of the list stays under a key a
   * former member holds. The content doesn't change; each goes out with the `base_seq` check
   * like an edit, so a newer version from elsewhere is merged first. The caller makes sure every
   * member holds the newest key (nesting.ts reencryptLists). Returns how many it marked.
   */
  reencrypt(spaceId: string, max?: number): Promise<number>;
  private spaceKeys;
  /**
   * The server had another key under a key record's ID than this device (both made the same
   * version before syncing): this device now uses the server's. What it wrote under that key ID
   * goes out again, encrypted with the new key (the plaintext is here), so nothing it wrote is
   * left under a key no other device has.
   */
  private keyReplaced;
  /**
   * Whether a space key's record is on the server (pushed or pulled), so records encrypted with
   * it may go out: one under a key that may still lose to another device's (see mergeIncoming)
   * waits for the next round.
   */
  private keyOnServer;
  /**
   * The key of a list (or of this user's own profile) to read and write that space's records
   * with. Never one a profile share brought (tD53bfvE): those are stored apart
   * (profileKeyRecordId, profileKey) and serve only to read a profile.
   */
  private keyFor;
  /** The key in a key record, if it's one for this space and version, of the right length. */
  private keyIn;
  /** Profile keys by key ID (profileKey), apart from spaceKeys: they never serve keyFor. */
  private profileKeys;
  /** The spaces contact records name as profiles, and those with a profile key stored apart (profileSourced) */
  private profileSpaces;
  /**
   * The key a profile share brought for a space (account.ts receiveShares), to read the profile
   * record in it: the one stored apart (profileKeyRecordId), else, from before those, the
   * space's version 1 when a contact names the space as their profile (profileSourced). The
   * server picks the space a share names and holds the key of a sender it made up, so such a
   * key opens nothing but a profile record, in a space the server lists as a profile, and
   * nothing is written with it (tD53bfvE).
   */
  profileKey(spaceId: string): Promise<Uint8Array | undefined>;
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
  profileSourced(spaceId: string): Promise<boolean>;
  /** A contact or key record changed: what keyFor, profileKey and profileSourced found may have. */
  private keysChanged;
}
