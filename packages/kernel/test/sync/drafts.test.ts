import { describe, expect, it } from 'vitest';
import {
  createComment,
  createItem,
  createList,
  drafts,
  editComment,
  generateKey,
  MemoryStorage,
  purgeItems,
  restoreDraft,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID as userId, FakeServer } from '../../../test-support/src/fake-server';

/**
 * Drafts: changes made here to a task or comment that was deleted for good elsewhere. What
 * Restore does with several of them, or in a list that can only be viewed by now (the plain
 * cases: engine.test.ts).
 */
async function setup() {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const time = { now: Date.parse('2026-12-01T12:00:00Z') };
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey,
      historyHoldMs: 0,
      clock: () => time.now,
    });
  const [a, b] = [await device(), await device()];
  const inbox = await createList(a, { name: 'Inbox', order: 'a', inbox: true });
  const list = await createList(a, { name: 'Trip', order: 'a0' });
  const both = async () => {
    for (const e of [a, b]) await e.sync();
  };
  const wait = () => void (time.now += 3_600_000);
  return { server, a, b, inbox, list, both, wait, time };
}

const open = async (e: SyncEngine) => drafts(await e.rescued(), await e.storage.all());

/** The tasks of a list: title → its comments */
async function tasks(e: SyncEngine, space: string) {
  const all = (await e.storage.bySpace(space)).map((r) => ({ id: r.id, p: r.payload }));
  return Object.fromEntries(
    all.flatMap(({ id, p }) =>
      p?.type === 'item'
        ? [
            [
              p.fields.title,
              all
                .flatMap((c) =>
                  c.p?.type === 'comment' && c.p.fields.item === id ? [c.p.fields.body] : [],
                )
                .sort(),
            ],
          ]
        : [],
    ),
  );
}

describe('restoring drafts', () => {
  it('puts each comment back on its own task, once', async () => {
    const { a, b, inbox, list, both } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    const socks = await createItem(a, list, { title: 'Socks', order: 'a0', parent: pack });
    const bag = await createComment(a, pack, { body: 'a bag', author: userId });
    const wool = await createComment(a, socks, { body: 'warm', author: userId });
    await both();
    await editComment(b, bag, 'the big bag');
    await editComment(b, wool, 'wool');
    await purgeItems(a, [socks, pack]);
    await both();
    expect(await open(b)).toMatchObject([{ id: pack }]);
    await restoreDraft(b, pack, inbox);
    expect(await tasks(b, list)).toEqual({ Pack: ['the big bag'], Socks: ['wool'] });
  });

  it('is dated by the newest change in it, a subtask’s too', async () => {
    const { a, b, list, both, wait, time } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    const socks = await createItem(a, list, { title: 'Socks', order: 'a0', parent: pack });
    const hat = await createItem(a, list, { title: 'Hat', order: 'a1', parent: pack });
    await both();
    wait();
    await updateItem(b, hat, { body: 'straw' });
    await updateItem(b, pack, { body: 'the big bag' });
    wait();
    const last = time.now;
    await updateItem(b, socks, { body: 'wool' });
    wait();
    await purgeItems(a, [socks, hat, pack]);
    await both();
    expect((await open(b)).map((d) => d.changedAt)).toEqual([last]);
  });

  it('a comment on a task that can only be viewed by now goes to a new task in the Inbox', async () => {
    const { server, a, b, inbox, list, both } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    const comment = await createComment(a, pack, { body: 'socks', author: userId });
    await both();
    await editComment(b, comment, 'socks and a hat');
    await a.purge([comment]);
    await both();
    server.roles.set(list, 'viewer');
    await both();
    const task = await restoreDraft(b, comment, inbox);
    expect(task).not.toBe(pack);
    expect(await tasks(b, inbox)).toEqual({ '': ['socks and a hat'] });
    expect(await tasks(b, list)).toEqual({ Pack: [] });
    await both();
    await both();
    expect(await tasks(a, inbox)).toEqual({ '': ['socks and a hat'] });
  });

  it('a task of a list that can only be viewed by now comes back in the Inbox, with the comments left on it', async () => {
    const { server, a, b, inbox, list, both } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    await both();
    await updateItem(b, pack, { body: 'the big bag' });
    // A deleted the task before B's comment reached it: the comment stays, on a task that's gone.
    await createComment(b, pack, { body: 'socks', author: userId });
    await purgeItems(a, [pack]);
    await both();
    server.roles.set(list, 'viewer');
    await both();
    await restoreDraft(b, pack, inbox);
    expect(await tasks(b, inbox)).toEqual({ Pack: ['socks'] });
    await both();
    await both();
    for (const e of [a, b]) expect(await tasks(e, inbox)).toEqual({ Pack: ['socks'] });
  });

  it('wait for as long as it takes, not only as long as the trash', async () => {
    const { a, b, inbox, list, both, time } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    const other = await createItem(a, list, { title: 'Other', order: 'a1' });
    await both();
    await updateItem(b, pack, { body: 'the big bag' });
    await purgeItems(a, [pack]);
    await both();
    time.now += 100 * 24 * 3_600_000;
    // One more is kept, so B looks through all it has.
    await updateItem(b, other, { body: 'changed too' });
    await purgeItems(a, [other]);
    await both();
    expect((await open(b)).map((d) => d.title).sort()).toEqual(['Other', 'Pack']);
    await restoreDraft(b, pack, inbox);
    expect(await tasks(b, list)).toEqual({ Pack: [] });
  });
});
