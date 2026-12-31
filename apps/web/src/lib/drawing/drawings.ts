import { addAttachment, randomUuid, setAttachmentDeleted, type SyncEngine } from '@ensydo/kernel';
import { app } from '../app.svelte.js';
import { attachmentBlob, attachmentsOf, formatSize, type Attachment } from '../attachments.js';
import { feedback } from '../feedback.svelte.js';
import { m } from '../i18n';
import { reportError } from '../report.js';
import { startUpload } from '../uploads.svelte.js';
import {
  DRAWING_TYPE,
  drawingName,
  isDrawing,
  isOpenKey,
  isPendingKey,
  openKey,
  pendingKey,
  versionsOf,
} from './drawing.js';
import { edit } from './editor.svelte.js';
import { sealFile } from '../file-worker';
import { saving } from '../saving.js';
import { sealed } from '../sealed-store';
import {
  adopted,
  connection,
  ownerNow,
  refused,
  refusedForGood,
  unkept,
  waitingKeys,
  oneTab,
  type Adopt,
  type Owner,
} from '../waiting.js';

/**
 * Drawings attached to tasks and comments (XHNK3oSe; started from the paperclip, saved when the editor closes with Undo in the note, shown as a
 * picture tile). A saved edit is a new file in the old one's place (its `addedAt`), the old one
 * removed, as an edited picture (#lib/edit-attached). What can't be uploaded yet (offline)
 * waits on this device (the `drafts` table) and goes up once the server answers, also after a
 * restart; until then reopening the drawing shows that version. While the editor is open, what's
 * drawn is kept there too, so a page reloaded, closed or killed then doesn't lose it (bYlq1O45): the
 * next start takes it for saved. Versions saved apart on two
 * devices are merged element by element when one is opened or saved (#lib/drawing/island merge).
 */

/** A drawing on its way: the scene and what it replaces */
interface Pending {
  owner: Owner;
  name: string;
  /** Its place among the files: the first version's, or when it was first saved */
  addedAt: string;
  /** Live versions whose elements are in `json` already, removed once it's up */
  seen: string[];
  /** When it was written (ms): a newer one written meanwhile goes up after */
  at: number;
  /** The version waiting here that's in `json` already: when that was written */
  base?: number;
  /** The open editor's row it was saved from (`openKey`) */
  from?: string;
}

const decode = (blob: Blob) => blob.text();

/** The live attachments of a task or comment, as stored on this device now */
async function liveOf(engine: SyncEngine, ownerId: string): Promise<Attachment[]> {
  const r = await engine.storage.get(ownerId);
  const payload = r?.payload;
  const fields =
    payload?.type === 'item' || payload?.type === 'comment' ? payload.fields : undefined;
  return attachmentsOf(fields?.attachments);
}

async function readPending(key: string, db = app.db): Promise<{ p: Pending; json: Blob } | null> {
  const row = db
    ? await sealed(db)
        .drafts.get(key)
        .catch(() => undefined)
    : undefined;
  const json = row?.files[0]?.data;
  return row && json ? { p: row.draft as Pending, json } : null;
}

/** Under `key`, where its task had another ID when it was first kept (it moved since). */
async function writePending(
  p: Pending,
  json: string | Blob,
  key = pendingKey(p.owner.id, p.addedAt),
  db = app.db,
) {
  if (!db) throw new Error('No local data');
  const data = new Blob([json], { type: DRAWING_TYPE });
  await saving(
    sealed(db).drafts.put({
      key,
      draft: p,
      files: [{ name: p.name, type: DRAWING_TYPE, lastModified: p.at, data }],
      at: p.at,
    }),
  );
}

/**
 * Keeps a drawing to be sent. When what waits there isn't what this one started from (its `base`),
 * another tab saved it or its page was gone with the editor open: both are merged, as this one
 * would replace it.
 */
