/**
 * When a change brought over to a moved task counts as made (`brought_at` in moved.rs,
 * docs/decisions/what-is-brought-over-to-a-moved-task-is-stamped-after-the-copy.md): cases where
 * the time of the device that brings it over, or the time it was written, lost a change.
 */
import { describe, expect, it } from 'vitest';
import {
  createComment,
  createItem,
  createList,
  editComment,
  generateKey,
  maxT,
  MemoryStorage,
  moveTree,
  normalize,
  purgeItems,
  restoreDraft,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import type { Transport } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const userId = FAKE_USER_ID;

/** `n` devices of one user with a clock the test moves on, and two lists */
async function setup(n: number, historyHoldMs = 0) {
  const server = new FakeServer();
  server.epoch = 'e1';
  const masterKey = await generateKey();
  const time = { now: Date.parse('2026-12-01T12:00:00Z') };
  const wait = (seconds = 60) => void (time.now += seconds * 1000);
  /** How far each device's clock is ahead (ms) */
  const ahead = Array.from({ length: n }, () => 0);
  const devices = await Promise.all(
    ahead.map((_, i) =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey,
        historyHoldMs,
        clock: () => time.now + ahead[i]!,
      }),
    ),
  );
  const from = await createList(devices[0]!, { name: 'From', order: 'a0' });
  const to = await createList(devices[0]!, { name: 'To', order: 'a1' });
  wait();
  return { server, devices, from, to, wait, ahead };
}

const setTransport = (e: SyncEngine, transport: Transport) =>
  void ((e as unknown as { transport: Transport }).transport = transport);

const fieldsOf = async (e: SyncEngine, id: string) => {
  const p = (await e.storage.get(id))?.payload;
  return p?.type === 'item' ? p.fields : null;
};

const commentsOn = async (e: SyncEngine, id: string) =>
  (await e.storage.all()).flatMap((r) =>
    r.payload?.type === 'comment' && r.payload.fields.item === id
      ? [{ id: r.id, body: r.payload.fields.body, deleted: !!r.payload.fields.deletedAt }]
      : [],
  );

/** Syncs every device until a round changes nothing */
async function settle(server: FakeServer, devices: SyncEngine[]) {
  for (let round = 0; round < 6; round++) {
    const { seq } = server;
    for (const e of devices) await e.sync();
    const dirty = await Promise.all(devices.map((e) => e.storage.dirty()));
    if (server.seq === seq && !dirty.flat().length) return;
  }
  throw new Error('devices still syncing changes after 6 rounds');
}

/** As an app from before iTyjV347 left a copy: every value with the time of its move */
async function stampAll(e: SyncEngine, id: string) {
  const r = (await e.storage.get(id))!;
  const t = e.editClock()('');
  await e.write({ spaceId: r.spaceId, id, keyId: r.keyId }, (cur) =>
    normalize({ ...cur!, t, ts: {} }),
  );
}

/** Syncs a device whose pushes don't arrive, or arrive without it hearing so */
async function syncCutOff(server: FakeServer, e: SyncEngine, arrives: boolean) {
  const real = server.transport();
  setTransport(e, {
    ...real,
    push: async (req) => {
      if (arrives) await real.push(req);
      throw new Error('offline');
    },
  });
  await e.sync().catch(() => undefined);
  setTransport(e, real);
}

