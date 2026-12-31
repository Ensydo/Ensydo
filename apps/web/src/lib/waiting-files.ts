import { addAttachment, setAttachmentDeleted, type SyncEngine } from '@ensydo/kernel';
import { app } from './app.svelte';
import { attachmentBlob, fileErrorMessage, type Attachment } from './attachments';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { reportError } from './report';
import { saving } from './saving';
import { sealed } from './sealed-store';
import { startUpload } from './uploads.svelte';
import {
  adopted,
  connection,
  fileKey,
  pictureKey,
  isFileKey,
  ownerNow,
  refused,
  refusedForGood,
  waitingKeys,
  type Adopt,
  type Owner,
} from './waiting';

/**
 * A new task's files: its card is gone once it's added, so nothing on screen has them anymore.
 * Each is kept on this device first (the `drafts` table) and goes up from there, one at a
 * time; offline or with the server away it's tried again when the connection is back, and
 * after a restart, and the others don't wait for it. It leaves the table only once the task has it.
 * An edited picture (#lib/edit-attached) waits the same way: it's gone from the screen once its
 * editor closes, and what was drawn on it is nowhere else.
 */

interface Waiting {
  owner: Owner;
  /** Its place among the task's files, and how a start finds one that's up already */
  addedAt: string;
  /** An edited picture: what it takes the place of, whose `addedAt` it has */
  edit?: Edit;
}
interface Edit {
  /** The picture it was made from */
  of: string;
  /**
   * The owner's files with that `addedAt` when it was saved, removed ones too: an edit that's up
   * already is none of them.
   */
  before: string[];
}
interface Kept {
  w: Waiting;
  file: File;
}
type Coming = ReturnType<typeof startUpload>;
interface How {
  /** The file just picked, for the first try, or when this device can't keep it */
  direct?: Kept;
  coming?: Coming;
  adopt?: Adopt;
  batch: Batch;
}
/** Files that start together */
interface Batch {
  /** One note says that they wait */
  told: boolean;
  /**
   * So many that a picture isn't shown from its own bytes while it goes up: those stay in memory
   * from then on (uploads.svelte.ts), and an import's hundreds would fill a phone's (qBqE1nsP).
   */
  many?: boolean;
}
/** The most files that are kept in memory once they're up */
const FEW = 20;

async function read(key: string): Promise<Kept | null> {
  const row = app.db
    ? await sealed(app.db)
        .drafts.get(key)
        .catch(() => undefined)
    : undefined;
  const f = row?.files[0];
  if (!row || !f) return null;
  const file = new File([f.data], f.name, { type: f.type, lastModified: f.lastModified });
  return { w: row.draft as Waiting, file };
}

async function write(key: string, { w, file }: Kept) {
  const db = app.db;
  if (!db) throw new Error('No local data');
  const { name, type, lastModified } = file;
  // (The app's own reloads wait for it.)
  await saving(
    sealed(db).drafts.put({
      key,
      draft: w,
      files: [{ name, type, lastModified, data: file }],
      at: Date.now(),
    }),
  );
}

/** Attaches files to a task just added, in the order they were picked. */
export async function attachFiles(owner: Owner, files: File[]) {
  const engine = app.engine;
  if (!engine) return;
  const picked = Date.now();
  // All of them on their way at once: the task's row shows them coming (c0Z8SoSs).
  const jobs = files.map((file, i) => {
    const w = { owner, addedAt: new Date(picked + i).toISOString() };
    const key = fileKey(owner.id, w.addedAt);
    sending.add(key);
    return { key, kept: { w, file }, coming: startUpload(owner.taskId, file.name, file) };
  });
  // Every one is kept before the first goes up: that may take a while, and the app may close.
  for (const { key, kept } of jobs)
    // (No room on the device: sent from memory.)
    await write(key, kept).catch((err: unknown) => reportError('new task: keeping a file', err));
  const batch = { told: false };
  await Promise.all(
    jobs.map(({ key, kept, coming }) => deliver(engine, key, { direct: kept, coming, batch })),
  );
}

/**
 * Attaches the files an import brings to the items it made (qBqE1nsP). There can be hundreds, so one
 * at a time is opened and kept here, and they go up behind that. `addedAt` is the file's own: the
 * same in every import, so none comes twice. Returns how many couldn't be opened or kept.
 */
export async function attachImported(
  files: { owner: Owner; addedAt: string; open: () => Promise<File | null> }[],
  kept: (done: number) => void,
): Promise<number> {
  const engine = app.engine;
  if (!engine) return files.length;
  const batch = { told: false, many: files.length > FEW };
  let failed = 0;
  for (const [i, { owner, addedAt, open }] of files.entries()) {
    // (Logged out, or into another account, meanwhile: the rest isn't this one's.)
    if (app.engine !== engine) return failed + files.length - i;
    const key = fileKey(owner.id, addedAt);
    if (!sending.has(key)) {
      sending.add(key);
      try {
        const file = await open();
        // (Another account's data is open by now: it isn't kept there.)
        if (!file || app.engine !== engine) throw new Error('unreadable');
        await write(key, { w: { owner, addedAt }, file });
        void deliver(engine, key, { batch });
      } catch {
        sending.delete(key);
        failed++;
      }
    }
    kept(i + 1);
  }
  return failed;
}

