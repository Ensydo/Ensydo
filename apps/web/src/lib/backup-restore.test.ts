import {
  addAttachment,
  attachmentRefs,
  createItem,
  createList,
  generateKey,
  generateRecoveryKey,
  HttpError,
  MemoryStorage,
  moveTree,
  project,
  purgeItems,
  readAttachment,
  restoreFiles,
  SyncEngine,
  wrapWithRecoveryKey,
  WrongRecoveryKeyError,
  type FileTransport,
} from '@ensydo/kernel';
import { FakeServer } from '@ensydo/test-support/fake-server';
import { describe, expect, it, vi } from 'vitest';
import type { EnsydoDb } from './storage';

vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1e9, usage: 0 }) } });

const { backupKey, backupName, fileChunks, makeBackup, readHead, restoreFrom, uploadMissing } =
  await import('./backup');

const userId = '00000000-0000-4000-8000-000000000001';

/** A server's file store in memory; `refuse` answers puts with that status. */
function fileStore(refuse = 0) {
  const files = new Map<string, Uint8Array>();
  /** The task each file was put for */
  const tasks = new Map<string, string>();
  const store: FileTransport & { files: typeof files; tasks: typeof tasks; refuse: number } = {
    files,
    tasks,
    refuse,
    put: async (space, id, item, data) => {
      if (store.refuse) throw new HttpError(store.refuse);
      files.set(`${space}/${id}`, data);
      tasks.set(`${space}/${id}`, item);
    },
    get: async (space, id) => {
      const f = files.get(`${space}/${id}`);
      if (!f) throw new HttpError(404);
      return f;
    },
    delete: async () => {},
    copy: async () => {},
    missing: async (refs) => refs.filter((f) => !files.has(`${f.space}/${f.id}`)),
  };
  return store;
}

const engineWith = (masterKey: Uint8Array, files: FileTransport, user = userId) =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
      files,
    },
    userId: user,
    masterKey,
  });

async function backedUp(files = 1) {
  const masterKey = await generateKey();
  const recoveryKey = await generateRecoveryKey();
  const engine = await engineWith(masterKey, fileStore());
  const list = await createList(engine, { name: 'Trip', order: 'a0' });
  const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
  for (let i = 0; i < files; i++)
    await addAttachment(engine, item, {
      name: i ? `scan-${i + 1}.txt` : 'scan.txt',
      type: 'text/plain',
      data: new TextEncoder().encode(`P123-${i}`),
    });
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let announced = 0;
  const res = await makeBackup(
    {
      engine,
      db: null,
      userId,
      recovery: await wrapWithRecoveryKey(masterKey, recoveryKey),
      files: true,
    },
    (c) => void parts.push(c.slice()),
    (bytes) => (announced = bytes),
  );
  const file = new Blob(parts, { type: 'application/zip' });
  return { masterKey, recoveryKey, file, res, announced, item, list };
}

