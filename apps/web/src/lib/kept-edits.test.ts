import {
  createComment,
  createItem,
  createList,
  deleteComment,
  generateKey,
  localCrypto,
  MemoryStorage,
  RecordTooLargeError,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptEdits } from './kept-edits';
import { setSealedItem, useLocalSealer } from './sealed-local';

// Its values are its own keys, as a browser's (Object.keys).
const storage = Object.create({
  getItem(this: Record<string, string>, k: string) {
    return this[k] ?? null;
  },
  setItem(this: Record<string, string>, k: string, v: string) {
    this[k] = v;
  },
  removeItem(this: Record<string, string>, k: string) {
    delete this[k];
  },
}) as Record<string, string>;
vi.stubGlobal('localStorage', storage);
const DB = 'ensydo-u1';
const never = new Promise<void>(() => {});
let engine: SyncEngine;
let id: string;

const task = (title = 'Groceries', body = 'Milk') => ({ id, title, body });
const stored = async () => {
  const p = (await engine.storage.get(id))?.payload;
  return p?.type === 'item' ? { title: p.fields.title, body: p.fields.body } : null;
};

beforeEach(async () => {
  const c = await localCrypto();
  useLocalSealer({ c, k: c.key(c.newKey()) });
  engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
    },
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Home', order: 'a' });
  id = await createItem(engine, list, { title: 'Groceries', body: 'Milk', order: 'a' });
});
afterEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
});

