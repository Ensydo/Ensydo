import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  attachmentRefs,
  decryptFile,
  HttpError,
  randomUuid,
  restoreFiles,
  toBase64,
  type Attachment,
  type FileTransport,
  type LocalRecord,
  type SyncEngine,
  type Transport,
} from '@ensydo/kernel';
import { feedback } from './feedback.svelte';
import { getLocale, m } from './i18n';
import { isBackground, isNative } from './native/platform';
import type { EnsydoDb } from './storage';

import { typeByName } from '@ensydo/kernel';
export { attachmentsOf, type Attachment } from '@ensydo/kernel';

/** Shown as a picture (browsers show these in an <img>; scripts in an SVG don't run there). */
export const isImage = (a: Pick<Attachment, 'type' | 'name'>) =>
  /^image\/(png|jpeg|gif|webp|avif|svg\+xml|bmp)$/.test(a.type || typeByName(a.name));

/** Shown in the app's own PDF viewer (FileViewer, by pdf.js) */
export const isPdf = (a: Pick<Attachment, 'type' | 'name'>) =>
  a.type === 'application/pdf' || (!a.type && /\.pdf$/i.test(a.name));

/** Played in the viewer (whether the browser knows the format shows when it tries) */
export const isVideo = (a: Pick<Attachment, 'type' | 'name'>) =>
  (a.type || typeByName(a.name)).startsWith('video/');

export function formatSize(bytes: number): string {
  if (bytes < 1024) return m.size_bytes({ n: bytes });
  if (bytes < 1024 * 1024) return m.size_kb({ n: Math.round(bytes / 1024) });
  const mb = bytes / 1024 / 1024;
  if (mb < 1024) return m.size_mb({ n: mb < 10 ? mb.toFixed(1) : Math.round(mb) });
  return m.size_gb({ n: (mb / 1024).toFixed(1) });
}

/** How far an upload is (0 to 1), as the language writes it ("42%", "42 %"). */
export const formatProgress = (fraction: number) =>
  new Intl.NumberFormat(getLocale(), { style: 'percent' }).format(fraction);

/**
 * The encrypted copies of attachments stay on this device, without a cap of their own (the app is local-first): only when everything the app stores (records, files,
 * the app's own cache) would pass this share of what the browser grants are the least recently
 * opened dropped. The rest of the quota stays for records and the browser's own bookkeeping.
 */
const QUOTA_SHARE = 0.8;

/**
 * How many bytes can still be stored before the quota pressure line (`QUOTA_SHARE`). Infinite
 * without a StorageManager (older browsers, tests): then a write that doesn't fit fails, and
 * `cache` makes room then.
 */
async function storageRoom(): Promise<number> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    if (quota) return Math.floor(quota * QUOTA_SHARE) - (usage ?? 0);
  } catch {
    // No StorageManager.
  }
  return Infinity;
}

let persisting: Promise<boolean> | null = null;
/**
 * Asks the browser to keep this origin's storage when the disk runs low, instead of evicting it
 * whole (best-effort storage is evicted all at once, records and files alike). Chromium grants it
 * without asking (installed app, bookmarked, much used) or says no; Firefox asks the user once;
 * Android's WebView keeps app data anyway. Asked once per page load, when there's an account.
 */
