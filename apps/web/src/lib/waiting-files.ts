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
 * Each is kept on this device first (the `drafts` table) and goes up from there, one after
 * another; offline or with the server away it's tried again when the connection is back, and
 * after a restart. It leaves the table only once the task has it.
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
  for (const { key, kept, coming } of jobs) await deliver(engine, key, { direct: kept, coming });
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

async function deliver(
  engine: SyncEngine,
  key: string,
  how: { direct?: Kept; coming?: Coming; adopt?: Adopt },
) {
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
 * come yet).
 */
async function send(
  engine: SyncEngine,
  key: string,
  { direct, coming, adopt }: { direct?: Kept; coming?: Coming; adopt?: Adopt },
) {
  let shownFor = coming ? direct?.w.owner.taskId : undefined;
  let told = false;
  try {
    // (Logged out, or into another account, meanwhile: it isn't this one's anymore.)
    while (app.engine === engine) {
      const stored = await read(key);
      const kept = stored ?? direct;
      if (!kept) return;
      const { w, file } = kept;
      let owner = await ownerNow(engine, w.owner);
      if (!owner) {
        if (!adopt) return;
        owner = await adopt(file.name);
        // Known here before it's up: a start in between goes on with this task.
        await write(key, { w: { ...w, owner }, file });
        feedback.note(m.attachment_adopted({ name: file.name }));
      }
      if (await isUp(engine, owner, w.addedAt)) return await forget(key);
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
        return await forget(key);
      } catch (err) {
        if (!stored) {
          // This device had no room for it either: nothing would try again after a restart.
          feedback.warn({ key: `attach:${file.name}`, message: fileErrorMessage(err) });
          return;
        }
        if (refusedForGood(err)) {
          refused.add(key);
          feedback.warn({
            key: `attach:${file.name}`,
            message: `${fileErrorMessage(err)} ${m.attachment_kept({ name: file.name })}`,
          });
          return;
        }
        if (!told) feedback.note(m.attachment_waiting({ name: file.name }));
        told = true;
        await connection();
      }
    }
  } finally {
    coming?.done();
  }
}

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
  for (const k of keys) await deliver(engine, k, { adopt });
}
