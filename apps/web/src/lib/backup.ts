import {
  attachmentRefs,
  encryptedSize,
  HttpError,
  missingFiles,
  openBackupKey,
  readBackup,
  fromBase64,
  toBase64,
  writeBackup,
  type BackupHead,
  type BackupManifest,
  type BackupWritten,
  type RecoverySlot,
  type SyncEngine,
} from '@ensydo/kernel';
import { cache, cacheRoom } from './attachments';
import { traceSpan } from './telemetry-span';
import { backupProgress } from './backup-progress.svelte';
import { desktop } from './native/desktop';
import type { EnsydoDb } from './storage';
import { storageFull } from './storage-full';

/**
 * Encrypted backups (core's backup.ts; docs/architecture.md, "Backups"): the server's format,
 * restored with the recovery key. On the web a download; in the Android app also into a folder the
 * user picked, by itself at most once a day, keeping the last two; in the desktop app the same, into
 * `~/Documents/Ensydo backups` or a folder picked, keeping 7 daily and 4 weekly ones (its main
 * process prunes: apps/desktop/src/backups.ts).
 */

/** What makes a backup on this device. */
export interface BackupSource {
  engine: SyncEngine;
  db: EnsydoDb | null;
  userId: string;
  recovery: RecoverySlot;
  /** Attachments too (on by default; they can make it big) */
  files: boolean;
  /**
   * An earlier backup's bytes, if there is one on this device (the Android app's folder): where
   * attachments missing from the cache come from before the server (`fromEarlier`).
   */
  earlier?: () => Promise<AsyncGenerator<Uint8Array> | null>;
}

export type BackupResult = BackupWritten & {
  /** Records left out: no key on this device yet */
  skipped: number;
};

/** A backup made with another master key than this account's (another account). */
export class OtherKeysError extends Error {
  constructor() {
    super('This backup belongs to another account');
    this.name = 'OtherKeysError';
  }
}

const FILES_KEY = 'ensydo:backup-files';
/** Whether backups made on this device take the attachments along (on unless turned off). */
export const backupFiles = () => localStorage.getItem(FILES_KEY) !== '0';
export const setBackupFiles = (on: boolean) => localStorage.setItem(FILES_KEY, on ? '1' : '0');

/** `ensydo-backup-2026-10-22-0815.zip`, in local time. */
export function backupName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `ensydo-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.zip`;
}

/** An attachment that takes longer than this to download is left out (counted in `missing`). */
const FETCH_TIMEOUT_MS = 60_000;
/**
 * Attachments fetched at once while the backup is written, in order. One after the other, a
 * backup with many attachments spent most of its time waiting on round trips (P8NqfoNV).
 */
const PARALLEL = 6;
/** At most this many bytes of attachments fetched ahead of the writer (memory on phones) */
const AHEAD_BYTES = 32 * 1024 * 1024;

/**
 * With at least this many attachments (or bytes of them) missing from the cache, a backup first
 * looks for them in the earlier backup on this device, which it reads through once (a few seconds
 * for 200 MB). Fewer are just downloaded: the files added since the last backup are never in it.
 */
const EARLIER_FILES = 50;
const EARLIER_BYTES = 20 * 1024 * 1024;

/**
 * Writes a backup to `sink`. Attachments come from this device's cache, then the earlier backup
 * on this device (when many are missing: a cache emptied by a logout), else the server (and
 * are cached then, so the next day's backup needn't fetch them again), several at a time; ones
 * that can't be had are counted in `missing`. `size` hears about how big it will be, before it's
 * written.
 */
