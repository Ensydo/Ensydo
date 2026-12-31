import { describe, expect, it } from 'vitest';
import {
  createComment,
  createHabit,
  createItem,
  createList,
  drafts,
  editComment,
  generateKey,
  habitOf,
  HttpError,
  MemoryStorage,
  purgeItems,
  purgeList,
  restoreDraft,
  setCheckin,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import type { Transport } from '../../src/types/sync/transport';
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

/** The files a list's tasks and comments show: file → record */
async function files(e: SyncEngine, space: string) {
  const all = (await e.storage.bySpace(space)).map((r) => {
    const f = r.payload?.fields as { attachments?: object } | undefined;
    return Object.keys(f?.attachments ?? {}).map((file) => [file, r.id]);
  });
  const shown = Object.fromEntries(all.flat()) as Record<string, string>;
  expect(all.flat(), 'each file on one record').toHaveLength(Object.keys(shown).length);
  return shown;
}

/** The files the server is asked to copy from now on: file → the record each copy is stored for */
function fileCopies(e: SyncEngine, server: FakeServer) {
  const storedFor: Record<string, string> = {};
  const copy = async (f: { id: string }, to: { item: string }) => void (storedFor[f.id] = to.item);
  (e as unknown as { transport: Transport }).transport = {
    ...server.transport(),
    files: { copy } as unknown as NonNullable<Transport['files']>,
  };
  return storedFor;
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
    expect(await tasks(b, inbox)).toEqual({ Pack: ['socks and a hat'] });
    expect(await tasks(b, list)).toEqual({ Pack: [] });
    await both();
    await both();
    expect(await tasks(a, inbox)).toEqual({ Pack: ['socks and a hat'] });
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

  it('restored in another list, each file belongs to the task or comment that shows it', async () => {
    const { server, a, b, inbox, list, both } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    const socks = await createItem(a, list, { title: 'Socks', order: 'a0', parent: pack });
    const other = await createItem(a, list, { title: 'Other', order: 'a1' });
    const file = { type: 'image/jpeg', size: 1, key: 'k', addedAt: 'x' };
    const add = (id: string) => ({ [id]: { t: a.now(), fields: { ...file, name: id } } });
    const attachments = add('of-comment');
    const comment = await createComment(a, socks, { body: 'these', author: userId, attachments });
    await both();
    await updateItem(b, pack, { attachments: add('of-pack') });
    await updateItem(b, socks, { attachments: add('of-socks') });
    await editComment(b, comment, 'these two');
    // A draft of its own, whose file stays where it is.
    await updateItem(b, other, { attachments: add('of-other') });
    await purgeItems(a, [socks, pack, other]);
    await both();
    server.roles.set(list, 'viewer');
    await both();
    // The server deletes a file with the record it was stored for.
    const storedFor = fileCopies(b, server);
    await restoreDraft(b, pack, inbox);
    const shownOn = await files(b, inbox);
    expect(Object.keys(shownOn).sort()).toEqual(['of-comment', 'of-pack', 'of-socks']);
    expect(shownOn).toEqual(storedFor);
  });

  it('a comment written offline comes back with its photo when its list was deleted meanwhile', async () => {
    const { server, a, b, inbox, list, both } = await setup();
    const pack = await createItem(a, list, { title: 'Pack', order: 'a0' });
    await both();
    const photo = { name: 'bag', type: 'image/jpeg', size: 1, key: 'k', addedAt: 'x' };
    const attachments = { photo: { t: b.now(), fields: photo } };
    await createComment(b, pack, { body: 'this one', author: userId, attachments });
    await purgeList(a, list);
    await both();
    // The server has no files of a deleted list: the photo comes from this device.
    const copy = () => Promise.reject(new HttpError(404));
    (b as unknown as { transport: Transport }).transport = {
      ...server.transport(),
      files: { copy } as unknown as NonNullable<Transport['files']>,
    };
    const [draft] = await open(b);
    await restoreDraft(b, draft!.id, inbox);
    expect(Object.values(await tasks(b, inbox))).toEqual([['this one']]);
    const { photo: comment } = await files(b, inbox);
    expect(comment).toBeDefined();
    expect(await b.filesToCheck()).toMatchObject([{ space: inbox, id: 'photo', item: comment }]);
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

  it('a routine whose list was deleted comes back as one of the user’s own, with its check-ins', async () => {
    const { a, b, inbox, list, both } = await setup();
    await both();
    const habit = { name: 'Water', order: 'a0', startDate: '2026-11-01' };
    const water = await createHabit(b, habit, list);
    await setCheckin(b, water, '2026-11-30', { count: 1 });
    await purgeList(a, list);
    await both();
    expect(await open(b)).toMatchObject([{ id: water, type: 'habit', title: 'Water' }]);
    const again = await restoreDraft(b, water, inbox);
    expect(await open(b)).toEqual([]);
    await both();
    await both();
    for (const e of [a, b]) {
      const h = await habitOf(e, again!);
      expect(h).toMatchObject({ fields: { name: 'Water' } });
      expect(Object.keys(h!.data.checkins)).toEqual(['2026-11-30']);
    }
  });
});