/**
 * Puts an edited picture in the original's place, with Undo. Resolves once it's kept here
 * (with no room on the device it's sent from memory); it goes up behind that.
 */
export async function replacePicture(
  engine: SyncEngine,
  owner: Owner,
  old: Attachment,
  file: File,
) {
  // (Logged out, or into another account, while it was edited)
  if (app.engine !== engine) return;
  // Each edit has its own key: the original can be edited again while one waits.
  const key = pictureKey(owner.id, new Date().toISOString());
  sending.add(key);
  // A row while it goes up, not a second tile beside the one it replaces (and a comment's would
  // be in the task's grid).
  const coming = startUpload(owner.taskId, file.name);
  const files = await filesAt(engine, owner, old.addedAt).catch(() => []);
  const edit = { of: old.id, before: files.map((f) => f.id) };
  const kept = { w: { owner, addedAt: old.addedAt, edit }, file };
  // (Another account's data is open by now: it isn't kept there.)
  if (app.engine !== engine) {
    coming.done();
    sending.delete(key);
    return;
  }
  await write(key, kept).catch((err: unknown) => reportError('edited picture: keeping it', err));
  void deliver(engine, key, { direct: kept, coming, batch: { told: false } });
}

/** Keys on their way now, so one isn't sent twice */
const sending = new Set<string>();

/** One tab at a time sends a file; where there are no locks, there's one tab (the apps). */
const alone = (key: string, run: () => Promise<void>): Promise<void> =>
  navigator.locks
    ? navigator.locks.request(`ensydo:waiting:${key}`, { ifAvailable: true }, async (lock) => {
        if (lock) await run();
      })
    : run();

/** One file at a time is read, encrypted and sent; one that waits to try again lets the next go. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const mine = last.then(run);
  last = mine.catch(() => undefined);
  return mine;
}

async function deliver(engine: SyncEngine, key: string, how: How) {
  sending.add(key);
  try {
    await alone(key, () => send(engine, key, how));
  } catch (err) {
    // Still kept: the next sync goes on with it.
    reportError('new task: sending a file', err);
  } finally {
    how.coming?.done();
    sending.delete(key);
  }
}

/**
 * Sends one file until the task has it, the server refuses it, or its task is gone: then it goes
 * on a new one (`adopt`, given only right after a sync: before, a moved task may only not have
 * come yet). After waiting that's no longer known, so the next sync goes on with it.
 */
async function send(
  engine: SyncEngine,
  key: string,
  { direct, coming, adopt, batch }: How,
): Promise<void> {
  let shownFor = coming ? direct?.w.owner.taskId : undefined;
  /** Whether to try again */
  const attempt = async (first: boolean): Promise<boolean> => {
    // (Logged out, or into another account, meanwhile: it isn't this one's anymore.)
    if (app.engine !== engine) return false;
    // The one just picked needn't be opened again. (Later it may have changed on the disk.)
    const kept = first && direct ? direct : ((await read(key)) ?? direct);
    if (!kept) return false;
    const { w, file } = kept;
    const known = adopted.get(key) ?? w.owner;
    let owner =
      (w.edit && (await commentWith(engine, known, w.edit.of))) ?? (await ownerNow(engine, known));
    if (!owner) {
      if (!adopt || !first) return false;
      owner = await adopt(file.name);
      adopted.set(key, owner);
      // (Another account's data is open by now: it isn't kept there.)
      if (app.engine !== engine) return false;
      // Known here before it's up: a start in between goes on with this task.
      await write(key, { w: { ...w, owner }, file }).then(
        () => adopted.delete(key),
        (err: unknown) => reportError('new task: keeping whose a file is', err),
      );
      feedback.note(m.attachment_adopted({ name: file.name }));
    }
    if (shownFor !== owner.taskId) {
      coming?.done();
      coming = startUpload(owner.taskId, file.name, w.edit || batch.many ? undefined : file);
      shownFor = owner.taskId;
    }
    try {
      if (await isUp(engine, owner, w, file)) {
        await forget(key);
        return false;
      }
      // (Removed meanwhile, or on a new task: nothing to take the place of.)
      const replaces = (await filesAt(engine, owner, w.addedAt))
        .filter((f) => f.id === w.edit?.of && !f.deletedAt)
        .map((f) => f.id);
      const id = await addAttachment(engine, owner.id, {
        name: file.name,
        type: file.type,
        data: new Uint8Array(await file.arrayBuffer()),
        addedAt: w.addedAt,
        replaces,
        onProgress: coming?.progress,
      });
      coming?.done(id);
      app.changed();
      if (replaces.length) tellEdited(engine, owner, id, replaces);
    } catch (err) {
      if (!(await isKept(key))) {
        // This device had no room for it either: nothing would try again after a restart.
        feedback.warn({ key: `attach:${file.name}`, message: fileErrorMessage(err) });
        return false;
      }
      if (refusedForGood(err)) {
        refused.add(key);
        feedback.warn({
          key: `attach:${file.name}`,
          message: `${fileErrorMessage(err)} ${m.attachment_kept({ name: file.name })}`,
        });
        return false;
      }
      if (!batch.told) feedback.note(m.attachment_waiting({ name: file.name }));
      batch.told = true;
      return true;
    }
    await forget(key);
    return false;
  };
  try {
    for (let tried = 1; await inTurn(() => attempt(tried === 1)); tried++) await connection(tried);
  } finally {
    coming?.done();
  }
}