export async function makeBackup(
  src: BackupSource,
  sink: (chunk: Uint8Array) => Promise<void> | void,
  size?: (bytes: number) => void,
): Promise<BackupResult> {
  const { records, skipped } = await src.engine.backupRecords();
  const all = src.files ? attachmentRefs(await src.engine.storage.all()) : [];
  const { engine, db } = src;
  let total = 0;
  const began = Date.now();
  /** Where the attachments came from, for telemetry (counts and bytes only) */
  const n = { cached: 0, earlier: 0, fetched: 0, fetchedBytes: 0, kept: 0, missing: 0 };
  /** Room left in the cache (cacheRoom), read at the first file that isn't in it */
  let reading: Promise<number> | null = null;
  let room: number | undefined;
  /** Caches `data` if it fits into the room left (nothing the next backup needs is dropped for it) */
  const keep = async (id: string, data: Uint8Array) => {
    const read = await (reading ??= cacheRoom(db));
    // After the await: `room ??= await …` would check before it and reset what others took.
    room ??= read;
    if (data.length > room) return false;
    room -= data.length;
    await cache(db, id, data, false);
    return true;
  };
  for (const r of records) total += r.ciphertext.length;
  for (const ref of all) total += await encryptedSize(ref.size);
  size?.(total);
  n.earlier = await fromEarlier(src, all, keep);
  const fetchOne = async (ref: (typeof all)[number]): Promise<Uint8Array | null> => {
    try {
      const cached = (await db?.files.get(ref.id))?.data;
      if (cached) {
        n.cached++;
        return cached;
      }
      const data = await timeout(engine.files.get(ref.space, ref.id), FETCH_TIMEOUT_MS);
      n.fetched++;
      n.fetchedBytes += data.length;
      if (await keep(ref.id, data)) n.kept++;
      return data;
    } catch {
      n.missing++;
      return null;
    }
  };
  async function* files() {
    const pending: { ref: (typeof all)[number]; data: Promise<Uint8Array | null> }[] = [];
    let next = 0;
    let ahead = 0;
    const fill = () => {
      while (
        next < all.length &&
        pending.length < PARALLEL &&
        (!pending.length || ahead + all[next]!.size <= AHEAD_BYTES)
      ) {
        const ref = all[next++]!;
        ahead += ref.size;
        pending.push({ ref, data: fetchOne(ref) });
      }
    };
    fill();
    while (pending.length) {
      const { ref, data } = pending.shift()!;
      const got = await data;
      ahead -= ref.size;
      fill();
      yield { ...ref, data: got };
    }
  }
  const written = await writeBackup(
    {
      userId: src.userId,
      recovery: src.recovery,
      spaces: await engine.spaces(),
      records,
      files: files(),
    },
    sink,
  );
  traceSpan('backup', began, {
    'ensydo.backup.files': all.length,
    'ensydo.backup.cached': n.cached,
    'ensydo.backup.from_earlier': n.earlier,
    'ensydo.backup.fetched': n.fetched,
    'ensydo.backup.fetched_bytes': n.fetchedBytes,
    'ensydo.backup.kept': n.kept,
    'ensydo.backup.missing': n.missing,
    'ensydo.backup.bytes': total,
  });
  return { ...written, skipped };
}

/**
 * Puts the attachments the cache lacks into it from the earlier backup on this device (`keep`), when
 * many are missing (`EARLIER_FILES`): after a logout the cache is empty, and fetching them all
 * again took over an hour on a slow connection (C9FIcUbd). Returns how many it found. Only files
 * of the size the record says are taken; an unreadable or cut-off backup leaves the rest to the server.
 */
async function fromEarlier(
  src: BackupSource,
  all: { space: string; id: string; size: number }[],
  keep: (id: string, data: Uint8Array) => Promise<boolean>,
): Promise<number> {
  if (!src.db || !src.earlier || !all.length) return 0;
  const have = new Set(await src.db.files.toCollection().primaryKeys());
  const missing = new Map<string, { space: string; bytes: number }>();
  let bytes = 0;
  for (const ref of all) {
    if (have.has(ref.id)) continue;
    const size = await encryptedSize(ref.size);
    missing.set(ref.id, { space: ref.space, bytes: size });
    bytes += size;
  }
  if (missing.size < EARLIER_FILES && bytes < EARLIER_BYTES) return 0;
  const chunks = await src.earlier().catch(() => null);
  if (!chunks) return 0;
  let found = 0;
  try {
    await readBackup(chunks, {
      head: async () => {},
      file: async (f) => {
        const want = missing.get(f.id);
        if (!want || want.space !== f.space || want.bytes !== f.data.length) return;
        missing.delete(f.id);
        if (await keep(f.id, f.data)) found++;
        if (!missing.size) throw new Stop();
      },
    });
  } catch {
    // Done (Stop), or not a readable backup: the rest comes from the server.
  } finally {
    await chunks.return(undefined).catch(() => undefined);
  }
  return found;
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** The web: the backup as a download, with its progress in backupProgress. */
export async function downloadBackup(src: BackupSource): Promise<BackupResult> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  Object.assign(backupProgress, { running: true, done: 0, total: 0 });
  let total = 0;
  let written = 0;
  let reported = 0;
  let res: BackupResult;
  try {
    res = await makeBackup(
      src,
      (c) => {
        parts.push(c as Uint8Array<ArrayBuffer>);
        written += c.length;
        const now = Date.now();
        if (now - reported < PROGRESS_EVERY_MS) return;
        reported = now;
        Object.assign(backupProgress, { done: written, total: Math.max(total, written) });
      },
      (bytes) => {
        total = bytes;
        backupProgress.total = bytes;
      },
    );
  } finally {
    backupProgress.running = false;
  }
  saveBackupFile(new Blob(parts, { type: 'application/zip' }));
  localStorage.setItem(DOWNLOADED_KEY, String(Date.now()));
  return res;
}

