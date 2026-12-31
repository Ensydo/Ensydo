import { beforeAll, describe, expect, it } from 'vitest';
import {
  addAttachment,
  createComment,
  createItem,
  createList,
  encryptFile,
  fetchTransport,
  FILE_CHUNK,
  generateKey,
  HttpError,
  MemoryStorage,
  project,
  readAttachment,
  SyncEngine,
  type SealedFile,
} from '@ensydo/kernel';
import type { FileTransport } from '../src/types/sync/transport';

// A file encrypted on another thread (the web app's worker, ErCyAbIj) goes up as it is.

const seal = async (plain: Uint8Array): Promise<SealedFile> => ({
  ...(await encryptFile(plain)),
  size: plain.length,
});
const some = (n: number, seed = 1) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) % 256);

/** What was uploaded, by file ID: the very arrays the transport got */
let up: Map<string, Uint8Array>;
let engine: SyncEngine;
let list: string;
let item: string;

beforeAll(async () => {
  up = new Map();
  const files: FileTransport = {
    async put(_space, id, _item, data, onProgress) {
      up.set(id, data);
      onProgress?.(1);
    },
    async get(_space, id) {
      const data = up.get(id);
      if (!data) throw new HttpError(404);
      return data;
    },
    async delete() {},
    async copy() {},
  };
  engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
      files,
    },
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  list = await createList(engine, { name: 'Trip', order: 'a0' });
  item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
});

const attachments = async () => project(await engine.storage.all()).tasks.get(item)!.attachments;

describe('a file encrypted elsewhere', () => {
  it.each([0, 1, FILE_CHUNK, FILE_CHUNK + 1, 3 * FILE_CHUNK])(
    'is uploaded as it is and opens with its key (%i bytes)',
    async (size) => {
      const plain = some(size);
      const sealed = await seal(plain);
      const id = await addAttachment(engine, item, { name: 'a.bin', type: '', sealed });
      // The same array, not a copy through the kernel's memory.
      expect(up.get(id)).toBe(sealed.data);
      const entry = (await attachments()).find((a) => a.id === id)!;
      expect(entry).toMatchObject({ name: 'a.bin', size, key: sealed.key });
      expect(await readAttachment(engine, list, id, entry.key)).toEqual(plain);
    },
  );

  it('goes with a comment, beside one encrypted there', async () => {
    const [a, b] = [some(70_000, 2), some(10, 3)];
    const heard: number[] = [];
    const id = await createComment(engine, item, {
      body: 'Both',
      author: 'me',
      files: [
        { name: 'a.bin', type: '', sealed: await seal(a) },
        { name: 'b.bin', type: '', data: b },
      ],
      onProgress: (f) => heard.push(f),
    });
    const files = project(await engine.storage.all())
      .tasks.get(item)!
      .comments.find((c) => c.id === id)!.attachments;
    expect(files.map((f) => [f.name, f.size])).toEqual([
      ['a.bin', 70_000],
      ['b.bin', 10],
    ]);
    expect(await readAttachment(engine, list, files[0]!.id, files[0]!.key)).toEqual(a);
    expect(await readAttachment(engine, list, files[1]!.id, files[1]!.key)).toEqual(b);
    expect(heard.at(-1)).toBe(1);
  });

  it("is refused before the upload with another file's key, plaintext or a wrong size", async () => {
    const [a, b] = [await seal(some(70_000, 4)), await seal(some(70_000, 5))];
    const before = up.size;
    const known = (await attachments()).length;
    for (const sealed of [
      { ...a, key: b.key },
      { ...a, data: some(a.data.length) },
      { ...a, size: a.size - 1 },
      { ...a, data: a.data.subarray(1) },
      { ...a, key: '' },
    ]) {
      const file = { name: 'x', type: '', sealed };
      await expect((async () => addAttachment(engine, item, file))()).rejects.toThrow(
        "The sealed file doesn't match its key or size",
      );
      // The good one first: a comment's files are all checked before any goes up.
      const files = [{ name: 'y', type: '', sealed: a }, file];
      await expect(
        (async () => createComment(engine, item, { body: '', author: 'me', files }))(),
      ).rejects.toThrow("The sealed file doesn't match its key or size");
    }
    expect(up.size).toBe(before);
    expect(await attachments()).toHaveLength(known);
  });

  it('is sent again with the same bytes after an upload that was cut off', async () => {
    const sent: unknown[] = [];
    const transport = fetchTransport(
      '/api',
      () => Promise.reject(new Error('unused')),
      (_url, init) => {
        sent.push(init.body);
        return sent.length < 2
          ? Promise.reject(new TypeError('Upload failed: network error'))
          : Promise.resolve({ ok: true, status: 200 });
      },
    );
    const { data } = await seal(some(70_000, 6));
    await transport.files!.put('space', 'id', item, data, () => {});
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(data);
    expect(sent[1]).toBe(data);
  });
});
