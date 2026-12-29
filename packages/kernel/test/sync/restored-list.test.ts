/**
 * A list taken out of the trash on a device that's offline while the server empties the trash
 * (KtONo5vH, `sync/engine/restored.rs`): it comes back from that device's copy, as a new list.
 */
import { describe, expect, it } from 'vitest';
import {
  addAttachment,
  createComment,
  createFilter,
  createHabit,
  createItem,
  createList,
  createSection,
  generateKey,
  MemoryStorage,
  readAttachment,
  restoreFiles,
  habitOf,
  listLayoutRecordId,
  markRead,
  markReminderSeen,
  moveItem,
  setCheckin,
  setFollow,
  setListLayout,
  setListOwner,
  setNotifyLevel,
  setPlacement,
  SyncEngine,
  updateFilter,
  updateHabit,
  updateItem,
  updateList,
  updateSettings,
} from '@ensydo/kernel';
import type { FileTransport, ListPayload, LocalRecord, Transport } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const userId = FAKE_USER_ID;
const TRASHED = '2026-11-01T10:00:00.000Z';

/** `n` devices of one user, all with a list of three tasks (one with a comment) in the trash */
async function setup(n: number, page?: number) {
  const server = new FakeServer(page);
  const masterKey = await generateKey();
  const newDevice = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId,
      masterKey,
      historyHoldMs: 0,
    });
  const devices = await Promise.all(Array.from({ length: n }, newDevice));
  const [a] = devices as [SyncEngine];
  const area = await createList(a, { name: 'Area', order: 'a0', kind: 'area' });
  const list = await createList(a, { name: 'Trip', order: 'a1' });
  const tasks: string[] = [];
  for (const title of ['one', 'two', 'three'])
    tasks.push(await createItem(a, list, { title, order: `a${tasks.length}` }));
  await createComment(a, tasks[0]!, { body: 'a comment', author: userId });
  await updateList(a, list, { deletedAt: TRASHED });
  await settle(server, devices);
  return { server, devices, area, list, tasks, newDevice };
}

/** What the server does to a list 30 days in the trash */
function serverPurges(server: FakeServer, list: string) {
  server.spaces.delete(list);
  server.deleted.add(list);
  for (const [k, r] of server.records) if (r.space_id === list) server.records.delete(k);
}

const setTransport = (e: SyncEngine, transport: Transport) =>
  void ((e as unknown as { transport: Transport }).transport = transport);

async function settle(server: FakeServer, devices: SyncEngine[]) {
  for (let round = 0; round < 8; round++) {
    const { seq } = server;
    for (const e of devices) await e.sync();
    const dirty = (await Promise.all(devices.map((e) => e.storage.dirty()))).flat();
    if (server.seq === seq && !dirty.length) return;
  }
  throw new Error('devices still syncing changes after 8 rounds');
}

/** A sync that gets everything but can't push */
async function syncOffline(e: SyncEngine, server: FakeServer) {
  const real = server.transport();
  setTransport(e, { ...real, push: () => Promise.reject(new Error('offline')) });
  await expect(e.sync()).rejects.toThrow('offline');
  setTransport(e, real);
}

/** The lists named "Trip" here, with what's in each */
async function trips(e: SyncEngine) {
  const all = await e.storage.all();
  return all
    .filter((r) => r.payload?.type === 'list' && r.payload.fields.name === 'Trip')
    .map((l) => ({
      id: l.id,
      deleted: l.payload?.type === 'list' && !!l.payload.fields.deletedAt,
      titles: all
        .flatMap((r) => (r.spaceId === l.id && r.payload?.type === 'item' ? [r] : []))
        .map((r) => (r.payload?.type === 'item' ? r.payload.fields.title : ''))
        .sort(),
      comments: all.filter((r) => r.spaceId === l.id && r.payload?.type === 'comment').length,
    }));
}

/** The task here with this title */
async function titled(e: SyncEngine, title: string) {
  const found = (await e.storage.all()).filter(
    (r) => r.payload?.type === 'item' && r.payload.fields.title === title,
  );
  expect(found).toHaveLength(1);
  return found[0]!;
}

const WHOLE = { deleted: false, titles: ['one', 'three', 'two'], comments: 1 };