/** A backup's bytes downloaded as a file (the browser's and the desktop app's downloads) */
export function saveBackupFile(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = backupName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// The desktop app's folder (its main process, apps/desktop/src/backups.ts)

interface FolderPlugin {
  folder(): Promise<{ uri?: string; name?: string }>;
  choose(): Promise<{ uri?: string; name?: string }>;
  forget(): Promise<void>;
  /** `owner`: whose backup it is (a user ID); only that owner's old ones are deleted */
  create(o: { name: string; owner: string }): Promise<{ handle: string; id: string }>;
  write(o: { handle: string; data: string }): Promise<void>;
  progress(o: { handle: string; done: number; total: number }): Promise<void>;
  close(o: { handle: string; keep: string[] }): Promise<void>;
  abort(o: { handle: string }): Promise<void>;
  /** The newest finished backup in the folder (not one being written), opened to read */
  openLatest(): Promise<{ handle?: string }>;
  /** Its next bytes (base64, at most `length`); empty at the end */
  read(o: { handle: string; length: number }): Promise<{ data: string }>;
  closeRead(o: { handle: string }): Promise<void>;
}

const plugin = (desktop?.backupFolder as FolderPlugin | undefined) ?? null;

/** In the desktop app: its backups keep 7 daily + 4 weekly (the main process prunes them). */
export const desktopBackups = !!desktop?.backupFolder;

/** Backups to a folder: only in the desktop app (browsers can't write to one by themselves). */
export const folderBackups = !!plugin;

const DOWNLOADED_KEY = 'ensydo:backup-downloaded';
/** When a backup was last downloaded here (ms), if ever */
export function lastDownload(): number | null {
  const at = Number(localStorage.getItem(DOWNLOADED_KEY));
  return at || null;
}

export interface Folder {
  uri: string;
  name: string;
}

const asFolder = (f: { uri?: string; name?: string }): Folder | null =>
  f.uri ? { uri: f.uri, name: f.name || f.uri } : null;

export const backupFolder = async () => (plugin ? asFolder(await plugin.folder()) : null);
export const chooseBackupFolder = async () => (plugin ? asFolder(await plugin.choose()) : null);
export async function forgetBackupFolder() {
  await plugin?.forget();
  localStorage.removeItem(LAST_KEY);
}

/** The last backups written to the folder, newest first: when, how big, their document IDs. */
export interface LastBackup {
  at: number;
  bytes: number;
  files: number;
  missing: number;
  /** The folder's last two complete backups (document IDs), which pruning keeps */
  ids: string[];
}

const LAST_KEY = 'ensydo:backup-last';
/** The folder gets a new one when the last is older than this. */
export const BACKUP_EVERY_MS = 24 * 60 * 60 * 1000;
/** Pieces handed to native code at a time (base64 over the bridge) */
const PIECE = 512 * 1024;
/** Progress reported to the notification and the page at most this often */
const PROGRESS_EVERY_MS = 500;

export function lastBackup(): LastBackup | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as LastBackup | null;
  } catch {
    return null;
  }
}

let current: Promise<BackupResult> | null = null;

/**
 * Writes a backup into the picked folder, then deletes old ones by its daily and weekly
 * rule. One at a time: while one runs (the daily one, say), this waits for it instead.
 */
export function backupToFolder(src: BackupSource): Promise<BackupResult> {
  current ??= writeToFolder(src).finally(() => {
    current = null;
    backupProgress.running = false;
  });
  return current;
}