export function persistStorage(): Promise<boolean> {
  return (persisting ??= (async () => {
    try {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  })());
}

const blobs = new Map<string, Promise<Blob>>();

/** A file just attached from this device: its contents are these, not downloaded back. */
export function keepBlob(id: string, blob: Blob) {
  blobs.set(id, Promise.resolve(blob));
}

/**
 * Files of a task still being written (a draft's, kd9MZyzq), shown as attachments before they
 * are one: each File gets an Attachment with an ID of its own (`local-…`, never on the server),
 * and `attachmentBlob` hands back the File itself. Held weakly: a dropped draft's files go.
 */
const locals = new WeakMap<File, Attachment>();
const shownDrafts = new Map<string, WeakRef<File>>();

/** The file, as an attachment of a draft (the same one each time for the same File) */
export function localAttachment(file: File): Attachment {
  let a = locals.get(file);
  if (!a) {
    a = {
      id: `local-${randomUuid()}`,
      name: file.name,
      type: file.type,
      size: file.size,
      key: '',
      addedAt: new Date(file.lastModified).toISOString(),
    };
    locals.set(file, a);
    shownDrafts.set(a.id, new WeakRef(file));
  }
  return a;
}

/** A draft's file (`localAttachment`), not one on the server */
export const isLocal = (a: Pick<Attachment, 'id'>) => a.id.startsWith('local-');

/**
 * An attachment's contents, decrypted: from memory, this device's cache, or the server (then
 * cached). Throws when it can't be had (offline and not cached, gone on the server). Kept in
 * memory for the next time unless `remember` is false (a preview is made from it once).
 */
export function attachmentBlob(
  engine: SyncEngine,
  db: EnsydoDb | null,
  listId: string,
  a: Attachment,
  remember = true,
): Promise<Blob> {
  if (isLocal(a)) {
    const file = shownDrafts.get(a.id)?.deref();
    return file ? Promise.resolve(file) : Promise.reject(new Error('a dropped draft file'));
  }
  let blob = blobs.get(a.id);
  if (!blob) {
    blob = (async () => {
      const cached = await db?.files.get(a.id).catch(() => undefined);
      let data = cached?.data;
      if (!data) {
        data = await engine.files.get(listId, a.id);
        void cache(db, a.id, data);
      } else void db?.files.update(a.id, { at: Date.now() }).catch(() => undefined);
      const plain = await decryptFile(data, a.key);
      return new Blob([plain as Uint8Array<ArrayBuffer>], {
        type: a.type || 'application/octet-stream',
      });
    })();
    if (!remember) return blob;
    blobs.set(a.id, blob);
    blob.catch(() => blobs.delete(a.id));
  }
  return blob;
}

/**
 * Keeps an encrypted file on this device. Drops the least recently opened ones only under quota
 * pressure (`makeRoom`). `trim: false` leaves that to the caller (a backup caches only into the
 * room left, `cacheRoom`, and never drops anything for it).
 */
export async function cache(db: EnsydoDb | null, id: string, data: Uint8Array, trim = true) {
  if (!db) return;
  try {
    // Local mode's own copy stays one (it's kept already).
    if ((await db.files.get(id))?.keep) return;
    if (trim) await makeRoom(db, data.length);
    await db.files.put({ id, data, at: Date.now() });
  } catch {
    if (!trim) return;
    // The quota ran out before the estimate said so: room for twice this, then once more.
    try {
      await makeRoom(db, data.length * 2, true);
      await db.files.put({ id, data, at: Date.now() });
    } catch {
      // A full disk or a private window: it just isn't cached.
    }
  }
}

/**
 * Drops the least recently opened files (never local mode's `keep` ones) until `bytes` more fit
 * under the quota pressure line, or, with `force`, until `bytes` are freed.
 */
export async function makeRoom(db: EnsydoDb | null, bytes: number, force = false) {
  if (!db) return;
  const room = force ? 0 : await storageRoom();
  let need = bytes - room;
  if (need <= 0) return;
  const drop: string[] = [];
  await db.files
    .orderBy('at')
    .until(() => need <= 0)
    .each((f) => {
      if (f.keep) return;
      need -= f.data.length;
      drop.push(f.id);
    });
  if (drop.length) await db.files.bulkDelete(drop);
}

/**
 * How many more bytes fit before quota pressure (one estimate, no read of the files). A backup
 * caches what it fetches only into this room: dropping the least recently opened instead would,
 * with more files than fit, drop exactly the ones the next backup reads first, so every backup
 * downloaded all of them again. This way the same files stay and a backup fetches only the rest.
 */
export const cacheRoom = (db: EnsydoDb | null): Promise<number> =>
  db ? storageRoom() : Promise.resolve(0);

/**
 * The server's transport, keeping what it uploads in this device's cache too: after a restored
 * database the server may lack files uploaded since its dump, and this copy is what puts them
 * back (`uploadAfterRestart`).
 */
export function cachingUploads(transport: Transport, db: () => EnsydoDb | null): Transport {
  const files = transport.files;
  if (!files) return transport;
  return {
    ...transport,
    files: {
      ...files,
      put: async (space, id, item, data, onProgress) => {
        await files.put(space, id, item, data, onProgress);
        await cache(db(), id, data);
      },
    },
  };
}

/**
 * After a restored database, or a push of records that waited: uploads the cached files the
 * server lacks (core's restoreFiles).
 */
export async function uploadAfterRestart(engine: SyncEngine, db: EnsydoDb | null) {
  const res = await restoreFiles(engine, async (id) => (await db?.files.get(id))?.data);
  if (res?.uploaded || res?.failed)
    console.info(`attachments uploaded again: ${res.uploaded} uploaded, ${res.failed} refused`);
}

/**
 * While the server copy of a trial that ended without a plan is due to go (the plan's `deletes`,
 * tkyAb8oM): fetches every attachment of these lists this device lacks and keeps all of them
 * (`keep`, never dropped to make room), so the device holds the files as well as the tasks, and a
 * plan later uploads both again (uploadAfterRestart). Every device does this, so a file is lost
 * only when no device came online in the days before. A file the server refuses or no longer has
 * is skipped (`failed`); a full disk stops it (`full`). Offline it throws (a try after the next
 * sync). The `keep` mark stays after a plan, as local mode's does: at most the trial's file cap.
 */
export async function keepFilesBeforeDeletion(
  engine: Pick<SyncEngine, 'files'>,
  db: EnsydoDb | null,
  records: LocalRecord[],
  /** The lists whose server copy goes (the account's own) */
  goes: (spaceId: string) => boolean,
): Promise<{ fetched: number; kept: number; failed: number; full: boolean }> {
  const n = { fetched: 0, kept: 0, failed: 0, full: false };
  if (!db) return n;
  for (const ref of attachmentRefs(records)) {
    if (!goes(ref.space)) continue;
    const had = await db.files.get(ref.id);
    if (had?.keep) continue;
    if (had) {
      await db.files.update(ref.id, { keep: true });
      n.kept++;
      continue;
    }
    let data: Uint8Array;
    try {
      data = await engine.files.get(ref.space, ref.id);
    } catch (err) {
      // Gone on the server already, or refused: skipped. Offline: next time.
      if (err instanceof HttpError) {
        n.failed++;
        continue;
      }
      throw err;
    }
    try {
      // Room from the files that aren't kept, never from records.
      await makeRoom(db, data.length);
      await db.files.put({ id: ref.id, data, at: Date.now(), keep: true });
    } catch {
      n.full = true;
      break;
    }
    n.fetched++;
  }
  return n;
}

// The Android app saves through DownloadsPlugin.kt: its WebView ignores `<a download>` of a blob.
interface DownloadsPlugin {
  start(o: { name: string; type: string }): Promise<{ handle?: string }>;
  write(o: { handle: string; data: string }): Promise<void>;
  /** `uri`: the saved file, for `open` (none when `ok` was false) */
  finish(o: { handle: string; ok: boolean }): Promise<{ uri?: string }>;
  open(o: { uri: string }): Promise<void>;
}
const downloads =
  isNative && !isBackground && Capacitor.isPluginAvailable('Downloads')
    ? registerPlugin<DownloadsPlugin>('Downloads')
    : null;
/** Pieces handed to native code at a time (base64 over the bridge), like backups */
const PIECE = 512 * 1024;

/**
 * Saves an attachment to the device (a download), and says so in a note (8rpuqrLN). In the Android
 * app the note opens the file, and so does the notification DownloadsPlugin.kt posts.
 */
export async function download(blob: Blob, name: string) {
  if (downloads) {
    const { handle } = await downloads.start({ name, type: blob.type });
    // Backed out of where to save it (older Androids ask).
    if (!handle) return;
    let ok = false;
    let uri: string | undefined;
    try {
      for (let at = 0; at < blob.size; at += PIECE) {
        const piece = new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer());
        await downloads.write({ handle, data: await toBase64(piece) });
      }
      ok = true;
    } finally {
      ({ uri } = await downloads.finish({ handle, ok }));
    }
    if (uri) {
      const saved = uri;
      feedback.offer(m.attachment_downloaded({ name }), {
        label: m.attachment_open_saved(),
        run: () => downloads.open({ uri: saved }).catch(() => undefined),
      });
    } else feedback.note(m.attachment_downloaded({ name }));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  // The browser shows the file itself (its download bar); this says the click did something.
  feedback.note(m.attachment_downloaded_web({ name }));
}

// The Android app shares through ShareFilePlugin.kt: its WebView has no `navigator.share`.
interface ShareFilePlugin {
  start(o: { name: string; type: string }): Promise<{ handle: string }>;
  write(o: { handle: string; data: string }): Promise<void>;
  finish(o: { handle: string; ok: boolean }): Promise<void>;
}
const shares =
  isNative && !isBackground && Capacitor.isPluginAvailable('ShareFile')
    ? registerPlugin<ShareFilePlugin>('ShareFile')
    : null;

/**
 * Files can be handed to another app here (the viewers' Share, 5flV9Rrl): the Android app, or a
 * browser that shares files (Chrome on Android, Safari, Edge on Windows; not Firefox or Linux).
 */
export function canShareFiles(): boolean {
  if (shares) return true;
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File([''], 'a.txt', { type: 'text/plain' })] });
}