describe('when a change brought over to a moved task counts as made', () => {
  it("a second device's change is kept beside the first one's, in a restored draft", async () => {
    const { server, devices, from, wait } = await setup(4);
    const [a, b, c, d] = devices as [SyncEngine, SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await settle(server, devices);
    // A field the task doesn't have yet, then another one
    await updateItem(b, x, { priority: 1 });
    wait();
    await updateItem(c, x, { title: 'from C' });
    wait();
    await updateItem(a, x, { body: 'draft' });
    wait();
    await purgeItems(d, [x]);
    await d.sync();
    await a.sync();
    const copy = (await restoreDraft(a, x, from))!;
    for (const e of [a, b, c]) {
      wait();
      await e.sync();
    }
    await settle(server, devices);
    for (const e of devices)
      expect(await fieldsOf(e, copy)).toMatchObject({
        priority: 1,
        title: 'from C',
        body: 'draft',
      });
  });

  /** A brings its new title over to the copy B made, but can't push it. */
  async function notPushed() {
    const s = await setup(3);
    const [a, b, c] = s.devices as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, s.from, { title: 'x', order: 'a0' });
    const note = await createComment(a, x, { body: 'note', author: userId });
    await settle(s.server, s.devices);
    s.wait();
    await updateItem(a, x, { title: 'from A' });
    await editComment(a, note, 'note, edited');
    s.wait();
    const copy = await moveTree(b, x, s.to);
    await b.sync();
    await c.sync();
    s.wait();
    await syncCutOff(s.server, a, false);
    s.wait();
    expect(await fieldsOf(a, copy)).toMatchObject({ title: 'from A' });
    expect(await commentsOn(a, copy)).toMatchObject([{ body: 'note, edited' }]);
    return { ...s, a, b, c, copy };
  }

  it('what was brought over and not pushed goes along when an old app moves the copy on', async () => {
    const { server, devices, b, copy, from } = await notPushed();
    const next = await moveTree(b, copy, from);
    await stampAll(b, next);
    for (const c of await commentsOn(b, next)) await stampAll(b, c.id);
    await settle(server, devices);
    for (const e of devices) {
      expect(await fieldsOf(e, next)).toMatchObject({ title: 'from A' });
      expect(await commentsOn(e, next)).toMatchObject([{ body: 'note, edited' }]);
    }
  });

  it("what was brought over and not pushed goes into another device's draft of the copy", async () => {
    const { server, devices, b, c, copy, from, wait } = await notPushed();
    await updateItem(b, copy, { body: 'draft' });
    await purgeItems(c, [copy]);
    await c.sync();
    await b.sync();
    wait();
    const back = (await restoreDraft(b, copy, from))!;
    await settle(server, devices);
    for (const e of devices)
      expect(await fieldsOf(e, back)).toMatchObject({ title: 'from A', body: 'draft' });
  });

  /** B types in the copy and takes it back; A's description from before is brought over then. */
  async function overNewerOldText(body: string, mine: string) {
    const s = await setup(2);
    const [a, b] = s.devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, s.from, { title: 'x', body, order: 'a0' });
    await settle(s.server, s.devices);
    s.wait();
    await updateItem(a, x, { body: mine });
    s.wait();
    const copy = await moveTree(b, x, s.to);
    s.wait();
    await updateItem(b, copy, { body: 'typed' });
    await updateItem(b, copy, { body });
    await b.sync();
    s.wait();
    return { ...s, a, b, copy };
  }

  it('a description brought over stays when the server is restored to before it', async () => {
    const { server, devices, copy } = await overNewerOldText('mmm', 'aaa');
    const { seq } = server;
    const [records, spaces] = [new Map(server.records), new Set(server.spaces)];
    await settle(server, devices);
    for (const e of devices) expect((await fieldsOf(e, copy))?.body).toBe('aaa');
    Object.assign(server, { records, spaces, seq, epoch: 'e2' });
    await settle(server, devices);
    for (const e of devices) expect((await fieldsOf(e, copy))?.body).toBe('aaa');
  });

  it('a description brought over stays when a backup from before it is restored', async () => {
    const { server, devices, b, copy } = await overNewerOldText('mmm', 'zzz');
    const { records } = await b.backupRecords();
    await settle(server, devices);
    expect((await fieldsOf(b, copy))?.body).toBe('zzz');
    await b.restoreBackup(records, { userId, spaces: await b.spaces() });
    expect((await fieldsOf(b, copy))?.body).toBe('zzz');
  });

  it('a line added after two devices brought a text over to a copy with its own line', async () => {
    const { server, devices, from, to, wait, ahead } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', body: 'base', order: 'a0' });
    await settle(server, devices);
    const copy = await moveTree(b, x, to);
    wait();
    await updateItem(b, copy, { body: 'top\nbase' });
    await updateItem(a, x, { body: 'base\none' });
    wait();
    let atPush = () => {};
    const aAtPush = new Promise<void>((done) => (atPush = done));
    let release = () => {};
    const bDone = new Promise<void>((done) => (release = done));
    let first = true;
    let syncing: Promise<unknown> | undefined;
    setTransport(
      b,
      server.transport({
        beforePush: async () => {
          // A's line reaches the server just before B's move, but A doesn't hear so.
          if (first) {
            first = false;
            await syncCutOff(server, a, true);
          }
          if (syncing || !(await fieldsOf(b, copy))?.body?.includes('one')) return;
          // Both bring it over: A with a clock an hour ahead, pushing after B.
          ahead[0] = 3_600_000;
          setTransport(a, server.transport({ beforePush: () => (atPush(), bDone) }));
          syncing = a.sync();
          await aAtPush;
        },
      }),
    );
    await b.sync();
    release();
    await syncing;
    expect(syncing).toBeDefined();
    for (const e of devices) expect((await fieldsOf(e, copy))?.body).toBe('top\nbase\none');
    wait(1);
    await updateItem(b, copy, { body: 'top\nbase\none\ntwo' });
    await updateItem(a, copy, { priority: 1 });
    await settle(server, devices);
    for (const e of devices) expect((await fieldsOf(e, copy))?.body).toBe('top\nbase\none\ntwo');
  });

  it("another device's edit of a comment stays when its task is moved on during the sync that brings the comment over", async () => {
    const { server, devices, from, to, wait } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await settle(server, devices);
    const note = await createComment(a, x, { body: 'note', author: userId });
    await a.sync();
    wait();
    // B moves the task before it has the comment, so its next sync brings that over.
    const copy = await moveTree(b, x, to);
    wait();
    // Between reading the records for that and writing the comment, the task is moved on.
    const { storage } = b;
    const all = storage.all.bind(storage);
    let next: string | undefined;
    storage.all = async () => {
      const read = await all();
      const here = (id: string) => read.some((r) => r.id === id);
      if (!next && here(note) && here(copy)) {
        next = 'moving';
        next = await moveTree(b, copy, from);
      }
      return read;
    };
    // And A's edit gets to the server before B's purge of the comment.
    let edited = false;
    setTransport(
      b,
      server.transport({
        beforePush: async () => {
          if (edited) return;
          edited = true;
          await editComment(a, note, 'note, edited');
          await a.sync();
        },
      }),
    );
    await b.sync();
    storage.all = all;
    expect(edited).toBe(true);
    await settle(server, devices);
    for (const e of devices)
      expect(await commentsOn(e, next!)).toMatchObject([{ body: 'note, edited' }]);
  });

  it('an edit made after bringing over a change of a device whose clock is ahead stays when the task is restored elsewhere', async () => {
    // With history held back as in the apps: pushing it at once would move the clock on.
    const { devices, from, to, wait, ahead } = await setup(4, 15 * 60_000);
    const [a, b, c, d] = devices as [SyncEngine, SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    for (let round = 0; round < 2; round++) for (const e of devices) await e.sync();
    ahead[2] = 10 * 60_000;
    await updateItem(c, x, { title: 'from C' });
    await c.sync();
    wait();
    const copy = await moveTree(a, x, to);
    await a.sync();
    expect((await fieldsOf(a, copy))?.title).toBe('from C');
    await b.sync();
    wait();
    await updateItem(a, copy, { priority: 1 });
    await updateItem(b, copy, { body: 'draft' });
    wait();
    await d.sync();
    await purgeItems(d, [copy]);
    await d.sync();
    await b.sync();
    const back = (await restoreDraft(b, copy, to))!;
    for (let round = 0; round < 4; round++) for (const e of devices) await e.sync();
    for (const e of devices)
      expect(await fieldsOf(e, back)).toMatchObject({
        priority: 1,
        body: 'draft',
        title: 'from C',
      });
  });

  /** A changes a task and its comment, syncs, and changes them again; B, which hasn't heard of
   * either, moves the task and brings the first change over before A syncs the second. */
  async function twoEdits(pushed: boolean) {
    const s = await setup(3);
    const [a, b] = s.devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, s.from, { title: 'x', order: 'a0' });
    const note = await createComment(a, x, { body: 'note', author: userId });
    await settle(s.server, s.devices);
    s.wait();
    const change = async (text: string, completedAt: string | null) => {
      await updateItem(a, x, { title: text, completedAt });
      await editComment(a, note, text);
      s.wait();
    };
    await change('first', '2026-12-01T12:00:00.000Z');
    await a.sync();
    if (!pushed) await change('second', null);
    const copy = await moveTree(b, x, s.to);
    s.wait();
    let pushes = 0;
    setTransport(
      b,
      s.server.transport({
        beforePush: async () => {
          // After B brought the first change over, and before its purge of the task
          if (++pushes !== 2 || !pushed) return;
          await change('second', null);
          await a.sync();
        },
      }),
    );
    await b.sync();
    s.wait();
    await settle(s.server, s.devices);
    return { ...s, copy };
  }

  it.each([false, true])(
    'the second of two edits made before the move stays, the first brought over already (second pushed: %s)',
    async (pushed) => {
      const { devices, copy } = await twoEdits(pushed);
      for (const e of devices) {
        expect(await fieldsOf(e, copy)).toMatchObject({ title: 'second' });
        expect((await fieldsOf(e, copy))?.completedAt ?? null).toBeNull();
        expect(await commentsOn(e, copy)).toMatchObject([{ body: 'second' }]);
      }
    },
  );

  it('a value set back on the copy stays, by the device that wrote it first too', async () => {
    const { server, devices, from, to, wait } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', priority: 1, order: 'a0' });
    await settle(server, devices);
    await updateItem(b, x, { title: 'from B', priority: 3 });
    wait();
    const copy = await moveTree(a, x, to);
    wait();
    await updateItem(a, copy, { title: 'oops', priority: 2 });
    wait();
    await updateItem(a, copy, { title: 'x', priority: 1 });
    wait();
    await settle(server, devices);
    for (const e of devices)
      expect(await fieldsOf(e, copy)).toMatchObject({ title: 'x', priority: 1 });
  });

  it("a value brought over and then set back stays, whatever the original's later changes", async () => {
    const { server, devices, from, to, wait } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await settle(server, devices);
    await updateItem(a, x, { title: 'first' });
    await a.sync();
    wait();
    await updateItem(a, x, { title: 'second' });
    wait();
    const copy = await moveTree(b, x, to);
    await b.sync();
    expect((await fieldsOf(b, copy))?.title).toBe('first');
    wait();
    await updateItem(b, copy, { title: 'oops' });
    wait();
    await updateItem(b, copy, { title: 'first' });
    wait();
    await settle(server, devices);
    for (const e of devices) expect((await fieldsOf(e, copy))?.title).toBe('first');
  });

  /** C changes a task offline, B moves it, A changes the copy offline, D another field of it: what
   * C's older change becomes is stamped after D's, so after A's too (P2AEICml). */
  async function lateOlderChange(
    start: { title: string; completedAt?: string },
    older: { title?: string; completedAt?: string | null },
    newer: (a: SyncEngine, copy: string) => Promise<unknown>,
    between: boolean,
  ) {
    const { server, devices, from, to, wait } = await setup(4);
    const [a, b, c, d] = devices as [SyncEngine, SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: start.title, order: 'a0' });
    if (start.completedAt) await updateItem(a, x, { completedAt: start.completedAt });
    await settle(server, devices);
    wait();
    await updateItem(c, x, older);
    wait();
    const copy = await moveTree(b, x, to);
    for (const e of [b, a, d]) await e.sync();
    wait();
    await newer(a, copy);
    wait();
    if (between) {
      await updateItem(d, copy, { priority: 1 });
      await d.sync();
      wait();
    }
    await c.sync();
    wait();
    await settle(server, devices);
    return Promise.all(devices.map((e) => fieldsOf(e, copy)));
  }

  it.each([false, true])(
    'a newer title of the copy stays when an older one comes over late (another field changed between: %s)',
    async (between) => {
      const copies = await lateOlderChange(
        { title: 'x' },
        { title: 'older' },
        (a, copy) => updateItem(a, copy, { title: 'newer' }),
        between,
      );
      for (const copy of copies) expect(copy?.title).toBe('newer');
    },
  );

  it.each([false, true])(
    'a task keeps what it was imported from when two devices change it while a third moves it (the first syncs before the move: %s)',
    async (before) => {
      const { server, devices, from, to, wait } = await setup(3);
      const [a, b, c] = devices as [SyncEngine, SyncEngine, SyncEngine];
      const importedFrom = 'keep:1600000000001000';
      const x = await createItem(a, from, { title: 'x', importedFrom, order: 'a0' });
      await settle(server, devices);
      await updateItem(a, x, { title: 'from A' });
      wait();
      await updateItem(c, x, { title: 'from C', body: 'note' });
      wait();
      if (before) await a.sync();
      const copy = await moveTree(b, x, to);
      await b.sync();
      wait();
      await settle(server, devices);
      for (const e of devices) {
        expect(await fieldsOf(e, x)).toBeNull();
        expect(await fieldsOf(e, copy)).toMatchObject({
          title: 'from C',
          body: 'note',
          importedFrom,
        });
      }
    },
  );

  it.each([false, true])(
    'a task ticked again in its new list stays done when an older untick comes over late (another field changed between: %s)',
    async (between) => {
      const again = '2026-12-01T12:03:00.000Z';
      const copies = await lateOlderChange(
        { title: 'x', completedAt: '2026-12-01T12:00:00.000Z' },
        { completedAt: null },
        async (a, copy) => {
          await updateItem(a, copy, { completedAt: null });
          await updateItem(a, copy, { completedAt: again });
        },
        between,
      );
      for (const copy of copies) expect(copy?.completedAt).toBe(again);
    },
  );

  /** A has its own newer title of the copy, unsynced, and the server an older one brought over by
   * C to a version whose time is `aheadMs` ahead. */
  async function olderOnServer(aheadMs = 0) {
    // With history held back as in the apps: pushing it at once would move the clock on.
    const s = await setup(4, aheadMs ? 15 * 60_000 : 0);
    const [a, b, c, d] = s.devices as [SyncEngine, SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, s.from, { title: 'x', order: 'a0' });
    for (let round = 0; round < 2; round++) for (const e of s.devices) await e.sync();
    s.wait();
    await updateItem(c, x, { title: 'older' });
    s.wait();
    const copy = await moveTree(b, x, s.to);
    for (const e of [b, a, d]) await e.sync();
    s.wait();
    await updateItem(a, copy, { title: 'newer' });
    s.wait();
    s.ahead[3] = aheadMs;
    await updateItem(d, copy, { priority: 1 });
    await d.sync();
    await c.sync();
    expect((await fieldsOf(c, copy))?.title).toBe('older');
    s.wait();
    return { ...s, a, c, copy };
  }

  it('the next edit is later than a newer title that won over one with a time ahead of the clock', async () => {
    const { a, copy } = await olderOnServer(10 * 60_000);
    await a.sync();
    const there = (await a.storage.get(copy))!.payload!;
    expect(there).toMatchObject({ fields: { title: 'newer' } });
    await updateItem(a, copy, { evening: true });
    const next = (await a.storage.get(copy))!.payload as { t: string; ts?: Record<string, string> };
    expect((next.ts?.evening ?? next.t) > maxT(there)).toBe(true);
  });

  it("a newer title stays when a backup with an older one brought over is restored, and the backup's when it has the newer", async () => {
    const { a, c, copy, server, devices } = await olderOnServer();
    const mine = (await a.backupRecords()).records;
    const theirs = (await c.backupRecords()).records;
    await a.restoreBackup(theirs, { userId, spaces: await a.spaces() });
    expect((await fieldsOf(a, copy))?.title).toBe('newer');
    await c.restoreBackup(mine, { userId, spaces: await c.spaces() });
    expect((await fieldsOf(c, copy))?.title).toBe('newer');
    await settle(server, devices);
    for (const e of devices)
      expect(await fieldsOf(e, copy)).toMatchObject({ title: 'newer', priority: 1 });
  });

  it('two changes brought over at once by two devices leave the one written later', async () => {
    const { server, devices, from, to, wait } = await setup(4);
    const [a, b, c, d] = devices as [SyncEngine, SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await settle(server, devices);
    wait();
    await updateItem(c, x, { title: 'first' });
    wait();
    await updateItem(d, x, { title: 'second' });
    wait();
    const copy = await moveTree(b, x, to);
    await b.sync();
    // D brings its own over; C, whose answer from the server came later, to a newer copy.
    await d.sync();
    wait();
    await updateItem(b, copy, { priority: 1 });
    wait();
    await settle(server, [c, b, d, a]);
    for (const e of devices) expect((await fieldsOf(e, copy))?.title).toBe('second');
  });

  it('the second of two edits stays when a pull brought something newer in between', async () => {
    const { server, devices, from, to, wait } = await setup(3);
    const [a, b, c] = devices as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await settle(server, devices);
    await updateItem(a, x, { title: 'first' });
    await a.sync();
    wait();
    await updateItem(a, x, { title: 'second' });
    wait();
    await updateItem(c, x, { priority: 1 });
    await c.sync();
    await syncCutOff(server, a, false);
    wait();
    const copy = await moveTree(b, x, to);
    await b.sync();
    wait();
    await settle(server, devices);
    for (const e of devices)
      expect(await fieldsOf(e, copy)).toMatchObject({ title: 'second', priority: 1 });
  });

  it("the second of two edits stays when the answer to the first one's push was lost, and the copy is moved on", async () => {
    const { server, devices, from, to, wait } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0' });
    await settle(server, devices);
    await updateItem(a, x, { title: 'first' });
    await syncCutOff(server, a, true);
    wait();
    await updateItem(a, x, { title: 'second' });
    wait();
    const copy = await moveTree(b, x, to);
    await b.sync();
    wait();
    const next = await moveTree(b, copy, from);
    await b.sync();
    wait();
    await settle(server, devices);
    for (const e of devices) expect((await fieldsOf(e, next))?.title).toBe('second');
  });
  it('the last edit stays when it sets the value the first one brought over had', async () => {
    const { server, devices, from, to, wait } = await setup(3);
    const [a, b, c] = devices as [SyncEngine, SyncEngine, SyncEngine];
    const x = await createItem(a, from, { title: 'x', order: 'a0', priority: 1 });
    await settle(server, devices);
    await updateItem(a, x, { priority: 2 });
    await a.sync();
    wait();
    await updateItem(c, x, { priority: 3 });
    wait();
    await updateItem(a, x, { priority: 1 });
    wait();
    await updateItem(a, x, { priority: 2 });
    wait();
    const copy = await moveTree(b, x, to);
    await b.sync();
    wait();
    await a.sync();
    wait();
    await c.sync();
    wait();
    await settle(server, devices);
    for (const e of devices) expect((await fieldsOf(e, copy))?.priority).toBe(2);
  });
});