const keepPending = (p: Pending, json: string, db = app.db): Promise<void> => {
  const key = pendingKey(p.owner.id, p.addedAt);
  return oneTab(key, async () => {
    const now = await readPending(key, db);
    if (!now) return writePending(p, json, key, db);
    // What it learned while it waited is kept: it may have got a new task, or `sent` came.
    const { owner } = now.p;
    const seen = [...new Set([...p.seen, ...now.p.seen])];
    if (now.p.at === p.base) return writePending({ ...p, owner, seen }, json, key, db);
    const { merge } = await import('./island');
    // (Later than it: `deliver` sends it again.)
    const at = Math.max(p.at, now.p.at + 1);
    await writePending(
      { ...p, owner, seen, at, base: now.p.at },
      merge(json, await now.json.text()),
      key,
      db,
    );
  });
};

/** Where there are no locks: the editors open in this tab, by the key of what they keep */
const openHere = new Set<string>();
/** What the editors open here started from, for `deliver` to say that it's up */
const editing = new Set<{ key: string; base?: number; up: (id: string) => void }>();
const openLock = (key: string) => `ensydo:${key}`;

/**
 * Keeps what's drawn while the editor is open. A lock says that it still is, so no other tab takes
 * it for one whose page is gone (`takeLeftOpen`).
 */
function whileOpen(owner: Owner, name: string, addedAt: string, seen: Set<string>) {
  const { db, engine } = app;
  const key = openKey(owner.id, addedAt, randomUuid());
  openHere.add(key);
  let letGo = () => {};
  const open = new Promise<void>((resolve) => (letGo = resolve));
  navigator.locks?.request(openLock(key), () => open).catch(() => undefined);
  let last: Promise<unknown> = Promise.resolve();
  let failed = false;
  let scene: string | null = null;
  const self = {
    /** Its row: `Pending.from` of what's saved when it closes */
    row: key,
    db,
    key: pendingKey(owner.id, addedAt),
    /** The version waiting here that it starts from: when that was written */
    base: undefined as number | undefined,
    /** That one is on the task now, as `id`: this one takes its place too. */
    up(id: string) {
      seen.add(id);
      self.base = undefined;
      if (scene !== null) void self.keep(scene);
    },
    /** The scene now, instead of the one kept before */
    keep: (json: string) => (
      (scene = json),
      (last = last
        .then(async () => {
          // (Logged out, or into another account, meanwhile)
          if (!db || app.db !== db || app.engine !== engine) return;
          const { base } = self;
          await writePending(
            { owner, name, addedAt, seen: [...seen], at: Date.now(), base },
            json,
            key,
            db,
          );
        })
        .catch((err: unknown) => {
          // A full disk, a private window: said once, not with every stroke.
          if (!failed) reportError('drawing: keeping while open', err);
          failed = true;
        }))
    ),
    /** Closed. `safe`: what was drawn is kept elsewhere, or needn't be; else the next sync takes it. */
    async closed(safe = true) {
      editing.delete(self);
      await last;
      if (safe && db && app.db === db)
        await sealed(db)
          .drafts.delete(key)
          .catch(() => undefined);
      openHere.delete(key);
      letGo();
    },
  };
  editing.add(self);
  return self;
}

/** Whether the server wouldn't take it, which is said then */
function tooBig(name: string, size: number): boolean {
  const limits = app.me?.files;
  if (!limits || size <= limits.maxFileBytes) return false;
  feedback.warn({
    key: 'drawing',
    message: m.attachment_too_big_size({ name, max: formatSize(limits.maxFileBytes) }),
  });
  return true;
}

/**
 * What an editor kept whose page went away with it open: saved now, as if it had been closed. One
 * too big to go up stays as it is until that drawing is opened (`opening`), to make it smaller.
 */
async function takeLeftOpen(engine: SyncEngine, is: (key: string) => boolean, opening = false) {
  const take = async (key: string) => {
    const { db } = app;
    if (!db || app.engine !== engine) return;
    const left = await readPending(key, db);
    if (!left) return;
    const { p, json } = left;
    const waiting = await readPending(pendingKey(p.owner.id, p.addedAt), db);
    // (Gone right after it was saved, before its own row was dropped: it's all there.)
    if (waiting?.p.from !== key) {
      if (!opening && tooBig(p.name, json.size)) return void refused.add(key);
      await keepPending({ ...p, from: key }, await json.text(), db);
    }
    await sealed(db).drafts.delete(key);
  };
  for (const key of await waitingKeys(app.db, is))
    try {
      if (!navigator.locks) {
        if (!openHere.has(key)) await take(key);
      } else
        await navigator.locks.request(openLock(key), { ifAvailable: true }, (free) =>
          free ? take(key) : undefined,
        );
    } catch (err) {
      reportError('drawing: left open', err);
    }
}