async function writeToFolder(src: BackupSource): Promise<BackupResult> {
  if (!plugin) throw new Error('No backup folder here');
  Object.assign(backupProgress, { running: true, done: 0, total: 0 });
  const { handle, id } = await plugin.create({ name: backupName(), owner: src.userId });
  let reported = 0;
  let total = 0;
  let written = 0;
  const report = () => {
    const now = Date.now();
    if (now - reported < PROGRESS_EVERY_MS) return;
    reported = now;
    const t = Math.max(total, written);
    Object.assign(backupProgress, { done: written, total: t });
    // The notification (BackupService, long backups only)
    void plugin.progress({ handle, done: written, total: t }).catch(() => {});
  };
  let buffered: Uint8Array[] = [];
  let size = 0;
  const send = async (piece: Uint8Array) => {
    await plugin.write({ handle, data: await toBase64(piece) });
    written += piece.length;
    report();
  };
  const flush = async () => {
    if (!size) return;
    const piece = new Uint8Array(size);
    let at = 0;
    for (const b of buffered) {
      piece.set(b, at);
      at += b.length;
    }
    buffered = [];
    size = 0;
    await send(piece);
  };
  let res: BackupResult;
  try {
    res = await makeBackup(
      { ...src, earlier: () => readLatest(plugin) },
      async (chunk) => {
        // An attachment comes as one chunk: never hand it over whole (a big one ran native
        // code out of memory parsing the call, and the app died half-way).
        if (chunk.length >= PIECE) {
          await flush();
          for (let at = 0; at < chunk.length; at += PIECE)
            await send(chunk.subarray(at, at + PIECE));
          return;
        }
        buffered.push(chunk);
        size += chunk.length;
        if (size >= PIECE) await flush();
      },
      (bytes) => (total = bytes),
    );
    await flush();
  } catch (err) {
    await plugin.abort({ handle }).catch(() => undefined);
    throw err;
  }
  const before = lastBackup()?.ids ?? [];
  await plugin.close({ handle, keep: before.slice(0, 1) });
  const last: LastBackup = {
    at: Date.now(),
    bytes: res.bytes,
    files: res.files,
    missing: res.missing,
    ids: [id, ...before.slice(0, 1)],
  };
  localStorage.setItem(LAST_KEY, JSON.stringify(last));
  return res;
}

/** The folder's newest finished backup, in pieces (null without one). */
async function readLatest(plugin: FolderPlugin): Promise<AsyncGenerator<Uint8Array> | null> {
  const { handle } = await plugin.openLatest();
  if (!handle) return null;
  return (async function* () {
    try {
      for (;;) {
        const { data } = await plugin.read({ handle, length: PIECE * 4 });
        if (!data) return;
        yield await fromBase64(data);
      }
    } finally {
      await plugin.closeRead({ handle }).catch(() => undefined);
    }
  })();
}

/**
 * The folder's daily backup: when there's a folder and the last backup is older than a day. Runs
 * at start (after a sync) and when the app goes to the background; one at a time.
 */
export async function backupIfDue(src: () => Promise<BackupSource | null>): Promise<void> {
  if (!plugin || current) return;
  const last = lastBackup();
  if (last && Date.now() - last.at < BACKUP_EVERY_MS) return;
  const source = await src();
  if (source && (await backupFolder())) await backupToFolder(source);
}

// Restoring

/** A picked file, in pieces. */
export async function* fileChunks(blob: Blob, size = 1024 * 1024): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < blob.size; at += size)
    yield new Uint8Array(await blob.slice(at, at + size).arrayBuffer());
}

class Stop extends Error {}

/**
 * A backup's manifest and records, without its attachments. Throws core's BackupFormatError or
 * BackupTooNewError.
 */
export async function readHead(file: Blob): Promise<BackupHead> {
  let head: BackupHead | null = null;
  try {
    await readBackup(fileChunks(file), {
      head: async (h) => {
        head = h;
        throw new Stop();
      },
    });
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
  }
  return head!;
}

/** The backup's master key; throws WrongRecoveryKeyError. */
export const backupKey = (manifest: BackupManifest, recoveryKey: string) =>
  openBackupKey(manifest, recoveryKey);

/**
 * A restored file the server didn't get: `restoreFiles` uploads the copy kept here after a later
 * sync, however new the file is. (Not being able to note that, a full disk say, stops nothing.)
 */
const lookLater = (engine: SyncEngine, f: { space: string; id: string; item: string }) =>
  engine.lookForFile(f.space, f.id, f.item).catch(() => {});

export interface Restored {
  restored: number;
  unchanged: number;
  skipped: number;
  files: number;
  /** Attachments that couldn't be uploaded (offline, quota): restore again to retry */
  failedFiles: number;
  /** The sync before the uploads reached the server (else none was tried) */
  synced: boolean;
}

