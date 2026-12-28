import { addAttachment, type SyncEngine } from '@ensydo/kernel';
import { app } from './app.svelte';
import { fileErrorMessage } from './attachments';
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
 */

interface Waiting {
  owner: Owner;
  /** Its place among the task's files, and how a start finds one that's up already */
  addedAt: string;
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
  /** Shared by files that start together: one note says that they wait */
  batch: { told: boolean };
}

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
    let owner = await ownerNow(engine, adopted.get(key) ?? w.owner);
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
    if (await isUp(engine, owner, w.addedAt)) {
      await forget(key);
      return false;
    }
    if (shownFor !== owner.taskId) {
      coming?.done();
      coming = startUpload(owner.taskId, file.name, file);
      shownFor = owner.taskId;
    }
    try {
      const id = await addAttachment(engine, owner.id, {
        name: file.name,
        type: file.type,
        data: new Uint8Array(await file.arrayBuffer()),
        addedAt: w.addedAt,
        onProgress: coming?.progress,
      });
      coming?.done(id);
      app.changed();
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

/** Whether the task got it already: the app closed between that and forgetting it here. */
async function isUp(engine: SyncEngine, owner: Owner, addedAt: string): Promise<boolean> {
  const p = (await engine.storage.get(owner.id))?.payload;
  if (p?.type !== 'item' && p?.type !== 'comment') return false;
  return Object.values(p.fields.attachments ?? {}).some((a) => a.fields.addedAt === addedAt);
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
  const batch = { told: false };
  await Promise.all(keys.map((k) => deliver(engine, k, { adopt, batch })));
}
