// What the web calls for a comment's edit, delete and Undo (cF33YnGC): the same functions as the
// core's `comments` Events.
import { describe, expect, it } from 'vitest';
import {
  createComment,
  createItem,
  createList,
  deleteComment,
  editComment,
  generateKey,
  MemoryStorage,
  moveTree,
  saveCommentEdit,
  setCommentGone,
  SyncEngine,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { Cut, cutOff } from '../cut';

const WRITTEN = '2030-01-07T09:00:00.000Z';
const LATER = '2030-01-07T12:00:00.000Z';

/** Two devices of one account with a task and the user's comment on it; `storage`: a's */
async function setUp(storage: MemoryStorage = new MemoryStorage()) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = (on: MemoryStorage = new MemoryStorage()) =>
    SyncEngine.create({
      storage: on,
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(storage), await device()];
  const list = await createList(a, { name: 'From', order: 'a0' });
  const to = await createList(a, { name: 'To', order: 'a1' });
  const task = await createItem(a, list, { title: 'x', order: 'a0' });
  const say = (body: string, author = FAKE_USER_ID) =>
    createComment(a, task, { body, author, createdAt: WRITTEN });
  const id = await say('Milk\nBread');
  const settle = async (...engines: SyncEngine[]) => {
    for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
  };
  await settle(a, b);
  return { a, b, to, task, id, say, shown: { id, task, createdAt: WRITTEN }, device, settle };
}

/** A device's comments: what they say, when edited, whether deleted */
const comments = async (engine: SyncEngine) =>
  (await engine.storage.all())
    .flatMap((r) => (r.payload?.type === 'comment' ? [r.payload.fields] : []))
    .map((c) => ({ body: c.body, edited: c.editedAt ?? null, gone: c.deletedAt ?? null }))
    .sort((x, y) => (x.body < y.body ? -1 : 1));

describe("editing the user's own comment", () => {
  it('offline: what was typed without the spaces around it, on the other device too', async () => {
    const { a, b, shown, settle } = await setUp();
    await saveCommentEdit(a, shown, '  Oats \n', 'Milk\nBread', LATER);
    const after = [{ body: 'Oats', edited: LATER, gone: null }];
    expect(await comments(a)).toEqual(after);
    await settle(a, b);
    expect(await comments(b)).toEqual(after);
  });

  it('nothing typed, nothing changed or only spaces: nothing written', async () => {
    const { a, id, shown } = await setUp();
    const before = await a.storage.get(id);
    for (const [typed, was] of [
      ['', 'Milk\nBread'],
      ['   ', undefined],
      ['Milk\nBread ', undefined],
      ['Milk', 'Milk '],
    ] as const)
      await saveCommentEdit(a, shown, typed, was, LATER);
    expect(await a.storage.get(id)).toEqual(before);
  });

  it('both devices at once: the later edit stands, on both', async () => {
    const { a, b, shown, settle } = await setUp();
    await saveCommentEdit(a, shown, 'Oat milk\nBread', 'Milk\nBread');
    await new Promise((r) => setTimeout(r, 5));
    await saveCommentEdit(b, shown, 'Milk\nBread\nJam', 'Milk\nBread');
    await settle(a, b, a);
    for (const d of [a, b]) expect(await comments(d)).toMatchObject([{ body: 'Milk\nBread\nJam' }]);
  });

  it('keeps a line that came in since it was opened, also from an older app', async () => {
    const { a, b, id, shown, settle } = await setUp();
    await editComment(b, id, 'Milk\nBread\nJam');
    await settle(b, a);
    await saveCommentEdit(a, shown, 'Oat milk\nBread', 'Milk\nBread');
    await settle(a, b);
    for (const d of [a, b])
      expect(await comments(d)).toMatchObject([{ body: 'Oat milk\nBread\nJam' }]);
  });

  it('on a task another device has just moved: reaches it there, and only it', async () => {
    const { a, b, to, task, say, shown, settle } = await setUp();
    await say('at the same moment');
    await settle(a, b);
    await moveTree(b, task, to);
    await settle(b, a);
    await saveCommentEdit(a, shown, 'Oats', 'Milk\nBread', LATER);
    await settle(a, b);
    for (const d of [a, b])
      expect(await comments(d)).toMatchObject([
        { body: 'Oats', edited: LATER },
        { body: 'at the same moment', edited: null },
      ]);
  });

  it("someone else's, or one that isn't here: fails, nothing written", async () => {
    const { a, say, shown } = await setUp();
    const theirs = await say('theirs', '00000000-0000-4000-8000-00000000000b');
    const before = await comments(a);
    for (const id of [theirs, 'nowhere']) {
      // (With where it was shown too: the user's own of the same moment isn't it.)
      for (const it of [{ id }, { ...shown, id, body: 'theirs' }]) {
        await expect(saveCommentEdit(a, it, 'mine', 'theirs')).rejects.toThrow(`No comment ${id}`);
        await expect(setCommentGone(a, it, LATER)).rejects.toThrow(`No comment ${id}`);
      }
    }
    expect(await comments(a)).toEqual(before);
  });

  it('its task moved between finding it and writing: reaches it there', async () => {
    // Two windows on one storage; the other moves the task once this one has looked.
    class Meanwhile extends MemoryStorage {
      then?: { id: string; looks: number; move: () => Promise<unknown> };
      override async get(id: string) {
        const found = await super.get(id);
        const { then } = this;
        if (then?.id === id && --then.looks === 0) {
          this.then = undefined;
          await then.move();
        }
        return found;
      }
    }
    // (Each look of the write, until none is left to come between.)
    for (const act of ['edit', 'delete'] as const) {
      let between = 0;
      for (let looks = 1; ; looks++) {
        const storage = new Meanwhile();
        const { a, b, id, to, task, shown, device, settle } = await setUp(storage);
        const window = await device(storage);
        storage.then = { id, looks, move: () => moveTree(window, task, to) };
        if (act === 'edit') await saveCommentEdit(a, shown, 'Oats', 'Milk\nBread', LATER);
        else await setCommentGone(a, shown, LATER);
        const came = !storage.then;
        storage.then = undefined;
        await settle(a, b);
        for (const d of [a, b])
          expect(await comments(d), `${act}, look ${looks}`).toMatchObject([
            act === 'edit' ? { body: 'Oats', edited: LATER } : { gone: LATER },
          ]);
        if (!came) break;
        between++;
        expect(looks).toBeLessThan(20);
      }
      expect(between).toBeGreaterThan(1);
    }
  });

  it('the app closed in the middle: as it was, or edited', async () => {
    for (let left = 0; ; left++) {
      const storage = new Cut();
      const s = await setUp(storage);
      storage.left = left;
      const cut = await cutOff(storage, saveCommentEdit(s.a, s.shown, 'Oats', 'Milk\nBread'));
      const again = await s.device(storage);
      await s.settle(again, s.b);
      const now = (await comments(again)).map((c) => c.body);
      expect((await comments(s.b)).map((c) => c.body)).toEqual(now);
      expect(cut ? [['Milk\nBread'], ['Oats']] : [['Oats']]).toContainEqual(now);
      if (!cut) break;
      expect(left).toBeLessThan(20);
    }
  });
});

describe("deleting the user's own comment", () => {
  it('and its Undo, also where its task moved in between', async () => {
    const { a, b, to, task, shown, settle } = await setUp();
    await setCommentGone(a, shown, LATER);
    expect(await comments(a)).toMatchObject([{ gone: LATER }]);
    await settle(a, b);
    await moveTree(b, task, to);
    await settle(b, a);
    await setCommentGone(a, shown, null);
    await settle(a, b);
    for (const d of [a, b]) expect(await comments(d)).toMatchObject([{ gone: null }]);
  });

  it('one of two written at the same moment, on a task moved since: that one', async () => {
    const { a, b, to, task, say, shown, settle } = await setUp();
    await say('at the same moment');
    await settle(a, b);
    await moveTree(b, task, to);
    await settle(b, a);
    await setCommentGone(a, { ...shown, body: 'Milk\nBread' }, LATER);
    expect(await comments(a)).toMatchObject([
      { body: 'Milk\nBread', gone: LATER },
      { body: 'at the same moment', gone: null },
    ]);
  });

  it('twice, as two devices do: the first time stays', async () => {
    const { a, b, id, shown, settle } = await setUp();
    await deleteComment(b, id, WRITTEN);
    await settle(b, a);
    await setCommentGone(a, shown, LATER);
    await settle(a, b);
    for (const d of [a, b]) expect(await comments(d)).toMatchObject([{ gone: WRITTEN }]);
  });
});
