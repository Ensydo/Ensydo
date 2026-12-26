// A duplicated task shared its files with the original (same space, same
// file ID, one server row), so removing the attachment from one deleted the other's file.
import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import {
  addAttachment,
  createItem,
  createList,
  duplicateItem,
  setAttachmentDeleted,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { HttpError } from '@ensydo/kernel';
import type { FileTransport, Transport } from '../../src/types/sync/transport';

/**
 * A file store that behaves like the server's (crates/ensydo-server/src/files.rs): one row per
 * (space, id) with one item; copying onto a row that exists is a no-op; delete drops the row
 * and the stored file. `old`: a server from before copies under a new ID (it looks for the
 * source under the new ID: 404).
 */
function fileStore(old = false) {
  const rows = new Map<string, { item: string; data: Uint8Array }>();
  const k = (space: string, id: string) => `${space}/${id}`;
  const files: FileTransport = {
    put: async (space, id, item, data) => void rows.set(k(space, id), { item, data }),
    get: async (space, id) => {
      const row = rows.get(k(space, id));
      if (!row) throw new HttpError(404);
      return row.data;
    },
    delete: async (space, id) => void rows.delete(k(space, id)),
    copy: async (from, to) => {
      const target = to.id ?? from.id;
      const src = rows.get(k(from.space, old ? target : from.id));
      if (!src) throw new HttpError(404);
      if (rows.has(k(to.space, target))) return;
      rows.set(k(to.space, target), { item: to.item, data: src.data });
    },
  };
  return { rows, files };
}

async function setUp(old = false) {
  const store = fileStore(old);
  const transport: Transport = { ...new FakeServer().transport(), files: store.files };
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport,
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
  const original = await createItem(engine, list, { title: 'trip', order: 'a0' });
  const fileId = await addAttachment(engine, original, {
    name: 'ticket.pdf',
    type: 'application/pdf',
    data: new Uint8Array([1, 2, 3]),
  });
  const { id: copy, filesLeft } = await duplicateItem(engine, original);
  expect(filesLeft).toBe(false);
  const copied = await engine.storage.get(copy);
  if (copied?.payload?.type !== 'item') throw new Error('no copy');
  const copyFiles = Object.entries(copied.payload.fields.attachments ?? {}).flatMap(([id, a]) =>
    a.fields.deletedAt ? [] : [{ id, ...a.fields }],
  );
  expect(copyFiles).toHaveLength(1);
  return { engine, store, list, original, fileId, copy, copyFile: copyFiles[0]! };
}

describe('a duplicate and its original each keep their attachment', () => {
  it("removing the copy's attachment leaves the original's file on the server", async () => {
    const { engine, store, list, original, fileId, copy, copyFile } = await setUp();
    // Its own file, for the copy, opened with the same key.
    expect(copyFile.id).not.toBe(fileId);
    expect(copyFile).toMatchObject({ name: 'ticket.pdf', size: 3 });
    expect(store.rows.get(`${list}/${copyFile.id}`)?.item).toBe(copy);

    // What TaskAttachments.svelte's remove() does once Undo is gone.
    await setAttachmentDeleted(engine, copy, copyFile.id, new Date().toISOString());
    await engine.files.delete(list, copyFile.id);

    // The original still lists its attachment, and its file must still be there.
    const kept = await engine.storage.get(original);
    if (kept?.payload?.type !== 'item') throw new Error('no original');
    expect(kept.payload.fields.attachments?.[fileId]?.fields.deletedAt ?? null).toBeNull();
    await expect(engine.files.get(list, fileId)).resolves.toBeInstanceOf(Uint8Array);
  });

  it('shares the file as before with a server that copies only under the same ID', async () => {
    const { store, list, original, fileId, copyFile } = await setUp(true);
    expect(copyFile.id).toBe(fileId);
    expect(store.rows.get(`${list}/${fileId}`)?.item).toBe(original);
  });
});

describe('a duplicate whose file copies fail part-way', () => {
  it('lists every file copied for it, so none is left without a task to delete it from', async () => {
    const store = fileStore();
    // The second copy fails, as at the quota (413) or with the connection gone.
    let copies = 0;
    const copy = store.files.copy;
    store.files.copy = async (from, to) => {
      if (++copies === 2) throw new HttpError(413);
      return copy(from, to);
    };
    const transport: Transport = { ...new FakeServer().transport(), files: store.files };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId: FAKE_USER_ID,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const original = await createItem(engine, list, { title: 'trip', order: 'a0' });
    for (const name of ['a.pdf', 'b.pdf'])
      await addAttachment(engine, original, {
        name,
        type: 'application/pdf',
        data: new Uint8Array([1, 2, 3]),
      });

    const { id: dup, filesLeft } = await duplicateItem(engine, original);
    expect(filesLeft).toBe(true);
    const copied = await engine.storage.get(dup);
    if (copied?.payload?.type !== 'item') throw new Error('no copy');
    const listed = Object.keys(copied.payload.fields.attachments ?? {}).sort();
    const rows = [...store.rows]
      .filter(([, r]) => r.item === dup)
      .map(([key]) => key.slice(list.length + 1))
      .sort();
    expect(rows).toHaveLength(1);
    expect(listed).toEqual(rows);
  });

  it('one the server lost leaves the others in the copy', async () => {
    const store = fileStore();
    const transport: Transport = { ...new FakeServer().transport(), files: store.files };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId: FAKE_USER_ID,
      masterKey: await generateKey(),
    });
    const list = await createList(engine, { name: 'Inbox', order: 'a0', inbox: true });
    const original = await createItem(engine, list, { title: 'trip', order: 'a0' });
    const add = (name: string) =>
      addAttachment(engine, original, { name, type: '', data: new Uint8Array([1]) });
    const lost = await add('a.pdf');
    await add('b.pdf');
    const copy = store.files.copy;
    store.files.copy = async (from, ...rest) => {
      if (from.id === lost) throw new HttpError(404);
      return copy(from, ...rest);
    };
    const { id: dup, filesLeft } = await duplicateItem(engine, original);
    expect(filesLeft).toBe(true);
    const copied = await engine.storage.get(dup);
    if (copied?.payload?.type !== 'item') throw new Error('no copy');
    const names = Object.values(copied.payload.fields.attachments ?? {}).map((a) => a.fields.name);
    expect(names).toEqual(['b.pdf']);
  });
});