/**
 * Restores a backup's records into `engine` (merged, see SyncEngine.restoreBackup), runs
 * `synced` (a sync, throwing when it didn't reach the server: the lists must be on the server
 * before their files), then uploads its attachments and keeps them in this device's cache (local
 * mode: puts them into its file store).
 */
export async function restoreFrom(
  file: Blob,
  engine: SyncEngine,
  db: EnsydoDb | null,
  synced: () => Promise<void>,
  /** SyncEngine.restoreBackup's: the backup's master key, joining an account's data */
  opts?: { masterKey?: Uint8Array; join?: boolean },
): Promise<Restored> {
  const out: Restored = {
    restored: 0,
    unchanged: 0,
    skipped: 0,
    files: 0,
    failedFiles: 0,
    synced: true,
  };
  let spaces: Record<string, string> = {};
  let items: Record<string, string> = {};
  let reachable = true;
  let here: ReturnType<typeof attachmentRefs> | undefined;
  await readBackup(fileChunks(file), {
    head: async ({ manifest, records }) => {
      const res = await engine.restoreBackup(records, manifest, opts);
      ({ spaces, items } = res);
      out.restored = res.restored;
      out.unchanged = res.unchanged;
      out.skipped = res.skipped;
      await synced().catch(() => (out.synced = false));
    },
    file: async (backedUp) => {
      // Lists restored into another account have new IDs.
      const f = {
        ...backedUp,
        space: spaces[backedUp.space] ?? backedUp.space,
        // (Joining an account: a task whose ID was taken there has a new one.)
        item: items[backedUp.item] ?? backedUp.item,
      };
      // Only for what was restored (not a list left out, say). A task the server had deleted for
      // good came back under a new ID.
      const item = await engine.restoredAs(f.item, f.space);
      if (item) f.item = item;
      else {
        // Its task went to another list with the sync (a subtask follows its parent): so does it.
        here ??= attachmentRefs(await engine.storage.all());
        const at = here.find((ref) => ref.id === f.id);
        if (!at) return;
        f.space = at.space;
        f.item = at.item;
        // The server has it there, or takes none from here (a list only viewed).
        const lacks = out.synced ? await missingFiles(engine, [at]).catch(() => [at]) : [at];
        if (!lacks.length) return;
      }
      await cache(db, f.id, f.data);
      try {
        // Offline, or the connection went after its retries (transport.ts): the rest isn't tried.
        if (!out.synced || !reachable) throw new Error('offline');
        await engine.files.put(f.space, f.id, f.item, f.data);
        out.files++;
      } catch (err) {
        // 409: the server has it already.
        if (err instanceof HttpError && err.status === 409) out.files++;
        else {
          out.failedFiles++;
          await lookLater(engine, f);
          // (One too big for what's left on this device says nothing about the next.)
          if (!(err instanceof HttpError) && !storageFull(err)) reachable = false;
        }
      }
    },
  });
  return out;
}

/**
 * Uploads a backup's attachments that the server still lacks, of those the records here have
 * (what restoreFrom couldn't: offline, over the quota), each to the list its task is in now, and
 * keeps them in this device's cache. `failed`: still not up. Run it after a sync, so their
 * records are on the server.
 */
export async function uploadMissing(
  file: Blob,
  engine: SyncEngine,
  db: EnsydoDb | null,
): Promise<{ uploaded: number; failed: number }> {
  const out = { uploaded: 0, failed: 0 };
  const missing = new Map((await missingFiles(engine)).map((ref) => [ref.id, ref]));
  if (!missing.size) return out;
  let reachable = true;
  await readBackup(fileChunks(file), {
    head: async () => {},
    file: async (f) => {
      const ref = missing.get(f.id);
      if (!ref) return;
      missing.delete(f.id);
      await cache(db, f.id, f.data);
      try {
        // The connection went: the rest waits for the next time.
        if (!reachable) throw new Error('offline');
        await engine.files.put(ref.space, ref.id, ref.item, f.data);
        out.uploaded++;
      } catch (err) {
        // 409: the server has it already.
        if (err instanceof HttpError && err.status === 409) out.uploaded++;
        else {
          out.failed++;
          await lookLater(engine, ref);
          if (!(err instanceof HttpError)) reachable = false;
        }
      }
    },
  });
  return out;
}