describe('a backup', () => {
  it('is named after when it was made', () => {
    expect(backupName(new Date(2026, 9, 22, 8, 5))).toBe('ensydo-backup-2026-10-22-0805.zip');
  });

  it('is read back in pieces', async () => {
    const blob = new Blob([new Uint8Array(2500)]);
    const sizes: number[] = [];
    for await (const c of fileChunks(blob, 1000)) sizes.push(c.length);
    expect(sizes).toEqual([1000, 1000, 500]);
  });

  it('has its records and files, and opens with the recovery key only', async () => {
    const { file, res, announced, recoveryKey } = await backedUp();
    expect(res).toMatchObject({ files: 1, missing: 0, skipped: 0 });
    expect(announced).toBeGreaterThan(0);
    const head = await readHead(file);
    expect(head.manifest.userId).toBe(userId);
    expect(head.records.length).toBeGreaterThan(0);
    await expect(backupKey(head.manifest, recoveryKey)).resolves.toBeInstanceOf(Uint8Array);
    await expect(backupKey(head.manifest, await generateRecoveryKey())).rejects.toBeInstanceOf(
      WrongRecoveryKeyError,
    );
  });

  it('restores the tasks and uploads their files after the sync', async () => {
    const { file, masterKey, item } = await backedUp();
    const store = fileStore();
    const engine = await engineWith(masterKey, store);
    let synced = false;
    const out = await restoreFrom(file, engine, null, async () => {
      synced = true;
    });
    expect(synced).toBe(true);
    expect(out).toMatchObject({ files: 1, failedFiles: 0, skipped: 0 });
    expect(out.restored).toBeGreaterThan(0);
    const task = project(await engine.storage.all()).tasks.get(item)!;
    expect(task.title).toBe('Passport');
    expect(task.attachments.map((a) => a.name)).toEqual(['scan.txt']);
    expect(store.files.size).toBe(1);

    // Again: nothing new, and the file counts as there.
    const again = await restoreFrom(file, engine, null, async () => {});
    expect(again.restored).toBe(0);
    expect(again.unchanged).toBeGreaterThan(0);
  });

  /** The one task called Passport in `space` is what the file there was put for. */
  async function expectFileOf(
    engine: SyncEngine,
    store: ReturnType<typeof fileStore>,
    not: string,
  ) {
    const found = [...project(await engine.storage.all()).tasks.values()].filter(
      (t) => t.title === 'Passport' && t.id !== not,
    );
    expect(found).toHaveLength(1);
    const { id, attachments } = found[0]!;
    const { spaceId } = (await engine.storage.get(id))!;
    expect(store.tasks.get(`${spaceId}/${attachments[0]!.id}`)).toBe(id);
    const data = await readAttachment(engine, spaceId, attachments[0]!.id, attachments[0]!.key);
    expect(new TextDecoder().decode(data)).toBe('P123-0');
  }

  it('puts a file with its task where that has another ID: taken in this account already', async () => {
    // A profile without an account started from the account's backup, then joins the account.
    const { file, masterKey, recoveryKey, item } = await backedUp();
    const store = fileStore();
    const engine = await engineWith(masterKey, store);
    await restoreFrom(file, engine, null, async () => {});
    const profileId = '00000000-0000-4000-8000-000000000002';
    const profile = await engineWith(masterKey, fileStore(), profileId);
    await restoreFrom(file, profile, null, async () => {});
    const parts: Uint8Array<ArrayBuffer>[] = [];
    await makeBackup(
      {
        engine: profile,
        db: null,
        userId: profileId,
        recovery: await wrapWithRecoveryKey(masterKey, recoveryKey),
        files: true,
      },
      (c) => void parts.push(c.slice()),
    );
    const out = await restoreFrom(new Blob(parts), engine, null, async () => {}, { join: true });
    expect(out).toMatchObject({ files: 1, failedFiles: 0 });
    await expectFileOf(engine, store, item);
  });

  it('puts a file with its task where that has another ID: deleted for good since', async () => {
    const { file, masterKey, item } = await backedUp();
    const store = fileStore();
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: { ...new FakeServer(undefined, userId).transport(), files: store },
      userId,
      masterKey,
      historyHoldMs: 0,
    });
    const sync = () => engine.sync();
    await restoreFrom(file, engine, null, sync);
    await purgeItems(engine, [item]);
    await sync();
    const out = await restoreFrom(file, engine, null, sync);
    expect(out).toMatchObject({ files: 1, failedFiles: 0 });
    await expectFileOf(engine, store, item);
  });

  it('puts a file with its task where that went meanwhile: another list', async () => {
    const { file, masterKey, item } = await backedUp();
    const store = fileStore();
    const engine = await engineWith(masterKey, store);
    const out = await restoreFrom(file, engine, null, async () => {
      // What a sync may do to a subtask whose parent is in another list.
      const other = await createList(engine, { name: 'Home', order: 'a1' });
      await moveTree(engine, item, other);
    });
    expect(out).toMatchObject({ files: 1, failedFiles: 0 });
    await expectFileOf(engine, store, item);
  });

  it('counts files it couldn’t upload: offline, or refused', async () => {
    const { file, masterKey } = await backedUp();
    const offline = await engineWith(masterKey, fileStore());
    const out = await restoreFrom(file, offline, null, async () => {
      throw new TypeError('offline');
    });
    expect(out).toMatchObject({ files: 0, failedFiles: 1, synced: false });

    const there = await restoreFrom(
      file,
      await engineWith(masterKey, fileStore(409)),
      null,
      async () => {},
    );
    expect(there).toMatchObject({ files: 1, failedFiles: 0 });
    const full = await restoreFrom(
      file,
      await engineWith(masterKey, fileStore(413)),
      null,
      async () => {},
    );
    expect(full).toMatchObject({ files: 0, failedFiles: 1, synced: true });
  });

  it('stops uploading once the connection is gone, counting the rest as not up (jDxp17T8)', async () => {
    const { file, masterKey } = await backedUp(2);
    let tried = 0;
    const store: FileTransport = {
      ...fileStore(),
      // What the transport throws once its retries for a dropped connection are spent.
      put: async () => {
        tried++;
        throw new TypeError('Failed to fetch');
      },
    };
    const out = await restoreFrom(file, await engineWith(masterKey, store), null, async () => {});
    expect(out).toMatchObject({ files: 0, failedFiles: 2, synced: true });
    expect(tried).toBe(1);
  });

  it('goes on with the next file when one doesn’t fit on a full device (zrVb0iBW)', async () => {
    const { file, masterKey } = await backedUp(2);
    const store = fileStore();
    const put = store.put;
    let tried = 0;
    // Local mode's store: the first is too big for what's left, the second fits.
    store.put = async (...a) => {
      if (!tried++) throw new DOMException('Failed to write blobs (IOError)', 'DataError');
      await put(...a);
    };
    const out = await restoreFrom(file, await engineWith(masterKey, store), null, async () => {});
    expect(out).toMatchObject({ files: 1, failedFiles: 1 });
  });

  it('has the files a restore couldn’t upload go up after a later sync, however new (VYhfcewm)', async () => {
    // Offline; refused; the connection lost on the first of two, the second not tried.
    for (const why of ['offline', 'refused', 'lost'] as const) {
      const { file, masterKey } = await backedUp(2);
      const store = fileStore(why === 'refused' ? 413 : 0);
      const { put } = store;
      if (why === 'lost') store.put = () => Promise.reject(new TypeError('Failed to fetch'));
      const engine = await SyncEngine.create({
        storage: new MemoryStorage(),
        transport: { ...new FakeServer(undefined, userId).transport(), files: store },
        userId,
        masterKey,
      });
      const kept = new Map<string, Uint8Array>();
      const db = {
        files: {
          get: async () => undefined,
          put: async (f: { id: string; data: Uint8Array }) => void kept.set(f.id, f.data),
        },
      } as unknown as EnsydoDb;
      const out = await restoreFrom(file, engine, db, () =>
        why === 'offline' ? Promise.reject(new TypeError('offline')) : engine.sync(),
      );
      expect(out).toMatchObject({ files: 0, failedFiles: 2 });
      expect(kept.size).toBe(2);

      store.refuse = 0;
      store.put = put;
      await engine.sync();
      const again = () => restoreFiles(engine, async (id) => kept.get(id));
      expect(await again(), why).toEqual({ uploaded: 2, failed: 0 });
      expect(store.files.size).toBe(2);
      expect(await again()).toBeNull();
    }
  });

  it('looks for no file later that a restore uploaded', async () => {
    const { file, masterKey } = await backedUp();
    const engine = await engineWith(masterKey, fileStore());
    await restoreFrom(file, engine, null, async () => {});
    expect(await engine.filesToCheck()).toEqual([]);
  });

  it('uploads the files a restore couldn’t later, to the lists their tasks are in now', async () => {
    const { file, masterKey, list } = await backedUp();
    const store = fileStore(413);
    // Into a new account (Start syncing): its lists get new IDs.
    const engine = await engineWith(masterKey, store, '00000000-0000-4000-8000-000000000002');
    expect(await restoreFrom(file, engine, null, async () => {})).toMatchObject({
      files: 0,
      failedFiles: 1,
    });

    // Still over the quota: counted again.
    await expect(uploadMissing(file, engine, null)).resolves.toEqual({ uploaded: 0, failed: 1 });
    store.refuse = 0;
    await expect(uploadMissing(file, engine, null)).resolves.toEqual({ uploaded: 1, failed: 0 });
    const [ref] = attachmentRefs(await engine.storage.all());
    expect(ref!.space).not.toBe(list);
    expect([...store.files.keys()]).toEqual([`${ref!.space}/${ref!.id}`]);
    // Nothing left to upload.
    await expect(uploadMissing(file, engine, null)).resolves.toEqual({ uploaded: 0, failed: 0 });
  });
});