/**
 * Opens a drawing in the editor (`a`), or a new one (`a` null), and saves what changed when it
 * closes. `readOnly`: only shown (a viewer of a shared list, someone else's comment).
 */
export async function openDrawing(owner: Owner, a: Attachment | null, readOnly = false) {
  const engine = app.engine;
  if (!engine) return;
  const live = await liveOf(engine, owner.id).catch(() => [] as Attachment[]);
  const addedAt = a?.addedAt ?? new Date().toISOString();
  const name =
    a?.name ??
    drawingName(
      live.map((f) => f.name),
      m.drawing_name(),
    );
  const seen = new Set<string>();
  const open = readOnly ? null : whileOpen(owner, name, addedAt, seen);
  // What it starts from: a version still waiting here, merged with the versions there are.
  const json = (async () => {
    if (!a) return undefined;
    const versions = versionsOf(live, a);
    const mine = openKey(owner.id, a.addedAt, '');
    if (!readOnly) await takeLeftOpen(engine, (k) => k.startsWith(mine), true);
    const waiting = readOnly ? null : await readPending(pendingKey(owner.id, a.addedAt));
    if (open) open.base = waiting?.p.at;
    const texts = await Promise.all(
      versions
        .filter((v) => !waiting?.p.seen.includes(v.id))
        .map(async (v) => {
          const text = await decode(await attachmentBlob(engine, app.db, owner.listId, v));
          seen.add(v.id);
          return text;
        }),
    );
    for (const id of waiting?.p.seen ?? []) seen.add(id);
    const all = waiting ? [await waiting.json.text(), ...texts] : texts;
    if (all.length < 2) return all[0];
    const { merge } = await import('./island');
    return merge(all[0]!, ...all.slice(1));
  })();
  const out = await edit(name, json, readOnly, open?.keep);
  if (out === null || !open) return void (await open?.closed());
  if (tooBig(name, new Blob([out]).size)) return open.closed();
  const p: Pending = {
    owner,
    name,
    addedAt,
    seen: [...seen],
    at: Date.now(),
    base: open.base,
    from: open.row,
  };
  let kept = true;
  try {
    // Kept here first: the app may close or go offline before it's up.
    await keepPending(p, out, open.db);
  } catch (err) {
    reportError('drawing: keeping', err);
    kept = false;
    // A full disk: what was kept while it was open stays until it's up, as new as there's room for.
    await open.keep(out);
  }
  if (kept) await open.closed();
  const up = await deliver(engine, open.key, { direct: { json: out, p, kept } });
  if (!kept) await open.closed(up);
}

/**
 * A new drawing as a file, for what has no owner to save into yet: a new task's files, a comment
 * being written (wVmBOEc3). Null when the editor closed with nothing drawn. `taken`: the names
 * already there, so it gets the next free "Drawing" name. `keep` gets it as it's drawn, for what
 * keeps its files on this device (a new task).
 */
export async function newDrawingFile(
  taken: string[],
  keep?: (file: File) => void,
): Promise<File | null> {
  const name = drawingName(taken, m.drawing_name());
  // After the menu that started it has given the focus back to its button: the editor takes it.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const file = (json: string) =>
    new File([json], name, { type: DRAWING_TYPE, lastModified: Date.now() });
  const out = await edit(
    name,
    Promise.resolve(undefined),
    false,
    keep && ((json) => keep(file(json))),
  );
  return out === null ? null : file(out);
}

/** Shows a drawing without editing it (a new task's file, where there's no owner yet) */
export async function viewDrawing(listId: string, a: Attachment) {
  // On a list's read-only page (app.guest), from the link's server.
  if (app.guest) return void (await edit(a.name, app.guest.file(a).then(decode), true));
  const engine = app.engine;
  if (!engine) return;
  await edit(a.name, attachmentBlob(engine, app.db, listId, a).then(decode), true);
}