/** Hands an attachment to another app (the system's share sheet). Backing out of it is no error. */
export async function shareFile(blob: Blob, name: string) {
  if (shares) {
    const { handle } = await shares.start({ name, type: blob.type });
    let ok = false;
    try {
      for (let at = 0; at < blob.size; at += PIECE) {
        const piece = new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer());
        await shares.write({ handle, data: await toBase64(piece) });
      }
      ok = true;
    } finally {
      await shares.finish({ handle, ok });
    }
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  try {
    await navigator.share({ files: [file] });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    throw err;
  }
}

/** Whether an error comes from the server's file storage, or from not reaching it. */
export const isFileFailure = (err: unknown) =>
  err instanceof HttpError ||
  (err instanceof TypeError && /fetch|network|load failed/i.test(err.message));

/** What to tell the user when adding or moving a file failed. */
export function fileErrorMessage(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 413) return m.attachment_too_big();
    if (err.status === 403) return m.attachment_no_access();
    return m.attachment_failed();
  }
  return m.attachment_offline();
}

/**
 * Local mode's attachments (no server): the encrypted files kept in this device's database, as
 * the only copy (`keep`, never dropped from the cache). IDs are unique across lists, so a task
 * moved to another list keeps its files where they are.
 */
export function localFiles(db: () => EnsydoDb | null): FileTransport {
  const files = () => {
    const d = db();
    if (!d) throw new Error('No local data');
    return d.files;
  };
  return {
    put: async (_space, id, _item, data, onProgress) => {
      await files().put({ id, data, at: Date.now(), keep: true });
      onProgress?.(1);
    },
    get: async (_space, id) => {
      const f = await files().get(id);
      if (!f) throw new HttpError(404);
      return f.data;
    },
    delete: async (_space, id) => {
      await files().delete(id);
    },
    // A duplicate's file is a copy under a new ID, so removing one leaves the other's.
    copy: async (from, to) => {
      if (!to.id || to.id === from.id) return;
      const f = await files().get(from.id);
      if (!f) throw new HttpError(404);
      await files().put({ id: to.id, data: f.data, at: Date.now(), keep: true });
    },
  };
}