describe('text edits the page went away with', () => {
  it('are written at the next start, sealed until then', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Groceries and more' }, never);
    page.note(DB, task('Groceries and more'), { title: 'Groceries and more yet' }, never);
    page.note(DB, task(), { body: 'Milk\nBread' }, never);
    expect(Object.keys(storage)).toEqual([]);
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    expect(Object.values(storage).join()).not.toContain('more');

    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'Groceries and more yet', body: 'Milk\nBread' });
    expect(Object.keys(storage)).toEqual([]);
  });

  it('are gone once their write is done; a failed one stays', async () => {
    const page = new KeptEdits();
    let done!: () => void;
    let fail!: (e: Error) => void;
    page.note(DB, task(), { title: 'A' }, new Promise<void>((r) => (done = r)));
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    done();
    await vi.waitFor(() => expect(Object.keys(storage)).toEqual([]));
    page.note(DB, task(), { title: 'B' }, new Promise<void>((_, r) => (fail = r)));
    page.keep();
    fail(new Error('the page goes'));
    await new Promise((r) => setTimeout(r));
    expect(Object.keys(storage)).toHaveLength(1);
  });

  it("don't write over a title changed since; a description is merged", async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine', body: 'Milk\nBread' }, never);
    page.keep();
    await updateItem(engine, id, { title: 'Newer', body: 'Eggs\nMilk' });
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'Newer', body: 'Eggs\nMilk\nBread' });
  });

  it('that were stored after all are not merged in twice', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { body: 'Milk and' }, never);
    page.note(DB, task('Groceries', 'Milk and'), { body: 'Milk and bread' }, never);
    page.keep();
    const [key, value] = Object.entries(storage)[0]!;
    // Both stored, then only the first
    for (const body of ['Milk and bread', 'Milk and']) {
      storage[key] = value;
      await updateItem(engine, id, { body });
      await new KeptEdits().restore(DB, engine);
      expect((await stored())!.body).toBe('Milk and bread');
    }
    expect(Object.keys(storage)).toEqual([]);
  });

  it('go with a later one that was stored, also when they had failed', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Old' }, Promise.reject(new Error('no')));
    page.note(DB, task(), { body: 'Bread' }, never);
    page.note(DB, task(), { title: 'New' }, Promise.resolve());
    await new Promise((r) => setTimeout(r));
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'Groceries', body: 'Bread' });
  });

  it('typed over a text that came in after a failed edit are kept, that text once', async () => {
    const page = new KeptEdits();
    const no = () => Promise.reject(new Error('no'));
    page.note(DB, task(), { title: 'Failed', body: 'Milk\nEggs' }, no());
    const came = { title: 'Remote', body: 'Milk\nRemote' };
    await updateItem(engine, id, came);
    const typed = { title: 'Remote typed', body: 'Milk\nRemote\nBread' };
    page.note(DB, task(came.title, came.body), typed, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual(typed);
  });

  it('are merged from the text they were typed over, not from a failed edit before it', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { body: 'Milk\nEggs' }, Promise.reject(new Error('no')));
    page.note(DB, task('', 'Milk\nRemote'), { body: 'Milk\nRemote\nBread' }, never);
    page.keep();
    await updateItem(engine, id, { body: 'Juice\nMilk\nRemote' });
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('Juice\nMilk\nRemote\nBread');
  });

  it('leave the lines that came in unseen while it was typed, stored or not', async () => {
    const page = new KeptEdits();
    const came = 'Milk\nEggs';
    await updateItem(engine, id, { body: came });
    // The field shows no eggs yet; the task has them.
    const typed = (was: string, now: string) => ({ was, made: `${now}\nEggs` });
    page.note(DB, task('', came), { body: 'Milk 2' }, never, typed('Milk', 'Milk 2'));
    page.note(DB, task('', came), { body: 'Milk 2 l' }, never, typed('Milk 2', 'Milk 2 l'));
    page.keep();
    const [key, value] = Object.entries(storage)[0]!;
    // None stored, the first, both
    for (const body of [came, 'Milk 2\nEggs', 'Milk 2 l\nEggs']) {
      storage[key] = value;
      await updateItem(engine, id, { body });
      await new KeptEdits().restore(DB, engine);
      expect((await stored())!.body).toBe('Milk 2 l\nEggs');
    }
  });

  it('are all there when the field was left in between, or a line was typed and deleted', async () => {
    const came = 'Milk\nEggs';
    for (const [first, second, now] of [
      // Left, then typed on in what it showed
      ['Milk 2', ['Milk 2\nEggs', 'Milk 2\nEggs\nTea'], 'Milk 2\nEggs\nTea'],
      ['Milk\nTea\nJam', ['Milk\nTea\nJam', 'Milk\nJam'], 'Milk\nEggs\nJam'],
    ] as const) {
      await updateItem(engine, id, { body: came });
      const page = new KeptEdits();
      const made = first === 'Milk 2' ? 'Milk 2\nEggs' : 'Milk\nEggs\nTea\nJam';
      page.note(DB, task('', came), { body: first }, never, { was: 'Milk', made });
      const [was, body] = second;
      page.note(DB, task('', made), { body }, never, { was, made: now });
      page.keep();
      await new KeptEdits().restore(DB, engine);
      expect((await stored())!.body).toBe(now);
    }
  });

  it('are not made again when stored, also after the field was left and another line came', async () => {
    await updateItem(engine, id, { body: 'Milk 3\nEggs\nTea' });
    const page = new KeptEdits();
    const first = { was: 'Milk', made: 'Milk 2\nEggs' };
    page.note(DB, task('', 'Milk\nEggs'), { body: 'Milk 2' }, never, first);
    page.note(DB, task('', 'Milk 2\nEggs'), { body: 'Milk 3\nEggs' }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('Milk 3\nEggs\nTea');
  });

  it.each([
    ['deleted a line', ['milk\neggs', 'milk 1\neggs', 'eggs'], 'eggs\ntea'],
    ['took a word back', ['milk\neggs', 'milk 1\neggs', 'milk\neggs'], 'milk\neggs\ntea'],
  ])('are written when only the one before the last was stored: %s', async (_, typed, is) => {
    await updateItem(engine, id, { body: `${typed[1]}\ntea` });
    const page = new KeptEdits();
    page.note(DB, task('', typed[0]), { body: typed[1] }, never);
    page.note(DB, task('', typed[1]), { body: typed[2] }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe(is);
  });

  it('are written when they put lines back where they were, the field left in between', async () => {
    await updateItem(engine, id, { body: 'a\nb\nc\nT' });
    const page = new KeptEdits();
    page.note(DB, task('', 'a\nb\nc'), { body: 'b\na\nc' }, never, {
      was: 'a\nb\nc',
      made: 'b\na\nc\nT',
    });
    page.note(DB, task('', 'b\na\nc\nT'), { body: 'a\nb\nc\nT' }, never);
    page.note(DB, task('', 'a\nb\nc\nT'), { body: 'b\na\nc\nT' }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('b\na\nc\nT');
  });

  it('are merged once when the start that writes them is cut off', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { body: 'Milk\nEggs' }, never);
    page.keep();
    const [key] = Object.keys(storage);
    await updateItem(engine, id, { body: 'Milk\nRemote' });
    // The write goes through, the page is gone before the key is cleared.
    const remove = vi.spyOn(Object.getPrototypeOf(storage), 'removeItem');
    remove.mockImplementation(() => {});
    await new KeptEdits().restore(DB, engine);
    remove.mockRestore();
    expect(Object.keys(storage)).toEqual([key]);
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('Milk\nRemote\nEggs');
    expect(Object.keys(storage)).toEqual([]);
  });

  it("are written even when another page's can't be read", async () => {
    setSealedItem(`ensydo:typed:${DB}:broken`, 'no JSON');
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine' }, never);
    page.keep();
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow();
    expect((await stored())!.title).toBe('Mine');
  });

  it("stay when they can't be opened yet", async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine' }, never);
    page.keep();
    useLocalSealer(null);
    await new KeptEdits().restore(DB, engine);
    expect(Object.keys(storage)).toHaveLength(1);
  });

  it("leave another database's alone, and go when theirs is deleted", async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine' }, never);
    page.note(DB, task(), { priority: 3 }, never);
    page.keep();
    const next = new KeptEdits();
    await next.restore('ensydo-u2', engine);
    expect(Object.keys(storage)).toHaveLength(1);
    next.forget(DB);
    expect(Object.keys(storage)).toEqual([]);
    expect((await stored())!.title).toBe('Groceries');
  });
});