/** Keys being uploaded now (`deliver`), so one isn't sent twice */
const sending = new Set<string>();

/**
 * Uploads a waiting drawing and removes the versions it replaces; while the server can't be
 * reached, tries again when the browser is back online (or a while later). `direct`: the
 * drawing just saved, for when this device can't keep it (no database): sent from memory. A task that
 * moved meanwhile is followed; one that's gone gets a new one from `adopt`, given only right after a
 * sync (before, the moved one may only not have come yet). Whether it's up.
 */
async function deliver(
  engine: SyncEngine,
  key: string,
  { direct, adopt }: { direct?: { json: string; p: Pending; kept: boolean }; adopt?: Adopt },
): Promise<boolean> {
  if (sending.has(key)) return false;
  sending.add(key);
  let coming: ReturnType<typeof startUpload> | null = null;
  let shownFor = '';
  let tried = 0;
  /** Not kept here: from memory, before an older one that waits (it's in it) */
  let memory = direct?.kept === false ? direct : undefined;
  // (By its open editor's row, if there's one: counted once.)
  const inMemory = memory?.p.from ?? key;
  if (memory) unkept.add(inMemory);
  /** The account closed: one only in memory goes with it, and that's said. */
  const closed = () => {
    if (memory) feedback.warn({ key: 'drawing', message: m.attachment_failed() });
    return false;
  };
  try {
    for (;;) {
      // (Logged out, or into another account, meanwhile: it stays kept with its own.)
      if (app.engine !== engine) return closed();
      const stored = memory ? null : await readPending(key);
      // (Kept here and gone: a sync has sent it already, whole, since it was kept.)
      const fresh = direct?.kept ? undefined : direct;
      const kept = stored?.p ?? fresh?.p;
      const json = stored ? await stored.json.text() : fresh?.json;
      if (!kept || json === undefined) return false;
      let owner = await ownerNow(engine, adopted.get(key) ?? kept.owner);
      if (!owner) {
        if (!adopt || tried) return false;
        owner = await adoptOnce(engine, key, kept, json, adopt);
        // (Another tab was first, and is sending it; or another account is open by now.)
        if (!owner) return false;
        feedback.note(m.attachment_adopted({ name: kept.name }));
      }
      const p = { ...kept, owner };
      if (!coming || shownFor !== owner.taskId) {
        coming?.done();
        coming = startUpload(owner.taskId, p.name);
        shownFor = owner.taskId;
      }
      try {
        const replaced = await upload(engine, p, json, coming.progress);
        const { added } = replaced;
        // (With another device's changes merged into it, what started from it doesn't have those.)
        const as = replaced.merged ? null : added;
        if (as) for (const e of editing) if (e.key === key && e.base === p.at) e.up(as);
        const newer = await oneTab(key, () => sent(key, p, as, !!memory));
        memory = undefined;
        unkept.delete(inMemory);
        // A newer edit came meanwhile: it goes up next, over this one.
        if (newer) continue;
        app.changed();
        if (added !== null) tell(engine, p, added, replaced.removed);
        return true;
      } catch (err) {
        // (Closed while it was in work: one kept here stays its account's, one that isn't goes.)
        if (app.engine !== engine) return closed();
        if (refusedForGood(err)) {
          // No room, no access: kept here, tried again at the next start.
          refused.add(key);
          feedback.warn({ key: 'drawing', message: m.drawing_failed() });
          reportError('drawing: upload', err);
          return false;
        }
        if (!app.db) {
          feedback.warn({ key: 'drawing', message: m.drawing_failed() });
          return false;
        }
        if (!tried) feedback.note(m.drawing_waiting());
        await connection(++tried);
      }
    }
  } finally {
    coming?.done();
    sending.delete(key);
    unkept.delete(inMemory);
  }
}

/**
 * It's up, as `id`: nothing waits any more, unless a newer edit came meanwhile (true), which
 * takes its place when it started from it. `memory`: it wasn't kept, only what it started from.
 */