/** Whether this device has it (one it had no room for goes from memory) */
const isKept = async (key: string) => (await waitingKeys(app.db, (k) => k === key)).length > 0;

/**
 * The comment that has an edited picture's original by now, when the one it was on is gone: its
 * task was moved, and the comment there is a new record with the same files.
 */
async function commentWith(engine: SyncEngine, was: Owner, picture: string): Promise<Owner | null> {
  if (was.id === was.taskId || (await engine.storage.get(was.id))) return null;
  // Rare, as in ownerNow: every record is read.
  for (const r of await engine.storage.all())
    if (r.payload?.type === 'comment' && r.payload.fields.attachments?.[picture])
      return { id: r.id, taskId: r.payload.fields.item, listId: r.spaceId };
  return null;
}

/** The files of a task or comment that were added at `addedAt`, removed ones too */
async function filesAt(engine: SyncEngine, owner: Owner, addedAt: string) {
  const p = (await engine.storage.get(owner.id))?.payload;
  if (p?.type !== 'item' && p?.type !== 'comment') return [];
  return Object.entries(p.fields.attachments ?? {})
    .filter(([, a]) => a.fields.addedAt === addedAt)
    .map(([id, a]) => ({ id, ...a.fields }));
}

/** Whether the task got it already: the app closed between that and forgetting it here. */
async function isUp(engine: SyncEngine, owner: Owner, w: Waiting, file: File): Promise<boolean> {
  const there = await filesAt(engine, owner, w.addedAt);
  const { edit } = w;
  if (!edit) return there.length > 0;
  // The same picture edited on another device has that `addedAt` too: only the same bytes are it.
  for (const f of there) {
    if (edit.before.includes(f.id) || f.name !== file.name || f.size !== file.size) continue;
    const blob = await attachmentBlob(engine, app.db, owner.listId, f).catch((err: unknown) => {
      // (Its file is gone from the server: sent again. Offline: asked again.)
      if (refusedForGood(err)) return null;
      throw err;
    });
    if (!blob) continue;
    const [a, b] = await Promise.all([file.arrayBuffer(), blob.arrayBuffer()]);
    const [mine, theirs] = [new Uint8Array(a), new Uint8Array(b)];
    if (theirs.every((byte, i) => byte === mine[i])) return true;
  }
  return false;
}

/** An edited picture is up as `id`, instead of `replaced`, whose files go once Undo does. */
function tellEdited(
  engine: SyncEngine,
  { id: ownerId, listId }: Owner,
  id: string,
  replaced: string[],
) {
  feedback.undoable(
    m.picture_edited(),
    async () => {
      await setAttachmentDeleted(engine, ownerId, id, new Date().toISOString());
      for (const old of replaced) await setAttachmentDeleted(engine, ownerId, old, null);
      app.changed();
      await engine.files.delete(listId, id).catch(() => undefined);
    },
    // Best effort, as for a removed file (the sync's sweep deletes what this misses).
    {
      commit: () =>
        Promise.all(replaced.map((old) => engine.files.delete(listId, old).catch(() => undefined))),
    },
  );
}

async function forget(key: string) {
  if (app.db) await sealed(app.db).drafts.delete(key);
}

/** Sends what still waits (after a sync: at the start, once online again). */
export async function sendWaitingFiles(adopt: Adopt) {
  const engine = app.engine;
  if (!engine) return;
  const keys = await waitingKeys(app.db, (k) => isFileKey(k) && !sending.has(k) && !refused.has(k));
  // In the order they were picked; claimed at once, for the sync that ends meanwhile.
  keys.sort();
  for (const k of keys) sending.add(k);
  const batch = { told: false, many: keys.length > FEW };
  await Promise.all(keys.map((k) => deliver(engine, k, { adopt, batch })));
}
