// Restoring a backup that holds a list the user isn't in any more (HGEceSWA): the
// list comes back as a new list of the user's own, with all its tasks and a key of its own, and
// the device's pushes keep going through (before, every push was refused for good).
import { describe, expect, it } from 'vitest';
import {
  generateKey,
  keyRecordId,
  listLayoutRecordId,
  ownerRecordId,
  placementRecordId,
  project,
  setListLayout,
} from '@ensydo/kernel';
import { listOwner } from '@ensydo/kernel';
import { createComment, createItem, createList } from '@ensydo/kernel';
import { setPlacement } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

async function setup() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const a = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: server.transport(),
    userId: FAKE_USER_ID,
    masterKey,
  });
  return { server, a, masterKey };
}

async function backupOf(a: SyncEngine) {
  const { records } = await a.backupRecords();
  const manifest = {
    userId: FAKE_USER_ID,
    spaces: (await a.spaces()).map(({ id, kind, role }) => ({ id, kind, role })),
  };
  return { records, manifest };
}

/** The lists here by name: their IDs */
async function listsNamed(a: SyncEngine, name: string) {
  return (await a.storage.all())
    .filter((r) => r.payload?.type === 'list' && r.payload.fields.name === name)
    .map((r) => r.id);
}

async function syncs(a: SyncEngine, n = 3) {
  const errors: string[] = [];
  for (let i = 0; i < n; i++) await a.sync().catch((e: unknown) => errors.push(String(e)));
  return errors;
}

/** Fails every write after the first `left`: the app ended there. */
function endingAfter(storage: MemoryStorage, left: number): MemoryStorage {
  const writes = ['modify', 'remove', 'removeUnchanged', 'setMeta', 'updateMeta'];
  return new Proxy(storage, {
    get(on, name) {
      const f = Reflect.get(on, name) as unknown;
      if (typeof f !== 'function') return f;
      return (...args: unknown[]): unknown => {
        if (writes.includes(name as string) && left-- <= 0)
          return Promise.reject(new Error('ended'));
        return (f as (...a: unknown[]) => unknown).apply(on, args);
      };
    },
  });
}

