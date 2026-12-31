/**
 * A subtask that was deleted for good after it went to another list with its task, and comes back
 * without that task (T02Sjzcp): it's top-level in the list it came back in, on every device.
 */
import { describe, expect, it } from 'vitest';
import {
  createComment,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  movedRecordId,
  moveTree,
  newId,
  purgeItems,
  purgeList,
  SyncEngine,
  type Transport,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const manifest = { userId: FAKE_USER_ID, spaces: [] };
const other = '22222222-2222-4222-8222-222222222222';

/** A device; a sync settles within 40 requests */
async function device(
  server: FakeServer,
  userId: string,
  masterKey: Uint8Array,
  storage = new MemoryStorage(),
) {
  const inner = server.transport();
  let requests = 0;
  let cutAfter = Infinity;
  const counted = <A extends unknown[], R>(call: (...args: A) => R) => {
    return (...args: A) => {
      if (++requests > cutAfter) throw new TypeError('offline');
      if (requests > 40) throw new Error('more than 40 requests');
      return call(...args);
    };
  };
  const transport: Transport = {
    ...inner,
    pull: counted(inner.pull),
    push: counted(inner.push),
  };
  const e = await SyncEngine.create({
    storage,
    transport,
    userId,
    masterKey,
    historyHoldMs: 0,
  });
  return {
    e,
    sync: async () => {
      requests = 0;
      await e.sync();
    },
    /** A sync that's cut off after this many requests; whether it was */
    cutSync: async (after: number) => {
      requests = 0;
      cutAfter = after;
      await e.sync().catch(() => {});
      cutAfter = Infinity;
      return requests > after;
    },
  };
}
type Device = Awaited<ReturnType<typeof device>>;

/** Syncs them in turn until none has anything new */
async function settle(server: FakeServer, devices: Device[]) {
  for (let round = 0; round < 8; round++) {
    const { seq } = server;
    for (const d of devices) await d.sync();
    if (server.seq === seq) return;
  }
  throw new Error('more than 8 rounds');
}

const items = async (e: SyncEngine) =>
  (await e.storage.all()).flatMap((r) =>
    r.payload?.type === 'item' ? [{ id: r.id, spaceId: r.spaceId, fields: r.payload.fields }] : [],
  );

/** The tasks of each list, a subtask as "task > subtask" and one whose task isn't here as "? > it" */
async function tree(e: SyncEngine) {
  const all = await items(e);
  const path = (i: (typeof all)[number]): string => {
    if (!i.fields.parent) return i.fields.title;
    const up = all.find((x) => x.id === i.fields.parent && x.spaceId === i.spaceId);
    return `${up ? path(up) : '?'} > ${i.fields.title}`;
  };
  return Object.fromEntries(
    (await e.storage.all()).flatMap((r) =>
      r.payload?.type === 'list'
        ? [
            [
              r.payload.fields.name,
              all
                .filter((i) => i.spaceId === r.id)
                .map(path)
                .sort(),
            ],
          ]
        : [],
    ),
  );
}

describe.each([
  ['this account’s', true],
  ['another account’s', false],
])('%s backup, its moved task’s subtasks deleted for good', (_, own) => {
  /**
   * The backup: a list "Trip" with one > sub > deep. It's here, "one" was moved to "Work" with
   * them, they were deleted for good there, and then "Trip" was.
   */
  async function moved(count: number) {
    const masterKey = await generateKey();
    const first = new FakeServer();
    const from = await device(first, FAKE_USER_ID, masterKey);
    const trip = await createList(from.e, { name: 'Trip', order: 'a0' });
    const one = await createItem(from.e, trip, { title: 'one', order: 'a0' });
    const sub = await createItem(from.e, trip, { title: 'sub', order: 'a0', parent: one });
    await createItem(from.e, trip, { title: 'deep', order: 'a0', parent: sub });
    await from.sync();
    const { records } = await from.e.backupRecords();

    const server = own ? first : new FakeServer(undefined, other);
    const key = own ? masterKey : await generateKey();
    const devices = await Promise.all(
      Array.from({ length: count }, () => device(server, own ? FAKE_USER_ID : other, key)),
    );
    const e = devices[0]!.e;
    const sync = () => settle(server, devices);
    const restore = async () => (await e.restoreBackup(records, manifest, { masterKey })).spaces;
    /** Deletes these tasks for good, wherever they are */
    const purge = async (...titles: string[]) => {
      const gone = (await items(e)).filter((i) => titles.includes(i.fields.title));
      expect(gone).toHaveLength(titles.length);
      await purgeItems(
        e,
        gone.map((i) => i.id),
      );
      await sync();
    };
    const purgeTrip = async () => {
      const list = (await e.storage.all()).find(
        (r) => r.payload?.type === 'list' && r.payload.fields.name === 'Trip',
      )!;
      await purgeList(e, list.id);
      await sync();
    };
    const shows = async (lists: Record<string, string[]>) => {
      for (const d of devices) expect(await tree(d.e)).toEqual(lists);
    };
    if (!own) await restore();
    await sync();
    const work = await createList(e, { name: 'Work', order: 'a1' });
    await moveTree(e, (await items(e)).find((i) => i.fields.title === 'one')!.id, work);
    await sync();
    await shows({ Trip: [], Work: ['one', 'one > sub', 'one > sub > deep'] });
    return { e, sync, restore, purge, purgeTrip, shows };
  }

  describe.each([1, 2])('devices: %i', (count) => {
    it('brings them back top-level, each time', async () => {
      const { sync, restore, purge, purgeTrip, shows } = await moved(count);
      await purge('sub', 'deep');
      await purgeTrip();
      for (let i = 0; i < 2; i++) {
        await restore();
        await sync();
        await shows({ Trip: ['sub', 'sub > deep'], Work: ['one'] });
        // Into the same list, which is still there.
        await restore();
        await sync();
        await shows({ Trip: ['sub', 'sub > deep'], Work: ['one'] });
        await purge('sub', 'deep');
        await purgeTrip();
      }
    });

    it('brings back only the one that’s gone', async () => {
      const { sync, restore, purge, purgeTrip, shows } = await moved(count);
      await purge('deep');
      await purgeTrip();
      await restore();
      await sync();
      await shows({ Trip: ['deep'], Work: ['one', 'one > sub'] });
    });
  });

  it('leaves one where it was put since when the backup is restored once more', async () => {
    const { e, sync, restore, purge, purgeTrip, shows } = await moved(1);
    await purge('sub', 'deep');
    await purgeTrip();
    await restore();
    await sync();
    const deep = (await items(e)).find((i) => i.fields.title === 'deep')!;
    await updateItem(e, deep.id, { parent: null });
    await restore();
    await sync();
    await shows({ Trip: ['deep', 'sub'], Work: ['one'] });
  });
});

/** Its list is still there, and nothing was sent since. */
it('a subtask deleted for good offline comes back top-level in the list its task left', async () => {
  const masterKey = await generateKey();
  const server = new FakeServer();
  const devices = [
    await device(server, FAKE_USER_ID, masterKey),
    await device(server, FAKE_USER_ID, masterKey),
  ];
  const { e } = devices[0]!;
  const trip = await createList(e, { name: 'Trip', order: 'a0' });
  const work = await createList(e, { name: 'Work', order: 'a1' });
  const one = await createItem(e, trip, { title: 'one', order: 'a0' });
  await createItem(e, trip, { title: 'sub', order: 'a0', parent: one });
  await settle(server, devices);
  const { records } = await e.backupRecords();
  await moveTree(e, one, work);
  const sub = (await items(e)).find((i) => i.fields.title === 'sub')!;
  await purgeItems(e, [sub.id]);
  await e.restoreBackup(records, manifest, { masterKey });
  expect(await tree(e)).toEqual({ Trip: ['sub'], Work: ['one'] });
  await settle(server, devices);
  for (const d of devices) expect(await tree(d.e)).toEqual({ Trip: ['sub'], Work: ['one'] });
});

/** A move that was taken back isn't one whose copy was deleted: the next sync makes it again. */
it('a subtask follows its task after a first try that failed', async () => {
  const masterKey = await generateKey();
  const server = new FakeServer();
  const devices = [
    await device(server, FAKE_USER_ID, masterKey),
    await device(server, FAKE_USER_ID, masterKey),
  ];
  const { e } = devices[0]!;
  const trip = await createList(e, { name: 'Trip', order: 'a0' });
  const work = await createList(e, { name: 'Work', order: 'a1' });
  const one = await createItem(e, trip, { title: 'one', order: 'a0' });
  await settle(server, devices);
  const to = await moveTree(e, one, work);
  await settle(server, devices);
  const id = await newId();
  // As a failed move leaves it: the copy it made is to be deleted, which the server never had.
  const copy = await movedRecordId(id, to);
  await createItem(e, work, { title: 'sub', order: 'a0', parent: to });
  const made = (await items(e)).find((i) => i.fields.title === 'sub')!;
  const model = (await e.storage.get(made.id))!.payload!;
  await purgeItems(e, [made.id]);
  await e.write({ spaceId: work, id: copy, keyId: `${work}:1` }, () => model);
  await purgeItems(e, [copy]);
  await settle(server, devices);
  // The other one adds it, and is gone before it can take it along itself.
  const late = devices[1]!;
  await late.e.write(
    { spaceId: trip, id, keyId: `${trip}:1` },
    () => ({ ...model, fields: { ...model.fields, parent: one } }) as typeof model,
  );
  let pushed = 0;
  for (const { seq } = server; server.seq === seq; pushed++) await late.cutSync(pushed);
  expect((await late.e.storage.get(id))!.spaceId).toBe(trip);
  await settle(server, [devices[0]!]);
  expect(await tree(e)).toEqual({ Trip: [], Work: ['one', 'one > sub'] });
  await settle(server, devices);
  for (const d of devices)
    expect(await tree(d.e)).toEqual({ Trip: [], Work: ['one', 'one > sub'] });
});

/** It's back under the task that isn't there. */
describe('a record of a moved task, whose copy with that task was deleted for good', () => {
  async function left(type: 'item' | 'comment') {
    const masterKey = await generateKey();
    const server = new FakeServer();
    const devices = [
      await device(server, FAKE_USER_ID, masterKey),
      await device(server, FAKE_USER_ID, masterKey),
    ];
    const { e } = devices[0]!;
    const trip = await createList(e, { name: 'Trip', order: 'a0' });
    const work = await createList(e, { name: 'Work', order: 'a1' });
    const one = await createItem(e, trip, { title: 'one', order: 'a0' });
    const make = (list: string, on: string) =>
      type === 'item'
        ? createItem(e, list, { title: 'sub', order: 'a0', parent: on })
        : createComment(e, on, { body: 'said', author: FAKE_USER_ID });
    const model = (await e.storage.get(await make(trip, one)))!;
    await settle(server, devices);
    const to = await moveTree(e, one, work);
    await settle(server, devices);
    // The copy it would have there.
    const id = await newId();
    const copy = await movedRecordId(id, to);
    await e.write(
      { spaceId: work, id: copy, keyId: `${work}:1` },
      () =>
        ({
          ...model.payload!,
          fields: { ...model.payload!.fields, [type === 'item' ? 'parent' : 'item']: to },
        }) as typeof model.payload & object,
    );
    await settle(server, devices);
    await purgeItems(e, [copy]);
    await settle(server, devices);
    return { server, devices, trip, id, model, masterKey };
  }

  it.each(['item', 'comment'] as const)('%s: stays in its list on every device', async (type) => {
    const { server, devices, trip, id, model } = await left(type);
    await devices[1]!.e.write({ spaceId: trip, id, keyId: `${trip}:1` }, () => model.payload!);
    await settle(server, devices);
    for (const { e } of devices) {
      const r = (await e.storage.get(id))!;
      expect(r.spaceId).toBe(trip);
      const f = r.payload!.fields as Record<string, unknown>;
      expect(type === 'item' ? f.parent : f.body).toBe(type === 'item' ? null : 'said');
      expect((await e.storage.dirty()).length).toBe(0);
    }
  });

  // The app is closed after any request of its sync, knowing by then that the copy is gone for
  // good or not yet, and opened again.
  it.each([
    ['item', true],
    ['item', false],
    ['comment', true],
    ['comment', false],
  ] as const)(
    '%s: the same when the app was closed meanwhile, knows it: %s',
    async (type, knows) => {
      let cut = true;
      let after = 0;
      for (; cut; after++) {
        const { server, devices, trip, id, model, masterKey } = await left(type);
        const [a, b] = devices as [Device, Device];
        const log = (await b.e.storage.getMeta('purgeLog'))!;
        expect(JSON.parse(log).length).toBeGreaterThan(0);
        await a.e.write({ spaceId: trip, id, keyId: `${trip}:1` }, () => model.payload!);
        await a.sync();
        await b.e.storage.setMeta('purgeLog', '[]');
        cut = await b.cutSync(after);
        if (knows) await b.e.storage.setMeta('purgeLog', log);
        const opened = await device(server, FAKE_USER_ID, masterKey, b.e.storage as MemoryStorage);
        await settle(server, [opened, a]);
        for (const { e } of [opened, a]) {
          const r = (await e.storage.get(id))!;
          expect(r.spaceId).toBe(trip);
          const f = r.payload!.fields as Record<string, unknown>;
          expect(type === 'item' ? f.parent : f.body).toBe(type === 'item' ? null : 'said');
          expect(await e.storage.dirty()).toHaveLength(0);
        }
      }
      // All of its requests were tried.
      expect(after).toBeGreaterThan(3);
    },
  );

  /** The other device adds it, and is closed before it can do anything about its task. */
  async function added(type: 'item' | 'comment') {
    const all = await left(type);
    const { server, devices, trip, id, model } = all;
    const late = devices[1]!;
    await late.e.write({ spaceId: trip, id, keyId: `${trip}:1` }, () => model.payload!);
    let requests = 0;
    for (const { seq } = server; server.seq === seq; requests++) await late.cutSync(requests);
    expect((await late.e.storage.get(id))!.payload!.fields).toEqual(model.payload!.fields);
    return all;
  }

  it.each(['item', 'comment'] as const)(
    '%s: the same on a device that just signed in',
    async (type) => {
      const { server, devices, masterKey, trip, id } = await added(type);
      const fresh = await device(server, FAKE_USER_ID, masterKey);
      await settle(server, [fresh]);
      await settle(server, [fresh, ...devices]);
      for (const { e } of [fresh, ...devices]) {
        const r = (await e.storage.get(id))!;
        expect(r.spaceId).toBe(trip);
        const f = r.payload!.fields as Record<string, unknown>;
        expect(type === 'item' ? f.parent : f.body).toBe(type === 'item' ? null : 'said');
        expect(await e.storage.dirty()).toHaveLength(0);
      }
    },
  );

  it.each(['item', 'comment'] as const)('%s: a viewer of its list writes nothing', async (type) => {
    const { server, devices, masterKey, trip, id, model } = await added(type);
    server.roles.set(trip, 'viewer');
    const { seq } = server;
    // One that knows the copy is gone, and one that doesn't.
    const viewers = [devices[0]!, await device(server, FAKE_USER_ID, masterKey)];
    for (let i = 0; i < 2; i++) for (const d of viewers) await d.sync();
    expect(server.seq).toBe(seq);
    for (const { e } of viewers) {
      expect((await e.storage.get(id))!.payload!.fields).toEqual(model.payload!.fields);
      expect(await e.storage.dirty()).toHaveLength(0);
    }
  });

  it('two devices that changed it offline: both changes stay', async () => {
    let cut = true;
    let tried = 0;
    for (let after = 0; cut; after++) {
      const { server, devices, masterKey, trip, id } = await added('item');
      const [a, late] = devices as [Device, Device];
      const b = await device(server, FAKE_USER_ID, masterKey);
      cut = await b.cutSync(after);
      // Not here yet, or (without the entry for its copy) on its way after its task.
      if ((await b.e.storage.get(id))?.spaceId !== trip) continue;
      tried++;
      const completedAt = '2026-01-02T03:04:05.000Z';
      await updateItem(b.e, id, { title: 'renamed' });
      await updateItem(late.e, id, { completedAt });
      await a.sync();
      const all = [b, late, a];
      await settle(server, all);
      for (const { e } of all) {
        const r = (await e.storage.get(id))!;
        expect(r.spaceId).toBe(trip);
        expect(r.payload!.fields).toMatchObject({ title: 'renamed', completedAt, parent: null });
        // (The other "sub" went along with its task.)
        const titles = (await items(e)).map((i) => i.fields.title);
        expect(titles.sort()).toEqual(['one', 'renamed', 'sub']);
        expect(await e.storage.dirty()).toHaveLength(0);
      }
    }
    expect(tried).toBeGreaterThan(0);
  });
});