async function sent(key: string, p: Pending, id: string | null, memory: boolean) {
  const { db } = app;
  const now = await readPending(key, db);
  if (!db || !now) return false;
  if (now.p.at === p.at || (memory && now.p.at === p.base)) {
    await sealed(db)
      .drafts.delete(key)
      .catch(() => undefined);
    return false;
  }
  if (id && now.p.base === p.at)
    await writePending({ ...now.p, seen: [...now.p.seen, id] }, now.json, key, db).catch(
      (err: unknown) => reportError('drawing: what it replaces', err),
    );
  return true;
}

/**
 * A new task for a drawing whose own is gone, known here before it's up, so a start in between goes
 * on with it. One tab makes it: null when another did, or when another account was opened meanwhile.
 */
const adoptOnce = (
  engine: SyncEngine,
  key: string,
  kept: Pending,
  json: string,
  adopt: Adopt,
): Promise<Owner | null> =>
  oneTab(key, async () => {
    const now = await readPending(key);
    if (app.db && now?.p.owner.id !== kept.owner.id) return null;
    const owner = await adopt(kept.name);
    adopted.set(key, owner);
    if (app.engine !== engine) return null;
    await writePending({ ...(now?.p ?? kept), owner, seen: [] }, now?.json ?? json, key).then(
      () => adopted.delete(key),
      (err: unknown) => reportError('drawing: keeping whose it is', err),
    );
    return owner;
  });

/**
 * Up with it: merged first with versions saved elsewhere since it was opened (synced in
 * meanwhile), the versions it replaces removed in the same write. Returns the new file's ID and those.
 */
async function upload(
  engine: SyncEngine,
  p: Pending,
  json: string,
  progress: (f: number) => void,
): Promise<{ added: string | null; removed: string[]; merged: boolean }> {
  const live = await liveOf(engine, p.owner.id);
  const newer = live.filter(
    (f) => f.addedAt === p.addedAt && isDrawing(f) && !p.seen.includes(f.id),
  );
  if (newer.length) {
    const texts = await Promise.all(
      newer.map(async (f) => decode(await attachmentBlob(engine, app.db, p.owner.listId, f))),
    );
    const { merge } = await import('./island');
    json = merge(json, ...texts);
  }
  const removed = live.filter((f) => p.seen.includes(f.id) || newer.includes(f)).map((f) => f.id);
  const added = await addAttachment(engine, p.owner.id, {
    name: p.name,
    type: DRAWING_TYPE,
    sealed: await sealFile(new Blob([json])),
    addedAt: p.addedAt,
    replaces: removed,
    onProgress: progress,
  });
  return { added, removed, merged: newer.length > 0 };
}

/**
 * The note once it's up, as `added`: a new one attached, or an edit saved, with Undo. By what it
 * replaced, not by who sends it: a sync's resend (sendWaitingDrawings) can be first with one just
 * saved, and Undo would take a new drawing away.
 */
function tell(engine: SyncEngine, p: Pending, added: string, removed: string[]) {
  const { id: ownerId, listId } = p.owner;
  if (!removed.length) return void feedback.note(m.drawing_attached());
  feedback.undoable(
    m.drawing_saved(),
    async () => {
      await setAttachmentDeleted(engine, ownerId, added, new Date().toISOString());
      for (const id of removed) await setAttachmentDeleted(engine, ownerId, id, null);
      app.changed();
      await engine.files.delete(listId, added).catch(() => undefined);
    },
    // Best effort, as for a removed file (the sync's sweep deletes what this misses).
    {
      commit: () =>
        Promise.all(removed.map((id) => engine.files.delete(listId, id).catch(() => undefined))),
    },
  );
}

/**
 * Uploads the drawings still waiting on this device (after a sync: at the start, once online), those
 * whose page went away with the editor open too.
 */
export async function sendWaitingDrawings(adopt: Adopt) {
  const engine = app.engine;
  if (!engine) return;
  await takeLeftOpen(engine, (k) => isOpenKey(k) && !refused.has(k));
  const keys = await waitingKeys(app.db, (k) => isPendingKey(k) && !refused.has(k));
  await Promise.all(keys.map((k) => deliver(engine, k, { adopt })));
}