describe('restoring a list the user left', () => {
  it('what came back syncs, wherever the app ended in the middle of it (zrVb0iBW)', async () => {
    let ended = true;
    for (let writes = 0; ended; writes++) {
      const { server, a, masterKey } = await setup();
      const shared = await createList(a, { name: 'Shared', order: 'a1' });
      const task = await createItem(a, shared, { title: 'In the shared list', order: 'a0' });
      await a.sync();
      const backup = await backupOf(a);
      server.roles.set(shared, 'gone');
      await a.sync();

      const storage = a.storage as MemoryStorage;
      const open = (on: MemoryStorage) =>
        SyncEngine.create({
          storage: on,
          transport: server.transport(),
          userId: FAKE_USER_ID,
          masterKey,
        });
      const cut = await open(endingAfter(storage, writes));
      ended = await cut.restoreBackup(backup.records, backup.manifest).then(
        () => false,
        () => true,
      );
      const b = await open(storage);
      expect(await syncs(b), `after ${writes} writes`).toEqual([]);
      // Activity history waits on the device a while, by design.
      const unsent = (await storage.all()).filter((r) => r.dirty && r.payload?.type !== 'log');
      expect(unsent, `after ${writes} writes`).toEqual([]);

      // Restored once more: all of it, once.
      await b.restoreBackup(backup.records, backup.manifest);
      expect(await syncs(b), `again after ${writes} writes`).toEqual([]);
      expect(await listsNamed(b, 'Shared'), `again after ${writes} writes`).toHaveLength(1);
      expect(await storage.get(task)).toMatchObject({ dirty: false });
    }
  });

  it('brings it back as a new list of their own, and pushes keep working', async () => {
    const { server, a } = await setup();
    const kept = await createList(a, { name: 'Kept', order: 'a0' });
    const shared = await createList(a, { name: 'Shared', order: 'a1' });
    const task = await createItem(a, shared, { title: 'In the shared list', order: 'a0' });
    const comment = await createComment(a, task, { body: 'A note', author: a.personalSpace });
    await a.sync();
    const oldKey = await a.spaceKey(shared, 1);
    const idKeyOf = async (id: string) => {
      const p = (await a.storage.get(id))?.payload;
      return p?.type === 'list' ? p.fields.idKey : undefined;
    };
    const oldIdKey = await idKeyOf(shared);
    expect(oldIdKey).toBeTruthy();
    const backup = await backupOf(a);

    // Handed over and left: the server no longer lists it, the device drops it.
    server.roles.set(shared, 'gone');
    await a.sync();
    const theirs = structuredClone(server.records.get(`${shared}/${task}`));
    expect(theirs?.ciphertext).toBeTruthy();
    expect(await a.storage.bySpace(shared)).toEqual([]);

    const res = await a.restoreBackup(backup.records, backup.manifest);
    const copy = res.spaces[shared]!;
    expect(copy).toBeTruthy();
    expect(copy).not.toBe(shared);
    expect(res.spaces[kept]).toBe(kept);
    expect(await listsNamed(a, 'Shared')).toEqual([copy]);
    // All of it, in the copy, under a key of its own, owned by the user.
    expect(await a.storage.get(task)).toMatchObject({ spaceId: copy, keyId: `${copy}:1` });
    const t = (await a.storage.get(task))!.payload!;
    expect(t.type === 'item' && t.fields.title).toBe('In the shared list');
    expect(await a.storage.get(comment)).toMatchObject({ spaceId: copy });
    const newKey = await a.spaceKey(copy, 1);
    expect(newKey).toBeTruthy();
    expect(newKey).not.toEqual(oldKey);
    // So is what the IDs of its habits' check-ins are worked out with: the others have the old one.
    expect(await idKeyOf(copy)).toBeTruthy();
    expect(await idKeyOf(copy)).not.toBe(oldIdKey);
    expect(await listOwner(a, copy)).toMatchObject({ user: a.personalSpace });
    // Nothing goes into the old list.
    expect(await a.storage.bySpace(shared)).toEqual([]);

    const later = await createItem(a, kept, { title: 'Written after the restore', order: 'a5' });
    expect(await syncs(a)).toEqual([]);
    expect(server.records.get(`${kept}/${later}`)).toBeDefined();
    expect(server.records.get(`${copy}/${task}`)?.ciphertext).toBeTruthy();
    // The other person's list is untouched.
    expect(server.records.get(`${shared}/${task}`)).toEqual(theirs);
    // Still there after the server's word, as a list of the user's.
    expect((await a.spaces()).find((s) => s.id === copy)?.role).toBe('owner');
    expect(await listsNamed(a, 'Shared')).toEqual([copy]);

    // Restoring the same backup again merges into the copy: no second one.
    const again = await a.restoreBackup(backup.records, backup.manifest);
    expect(again.spaces[shared]).toBe(copy);
    expect(again.restored).toBe(0);
    expect(await listsNamed(a, 'Shared')).toEqual([copy]);
    expect(await syncs(a)).toEqual([]);
  });

  it('a list the user may only view by now is left as it is', async () => {
    const { server, a } = await setup();
    const list = await createList(a, { name: 'Theirs', order: 'a0' });
    const task = await createItem(a, list, { title: 'x', order: 'a0' });
    await a.sync();
    const backup = await backupOf(a);
    server.roles.set(list, 'viewer');
    await a.sync();
    // Gone here, but still the others': the backup can't write it into their list.
    await a.storage.remove([task]);
    const res = await a.restoreBackup(backup.records, backup.manifest);
    // (The list, its task, its log and its key: the user is told what was left out.)
    expect(res).toMatchObject({ restored: 0, skipped: 4, spaces: {} });
    expect(await listsNamed(a, 'Theirs')).toEqual([list]);
    expect(await a.storage.get(task)).toBeUndefined();
  });

  it('a list shared with the user that they were removed from comes back as theirs', async () => {
    const { server, a } = await setup();
    const theirs = await createList(a, { name: 'Theirs', order: 'a0' });
    const task = await createItem(a, theirs, { title: 'x', order: 'a0' });
    await setPlacement(a, theirs, null);
    await a.sync();
    server.roles.set(theirs, 'editor');
    await a.sync();
    const backup = await backupOf(a);
    expect(backup.manifest.spaces.find((s) => s.id === theirs)?.role).toBe('editor');
    server.roles.set(theirs, 'gone');
    await a.sync();

    const res = await a.restoreBackup(backup.records, backup.manifest);
    const copy = res.spaces[theirs]!;
    expect(copy).not.toBe(theirs);
    expect(await a.storage.get(task)).toMatchObject({ spaceId: copy });
    // Where it sat in the sidebar follows it.
    expect(await a.storage.get(await placementRecordId(a, copy))).toBeTruthy();
    expect(await a.storage.get(await keyRecordId(a, copy, 1))).toBeTruthy();
    const owner = (await a.storage.get(await ownerRecordId(a, copy)))?.payload;
    expect(owner?.type === 'owner' && owner.fields.user).toBe(a.personalSpace);
    expect(await syncs(a)).toEqual([]);
    expect(server.records.get(`${copy}/${task}`)).toBeDefined();
  });

  it('comes back readable when its key was changed before, as when somebody was removed', async () => {
    const { server, a, masterKey } = await setup();
    const shared = await createList(a, { name: 'Shared', order: 'a0' });
    await createItem(a, shared, { title: 'before', order: 'a0' });
    const first = (await a.storage.get(await keyRecordId(a, shared, 1)))!;
    const key = Buffer.from(await generateKey()).toString('base64');
    await a.write(
      { spaceId: a.personalSpace, id: await keyRecordId(a, shared, 2), keyId: 'master' },
      () => ({ ...first.payload!, version: 2, key }) as typeof first.payload & object,
    );
    const task = await createItem(a, shared, { title: 'after', order: 'a1' });
    await a.sync();
    expect(await a.storage.get(task)).toMatchObject({ keyId: `${shared}:2` });
    const backup = await backupOf(a);
    server.roles.set(shared, 'gone');
    await a.sync();

    const { spaces, skipped } = await a.restoreBackup(backup.records, backup.manifest);
    expect(skipped).toBe(0);
    expect(await syncs(a)).toEqual([]);
    // On another device, which has only what the server got.
    const b = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
    });
    await b.sync();
    const there = (await b.storage.bySpace(spaces[shared]!)).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields.title] : [],
    );
    expect(there.sort()).toEqual(['after', 'before']);
  });

  // Everybody in a list works out the IDs of its habits' check-ins with the same key.
  it("somebody else's list keeps the key for its IDs on a new device", async () => {
    const { server, a, masterKey } = await setup();
    const list = await createList(a, { name: 'Theirs', order: 'a0' });
    const idKey = Buffer.from(await generateKey()).toString('base64');
    const { keyId } = (await a.storage.get(list))!;
    await a.write({ spaceId: list, id: list, keyId }, (p) =>
      p?.type === 'list' ? { ...p, fields: { ...p.fields, idKey } } : p!,
    );
    await a.sync();
    server.roles.set(list, 'editor');
    await a.sync();
    const backup = await backupOf(a);
    const b = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
    });
    await b.sync();
    await b.restoreBackup(backup.records, backup.manifest);
    const p = (await b.storage.get(list))?.payload;
    expect(p?.type === 'list' && p.fields.idKey).toBe(idKey);
  });

  it('the view type picked for it comes along to the copy (6zRmgfRH)', async () => {
    const { server, a } = await setup();
    const shared = await createList(a, { name: 'Shared', order: 'a0' });
    await setListLayout(a, shared, 'notebook');
    await a.sync();
    const backup = await backupOf(a);
    server.roles.set(shared, 'gone');
    await a.sync();

    const res = await a.restoreBackup(backup.records, backup.manifest);
    const copy = res.spaces[shared]!;
    expect(copy).not.toBe(shared);
    const rec = (await a.storage.get(await listLayoutRecordId(a, copy)))!;
    expect(rec).toMatchObject({ spaceId: a.personalSpace, keyId: 'master' });
    expect(rec.payload?.type === 'listLayout' && rec.payload.fields).toMatchObject({
      list: copy,
      layout: 'notebook',
    });
    expect(project(await a.storage.all()).listLayouts.get(copy)).toBe('notebook');
    expect(await syncs(a)).toEqual([]);
  });

  it('keeps the IDs of lists still in, and of lists made here since the last pull', async () => {
    const { a } = await setup();
    const kept = await createList(a, { name: 'Kept', order: 'a0' });
    await a.sync();
    const offline = await createList(a, { name: 'Offline', order: 'a1' });
    const backup = await backupOf(a);
    const res = await a.restoreBackup(backup.records, backup.manifest);
    expect(res.spaces).toEqual({ [kept]: kept, [offline]: offline });
    expect(await listsNamed(a, 'Offline')).toEqual([offline]);
  });
});
