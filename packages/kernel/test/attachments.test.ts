import { describe, expect, it } from 'vitest';
import { formatHlc } from '@ensydo/kernel';
import { generateKey } from '@ensydo/kernel';
import {
  addAttachment,
  attachmentRefs,
  createCalendar,
  createComment,
  createFilter,
  createItem,
  createList,
  moveItem,
  readAttachment,
  restoreFiles,
  deleteRemovedFiles,
  removedFileRefs,
  PRUNED,
  setAttachmentDeleted,
  setAttachmentText,
  clipText,
  tidyText,
  ATTACHMENT_TEXT_FILE,
  ATTACHMENT_TEXT_RECORD,
  updateCalendar,
  updateFilter,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { HttpError } from '@ensydo/kernel';
import type { FileRef, FileTransport, Transport } from '../src/types/sync/transport';
import { mergePayloads } from '@ensydo/kernel';
import { parsePayload } from '@ensydo/kernel';
import type { ItemPayload } from '../src/types/schema';
import { search } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';

const userId = '00000000-0000-4000-8000-000000000001';

/** A file store in memory, as the server keeps them: encrypted, by list and ID. */
function fileStore() {
  const files = new Map<string, Uint8Array>();
  const key = (space: string, id: string) => `${space}/${id}`;
  const store: FileTransport & { files: Map<string, Uint8Array>; refuse: Map<string, number> } = {
    files,
    refuse: new Map(),
    async put(space, id, _item, data, onProgress) {
      const status = store.refuse.get(id);
      if (status) throw new HttpError(status);
      files.set(key(space, id), data);
      onProgress?.(1);
    },
    async get(space, id) {
      const data = files.get(key(space, id));
      if (!data) throw new HttpError(404);
      return data;
    },
    async delete(space, id) {
      files.delete(key(space, id));
    },
    async copy() {},
    async missing(asked: FileRef[]) {
      return asked.filter((f) => !files.has(key(f.space, f.id)));
    },
  };
  return store;
}

async function setUp(
  files: FileTransport | null = fileStore(),
  storage: MemoryStorage = new MemoryStorage(),
) {
  const transport: Transport = {
    pull: () => Promise.reject(new TypeError('offline')),
    push: () => Promise.reject(new TypeError('offline')),
    ...(files ? { files } : {}),
  };
  const engine = await SyncEngine.create({
    storage,
    transport,
    userId,
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Trip', order: 'a0' });
  const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
  return { engine, list, item };
}

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const taskOf = async (engine: SyncEngine, id: string) =>
  project(await engine.storage.all()).tasks.get(id)!;

describe('attachments', () => {
  it('uploads a file encrypted, records it on the task and reads it back', async () => {
    const store = fileStore();
    const { engine, list, item } = await setUp(store);
    const progress: number[] = [];
    const id = await addAttachment(
      engine,
      item,
      {
        name: 'scan.pdf',
        type: 'application/pdf',
        data: bytes('my passport'),
        addedAt: '2026-10-29T10:00:00.000Z',
        onProgress: (f) => progress.push(f),
      },
      Date.parse('2026-10-29T10:00:00Z'),
    );
    expect(progress).toEqual([1]);
    // The server only gets ciphertext.
    const stored = store.files.get(`${list}/${id}`)!;
    expect(text(stored)).not.toContain('my passport');

    const [a] = (await taskOf(engine, item)).attachments;
    expect(a).toMatchObject({
      id,
      name: 'scan.pdf',
      type: 'application/pdf',
      size: 11,
      addedAt: '2026-10-29T10:00:00.000Z',
    });
    expect(text(await readAttachment(engine, list, id, a!.key))).toBe('my passport');
  });

  it('cuts long names and types, and stamps when it was added', async () => {
    const { engine, item } = await setUp();
    const now = Date.parse('2026-10-29T12:00:00Z');
    await addAttachment(
      engine,
      item,
      { name: 'n'.repeat(300), type: 't'.repeat(300), data: bytes('x') },
      now,
    );
    const [a] = (await taskOf(engine, item)).attachments;
    expect(a!.name).toHaveLength(255);
    expect(a!.type).toHaveLength(255);
    expect(a!.addedAt).toBe('2026-10-29T12:00:00.000Z');
  });

  it('removes and restores an attachment', async () => {
    const { engine, item } = await setUp();
    const id = await addAttachment(engine, item, { name: 'a', type: '', data: bytes('a') });
    const before = (await taskOf(engine, item)).attachments;
    // Not a date written out: more than TRASH_DAYS ago, the next write clears the file's entry.
    await setAttachmentDeleted(engine, item, id, new Date().toISOString());
    expect((await taskOf(engine, item)).attachments).toEqual([]);
    await setAttachmentDeleted(engine, item, id, null);
    // All of it: without its key the file couldn't be opened.
    expect(before.map((a) => a.id)).toEqual([id]);
    expect((await taskOf(engine, item)).attachments).toEqual(before);
  });

  it('puts a file in the place of others in one write (an edited drawing, never there twice)', async () => {
    /** What the task shows after each write */
    const shown: string[][] = [];
    class Watched extends MemoryStorage {
      watch: string | null = null;
      override async modify(...args: Parameters<MemoryStorage['modify']>) {
        const result = await super.modify(...args);
        if (this.watch)
          shown.push(
            project(await this.all())
              .tasks.get(this.watch)!
              .attachments.map((a) => a.id),
          );
        return result;
      }
    }
    const storage = new Watched();
    const { engine, item } = await setUp(fileStore(), storage);
    const file = (s: string) => ({ name: 'Drawing.excalidraw', type: '', data: bytes(s) });
    const a = await addAttachment(engine, item, file('a'));
    const b = await addAttachment(engine, item, file('b'));
    const other = await addAttachment(engine, item, file('other'));
    storage.watch = item;
    // One it doesn't have (any more) is skipped: the new one is stored all the same.
    const id = await addAttachment(engine, item, { ...file('c'), replaces: [a, 'gone', b] });
    // Before it or after it, nothing in between.
    for (const ids of shown)
      expect([[a, b, other].sort(), [other, id].sort()]).toContainEqual(ids.sort());
    expect(shown.at(-1)).toContain(id);
    const { attachments } = (await engine.storage.get(item))!.payload!
      .fields as ItemPayload['fields'];
    expect(Object.keys(attachments!).sort()).toEqual([a, b, other, id].sort());
    // Undo brings one back, as after setAttachmentDeleted.
    await setAttachmentDeleted(engine, item, a, null);
    expect((await taskOf(engine, item)).attachments.map((x) => x.id)).toContain(a);
  });

  it('adds and removes files on a comment too (an edited picture takes the old one’s place)', async () => {
    const store = fileStore();
    const { engine, list, item } = await setUp(store);
    const comment = await createComment(engine, item, {
      body: 'Look',
      author: userId,
      files: [{ name: 'a.png', type: 'image/png', data: bytes('old') }],
    });
    const commentOf = async () =>
      (await taskOf(engine, item)).comments.find((c) => c.id === comment)!;
    const [old] = (await commentOf()).attachments;
    const id = await addAttachment(engine, comment, {
      name: 'a.png',
      type: 'image/png',
      data: bytes('new'),
      addedAt: old!.addedAt,
    });
    await setAttachmentDeleted(engine, comment, old!.id, new Date().toISOString());
    const [now] = (await commentOf()).attachments;
    expect((await commentOf()).attachments).toHaveLength(1);
    expect(now).toMatchObject({ id, name: 'a.png', addedAt: old!.addedAt });
    expect(text(await readAttachment(engine, list, id, now!.key))).toBe('new');
    expect((await commentOf()).body).toBe('Look');
    await setAttachmentDeleted(engine, comment, old!.id, null);
    const files = (await commentOf()).attachments;
    expect(files.map((a) => a.id).sort()).toEqual([old!.id, id].sort());
    expect(files.find((a) => a.id === old!.id)).toEqual(old);
  });

  // Files of one comment shared its createdAt, and the app reads drawings with the
  // same addedAt as versions of one drawing (opening one merged both, saving replaced both).
  it('gives each file of a comment its own time, in the order sent', async () => {
    const { engine, item } = await setUp(fileStore());
    const type = 'application/vnd.excalidraw+json';
    const comment = await createComment(engine, item, {
      body: 'Two sketches',
      author: userId,
      createdAt: '2026-11-15T10:00:00.000Z',
      files: [
        { name: 'Drawing.excalidraw', type, data: bytes('{}') },
        { name: 'Drawing 2.excalidraw', type, data: bytes('{}') },
      ],
    });
    const { attachments, createdAt } = (await taskOf(engine, item)).comments.find(
      (c) => c.id === comment,
    )!;
    expect(createdAt).toBe('2026-11-15T10:00:00.000Z');
    expect(attachments.map((a) => [a.name, a.addedAt])).toEqual([
      ['Drawing.excalidraw', '2026-11-15T10:00:00.000Z'],
      ['Drawing 2.excalidraw', '2026-11-15T10:00:00.001Z'],
    ]);
  });

  // @feature:comments.add
  // @feature:tasks.move
  it('takes a comment’s files along when its task moves while they go up, and moves on while they are copied', async () => {
    const store = fileStore();
    const { engine, list, item } = await setUp(store);
    const second = await createList(engine, { name: 'Holidays', order: 'a1' });
    const third = await createList(engine, { name: 'Ideas', order: 'a2' });
    let at = item;
    const move = async (to: string) => (at = await moveItem(engine, at, to));
    const moves = [second, third];
    const put = store.put;
    store.put = async (...args) => {
      await put(...args);
      if (store.files.size === 1) await move(moves.shift()!);
    };
    const copied: string[] = [];
    store.copy = async (file, to) => {
      const data = store.files.get(`${file.space}/${file.id}`);
      if (!data) throw new HttpError(404);
      store.files.set(`${to.space}/${file.id}`, data);
      copied.push(`${file.space} ${to.space} ${to.item}`);
      if (moves.length) await move(moves.shift()!);
    };
    const comment = await createComment(engine, item, {
      body: 'Two pages',
      author: userId,
      files: [
        { name: 'a.txt', type: 'text/plain', data: bytes('one') },
        { name: 'b.txt', type: 'text/plain', data: bytes('two') },
      ],
    });
    expect(copied).toEqual([
      ...Array(2).fill(`${list} ${second} ${comment}`),
      ...Array(2).fill(`${list} ${third} ${comment}`),
    ]);
    const task = await taskOf(engine, at);
    expect(task.listId).toBe(third);
    expect(task.comments.map((c) => [c.id, c.body])).toEqual([[comment, 'Two pages']]);
    const files = task.comments[0]!.attachments;
    const read = files.map(async (a) => text(await readAttachment(engine, third, a.id, a.key)));
    expect(await Promise.all(read)).toEqual(['one', 'two']);
  });

  it('leaves behind what a file removed before the move was called and is opened with', async () => {
    const { engine, item } = await setUp();
    // Its new list can have members the old one hadn't.
    const second = await createList(engine, { name: 'Shared', order: 'a1' });
    const file = (name: string) => ({ name, type: 'text/plain', data: bytes(name) });
    const comment = await createComment(engine, item, {
      body: 'Look',
      author: userId,
      files: [file('salary.txt'), file('plan.txt')],
    });
    const onTask = await addAttachment(engine, item, file('diagnosis.txt'));
    const [salary] = (await taskOf(engine, item)).comments[0]!.attachments;
    const [diagnosis] = (await taskOf(engine, item)).attachments;
    const deletedAt = new Date().toISOString();
    await setAttachmentDeleted(engine, comment, salary!.id, deletedAt);
    await setAttachmentDeleted(engine, item, onTask, deletedAt);

    const moved = await taskOf(engine, await moveItem(engine, item, second));
    expect(moved.comments[0]!.attachments.map((a) => a.name)).toEqual(['plan.txt']);
    const there = JSON.stringify(await engine.storage.bySpace(second));
    for (const secret of ['salary.txt', salary!.key, 'diagnosis.txt', diagnosis!.key])
      expect(there).not.toContain(secret);
  });

  it('takes a comment along that is written while its task moves, before the old one goes or just after', async () => {
    for (const when of ['before', 'after']) {
      const store = fileStore();
      const { engine, item } = await setUp(store);
      await addAttachment(engine, item, { name: 'a', type: '', data: bytes('a') });
      const other = await createList(engine, { name: 'Holidays', order: 'a1' });
      const write = () => createComment(engine, item, { body: 'Ask', author: userId });
      let at = '';
      if (when === 'before') {
        // The move has read the task's comments by then.
        let written = false;
        store.copy = async () => {
          if (written) return;
          written = true;
          await write();
        };
        at = await moveItem(engine, item, other);
      } else {
        // The comment has found its task by then.
        const get = engine.storage.get.bind(engine.storage);
        engine.storage.get = async (id) => {
          const found = await get(id);
          if (id === item && !at) {
            at = 'moving';
            at = await moveItem(engine, item, other);
          }
          return found;
        };
        // Where it is now, for whoever changes or shows it next
        expect(await engine.storage.get(await write())).toBeTruthy();
      }
      const task = await taskOf(engine, at);
      expect(
        task.comments.map((c) => c.body),
        when,
      ).toEqual(['Ask']);
      const left = (await engine.storage.all()).filter((r) => r.payload?.type === 'comment');
      expect(left, when).toHaveLength(1);
    }
  });

  /** A device that syncs, with a task in one list and another list to move it to */
  async function synced() {
    const options = {
      storage: new MemoryStorage(),
      transport: { ...new FakeServer().transport(), files: fileStore() },
      userId,
      masterKey: await generateKey(),
    };
    const engine = await SyncEngine.create(options);
    const list = await createList(engine, { name: 'Trip', order: 'a0' });
    const other = await createList(engine, { name: 'Holidays', order: 'a1' });
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    await engine.sync();
    const id = crypto.randomUUID();
    const files = [{ name: 'a.txt', type: 'text/plain', data: bytes('one') }];
    return {
      engine,
      storage: options.storage,
      /** Comments the task, which moves the moment before that's stored; `then` runs right after. */
      comment: async (then: () => Promise<void> | void) => {
        const modify = options.storage.modify.bind(options.storage);
        options.storage.modify = async (...args) => {
          if (![args[0]].flat().includes(id)) return modify(...args);
          options.storage.modify = modify;
          await moveItem(engine, item, other);
          await modify(...args);
          await then();
        };
        return createComment(engine, item, { id, body: 'One page', author: userId, files });
      },
      /** The comments on the moved task after the next start and its sync */
      comments: async () => {
        const again = await SyncEngine.create(options);
        await again.sync();
        const { tasks } = project(await again.storage.all());
        return [...tasks.values()].flatMap((t) =>
          t.comments.map((c) => [t.listId === other, c.body, c.attachments.length]),
        );
      },
    };
  }

  it('brings a comment with files to its moved task after the app closed right as it was stored', async () => {
    const { comment, comments } = await synced();
    await new Promise<void>((closed) => {
      // Nothing runs any more after it's stored.
      void comment(() => {
        closed();
        return new Promise(() => {});
      });
    });
    expect(await comments()).toEqual([[true, 'One page', 1]]);
  });

  it('doesn’t fail a comment that’s stored when a read after it does, so it isn’t sent twice', async () => {
    let failed = 0;
    for (let nth = 0; nth < 40; nth++) {
      const { storage, comment, comments } = await synced();
      const get = storage.get.bind(storage);
      let reads = 0;
      await comment(() => {
        storage.get = (id) => {
          if (reads++ !== nth) return get(id);
          failed++;
          return Promise.reject(new Error('not read'));
        };
      });
      storage.get = get;
      expect(await comments(), `read ${nth}`).toEqual([[true, 'One page', 1]]);
      if (reads <= nth) break;
    }
    expect(failed).toBeGreaterThan(3);
  });

  it('writes no comment when its files can’t follow the task', async () => {
    const store = fileStore();
    const { engine, item } = await setUp(store);
    const other = await createList(engine, { name: 'Holidays', order: 'a1' });
    const put = store.put;
    let at = item;
    store.put = async (...args) => {
      await put(...args);
      at = await moveItem(engine, item, other);
    };
    store.copy = () => Promise.reject(new HttpError(403));
    const files = [{ name: 'a.txt', type: 'text/plain', data: bytes('one') }];
    await expect(
      createComment(engine, item, { body: 'One page', author: userId, files }),
    ).rejects.toThrow();
    expect((await taskOf(engine, at)).comments).toEqual([]);
  });

  it('needs an item, and a file store', async () => {
    const { engine, list } = await setUp();
    await expect(
      addAttachment(engine, list, { name: 'a', type: '', data: bytes('a') }),
    ).rejects.toThrow(/No item/);
    const offline = await setUp(null);
    await expect(
      addAttachment(offline.engine, offline.item, { name: 'a', type: '', data: bytes('a') }),
    ).rejects.toThrow('No file storage');
  });

  it('lists the files of tasks and comments that aren’t removed', async () => {
    const { engine, list, item } = await setUp();
    const kept = await addAttachment(engine, item, { name: 'a', type: '', data: bytes('abc') });
    const gone = await addAttachment(engine, item, { name: 'b', type: '', data: bytes('b') });
    await setAttachmentDeleted(engine, item, gone, '2026-10-29T10:00:00.000Z');
    const comment = await createComment(engine, item, {
      body: 'see photo',
      author: userId,
      files: [{ name: 'photo.jpg', type: 'image/jpeg', data: bytes('jpeg!') }],
    });
    const refs = attachmentRefs(await engine.storage.all());
    expect(refs).toHaveLength(2);
    expect(refs).toContainEqual({ space: list, id: kept, item, size: 3 });
    expect(refs.find((r) => r.item === comment)).toMatchObject({ space: list, size: 5 });
  });
});

describe('attachment text', () => {
  const add = (engine: SyncEngine, item: string, name = 'scan.pdf') =>
    addAttachment(engine, item, { name, type: 'application/pdf', data: bytes('%PDF') });
  const itemPayload = async (engine: SyncEngine, id: string) =>
    (await engine.storage.get(id))!.payload as ItemPayload;
  const utf8 = (s: string) => new TextEncoder().encode(s).length;

  it('is recorded on the attachment, tidied, with what was tried, and kept through a parse', async () => {
    const { engine, item } = await setUp();
    const id = await add(engine, item);
    expect((await taskOf(engine, item)).attachments[0]).not.toHaveProperty('textV');
    const kept = await setAttachmentText(engine, item, id, '  Passport\r\n\n\n\nnumber   C01X  \n');
    expect(kept).toBe('Passport\n\nnumber C01X');
    expect((await taskOf(engine, item)).attachments[0]).toMatchObject({
      text: 'Passport\n\nnumber C01X',
      textV: 1,
    });
    // '' says it was tried and the file has none.
    const other = await add(engine, item, 'photo.pdf');
    await setAttachmentText(engine, item, other, '   ', 2);
    const a = (await taskOf(engine, item)).attachments.find((x) => x.id === other)!;
    expect(a).toMatchObject({ text: '', textV: 2 });
    const payload = await itemPayload(engine, item);
    expect(parsePayload(JSON.parse(JSON.stringify(payload)))).toEqual(payload);
  });

  it('caps the text per file and per record, cut between characters', async () => {
    const { engine, item } = await setUp();
    const first = await add(engine, item);
    // 'ü' is 2 bytes: an odd cap would cut one in half.
    const kept = await setAttachmentText(engine, item, first, 'ü'.repeat(ATTACHMENT_TEXT_FILE));
    expect(utf8(kept)).toBe(ATTACHMENT_TEXT_FILE);
    expect(kept).toBe('ü'.repeat(ATTACHMENT_TEXT_FILE / 2));
    const ids = [first];
    for (let i = 0; i < 6; i++) {
      const id = await add(engine, item, `${i}.pdf`);
      ids.push(id);
      await setAttachmentText(engine, item, id, `w${i} `.repeat(ATTACHMENT_TEXT_FILE));
    }
    const files = (await taskOf(engine, item)).attachments;
    const total = files.reduce((n, a) => n + utf8(a.text ?? ''), 0);
    expect(total).toBeLessThanOrEqual(ATTACHMENT_TEXT_RECORD);
    expect(total).toBeGreaterThan(ATTACHMENT_TEXT_RECORD - 10);
    // The last one got what was left: next to nothing.
    const last = files.find((a) => a.id === ids[6])!;
    expect(last.textV).toBe(1);
    expect(utf8(last.text!)).toBeLessThan(16);
    // A removed file's text doesn't count.
    await setAttachmentDeleted(engine, item, ids[1]!, '2026-11-08T10:00:00.000Z');
    expect(utf8(await setAttachmentText(engine, item, ids[6]!, 'x'.repeat(30_000)))).toBe(
      ATTACHMENT_TEXT_FILE,
    );
    expect(utf8(JSON.stringify(await itemPayload(engine, item)))).toBeLessThan(200 * 1024);
  });

  it('clips and tidies on its own', () => {
    expect(clipText('abc', 0)).toBe('');
    expect(clipText('a€b', 2)).toBe('a');
    expect(clipText('a€b', 4)).toBe('a€');
    expect(clipText('😀😀', 5)).toBe('😀');
    expect(tidyText('a\t \tb \n c\n\n\n\nd')).toBe('a b\nc\n\nd');
  });

  it('merges with a concurrent edit of the same file, property by property', async () => {
    const { engine, item } = await setUp();
    const id = await add(engine, item);
    const before = structuredClone(await itemPayload(engine, item));
    await setAttachmentText(engine, item, id, 'Passport number');
    const withText = await itemPayload(engine, item);
    // Another device removed the file meanwhile, a moment later.
    const removed = structuredClone(before);
    const entry = removed.fields.attachments![id]!;
    entry.fields.deletedAt = '2026-11-08T10:00:00.000Z';
    entry.ts = {
      ...entry.ts,
      deletedAt: formatHlc({ wall: Date.now() + 60_000, counter: 0, device: 'zz' }),
    };
    for (const merged of [mergePayloads(withText, removed), mergePayloads(removed, withText)])
      expect(merged.fields.attachments![id]!.fields).toMatchObject({
        text: 'Passport number',
        textV: 1,
        deletedAt: '2026-11-08T10:00:00.000Z',
        name: 'scan.pdf',
      });
  });

  it('is what search finds a task by, for its files and its comments’ files', async () => {
    const { engine, item, list } = await setUp();
    await setAttachmentText(engine, item, await add(engine, item), 'Reisepass Nummer C01X');
    const other = await createItem(engine, list, { title: 'Invoice', order: 'a1' });
    const comment = await createComment(engine, other, {
      body: 'Here',
      author: userId,
      files: [{ name: 'bill.pdf', type: 'application/pdf', data: bytes('%PDF') }],
    });
    const [file] = (await taskOf(engine, other)).comments[0]!.attachments;
    await setAttachmentText(engine, comment, file!.id, 'Total due: 42 EUR, Stadtwerke');
    const v = project(await engine.storage.all());
    const found = (q: string) => search(v, q).map((t) => t.id);
    expect(found('reisepass')).toEqual([item]);
    expect(found('c01x passport')).toEqual([item]);
    expect(found('stadtwerke')).toEqual([other]);
    expect(found('nummer stadtwerke')).toEqual([]);
  });
});

describe('restoreFiles', () => {
  it('does nothing unless the server was restored', async () => {
    const { engine } = await setUp();
    expect(await restoreFiles(engine, async () => undefined)).toBeNull();
  });

  it('uploads the files the server lost from this device’s copies, then clears the mark', async () => {
    const store = fileStore();
    const { engine, list, item } = await setUp(store);
    const a = await addAttachment(engine, item, { name: 'a', type: '', data: bytes('a') });
    const b = await addAttachment(engine, item, { name: 'b', type: '', data: bytes('b') });
    const c = await addAttachment(engine, item, { name: 'c', type: '', data: bytes('c') });
    const d = await addAttachment(engine, item, { name: 'd', type: '', data: bytes('d') });
    const copies = new Map([...store.files].map(([k, v]) => [k.split('/')[1]!, v]));
    // The restored server has only `a`; this device has no copy of `b`; `c` was taken by
    // another device meanwhile (409); `d` is refused (over the quota).
    store.files.clear();
    store.files.set(`${list}/${a}`, copies.get(a)!);
    store.refuse.set(c, 409);
    store.refuse.set(d, 413);
    copies.delete(b);
    await engine.storage.setMeta('filesAfterRestart', '1');
    expect(await engine.filesAfterRestart()).toBe(true);

    expect(await restoreFiles(engine, async (id) => copies.get(id))).toEqual({
      uploaded: 0,
      failed: 1,
    });
    expect(await engine.filesAfterRestart()).toBe(false);

    store.refuse.clear();
    await engine.storage.setMeta('filesAfterRestart', '1');
    expect(await restoreFiles(engine, async (id) => copies.get(id))).toEqual({
      uploaded: 2,
      failed: 0,
    });
    expect(store.files.has(`${list}/${b}`)).toBe(false);
  });

  it('keeps the mark while the server failed to store a file, so the next sync tries again', async () => {
    const store = fileStore();
    const { engine, list, item } = await setUp(store);
    const a = await addAttachment(engine, item, { name: 'a', type: '', data: bytes('a') });
    const copies = new Map([...store.files].map(([k, v]) => [k.split('/')[1]!, v]));
    store.files.clear();
    // Its disk or bucket failed.
    store.refuse.set(a, 500);
    await engine.storage.setMeta('filesAfterRestart', '1');
    expect(await restoreFiles(engine, async (id) => copies.get(id))).toEqual({
      uploaded: 0,
      failed: 1,
    });
    expect(await engine.filesAfterRestart()).toBe(true);

    store.refuse.clear();
    expect(await restoreFiles(engine, async (id) => copies.get(id))).toEqual({
      uploaded: 1,
      failed: 0,
    });
    expect(store.files.has(`${list}/${a}`)).toBe(true);
    expect(await engine.filesAfterRestart()).toBe(false);
  });

  it('counts every file as missing where the server can’t tell, and stops on other errors', async () => {
    const store = fileStore();
    const { engine, item } = await setUp({ ...store, missing: undefined });
    await addAttachment(engine, item, { name: 'a', type: '', data: bytes('a') });
    await engine.storage.setMeta('filesAfterRestart', '1');
    expect(await restoreFiles(engine, async () => bytes('copy'))).toEqual({
      uploaded: 1,
      failed: 0,
    });

    // Offline: it throws, and the mark stays for the next try.
    const offline = fileStore();
    const again = await setUp(offline);
    await addAttachment(again.engine, again.item, { name: 'a', type: '', data: bytes('a') });
    offline.files.clear();
    offline.put = async () => {
      throw new TypeError('offline');
    };
    await again.engine.storage.setMeta('filesAfterRestart', '1');
    await expect(restoreFiles(again.engine, async () => bytes('copy'))).rejects.toThrow('offline');
    expect(await again.engine.filesAfterRestart()).toBe(true);
  });
});

describe('files of records the server took late (hlkvLLvN)', () => {
  const HOUR = 60 * 60 * 1000;

  /** A device on a FakeServer whose pushes fail while `refusing` or `offline`, with a clock to move on. */
  async function online() {
    const server = new FakeServer();
    const store = fileStore();
    const asked: FileRef[][] = [];
    const missing = store.missing!.bind(store);
    store.missing = async (files) => {
      asked.push(files);
      return missing(files);
    };
    const state = {
      refusing: false,
      offline: false,
      now: Date.parse('2026-11-16T08:00:00Z'),
    };
    const transport: Transport = {
      ...server.transport({
        beforePush: async () => {
          if (state.refusing) throw new HttpError(400, 'invalid_record');
          if (state.offline) throw new TypeError('offline');
        },
      }),
      files: store,
    };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId,
      masterKey: await generateKey(),
      clock: () => state.now,
    });
    const list = await createList(engine, { name: 'Trip', order: 'a0' });
    await engine.sync();
    return { server, store, asked, state, engine, list };
  }

  const sync = (engine: SyncEngine) => engine.sync().catch(() => undefined);

  it('uploads a file again that the server cleaned up while its new task waited to be pushed', async () => {
    const { server, store, state, engine, list } = await online();
    // The push is refused (as by a record z5Xz05bv's server refused), the upload goes through.
    state.refusing = true;
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    const a = await addAttachment(
      engine,
      item,
      { name: 'a', type: '', data: bytes('a') },
      state.now,
    );
    const copy = store.files.get(`${list}/${a}`)!;
    await sync(engine);
    expect(server.records.has(`${list}/${item}`)).toBe(false);

    // A day later the server's cleanup deletes the file: no record names it.
    state.now += 25 * HOUR;
    store.files.delete(`${list}/${a}`);
    state.refusing = false;
    await engine.sync();
    expect(server.records.has(`${list}/${item}`)).toBe(true);

    expect(await restoreFiles(engine, async (id) => (id === a ? copy : undefined))).toEqual({
      uploaded: 1,
      failed: 0,
    });
    expect(store.files.get(`${list}/${a}`)).toEqual(copy);
    // Looked for once: the next sync asks nothing.
    expect(await engine.filesToCheck()).toEqual([]);
    expect(await restoreFiles(engine, async () => copy)).toBeNull();
  });

  it('keeps looking for a restored file until the server knows its list (VYhfcewm)', async () => {
    const { server, store, state, engine } = await online();
    // As the server does: it names no file of a list it doesn't know.
    const missing = store.missing!.bind(store);
    store.missing = async (files) =>
      (await missing(files)).filter((f) => server.records.has(`${f.space}/${f.space}`));
    state.offline = true;
    const list = await createList(engine, { name: 'Work', order: 'a1' });
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    const file = { name: 'a', type: '', data: bytes('a') };
    const a = await addAttachment(engine, item, file, state.now);
    const copy = store.files.get(`${list}/${a}`)!;
    store.files.clear();
    await engine.lookForFile(list, a, item);
    await sync(engine);
    expect(await restoreFiles(engine, async () => copy)).toEqual({ uploaded: 0, failed: 0 });
    expect(await engine.filesToCheck()).toHaveLength(1);

    // Within the hour, so nothing else puts it on the list.
    state.now += HOUR / 2;
    state.offline = false;
    await engine.sync();
    expect(server.records.has(`${list}/${item}`)).toBe(true);
    expect(await restoreFiles(engine, async () => copy)).toEqual({ uploaded: 1, failed: 0 });
    expect(await engine.filesToCheck()).toEqual([]);
  });

  it('looks for a file whose task never gets there for a day, and again once it does', async () => {
    const { store, asked, state, engine, list } = await online();
    store.missing = async (files) => {
      asked.push(files);
      return state.refusing ? [] : files.filter((f) => !store.files.has(`${f.space}/${f.id}`));
    };
    state.refusing = true;
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    const file = { name: 'a', type: '', data: bytes('a') };
    const a = await addAttachment(engine, item, file, state.now);
    const copy = store.files.get(`${list}/${a}`)!;
    store.files.clear();
    await engine.lookForFile(list, a, item);
    // (However long the device was offline first.)
    state.now += 48 * HOUR;
    for (const hours of [0, 23]) {
      state.now += hours * HOUR;
      await sync(engine);
      expect(await restoreFiles(engine, async () => copy)).toEqual({ uploaded: 0, failed: 0 });
      expect(await engine.filesToCheck()).toHaveLength(1);
    }
    state.now += 2 * HOUR;
    await restoreFiles(engine, async () => copy);
    expect(await engine.filesToCheck()).toEqual([]);
    asked.length = 0;
    expect(await restoreFiles(engine, async () => copy)).toBeNull();
    expect(asked).toEqual([]);

    state.refusing = false;
    await engine.sync();
    expect(await restoreFiles(engine, async () => copy)).toEqual({ uploaded: 1, failed: 0 });
    expect(await engine.filesToCheck()).toEqual([]);
  });

  it('asks nothing for a file whose task went up right away, or an older task that got one', async () => {
    const { asked, state, engine, list } = await online();
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    await addAttachment(engine, item, { name: 'a', type: '', data: bytes('a') }, state.now);
    await engine.sync();
    state.now += 25 * HOUR;
    await addAttachment(
      engine,
      item,
      { name: 'b', type: '', data: bytes('b') },
      state.now - 2 * HOUR,
    );
    await engine.sync();
    expect(await restoreFiles(engine, async () => bytes('copy'))).toBeNull();
    expect(asked).toEqual([]);
  });

  it('asks again with the next sync when the server failed to store it', async () => {
    const { store, state, engine, list } = await online();
    state.refusing = true;
    const comment = await createComment(
      engine,
      await createItem(engine, list, { title: 'Passport', order: 'a0' }),
      { body: 'scan', author: userId },
    );
    const a = await addAttachment(
      engine,
      comment,
      { name: 'a', type: '', data: bytes('a') },
      state.now,
    );
    const copy = store.files.get(`${list}/${a}`)!;
    await sync(engine);
    state.now += 25 * HOUR;
    store.files.clear();
    state.refusing = false;
    await engine.sync();

    store.refuse.set(a, 503);
    expect(await restoreFiles(engine, async () => copy)).toEqual({ uploaded: 0, failed: 1 });
    store.refuse.clear();
    expect(await restoreFiles(engine, async () => copy)).toEqual({ uploaded: 1, failed: 0 });
    expect(store.files.has(`${list}/${a}`)).toBe(true);
    expect(await engine.filesToCheck()).toEqual([]);
  });

  it('keeps every file to do while the list doesn’t sync (402), and sends them once it does', async () => {
    const { store, state, engine, list } = await online();
    state.refusing = true;
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    const files: string[] = [];
    for (const name of ['a', 'b', 'c'])
      files.push(
        await addAttachment(engine, item, { name, type: '', data: bytes(name) }, state.now),
      );
    const copies = new Map(files.map((id) => [id, store.files.get(`${list}/${id}`)!]));
    const read = async (id: string) => copies.get(id)!;
    await sync(engine);
    state.now += 25 * HOUR;
    store.files.clear();
    state.refusing = false;
    await engine.sync();

    for (const id of files) store.refuse.set(id, 402);
    expect(await restoreFiles(engine, read)).toEqual({ uploaded: 0, failed: 0 });
    store.refuse.clear();
    expect(await restoreFiles(engine, read)).toEqual({ uploaded: 3, failed: 0 });
    expect([...store.files.keys()].sort()).toEqual(files.map((id) => `${list}/${id}`).sort());
  });
});

describe('saved filters and calendars', () => {
  it('adds, changes and removes a saved filter', async () => {
    const { engine } = await setUp();
    const id = await createFilter(engine, {
      name: 'Urgent',
      order: 'a0',
      rules: { priorities: [3] },
    });
    expect(project(await engine.storage.all()).filters).toEqual([
      {
        id,
        name: 'Urgent',
        icon: null,
        order: 'a0',
        rules: { priorities: [3] },
        description: '',
      },
    ]);
    await updateFilter(engine, id, { name: 'Very urgent', icon: 'lucide:flame' });
    expect(project(await engine.storage.all()).filters[0]).toMatchObject({
      name: 'Very urgent',
      icon: 'lucide:flame',
    });
    // Its description, written under its title as a list's (GiCPzQ4c)
    await updateFilter(engine, id, { description: 'The **fires** first' });
    expect(project(await engine.storage.all()).filters[0]).toMatchObject({
      name: 'Very urgent',
      description: 'The **fires** first',
    });
    await updateFilter(engine, id, { deletedAt: '2026-10-29T10:00:00.000Z' });
    expect(project(await engine.storage.all()).filters).toEqual([]);
  });

  it('adds, hides and removes a calendar', async () => {
    const { engine } = await setUp();
    const source = { kind: 'ics' as const, url: 'https://example.test/cal.ics' };
    const id = await createCalendar(engine, {
      name: 'Holidays',
      color: 'red',
      source,
      order: 'a0',
    });
    expect(project(await engine.storage.all()).calendars).toEqual([
      {
        id,
        name: 'Holidays',
        color: 'red',
        source,
        hidden: false,
        inToday: true,
        notify: 'off',
        notifyAllDay: true,
        viaServer: true,
        order: 'a0',
      },
    ]);
    await updateCalendar(engine, id, { hidden: true, inToday: false });
    expect(project(await engine.storage.all()).calendars[0]).toMatchObject({
      hidden: true,
      inToday: false,
    });
    await updateCalendar(engine, id, { deletedAt: '2026-10-29T10:00:00.000Z' });
    expect(project(await engine.storage.all()).calendars).toEqual([]);
  });

  it('a calendar added in an app isn’t agreed to for browsers until the user says so (T4DvURTL)', async () => {
    const { engine } = await setUp();
    const source = { kind: 'ics' as const, url: 'https://example.test/cal.ics' };
    const id = await createCalendar(engine, {
      name: 'Work',
      color: 'red',
      source,
      order: 'a0',
      viaServer: false,
    });
    const flag = async () => project(await engine.storage.all()).calendars[0]!.viaServer;
    expect(await flag()).toBe(false);
    // Show in browser
    await updateCalendar(engine, id, { viaServer: true });
    expect(await flag()).toBe(true);
    // A new link from an app: asked again
    await updateCalendar(engine, id, {
      source: { kind: 'ics', url: 'https://example.test/new.ics' },
      viaServer: false,
    });
    expect(await flag()).toBe(false);
  });
});

describe('deleteRemovedFiles (aFGY0hzv)', () => {
  const HOUR = 60 * 60 * 1000;

  /** A synced device with a task in a list, on a FakeServer and a file store, and a clock. */
  async function online(files: FileTransport = fileStore()) {
    const server = new FakeServer();
    const state = { now: Date.parse('2026-12-02T08:00:00Z') };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: { ...server.transport(), files },
      userId,
      masterKey: await generateKey(),
      clock: () => state.now,
    });
    const list = await createList(engine, { name: 'Trip', order: 'a0' });
    const item = await createItem(engine, list, { title: 'Passport', order: 'a0' });
    // Pushed, then pulled: the device knows its role in the list.
    await engine.sync();
    await engine.sync();
    const attach = (name: string) =>
      addAttachment(engine, item, { name, type: '', data: bytes(name) }, state.now);
    const remove = (id: string, at = state.now) =>
      setAttachmentDeleted(engine, item, id, new Date(at).toISOString(), state.now);
    return { server, engine, list, item, state, attach, remove };
  }

  it('deletes the file of an attachment removed over an hour ago that a delete missed', async () => {
    const store = fileStore();
    const { engine, list, state, attach, remove } = await online(store);
    const kept = await attach('kept');
    const removed = await attach('removed');
    const recent = await attach('recent');
    await remove(removed);
    state.now += 2 * HOUR - 5 * 60 * 1000;
    await remove(recent);
    state.now += 5 * 60 * 1000;
    await engine.sync();

    expect(await deleteRemovedFiles(engine, state.now)).toBe(1);
    expect([...store.files.keys()].sort()).toEqual([`${list}/${kept}`, `${list}/${recent}`].sort());
    // Once gone, it isn't deleted again: the server says it's missing.
    expect(await deleteRemovedFiles(engine, state.now)).toBe(0);
    // An hour later, the one removed just now goes too.
    expect(await deleteRemovedFiles(engine, state.now + HOUR)).toBe(1);
    expect([...store.files.keys()]).toEqual([`${list}/${kept}`]);
  });

  it('reads every record only when there is a file to delete, and keeps one attached again (zQK6zDIE)', async () => {
    const store = fileStore();
    const { engine, list, item, state, attach, remove } = await online(store);
    const a = await attach('a');
    const storage = engine.storage as MemoryStorage;
    const all = storage.all.bind(storage);
    let read = 0;
    storage.all = () => (read++, all());
    let found = await all();
    storage.trashedOrFiled = async () => found;
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(0);
    expect(read).toBe(0);
    // Removed as the clean-up read it, attached again by the time it would delete.
    await remove(a);
    found = await all();
    await setAttachmentDeleted(engine, item, a, null, state.now);
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(0);
    expect(store.files.has(`${list}/${a}`)).toBe(true);
    await remove(a);
    found = await all();
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(1);
    expect(store.files.has(`${list}/${a}`)).toBe(false);
  });

  it('deletes the file of a removed attachment that became a tombstone', async () => {
    const store = fileStore();
    const { engine, list, item, state, attach, remove } = await online(store);
    const a = await attach('old');
    await remove(a, state.now - 40 * 24 * HOUR);
    // Any later write prunes it to a tombstone (deletedAt PRUNED, far in the future).
    await setAttachmentDeleted(engine, item, await attach('other'), null, state.now);
    const stored = (await engine.storage.get(item))!.payload as ItemPayload;
    expect(stored.fields.attachments![a]!.fields.deletedAt).toBe(PRUNED);
    await engine.sync();

    expect(await deleteRemovedFiles(engine, state.now)).toBe(1);
    expect(store.files.has(`${list}/${a}`)).toBe(false);
  });

  it('leaves files in lists the user may only view, or whose role the device doesn’t know', async () => {
    const store = fileStore();
    const { server, engine, list, state, attach, remove } = await online(store);
    const a = await attach('a');
    await remove(a);
    server.roles.set(list, 'viewer');
    await engine.sync().catch(() => undefined);
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(0);
    expect(store.files.has(`${list}/${a}`)).toBe(true);
    // Made an editor again: it goes.
    server.roles.set(list, 'editor');
    await engine.sync().catch(() => undefined);
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(1);
    expect(store.files.has(`${list}/${a}`)).toBe(false);
    // A list the last pull didn't list: not this device's to delete from.
    const records = await engine.storage.all();
    expect(removedFileRefs(records, new Map(), state.now + 2 * HOUR)).toEqual([]);
  });

  it('keeps a file that a record here still shows', () => {
    const space = 'space-1';
    const entry = (deletedAt: string | null) => ({
      t: formatHlc({ wall: Date.parse('2026-11-01T00:00:00Z'), counter: 0, device: 'd' }),
      fields: {
        name: 'a',
        type: '',
        size: 1,
        key: 'k',
        addedAt: '2026-01-01T00:00:00Z',
        deletedAt,
      },
    });
    const record = (id: string, deletedAt: string | null) =>
      ({
        id,
        spaceId: space,
        payload: { type: 'item', fields: { attachments: { f1: entry(deletedAt) } } },
      }) as unknown as Parameters<typeof removedFileRefs>[0][number];
    const roles = new Map([[space, 'editor']]);
    const now = Date.parse('2026-12-02T08:00:00Z');
    expect(removedFileRefs([record('a', '2026-11-01T00:00:00Z')], roles, now)).toEqual([
      { space, id: 'f1' },
    ]);
    expect(
      removedFileRefs([record('a', '2026-11-01T00:00:00Z'), record('b', null)], roles, now),
    ).toEqual([]);
  });

  it('deletes the file of a comment attachment removed over an hour ago', async () => {
    const store = fileStore();
    const { engine, list, item, state } = await online(store);
    const comment = await createComment(engine, item, { body: 'see photo', author: userId });
    const a = await addAttachment(
      engine,
      comment,
      { name: 'c', type: '', data: bytes('c') },
      state.now,
    );
    await setAttachmentDeleted(engine, comment, a, new Date(state.now).toISOString(), state.now);
    await engine.sync();
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(1);
    expect(store.files.has(`${list}/${a}`)).toBe(false);
  });

  it.each([
    // Its deletedAt says two hours ago, but it was stamped (HLC) a minute ago.
    ['the entry’s own stamp', 60_000, undefined],
    ['the stamp of its removal, however long ago it was added', 40 * 24 * HOUR, 60_000],
  ])('waits for %s: a removing device whose clock ran late leaves its Undo time', (_, t, ts) => {
    const space = 'space-1';
    const now = Date.parse('2026-12-02T08:00:00Z');
    const hlc = (ago: number) => formatHlc({ wall: now - ago, counter: 0, device: 'd' });
    const record = {
      id: 'a',
      spaceId: space,
      payload: {
        type: 'item',
        fields: {
          attachments: {
            f1: {
              t: hlc(t),
              ...(ts === undefined ? {} : { ts: { deletedAt: hlc(ts) } }),
              fields: {
                name: 'a',
                type: '',
                size: 1,
                key: 'k',
                addedAt: '2026-01-01T00:00:00Z',
                deletedAt: new Date(now - 2 * HOUR).toISOString(),
              },
            },
          },
        },
      },
    } as unknown as Parameters<typeof removedFileRefs>[0][number];
    expect(removedFileRefs([record], new Map([[space, 'owner']]), now)).toEqual([]);
    expect(removedFileRefs([record], new Map([[space, 'owner']]), now + HOUR)).toHaveLength(1);
  });

  it('tries a failed delete again next time, and asks nothing of a server without `missing`', async () => {
    const store = fileStore();
    const del = store.delete.bind(store);
    let failing = true;
    store.delete = async (space, id) => {
      if (failing) throw new HttpError(503);
      return del(space, id);
    };
    const { engine, list, state, attach, remove } = await online(store);
    const a = await attach('a');
    await remove(a);
    await engine.sync();
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(0);
    failing = false;
    expect(await deleteRemovedFiles(engine, state.now + 2 * HOUR)).toBe(1);
    expect(store.files.has(`${list}/${a}`)).toBe(false);

    const old = fileStore();
    delete (old as Partial<FileTransport>).missing;
    const other = await online(old);
    const b = await other.attach('b');
    await other.remove(b);
    await other.engine.sync();
    expect(await deleteRemovedFiles(other.engine, other.state.now + 2 * HOUR)).toBe(0);
    expect(old.files.size).toBe(1);
  });
});