describe('a list restored offline that the server deleted meanwhile', () => {
  it('comes back with everything in it, on every device', async () => {
    const { server, devices, list, newDevice } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(b, list, { deletedAt: null });
    const idKey = async (id: string) =>
      ((await b.storage.get(id))!.payload as ListPayload).fields.idKey;
    const old = await idKey(list);
    serverPurges(server, list);
    await settle(server, [a, b]);
    const here = await trips(b);
    expect(here).toMatchObject([WHOLE]);
    expect(here[0]!.id).not.toBe(list);
    // Whoever was in the old list knows that one's.
    expect(old).toBeTruthy();
    const now = await idKey(here[0]!.id);
    expect(now).toBeTruthy();
    expect(now).not.toBe(old);
    expect(await trips(a)).toEqual(here);
    expect(await b.rescued()).toEqual([]);
    // A device new to the account reads it too: its key is synced.
    const c = await newDevice();
    await c.sync();
    expect(await trips(c)).toEqual(here);
  });

  it('comes back when the deletion is only heard of from the push', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    await updateList(a, list, { deletedAt: null });
    let done = false;
    setTransport(
      a,
      server.transport({
        beforePush: async () => {
          if (!done) serverPurges(server, list);
          done = true;
        },
      }),
    );
    await settle(server, [a]);
    expect(await trips(a)).toMatchObject([WHOLE]);
    expect(await a.rescued()).toEqual([]);
  });

  it('comes back once when two devices restored it, with what each changed', async () => {
    const { server, devices, list, tasks } = await setup(3);
    const [a, b, c] = devices as [SyncEngine, SyncEngine, SyncEngine];
    await updateList(b, list, { deletedAt: null });
    await updateList(c, list, { deletedAt: null });
    await updateItem(b, tasks[0]!, { title: 'one b' });
    await updateItem(c, tasks[1]!, { title: 'two c' });
    serverPurges(server, list);
    await settle(server, [a, b, c]);
    const here = await trips(b);
    expect(here).toMatchObject([{ ...WHOLE, titles: ['one b', 'three', 'two c'] }]);
    expect(await trips(a)).toEqual(here);
    expect(await trips(c)).toEqual(here);
  });

  it('comes back once when both devices worked it out before either pushed', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    serverPurges(server, list);
    const real = server.transport();
    setTransport(b, { ...real, push: () => Promise.reject(new Error('offline')) });
    await expect(b.sync()).rejects.toThrow('offline');
    await a.sync();
    setTransport(b, real);
    await settle(server, [a, b]);
    expect(await trips(a)).toMatchObject([WHOLE]);
    expect(await trips(b)).toEqual(await trips(a));
  });

  it('keeps its area, and an area restored so keeps its lists', async () => {
    const { server, devices, area, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await setPlacement(a, list, area);
    await updateList(a, area, { deletedAt: TRASHED });
    await settle(server, [a, b]);
    await updateList(b, list, { deletedAt: null });
    await updateList(b, area, { deletedAt: null });
    serverPurges(server, list);
    serverPurges(server, area);
    await settle(server, [a, b]);
    for (const e of [a, b]) {
      const all = await e.storage.all();
      const id = (name: string) =>
        all.find((r) => r.payload?.type === 'list' && r.payload.fields.name === name)?.id;
      const placed = all.flatMap((r) =>
        r.payload?.type === 'placement' ? [r.payload.fields] : [],
      );
      expect(placed.find((p) => p.list === id('Trip'))?.parent).toBe(id('Area'));
      expect(id('Area')).not.toBe(area);
    }
  });

  it("has its files again, from this device's copies", async () => {
    const { server, devices, list, tasks } = await setup(1);
    const [a] = devices as [SyncEngine];
    const stored = new Map<string, Uint8Array>();
    const files: FileTransport = {
      put: async (space, id, _item, data) => void stored.set(`${space}/${id}`, data),
      get: async (space, id) => stored.get(`${space}/${id}`)!,
      delete: async (space, id) => void stored.delete(`${space}/${id}`),
      copy: async () => undefined,
      missing: async (asked) => asked.filter((f) => !stored.has(`${f.space}/${f.id}`)),
    };
    setTransport(a, { ...server.transport(), files });
    const data = new TextEncoder().encode('my passport');
    const file = await addAttachment(a, tasks[0]!, {
      name: 'scan.pdf',
      type: 'application/pdf',
      data,
      addedAt: TRASHED,
    });
    await a.sync();
    const copy = stored.get(`${list}/${file}`)!;

    await updateList(a, list, { deletedAt: null });
    serverPurges(server, list);
    stored.clear();
    await settle(server, [a]);
    // What the apps do after each sync.
    expect(await restoreFiles(a, async (id) => (id === file ? copy : undefined))).toEqual({
      uploaded: 1,
      failed: 0,
    });
    const [back] = await trips(a);
    const task = await titled(a, 'one');
    const key = task.payload?.type === 'item' && task.payload.fields.attachments?.[file];
    expect(
      await readAttachment(a, back!.id, file, (key as { fields: { key: string } }).fields.key),
    ).toEqual(data);
  });

  it('comes back once when the other device brought it back first, with what this one changed', async () => {
    const { server, devices, list, tasks } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateItem(a, tasks[0]!, { body: 'x\ny\nz' });
    await settle(server, [a, b]);
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    await updateItem(a, tasks[0]!, { body: 'x A\ny\nz' });
    await updateItem(b, tasks[0]!, { body: 'x\ny\nz B' });
    serverPurges(server, list);
    await settle(server, [a, b]);
    for (const e of [a, b]) {
      expect(await trips(e)).toMatchObject([WHOLE]);
      const { payload } = await titled(e, 'one');
      expect(payload?.type === 'item' && payload.fields.body).toBe('x A\ny\nz B');
      expect(await e.rescued()).toEqual([]);
    }
  });

  it('merges both changes of a text when both worked it out before either pushed', async () => {
    const { server, devices, list, tasks } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateItem(a, tasks[0]!, { body: 'x\ny\nz' });
    await settle(server, [a, b]);
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    await updateItem(a, tasks[0]!, { body: 'x A\ny\nz' });
    await updateItem(b, tasks[0]!, { body: 'x\ny\nz B' });
    serverPurges(server, list);
    await syncOffline(b, server);
    await a.sync();
    await settle(server, [a, b]);
    for (const e of [a, b]) {
      expect(await trips(e)).toMatchObject([WHOLE]);
      const { payload } = await titled(e, 'one');
      expect(payload?.type === 'item' && payload.fields.body).toBe('x A\ny\nz B');
    }
  });

  it('comes back when an edit made elsewhere came in after the restore', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(b, list, { deletedAt: null });
    await new Promise((r) => setTimeout(r, 5));
    await updateList(a, list, { color: 'red' });
    await a.sync();
    await syncOffline(b, server);
    serverPurges(server, list);
    await settle(server, [a, b]);
    expect(await trips(b)).toMatchObject([WHOLE]);
    expect(await trips(a)).toEqual(await trips(b));
  });

  it('is the same on both devices when one had deleted a task for good', async () => {
    for (const first of [0, 1]) {
      const { server, devices, list, tasks } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      await updateList(a, list, { deletedAt: null });
      await updateList(b, list, { deletedAt: null });
      await b.purge([tasks[1]!]);
      serverPurges(server, list);
      await settle(server, first ? [b, a] : [a, b]);
      expect(await trips(a)).toHaveLength(1);
      expect(await trips(b)).toEqual(await trips(a));
    }
  });

  it('keeps its subtasks, sections and habits together, and links to its tasks', async () => {
    const { server, devices, list, tasks } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const section = await createSection(a, list, { name: 'S', order: 'a0' });
    await updateItem(a, tasks[1]!, { parent: tasks[0]! });
    await updateItem(a, tasks[2]!, { section });
    const habit = await createHabit(a, { name: 'Run', order: 'a0', startDate: '2026-09-01' }, list);
    await setCheckin(a, habit, '2026-10-01', { count: 1 });
    await settle(server, [a, b]);
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    await setCheckin(b, habit, '2026-10-02', { count: 1 });
    serverPurges(server, list);
    await syncOffline(b, server);
    await settle(server, [a, b]);
    const [trip] = await trips(a);
    for (const e of [a, b]) {
      const here = (await e.storage.all()).filter((r) => r.spaceId === trip!.id);
      const of = (type: string) => here.filter((r) => r.payload?.type === type);
      const fields = (r: LocalRecord) => (r.payload as { fields: Record<string, unknown> }).fields;
      const one = await titled(e, 'one');
      expect(fields(one).formerIds).toEqual([tasks[0]]);
      expect(fields(await titled(e, 'two')).parent).toBe(one.id);
      expect(of('section').map((r) => r.id)).toEqual([fields(await titled(e, 'three')).section]);
      expect(fields(of('comment')[0]!).item).toBe(one.id);
      expect(of('habit')).toHaveLength(1);
      expect(of('habitLog').map((r) => fields(r).habit)).toEqual(
        of('habitLog').map(() => of('habit')[0]!.id),
      );
    }
    const ids = async (e: SyncEngine) =>
      (await e.storage.bySpace(trip!.id)).map((r) => r.id).sort();
    expect(await ids(a)).toEqual(await ids(b));
  });

  it('comes back whole when the first device got only its key out', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    serverPurges(server, list);
    const real = server.transport();
    let pushes = 0;
    setTransport(a, {
      ...real,
      push: (r) => (++pushes > 1 ? Promise.reject(new Error('offline')) : real.push(r)),
    });
    await a.sync().catch(() => undefined);
    setTransport(a, real);
    for (let i = 0; i < 2; i++) await b.sync();
    expect(pushes).toBeGreaterThan(1);
    expect(await trips(b)).toMatchObject([WHOLE]);
    await settle(server, [a, b]);
    expect(await trips(a)).toMatchObject([WHOLE]);
    expect(await trips(b)).toEqual(await trips(a));
  });

  it('comes back whole while the server takes nothing more into it', async () => {
    for (const kind of ['full', 'paused'] as const) {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      await updateList(a, list, { deletedAt: null });
      await updateList(b, list, { deletedAt: null });
      serverPurges(server, list);
      await syncOffline(a, server);
      server[kind].add((await trips(a))[0]!.id);
      for (const e of [a, a, b, b]) await e.sync();
      expect(await trips(b), kind).toMatchObject([WHOLE]);
      server[kind].clear();
      await settle(server, [a, b]);
      expect(await trips(a), kind).toMatchObject([WHOLE]);
      expect(await trips(b), kind).toEqual(await trips(a));
    }
  });

  it("has its habit's reminders and every device's check-ins", async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const habit = await createHabit(
      a,
      { name: 'Run', order: 'a0', startDate: '2026-09-01', reminders: ['08:00'] },
      list,
    );
    await setCheckin(a, habit, '2026-10-01', { count: 1 });
    await updateHabit(a, habit, { archivedAt: '2026-10-05T00:00:00.000Z' });
    await settle(server, devices);
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    await setCheckin(b, habit, '2026-10-02', { count: 1 });
    serverPurges(server, list);
    await settle(server, devices);
    const now = (await b.storage.all()).filter((r) => r.payload?.type === 'habit');
    expect(now).toHaveLength(1);
    const h = await habitOf(b, now[0]!.id);
    expect(h).toMatchObject({ reminders: ['08:00'], archivedAt: '2026-10-05T00:00:00.000Z' });
    expect(Object.keys(h!.data.checkins).sort()).toEqual(['2026-10-01', '2026-10-02']);
  });

  it("has the newer of two devices' places and notification levels", async () => {
    const { server, devices, area, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    for (const e of [a, b]) await updateList(e, list, { deletedAt: null });
    await setPlacement(a, list, null);
    await setNotifyLevel(a, list, 'all');
    await new Promise((r) => setTimeout(r, 5));
    await setPlacement(b, list, area);
    await setNotifyLevel(b, list, 'mine');
    serverPurges(server, list);
    await settle(server, [a, b]);
    for (const e of [a, b]) {
      const { id } = (await trips(e))[0]!;
      const all = (await e.storage.all()).map((r) => r.payload);
      const about = all.flatMap((p) =>
        (p?.type === 'placement' || p?.type === 'notify') && p.fields.list === id ? [p.fields] : [],
      );
      expect(about).toContainEqual(expect.objectContaining({ parent: area }));
      expect(about).toContainEqual(expect.objectContaining({ level: 'mine' }));
    }
  });

  it("has the newer of two devices' view types, under the new list's own ID (6zRmgfRH)", async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    for (const e of [a, b]) await updateList(e, list, { deletedAt: null });
    await setListLayout(a, list, 'board');
    await new Promise((r) => setTimeout(r, 5));
    await setListLayout(b, list, 'notebook');
    serverPurges(server, list);
    await settle(server, [a, b]);
    for (const e of [a, b]) {
      const { id } = (await trips(e))[0]!;
      expect(id).not.toBe(list);
      const p = (await e.storage.get(await listLayoutRecordId(e, id)))?.payload;
      expect(p?.type === 'listLayout' && p.fields).toMatchObject({ list: id, layout: 'notebook' });
    }
  });

  it('is still named by the settings, and its tasks by the notification marks', async () => {
    const { server, devices, list, tasks } = await setup(1);
    const [a] = devices as [SyncEngine];
    await updateSettings(a, { calendarHidden: [`list:${list}`] });
    await setFollow(a, tasks[0]!, false);
    await settle(server, devices);
    await updateList(a, list, { deletedAt: null });
    serverPurges(server, list);
    await settle(server, devices);
    const fields = async (type: string) =>
      (await a.storage.all()).flatMap((r) =>
        r.payload?.type === type ? [r.payload.fields as Record<string, unknown>] : [],
      );
    const back = (await trips(a))[0]!.id;
    expect((await fields('settings'))[0]!.calendarHidden).toContain(`list:${back}`);
    expect((await fields('follow')).map((f) => f.item)).toContain((await titled(a, 'one')).id);
  });

  it('its place, notification level and marks can be changed again, on every device', async () => {
    const { server, devices, area, list, tasks } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    // The seconds are when the reminder last seen was due.
    const change = async (e: SyncEngine, l: string, task: string, second: number) => {
      const again = second > 1;
      await setPlacement(e, l, again ? null : area);
      await setNotifyLevel(e, l, again ? 'mine' : 'all');
      await setFollow(e, task, again);
      await markRead(e, task, `2026-11-02T10:00:0${second}.000Z`);
      await markReminderSeen(e, task, second * 1000);
    };
    await change(a, list, tasks[0]!, 1);
    await settle(server, devices);
    await updateList(a, list, { deletedAt: null });
    serverPurges(server, list);
    await settle(server, devices);
    const { id } = (await trips(b))[0]!;
    const task = (await titled(b, 'one')).id;
    await change(b, id, task, 2);
    await settle(server, devices);
    for (const e of [a, b]) {
      const all = (await e.storage.all()).flatMap((r) => (r.payload ? [r.payload] : []));
      // One of each: a second one beside it would leave it open which counts.
      const about = all.flatMap((p) => {
        const { type } = p;
        const f = ('fields' in p ? p.fields : {}) as Record<string, unknown>;
        const its = type === 'placement' || type === 'notify' ? f.list === id : f.item === task;
        return its && type !== 'comment' ? [{ type, ...f }] : [];
      });
      expect(about.sort((x, y) => (x.type < y.type ? -1 : 1))).toMatchObject([
        { type: 'follow', on: true },
        { type: 'notify', level: 'mine' },
        { type: 'placement', parent: null },
        { type: 'read' },
        { type: 'reminderSeen' },
      ]);
    }
  });

  it("leaves a task that was moved out of the trash where it's now", async () => {
    const { server, devices, list, tasks } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const other = await createList(a, { name: 'Other', order: 'a5' });
    await settle(server, devices);
    await updateList(b, list, { deletedAt: null });
    await moveItem(a, tasks[1]!, other);
    await a.sync();
    serverPurges(server, list);
    await settle(server, [a, b]);
    expect((await titled(a, 'two')).spaceId).toBe(other);
    expect((await titled(b, 'two')).spaceId).toBe(other);
    expect(await trips(b)).toMatchObject([{ deleted: false, titles: ['one', 'three'] }]);
  });

  it('comes back when something else was deleted for good in the meantime', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const other = await createList(a, { name: 'Other', order: 'a5' });
    const task = await createItem(a, other, { title: 'gone', order: 'a0' });
    await settle(server, devices);
    await updateList(b, list, { deletedAt: null });
    await a.purge([task]);
    await a.sync();
    serverPurges(server, list);
    await settle(server, [b, a]);
    for (const e of [a, b]) expect(await trips(e)).toMatchObject([WHOLE]);
  });

  it('goes on after a move that broke off', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    await updateList(a, list, { deletedAt: null });
    serverPurges(server, list);
    for (let nth = 1; nth < 12; nth++) {
      const { storage } = a;
      const modify = storage.modify.bind(storage);
      let calls = 0;
      storage.modify = (...args: Parameters<typeof modify>) => {
        if (++calls === nth) throw new Error('disk full');
        return modify(...args);
      };
      await a.sync().catch(() => undefined);
      storage.modify = modify;
    }
    await settle(server, [a]);
    expect(await trips(a)).toMatchObject([WHOLE]);
    expect(await a.rescued()).toEqual([]);
  });

  it('goes on after a crash at any write, with another device restoring it too', async () => {
    for (let nth = 1, died = true; died; nth++) {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      const habit = await createHabit(
        a,
        { name: 'Run', order: 'a0', startDate: '2026-09-01' },
        list,
      );
      await setCheckin(a, habit, '2026-10-01', { count: 1 });
      await settle(server, devices);
      await updateList(a, list, { deletedAt: null });
      await setCheckin(a, habit, '2026-10-02', { count: 1 });
      await updateList(b, list, { deletedAt: null });
      serverPurges(server, list);
      const { storage } = a;
      const modify = storage.modify.bind(storage);
      let calls = 0;
      died = false;
      storage.modify = (...args: Parameters<typeof modify>) => {
        died ||= ++calls === nth;
        if (died) throw new Error('killed');
        return modify(...args);
      };
      await a.sync().catch(() => undefined);
      storage.modify = modify;
      await settle(server, [b, a]);
      expect(await trips(a), `write ${nth}`).toMatchObject([WHOLE]);
      expect(await trips(b), `write ${nth}`).toEqual(await trips(a));
      const logs = (await a.storage.all()).flatMap((r) =>
        r.payload?.type === 'habitLog' ? [r.payload.fields.data] : [],
      );
      expect(logs, `write ${nth}`).toHaveLength(1);
      expect(await a.rescued(), `write ${nth}`).toEqual([]);
    }
  });

  it('goes on after a crash at any write, with the old list put in the trash before the next sync (AfgZ1ESQ)', async () => {
    let copied = 0;
    for (let nth = 1, died = true; died; nth++) {
      const { server, devices, list } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      await updateList(a, list, { deletedAt: null });
      serverPurges(server, list);
      const { storage } = a;
      const modify = storage.modify.bind(storage);
      let calls = 0;
      died = false;
      storage.modify = (...args: Parameters<typeof modify>) => {
        died ||= ++calls === nth;
        if (died) throw new Error('killed');
        return modify(...args);
      };
      await a.sync().catch(() => undefined);
      storage.modify = modify;
      const both = (await trips(a)).length === 2;
      if (await a.storage.get(list)) await updateList(a, list, { deletedAt: TRASHED });
      await settle(server, [a, b]);
      // Once the copy is there it's a list of its own, whatever becomes of the old one.
      if (both) {
        copied++;
        expect(await trips(a), `write ${nth}`).toMatchObject([WHOLE]);
      }
      expect(await trips(b), `write ${nth}`).toEqual(await trips(a));
    }
    expect(copied).toBeGreaterThan(0);
  });
});