describe('comments the page went away with', () => {
  const COMMENT = '00000000-0000-4000-8000-0000000000cc';
  const sent = (body = 'Oat milk') => ({
    id,
    op: 'comment' as const,
    comment: { id: COMMENT, body, author: 'u1', createdAt: '2026-12-28T10:00:00.000Z' },
  });
  const comments = async () =>
    (await engine.storage.all()).filter((r) => r.payload?.type === 'comment');

  it('are added once under the ID they had, however often the app starts, sealed until then', async () => {
    const page = new KeptEdits();
    page.noteSent(DB, sent(), never);
    page.keep();
    expect(Object.values(storage).join()).not.toContain('Oat');
    const kept = { ...storage };
    for (let i = 0; i < 2; i++) {
      Object.assign(storage, kept);
      await new KeptEdits().restore(DB, engine);
      const all = await comments();
      expect(all.map((r) => r.id)).toEqual([COMMENT]);
      expect(all[0]!.payload).toMatchObject({ fields: { body: 'Oat milk', item: id } });
      expect(Object.keys(storage)).toEqual([]);
    }
  });

  it('stay deleted, and need their task', async () => {
    const { comment } = sent();
    await createComment(engine, id, comment);
    await deleteComment(engine, COMMENT, '2026-12-28T10:00:01.000Z');
    const page = new KeptEdits();
    page.noteSent(DB, sent(), never);
    page.noteSent(DB, { ...sent(), id: 'gone', comment: { ...comment, id: 'x' } }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await engine.storage.get('x')).toBeUndefined();
    const all = await comments();
    expect(all).toHaveLength(1);
    expect(all[0]!.payload).toMatchObject({ fields: { deletedAt: expect.any(String) as string } });
    expect(Object.keys(storage)).toEqual([]);
  });

  it('too large to sync go back into the field', async () => {
    const page = new KeptEdits();
    page.noteDraft(DB, { key: `comment:${id}`, draft: null, at: 1 }, never);
    page.noteSent(DB, sent('x'.repeat(600_000)), never);
    page.keep();
    const put = vi.fn(() => Promise.resolve());
    await expect(new KeptEdits().restore(DB, engine, put)).rejects.toThrow(RecordTooLargeError);
    expect(put).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: `comment:${id}`, draft: 'x'.repeat(600_000) }),
    );
    expect(await comments()).toEqual([]);
    expect(Object.keys(storage)).toEqual([]);
  });

  it('wait for the next start when they fail', async () => {
    const page = new KeptEdits();
    page.noteSent(DB, sent(), never);
    page.keep();
    const get = vi.spyOn(engine.storage, 'get').mockRejectedValueOnce(new Error('disk'));
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow('disk');
    get.mockRestore();
    expect(Object.keys(storage)).toHaveLength(1);
    await new KeptEdits().restore(DB, engine);
    expect(await comments()).toHaveLength(1);
  });

  it("aren't posted by the next start when they failed and the page is looked at again", async () => {
    const page = new KeptEdits();
    let fail!: (err: Error) => void;
    page.noteSent(DB, sent(), new Promise<void>((_, no) => (fail = no)));
    page.keep();
    fail(new Error('disk full'));
    await Promise.resolve();
    // (Stays while hidden: the page going away can make it fail.)
    expect(Object.keys(storage)).toHaveLength(1);
    page.shown();
    expect(Object.keys(storage)).toEqual([]);
    // One still being stored is kept again as the page goes.
    page.noteSent(DB, sent(), never);
    page.keep();
    page.shown();
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
  });

  it('go once stored, and with their database; another account never gets them', async () => {
    const page = new KeptEdits();
    let done!: () => void;
    page.noteSent(DB, sent(), new Promise<void>((r) => (done = r)));
    page.noteDraft(DB, { key: 'comment:a', draft: 'x', at: 1 }, never);
    page.keep();
    expect(Object.keys(storage)).toHaveLength(2);
    const put = vi.fn(() => Promise.resolve());
    await new KeptEdits().restore('ensydo-u2', engine, put);
    expect(await comments()).toEqual([]);
    expect(put).not.toHaveBeenCalled();
    done();
    await vi.waitFor(() => expect(Object.keys(storage)).toHaveLength(1));
    page.forget(DB);
    expect(Object.keys(storage)).toEqual([]);
    // Nothing of it is written again as the page goes.
    page.keep();
    expect(Object.keys(storage)).toEqual([]);
  });

  it('being written are saved as they were last: the newest text, or none once sent', async () => {
    const page = new KeptEdits();
    page.noteDraft(DB, { key: 'comment:a', draft: 'Hal', at: 1 }, never);
    page.noteDraft(DB, { key: 'comment:a', draft: 'Half a line', at: 2 }, never);
    page.noteDraft(DB, { key: 'comment:b', draft: 'Sent', at: 3 }, never);
    page.noteDraft(DB, { key: 'comment:b', draft: null, at: 4 }, never);
    page.noteDraft(DB, { key: 'comment:c', draft: 'Stored', at: 5 }, Promise.resolve());
    await Promise.resolve();
    page.keep();
    expect(Object.values(storage).join()).not.toContain('Half');
    // What pages that went away before had of them, whichever is read first
    for (let i = 0; i < 4; i++) {
      const older = new KeptEdits();
      older.noteDraft(DB, { key: 'comment:a', draft: 'old', at: 0 }, never);
      older.noteDraft(DB, { key: 'comment:b', draft: 'old', at: 0 }, never);
      older.keep();
    }
    const put = vi.fn(() => Promise.resolve());
    await new KeptEdits().restore(DB, engine, put);
    expect(put.mock.calls.flat()).toHaveLength(2);
    expect(put).toHaveBeenCalledWith({ key: 'comment:a', draft: 'Half a line', at: 2 });
    expect(put).toHaveBeenCalledWith({ key: 'comment:b', draft: null, at: 4 });
    expect(Object.keys(storage)).toEqual([]);
  });
});