describe('a deleted list that nobody restored here stays gone', () => {
  it('still in the trash, or renamed there', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(b, list, { color: 'red' });
    serverPurges(server, list);
    await settle(server, [a, b]);
    expect(await trips(a)).toEqual([]);
    expect(await trips(b)).toEqual([]);
  });

  it('trashed and deleted elsewhere while only renamed here', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await settle(server, [a, b]);
    await updateList(b, list, { color: 'red' });
    serverPurges(server, list);
    await settle(server, [a, b]);
    expect(await trips(b)).toEqual([]);
  });

  it('trashed here offline, and deleted for good on another device meanwhile', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await settle(server, devices);
    await updateList(b, list, { deletedAt: '2026-11-02T10:00:00.000Z' });
    await a.deleteSpace(list);
    await a.sync();
    await settle(server, [b, a]);
    for (const e of [a, b]) expect(await trips(e)).toEqual([]);
  });

  it("someone else's, or one the user left", async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    server.roles.set(list, 'editor');
    await a.sync();
    await updateList(a, list, { deletedAt: null });
    server.roles.set(list, 'gone');
    await settle(server, [a]);
    expect(await trips(a)).toEqual([]);
  });

  it('restored here, synced, and deleted for good later', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(b, list, { deletedAt: null });
    await settle(server, [a, b]);
    serverPurges(server, list);
    await settle(server, [a, b]);
    expect(await trips(b)).toEqual([]);
  });

  it('brought back by another device, and deleted for good there', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    serverPurges(server, list);
    await a.sync();
    await a.deleteSpace((await trips(a))[0]!.id);
    await a.sync();
    await settle(server, [b, a]);
    expect(await trips(a)).toEqual([]);
    expect(await trips(b)).toEqual([]);
    expect(await b.rescued()).toEqual([]);
  });

  it('brought back by two devices before either pushed, and deleted for good on one', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    serverPurges(server, list);
    await syncOffline(b, server);
    expect(await trips(b)).toMatchObject([WHOLE]);
    await a.sync();
    const back = (await trips(a))[0]!.id;
    await a.deleteSpace(back);
    await a.sync();
    await settle(server, [b, a]);
    expect(await trips(a)).toEqual([]);
    expect(await trips(b)).toEqual([]);
    expect(server.spaces.has(back)).toBe(false);
    expect(await b.rescued()).toEqual([]);
  });

  it('brought back by another device, and given away or shared from there', async () => {
    for (const role of ['gone', 'viewer'] as const) {
      const { server, devices, list, tasks } = await setup(2);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      await updateList(a, list, { deletedAt: null });
      await updateList(b, list, { deletedAt: null });
      await updateItem(b, tasks[0]!, { title: 'one b' });
      serverPurges(server, list);
      await a.sync();
      const given = (await trips(a))[0]!.id;
      server.roles.set(given, role);
      // An owner hands a list over before they can leave it, and tells their devices first.
      if (role === 'gone') await setListOwner(a, given, userId, 'someone-else');
      await a.sync().catch(() => undefined);
      const other = await createList(b, { name: 'Other', order: 'a5' });
      for (let i = 0; i < 3; i++) await b.sync();
      expect(await b.storage.dirty()).toEqual([]);
      expect(server.spaces.has(other)).toBe(true);
      expect(await trips(b)).toHaveLength(role === 'gone' ? 0 : 1);
      // What it changed waits in Drafts.
      expect((await b.rescued()).map((k) => k.id)).toEqual([tasks[0]]);
    }
  });

  it('handed over by another device, which this one hears only with a later page', async () => {
    for (const which of ['old', 'new'] as const) {
      const { server, devices, list } = await setup(2, 20);
      const [a, b] = devices as [SyncEngine, SyncEngine];
      await updateList(b, list, { deletedAt: null });
      let given = list;
      if (which === 'new') {
        await updateList(a, list, { deletedAt: null });
        serverPurges(server, list);
        await a.sync();
        given = (await trips(a))[0]!.id;
      }
      for (let i = 0; i < 30; i++) await createList(a, { name: `L${i}`, order: 'b0' });
      await a.sync();
      // The new one: only begun as far as b knows, which doesn't get to see its end.
      if (which === 'old') await setListOwner(a, given, 'someone-else');
      else await setListOwner(a, given, userId, 'someone-else');
      await a.sync();
      server.roles.set(given, 'gone');
      const other = await createList(b, { name: 'Other', order: 'a5' });
      await settle(server, [b, a]);
      expect(await trips(b), which).toEqual([]);
      expect(server.spaces.has(other), which).toBe(true);
    }
  });

  it("keeps what another device changed meanwhile in the user's records that name it", async () => {
    const { server, devices, area, list } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    const kid = await createList(a, { name: 'Kid', order: 'a3' });
    const other = await createList(a, { name: 'Other area', order: 'a4', kind: 'area' });
    await setPlacement(a, kid, area);
    const filter = await createFilter(a, { name: 'F', order: 'a0', rules: { lists: [list] } });
    await updateList(a, area, { deletedAt: TRASHED });
    await settle(server, devices);
    for (const id of [area, list]) await updateList(b, id, { deletedAt: null });
    await setPlacement(a, kid, other);
    await updateFilter(a, filter, { rules: { lists: [list, other], priorities: [3] } });
    // b brings them back later than that, and is the first to sync.
    await new Promise((r) => setTimeout(r, 5));
    for (const id of [area, list]) serverPurges(server, id);
    await b.sync();
    await settle(server, [a, b]);
    for (const e of [a, b]) {
      const all = (await e.storage.all()).map((r) => r.payload);
      const rules = all.flatMap((p) => (p?.type === 'filter' ? [p.fields.rules] : []));
      expect(rules).toMatchObject([{ priorities: [3] }]);
      const parents = all.flatMap((p) =>
        p?.type === 'placement' && p.fields.list === kid ? [p.fields.parent] : [],
      );
      expect(parents).toEqual([other]);
    }
  });

  it('a routine in it that the calendar hides stays hidden', async () => {
    const { server, devices, list } = await setup(1);
    const [a] = devices as [SyncEngine];
    const habit = await createHabit(a, { name: 'Run', order: 'a0', startDate: '2026-09-01' }, list);
    await updateSettings(a, { calendarHidden: [`habit:${habit}`] });
    await settle(server, devices);
    await updateList(a, list, { deletedAt: null });
    serverPurges(server, list);
    await settle(server, devices);
    const all = await a.storage.all();
    const now = all.filter((r) => r.payload?.type === 'habit').map((r) => r.id);
    expect(now).not.toEqual([habit]);
    const hidden = all.flatMap((r) =>
      r.payload?.type === 'settings' ? (r.payload.fields.calendarHidden ?? []) : [],
    );
    expect(hidden).toContain(`habit:${now[0]}`);
  });

  it('a pull that breaks off before its last page finds it again next time', async () => {
    const { server, devices, list } = await setup(2, 20);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(b, list, { deletedAt: null });
    for (let i = 0; i < 30; i++) await createList(a, { name: `L${i}`, order: 'b0' });
    await a.sync();
    serverPurges(server, list);
    const real = server.transport();
    let pulls = 0;
    setTransport(b, {
      ...real,
      pull: (...args) => (++pulls > 1 ? Promise.reject(new Error('offline')) : real.pull(...args)),
    });
    await expect(b.sync()).rejects.toThrow('offline');
    expect(pulls).toBe(2);
    setTransport(b, real);
    await settle(server, [b, a]);
    for (const e of [a, b])
      expect(await trips(e)).toMatchObject([{ titles: ['one', 'three', 'two'], comments: 1 }]);
  });

  it('what another device deleted from it leaves only what was changed here in Drafts', async () => {
    const { server, devices, list, tasks } = await setup(2);
    const [a, b] = devices as [SyncEngine, SyncEngine];
    await updateList(a, list, { deletedAt: null });
    await updateList(b, list, { deletedAt: null });
    await updateItem(b, tasks[1]!, { title: 'two b' });
    serverPurges(server, list);
    await a.sync();
    const all = await a.storage.all();
    await a.purge(all.filter((r) => r.payload?.type === 'item').map((r) => r.id));
    await settle(server, [a, b]);
    const kept = (await b.rescued()).map((k) => k.payload);
    expect(kept.map((p) => p.type === 'item' && p.fields.title)).toEqual(['two b']);
  });

  it('restored from a backup before the first sync: the list stays, whatever became of it', async () => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId,
        masterKey,
        historyHoldMs: 0,
      });
    const a = await device();
    const list = await createList(a, { name: 'Trip', order: 'a1' });
    await createItem(a, list, { title: 'one', order: 'a0' });
    await createSection(a, list, { name: 'Plan', order: 'a0' });
    await a.sync();
    const { records } = await a.backupRecords();
    await a.deleteSpace(list);
    await a.sync();
    const b = await device();
    await b.restoreBackup(records, { userId, spaces: [] });
    await b.sync();
    await b.sync();
    expect(await trips(b)).toMatchObject([{ titles: ['one'] }]);
    expect((await b.storage.all()).filter((r) => r.payload?.type === 'section')).toHaveLength(1);
  });
});
