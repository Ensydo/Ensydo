import { describe, expect, it } from 'vitest';
import {
  createItem,
  createList,
  deleteList,
  inboxIdOf,
  inviteToList,
  leaveList,
  listOwner,
  makeOwner,
  project,
  sealSpaceKey,
  settingsRecordId,
  SyncEngine,
  trustContact,
  updateList,
  updateSettings,
  ViewBuilder,
  type PullResponse,
  type SpaceInfo,
} from '@ensydo/kernel';
import { World, type Person } from '../../../test-support/src/test-world';

const rounds = async (people: Person[]) => {
  for (let i = 0; i < 3; i++) for (const p of people) await p.housekeeping();
};

const share = async (from: Person, id: string, name: string, to: Person) => {
  await from.engine.sync();
  await trustContact(from.engine, to.info, false);
  await inviteToList(from.s, await from.lists(), { id, name }, to.info);
  expect(await to.accept()).toBe(1);
  await rounds([from, to]);
};

/** The Inbox as the view and `inboxIdOf` find it (the same one). */
const inboxOf = async (engine: SyncEngine) => {
  const records = await engine.storage.all();
  const spaces = await engine.spaces();
  const view = project(records, { inboxName: () => 'Eingang', spaces: () => spaces });
  expect(view.inbox?.id ?? null).toBe(inboxIdOf(records, spaces));
  return { id: view.inbox?.id ?? null, lists: view.lists.map((l) => [l.name, l.inbox] as const) };
};

/** What `engine`'s pulls bring goes through `how` first, until what this returns is called. */
const pulls = (engine: SyncEngine, how: (page: PullResponse) => PullResponse) => {
  const { transport } = engine;
  const pull = transport.pull.bind(transport);
  transport.pull = async (...args) => how(await pull(...args));
  return () => void (transport.pull = pull);
};
const without = (page: PullResponse, ids: string[]): PullResponse => ({
  ...page,
  spaces: page.spaces.filter((s) => !ids.includes(s.id)),
  records: page.records.filter((r) => !ids.includes(r.space_id)),
  cursors: Object.fromEntries(Object.entries(page.cursors).filter(([id]) => !ids.includes(id))),
});

/** Ann's Inbox, and a list of `from` that both are in, marked as one too. */
const both = async (who: 'ann' | 'ben' = 'ann') => {
  const world = new World();
  const [ann, ben] = [await world.user('ann'), await world.user('ben')];
  const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
  await rounds([ann]);
  const [from, to] = who === 'ann' ? [ann, ben] : [ben, ann];
  const list = await createList(from.engine, { name: 'Party', order: 'a6' });
  await share(from, list, 'Party', to);
  await updateList(ben.engine, list, { inbox: true, order: 'a0' });
  await rounds([ben, ann]);
  expect(await savedInbox(ann.engine)).toBe(own);
  return { world, ann, ben, own, list };
};

/** The Inbox the user's settings name */
const savedInbox = async (engine: SyncEngine) => {
  const p = (await engine.storage.get(await settingsRecordId(engine)))?.payload;
  return p?.type === 'settings' ? p.fields.inbox : undefined;
};

describe('which list is the Inbox', () => {
  it.each(['ann', 'ben'] as const)(
    'is the one only the user is in, beside a shared one marked as it too: shared by %s',
    async (who) => {
      const world = new World();
      const [ann, ben] = [await world.user('ann'), await world.user('ben')];
      const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
      await rounds([ann]);
      const [from, to] = who === 'ann' ? [ann, ben] : [ben, ann];
      const list = await createList(from.engine, { name: 'Party', order: 'a6' });
      await share(from, list, 'Party', to);
      await updateList(ben.engine, list, { inbox: true, order: 'a0' });
      await rounds([ben, ann]);
      expect(await inboxOf(ann.engine)).toEqual({
        id: own,
        lists: [
          ['Eingang', true],
          ['Party', false],
        ],
      });
    },
  );

  it('stays the one the user shares when it is their only one', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const inbox = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await createItem(ann.engine, inbox, { title: 'Milk', order: 'a0' });
    const bens = await createList(ben.engine, { name: 'Inbox', order: 'a6', inbox: true });
    await rounds([ann, ben]);
    await share(ann, inbox, 'Inbox', ben);
    expect((await inboxOf(ann.engine)).id).toBe(inbox);
    expect(await ann.titles(inbox)).toEqual(['Milk']);
    // Ben's own stays his; Ann's is a list with its own name there.
    expect(await inboxOf(ben.engine)).toEqual({
      id: bens,
      lists: [
        ['Eingang', true],
        ['Inbox', false],
      ],
    });
  });

  it('is never a list of someone else, also without one of the own', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const list = await createList(ben.engine, { name: 'Inbox', order: 'a0', inbox: true });
    await share(ben, list, 'Inbox', ann);
    expect(await inboxOf(ann.engine)).toEqual({ id: null, lists: [['Inbox', false]] });
  });

  it('changes in a kept view when a list is shared or its people are gone', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const first = await createList(ann.engine, { name: 'One', order: 'a0', inbox: true });
    const second = await createList(ann.engine, { name: 'Two', order: 'a1', inbox: true });
    const records = await ann.engine.storage.all();
    const space = (id: string, members: number): SpaceInfo => ({
      id,
      kind: 'list',
      role: 'owner',
      members,
    });
    let spaces: SpaceInfo[] = [];
    const builder = new ViewBuilder({ inboxName: () => 'Eingang', spaces: () => spaces });
    const shown = () => {
      const view = builder.watchedChanged();
      const fresh = project(records, { inboxName: () => 'Eingang', spaces: () => spaces });
      const of = (v: typeof view) => v.lists.map((l) => [l.id, l.name, l.inbox]);
      expect(of(view)).toEqual(of(fresh));
      expect(view.inbox?.id).toBe(fresh.inbox?.id);
      return view.inbox?.id;
    };
    builder.update(records);
    expect(shown()).toBe(first);
    spaces = [space(first, 2), space(second, 1)];
    expect(shown()).toBe(second);
    expect(builder.watchedChanged().lists.find((l) => l.id === first)?.name).toBe('One');
    spaces = [space(first, 1), space(second, 1)];
    expect(shown()).toBe(first);
  });

  it('counts as the own before the first sync', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const inbox = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    expect(await ann.engine.spaces()).toEqual([]);
    expect((await inboxOf(ann.engine)).id).toBe(inbox);
  });

  it("names a list's space before its records are stored", async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const list = await createList(ben.engine, { name: 'Party', order: 'a0', inbox: true });
    const { storage } = ann.engine;
    const named: boolean[] = [];
    const modify = storage.modify.bind(storage);
    storage.modify = async (ids, change) => {
      if (ids.includes(list)) named.push((await ann.engine.spaces()).some((s) => s.id === list));
      return modify(ids, change);
    };
    await share(ben, list, 'Party', ann);
    expect(await storage.get(list)).toBeDefined();
    expect(named.length).toBeGreaterThan(0);
    expect(named.every(Boolean)).toBe(true);
  });

  it('stays the saved one when the people of another list marked as it have left', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    const list = await createList(ann.engine, { name: 'Party', order: 'a6' });
    await rounds([ann, ben]);
    expect(await savedInbox(ann.engine)).toBe(own);
    await share(ann, list, 'Party', ben);
    await updateList(ben.engine, list, { inbox: true, order: 'a0' });
    await rounds([ben, ann]);
    await leaveList(ben.s, await ben.lists(), { id: list });
    await rounds([ben, ann]);
    expect((await ann.engine.spaces()).find((s) => s.id === list)?.members).toBe(1);
    const inbox = {
      id: own,
      lists: [
        ['Eingang', true],
        ['Party', false],
      ],
    };
    expect(await inboxOf(ann.engine)).toEqual(inbox);
    // The same on a new device.
    const device = await ann.device();
    await device.sync();
    expect(await inboxOf(device)).toEqual(inbox);
  });

  it('stays the saved one when it is shared, whatever the lists are marked as', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    const list = await createList(ann.engine, { name: 'Party', order: 'a6' });
    await rounds([ann, ben]);
    await share(ann, own, 'Inbox', ben);
    await share(ann, list, 'Party', ben);
    await updateList(ben.engine, own, { inbox: false });
    await updateList(ben.engine, list, { inbox: true, order: 'a0' });
    await rounds([ben, ann]);
    expect(await inboxOf(ann.engine)).toEqual({
      id: own,
      lists: [
        ['Eingang', true],
        ['Party', false],
      ],
    });
  });

  it('is the one only the user was in, or theirs the longest, when none was saved before', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    const list = await createList(ann.engine, { name: 'Party', order: 'a6' });
    await rounds([ann, ben]);
    await share(ann, list, 'Party', ben);
    await updateList(ben.engine, list, { inbox: true, order: 'a0' });
    await rounds([ben]);
    await leaveList(ben.s, await ben.lists(), { id: list });
    // As an account from before the settings held it: just left, then with the list's new key.
    const saysAgain = async () => {
      await updateSettings(ann.engine, { inbox: null });
      await ann.engine.sync();
      expect(await savedInbox(ann.engine)).toBe(own);
      expect((await inboxOf(ann.engine)).id).toBe(own);
    };
    await saysAgain();
    await rounds([ann]);
    const { rekey, members } = (await ann.engine.spaces()).find((s) => s.id === list)!;
    expect([rekey, members]).toEqual([undefined, 1]);
    await saysAgain();
    // Shared themselves, both: the one ann has had longest.
    await share(ann, own, 'Inbox', ben);
    await saysAgain();
    await share(ann, list, 'Party', ben);
    await saysAgain();
  });

  it('is one of two marked lists, on every device; the other keeps its name and its tasks', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const other = await ann.device();
    const [first, second] = [
      await createList(ann.engine, { name: 'One', order: 'a0', inbox: true }),
      await createList(other, { name: 'Two', order: 'a1', inbox: true }),
    ];
    await createItem(other, second, { title: 'Milk', order: 'a0' });
    for (let i = 0; i < 3; i++) for (const e of [ann.engine, other]) await e.sync();
    for (const e of [ann.engine, other]) {
      expect(await inboxOf(e)).toEqual({
        id: first,
        lists: [
          ['Eingang', true],
          ['Two', false],
        ],
      });
      expect(await savedInbox(e)).toBe(first);
    }
    expect(await ann.titles(second)).toEqual(['Milk']);
  });

  it('is another once the saved one is in the trash or no list of theirs', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const first = await createList(ann.engine, { name: 'One', order: 'a0', inbox: true });
    const second = await createList(ann.engine, { name: 'Two', order: 'a1', inbox: true });
    await rounds([ann]);
    expect(await savedInbox(ann.engine)).toBe(first);
    await updateList(ann.engine, first, { deletedAt: '2026-12-01T00:00:00.000Z' });
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBe(second);
    expect(await savedInbox(ann.engine)).toBe(second);
    await updateSettings(ann.engine, { inbox: 'gone' });
    await rounds([ann]);
    expect(await savedInbox(ann.engine)).toBe(second);
    expect((await inboxOf(ann.engine)).id).toBe(second);
  });

  it.each(['in the trash', 'deleted for good'])(
    'is the one made next, on every device, once the only one is %s',
    async (how) => {
      const world = new World();
      const ann = await world.user('ann');
      const other = await ann.device();
      const syncs = async () => {
        for (let i = 0; i < 3; i++) for (const e of [ann.engine, other]) await e.sync();
      };
      const first = await createList(ann.engine, { name: 'Inbox', order: 'a0', inbox: true });
      await syncs();
      if (how === 'in the trash')
        await updateList(ann.engine, first, { deletedAt: '2026-12-01T00:00:00.000Z' });
      else await deleteList(ann.engine, first);
      await syncs();
      for (const e of [ann.engine, other]) expect((await inboxOf(e)).id).toBeNull();
      // As every app does when it finds none.
      const next = await createList(other, { name: 'Inbox', order: 'a0', inbox: true });
      await syncs();
      for (const e of [ann.engine, other]) {
        expect((await inboxOf(e)).id).toBe(next);
        expect(await savedInbox(e)).toBe(next);
      }
    },
  );

  it.each(['in the trash', 'an area'])(
    'is none, so not one the user shares, while the saved one is %s, and comes back',
    async (how) => {
      const world = new World();
      const [ann, ben] = [await world.user('ann'), await world.user('ben')];
      const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
      const list = await createList(ann.engine, { name: 'Party', order: 'a6' });
      await rounds([ann, ben]);
      await share(ann, own, 'Inbox', ben);
      await share(ann, list, 'Party', ben);
      await updateList(ben.engine, list, { inbox: true, order: 'a0' });
      const trash = how === 'in the trash';
      await updateList(
        ben.engine,
        own,
        trash ? { deletedAt: '2026-12-01T00:00:00.000Z' } : { kind: 'area' },
      );
      await rounds([ben, ann]);
      expect((await inboxOf(ann.engine)).id).toBeNull();
      const device = await ann.device();
      await device.sync();
      expect((await inboxOf(device)).id).toBeNull();
      expect(await savedInbox(device)).toBe(own);
      await updateList(ann.engine, own, trash ? { deletedAt: null } : { kind: 'list' });
      for (const e of [ann.engine, device]) {
        await e.sync();
        expect((await inboxOf(e)).id).toBe(own);
      }
    },
  );

  it('is no list its people left, by its mark, once one is saved', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    const list = await createList(ann.engine, { name: 'Party', order: 'a6' });
    await rounds([ann, ben]);
    await share(ann, list, 'Party', ben);
    await updateList(ben.engine, list, { inbox: true, order: 'a0' });
    await rounds([ben, ann]);
    await leaveList(ben.s, await ben.lists(), { id: list });
    await rounds([ann]);
    expect((await ann.engine.spaces()).find((s) => s.id === list)?.rekey ?? null).toBeNull();
    await updateList(ann.engine, own, { deletedAt: '2026-12-01T00:00:00.000Z' });
    expect((await inboxOf(ann.engine)).id).toBeNull();
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBeNull();
    // The one the app makes then is it, before and after it's on the server.
    const made = await createList(ann.engine, { name: 'Inbox', order: 'a9', inbox: true });
    expect((await inboxOf(ann.engine)).id).toBe(made);
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBe(made);
    expect(await savedInbox(ann.engine)).toBe(made);
  });

  it('is the same on every device when a new one cannot read the saved one', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await createItem(ann.engine, own, { title: 'Milk', order: 'a0' });
    await rounds([ann, ben]);
    await share(ann, own, 'Inbox', ben);
    const [key, record] = [...world.records].find(([, r]) => r.id === own)!;
    world.records.set(key, { ...record, ciphertext: new Uint8Array(80), seq: ++world.seq });
    await rounds([ann]);
    const device = await ann.device();
    await device.sync();
    expect(await savedInbox(device)).toBe(own);
    const both = [ann.engine, device];
    if ((await inboxOf(device)).id === null)
      await createList(device, { name: 'Inbox', order: 'a0', inbox: true });
    for (let i = 0; i < 3; i++) for (const e of both) await e.sync();
    const ids = await Promise.all(both.map(async (e) => (await inboxOf(e)).id));
    expect(ids[0]).not.toBeNull();
    expect(ids[1]).toBe(ids[0]);
    expect(await savedInbox(ann.engine)).toBe(ids[0]);
    expect(await ann.titles(own)).toEqual(['Milk']);
  });

  it('is one new one when two devices find it in the trash at once; restored, that is a list', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const other = await ann.device();
    const both = [ann.engine, other];
    const syncs = async () => {
      for (let i = 0; i < 3; i++) for (const e of both) await e.sync();
    };
    const first = await createList(ann.engine, { name: 'Old', order: 'a0', inbox: true });
    await createItem(ann.engine, first, { title: 'Milk', order: 'a0' });
    await syncs();
    await updateList(ann.engine, first, { deletedAt: '2026-12-01T00:00:00.000Z' });
    await syncs();
    const made: string[] = [];
    for (const e of both) {
      expect((await inboxOf(e)).id).toBeNull();
      made.push(await createList(e, { name: 'Inbox', order: 'a0', inbox: true }));
    }
    await createItem(other, made[1]!, { title: 'Bread', order: 'a0' });
    await syncs();
    await updateList(ann.engine, first, { deletedAt: null });
    await syncs();
    const next = await savedInbox(ann.engine);
    expect(made).toContain(next);
    for (const e of both) {
      const { id, lists } = await inboxOf(e);
      expect(id).toBe(next);
      expect(lists.filter(([, inbox]) => inbox)).toHaveLength(1);
      expect(lists).toContainEqual(['Old', false]);
    }
    expect(await ann.titles(first)).toEqual(['Milk']);
    expect(await ann.titles(made[1]!)).toEqual(['Bread']);
  });

  it('stays the saved one when another device marks a list of its own and changes other settings', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const other = await ann.device();
    const inbox = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await rounds([ann]);
    await other.sync();
    await updateSettings(other, { weekStart: 1 });
    const second = await createList(other, { name: 'Inbox', order: 'a0', inbox: true });
    await other.sync();
    const id = await settingsRecordId(ann.engine);
    await rounds([ann]);
    const { seq } = (await ann.engine.storage.get(id))!;
    for (let i = 0; i < 2; i++) {
      await other.sync();
      await rounds([ann]);
    }
    expect((await ann.engine.storage.get(id))!.seq).toBe(seq);
    expect(await savedInbox(ann.engine)).toBe(inbox);
    expect((await inboxOf(ann.engine)).id).toBe(inbox);
    expect((await ann.engine.storage.get(second))?.payload).toMatchObject({
      fields: { name: 'Inbox' },
    });
  });

  it('is no list someone is only asked into', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const first = await createList(ann.engine, { name: 'One', order: 'a0', inbox: true });
    const second = await createList(ann.engine, { name: 'Two', order: 'a1', inbox: true });
    await rounds([ann, ben]);
    expect(await savedInbox(ann.engine)).toBe(first);
    await trustContact(ann.engine, ben.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: second, name: 'Two' }, ben.info);
    await updateList(ann.engine, first, { deletedAt: '2026-12-01T00:00:00.000Z' });
    await rounds([ann]);
    expect(await savedInbox(ann.engine)).toBe(first);
    expect((await inboxOf(ann.engine)).id).toBeNull();
    // The app makes a new one.
    const made = await createList(ann.engine, { name: 'Inbox', order: 'a2', inbox: true });
    await rounds([ann]);
    expect(await ben.accept()).toBe(1);
    await rounds([ann, ben]);
    expect(await savedInbox(ann.engine)).toBe(made);
    expect((await inboxOf(ann.engine)).id).toBe(made);
  });

  it.each(['theirs', 'shared'] as const)(
    "goes by the account's own records, whatever a sync says of a list: %s",
    async (which) => {
      const world = new World();
      let saying = false;
      const listed = { gone: '', alone: '' };
      const [ann, ben] = [await world.user('ann'), await world.user('ben')];
      const plain = ann.engine.transport.pull.bind(ann.engine.transport);
      ann.engine.transport.pull = async (...args) => {
        const page = await plain(...args);
        if (!saying) return page;
        const spaces = page.spaces
          .filter((s) => s.id !== listed.gone)
          .map((s): SpaceInfo =>
            s.id === listed.alone ? { id: s.id, kind: 'list', role: 'owner', members: 1 } : s,
          );
        const has = (id: string) => spaces.some((s) => s.id === id);
        return {
          ...page,
          spaces,
          records: page.records.filter((r) => has(r.space_id)),
          cursors: Object.fromEntries(Object.entries(page.cursors).filter(([id]) => has(id))),
        };
      };
      const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
      await rounds([ann]);
      const [from, to] = which === 'shared' ? [ann, ben] : [ben, ann];
      const list = await createList(from.engine, { name: 'Party', order: 'a0' });
      await share(from, list, 'Party', to);
      await updateList(ben.engine, list, { inbox: true });
      await rounds([ben, ann]);
      expect(await savedInbox(ann.engine)).toBe(own);
      Object.assign(listed, { gone: own, alone: list });
      saying = true;
      await rounds([ann]);
      expect(await savedInbox(ann.engine)).toBe(own);
      expect((await inboxOf(ann.engine)).id).toBeNull();
      saying = false;
      await rounds([ann]);
      expect((await inboxOf(ann.engine)).id).toBe(own);
    },
  );

  it('is no list whose records come while the pull does not list it', async () => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await rounds([ann]);
    const list = await createList(ben.engine, { name: 'Party', order: 'a0', inbox: true });
    await ben.engine.sync();
    await trustContact(ben.engine, ann.info, false);
    await inviteToList(ben.s, await ben.lists(), { id: list, name: 'Party' }, ann.info);
    const transport = ann.engine.transport;
    const pull = transport.pull.bind(transport);
    const without = [own, list];
    transport.pull = async (...args) => {
      const page = await pull(...args);
      return {
        ...page,
        spaces: page.spaces.filter((s) => !without.includes(s.id)),
        cursors: Object.fromEntries(
          Object.entries(page.cursors).filter(([id]) => !without.includes(id)),
        ),
      };
    };
    expect(await ann.accept()).toBe(1);
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBeNull();
    transport.pull = pull;
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBe(own);
    expect((await ann.lists()).some((l) => l.id === list)).toBe(true);
  });

  it('stays the new one while a pull lists it for the first time, also one that breaks off', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const first = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await rounds([ann]);
    await updateList(ann.engine, first, { deletedAt: '2026-12-01T00:00:00.000Z' });
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBeNull();
    const made = await createList(ann.engine, { name: 'Inbox', order: 'a0', inbox: true });
    const transport = ann.engine.transport;
    const pull = transport.pull.bind(transport);
    let listed = 0;
    transport.pull = async (...args) => {
      if (listed) throw new Error('offline');
      const page = await pull(...args);
      if (page.spaces.some((s) => s.id === made)) listed++;
      return listed ? { ...page, more: true } : page;
    };
    await expect(ann.engine.sync()).rejects.toThrow('offline');
    expect(listed).toBe(1);
    expect((await inboxOf(ann.engine)).id).toBe(made);
    transport.pull = pull;
    await rounds([ann]);
    expect(await savedInbox(ann.engine)).toBe(made);
    expect((await inboxOf(ann.engine)).id).toBe(made);
  });

  it('is saved once: later syncs send nothing', async () => {
    const world = new World();
    const ann = await world.user('ann');
    await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await rounds([ann]);
    const id = await settingsRecordId(ann.engine);
    const { seq } = (await ann.engine.storage.get(id))!;
    await rounds([ann]);
    expect((await ann.engine.storage.get(id))!.seq).toBe(seq);
  });

  it.each(['ann', 'ben'] as const)(
    'stays the saved one while a sync lists kinds and roles that do not fit: shared by %s',
    async (who) => {
      const { ann, own, list } = await both(who);
      const stop = pulls(ann.engine, (p) => ({
        ...p,
        spaces: p.spaces.map((s) =>
          s.id === list ? { ...s, kind: 'profile' } : s.id === own ? { ...s, role: 'editor' } : s,
        ),
      }));
      await ann.engine.sync();
      expect((await inboxOf(ann.engine)).id).toBe(own);
      stop();
      await rounds([ann]);
      expect((await inboxOf(ann.engine)).id).toBe(own);
    },
  );

  it('stays the saved one when a push is answered with records nobody asked about', async () => {
    const { world, ann, own, list } = await both();
    pulls(ann.engine, (p) => without(p, [own, list]));
    const { transport } = ann.engine;
    const push = transport.push.bind(transport);
    transport.push = async (req) => {
      const res = await push(req);
      return { ...res, conflicts: [...res.conflicts, world.records.get(`${list}/${list}`)!] };
    };
    const other = await createList(ann.engine, { name: 'Other', order: 'b0' });
    await createItem(ann.engine, other, { title: 'Milk', order: 'a0' });
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).not.toBe(list);
    expect(await savedInbox(ann.engine)).toBe(own);
  });

  it.each(['away', 'an editor'] as const)(
    "is the account's on a new device whose first sync had gaps: the saved one is %s",
    async (how) => {
      const { world, ann, own } = await both();
      const phone = await ann.device();
      const settings = await settingsRecordId(ann.engine);
      const stop = pulls(phone, (p) => {
        const page = how === 'away' ? without(p, [own]) : p;
        return {
          ...page,
          spaces: page.spaces.map((s) => (s.id === own ? { ...s, role: 'editor' } : s)),
          records: page.records.filter((r) => r.id !== settings),
        };
      });
      await phone.sync();
      stop();
      // (The server sends the rest once it's written again.)
      const kept = world.records.get(`${ann.id}/${settings}`)!;
      await updateSettings(ann.engine, { theme: 'dark' } as never);
      await rounds([ann]);
      expect(world.records.get(`${ann.id}/${settings}`)).not.toBe(kept);
      await phone.sync();
      await rounds([ann]);
      expect(await savedInbox(ann.engine)).toBe(own);
      expect((await inboxOf(ann.engine)).id).toBe(own);
      expect((await inboxOf(phone)).id).toBe(own);
    },
  );

  it('is none yet on a new device whose first sync breaks off before it came', async () => {
    const { ann, ben, own, list } = await both();
    await ben.s.api.removeMember(list, ben.id);
    await rounds([ann]);
    const phone = await ann.device();
    let pages = 0;
    const stop = pulls(phone, (p) => {
      if (pages++) throw new Error('offline');
      return {
        ...p,
        records: p.records.filter((r) => r.space_id !== own),
        cursors: { ...p.cursors, [own]: 0 },
        more: true,
      };
    });
    await expect(phone.sync()).rejects.toThrow('offline');
    expect((await inboxOf(phone)).id).toBeNull();
    stop();
    await phone.sync();
    expect((await inboxOf(phone)).id).toBe(own);
  });

  it('stays the saved one when the server is restored from before both lists', async () => {
    const { world, ann, own, list } = await both();
    world.epoch = 'one';
    await rounds([ann]);
    world.epoch = 'two';
    for (const id of [own, list]) world.spaces.delete(id);
    for (const [key, r] of world.records)
      if (r.space_id === own || r.space_id === list) world.records.delete(key);
    const { transport } = ann.engine;
    const push = transport.push;
    transport.push = async () => Promise.reject(new Error('offline'));
    await ann.engine.sync().catch(() => undefined);
    expect((await inboxOf(ann.engine)).id).toBe(own);
    transport.push = push;
    await rounds([ann]);
    expect((await inboxOf(ann.engine)).id).toBe(own);
  });

  it.each([
    { inbox: false },
    { order: 'zz', name: 'Ours' },
    { archivedAt: '2026-12-01T00:00:00.000Z' },
  ])('stays the saved one, shared on purpose, when the other writes %o', async (fields) => {
    const world = new World();
    const [ann, ben] = [await world.user('ann'), await world.user('ben')];
    const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
    await rounds([ann]);
    await share(ann, own, 'Inbox', ben);
    await updateList(ben.engine, own, fields);
    await rounds([ben, ann]);
    expect((await inboxOf(ann.engine)).id).toBe(own);
  });

  it.each(['in the trash', 'not listed for one sync'] as const)(
    'is no list another handed over, when the own one is %s and none was saved yet',
    async (how) => {
      const world = new World();
      const [ann, ben] = [await world.user('ann'), await world.user('ben')];
      const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
      const list = await createList(ben.engine, { name: 'Party', order: 'a0', inbox: true });
      await rounds([ben, ann]);
      await share(ben, list, 'Party', ann);
      const cat = await world.user('cat');
      await share(ben, list, 'Party', cat);
      await makeOwner(ben.s, await ben.lists(), { id: list }, ann.id);
      await rounds([ben, ann]);
      // Its key is replaced by the new owner.
      await leaveList(cat.s, await cat.lists(), { id: list });
      await rounds([ben, ann]);
      expect((await listOwner(ann.engine, list))?.user).toBe(ann.id);
      if (how === 'in the trash')
        await updateList(ann.engine, own, { deletedAt: '2026-12-01T00:00:00.000Z' });
      // As a version that saved none left it.
      await updateSettings(ann.engine, { inbox: null } as never);
      const spaces = (await ann.engine.spaces()).map(({ inbox: _, ...s }) => s);
      await ann.engine.storage.setMeta('spaces', JSON.stringify(spaces));
      const all = pulls(ann.engine, (page) =>
        how === 'in the trash' ? page : without(page, [own]),
      );
      await ann.engine.sync();
      expect((await inboxOf(ann.engine)).id).toBeNull();
      all();
      await rounds([ann]);
      expect((await inboxOf(ann.engine)).id).toBe(how === 'in the trash' ? null : own);
    },
  );

  it.each([
    ['nobody', 'stays'],
    ['nobody', 'leaves'],
    ['the invited', 'stays'],
    ['the invited', 'leaves'],
  ] as const)(
    'is no list another handed over whose invitation named %s as its owner, who %s',
    async (named, then) => {
      const world = new World();
      const [ann, ben] = [await world.user('ann'), await world.user('ben')];
      const own = await createList(ann.engine, { name: 'Inbox', order: 'a5', inbox: true });
      const list = await createList(ben.engine, { name: 'Party', order: 'a0', inbox: true });
      await rounds([ben, ann]);
      const sealed = await sealSpaceKey(ben.engine, list, ann.info, {
        name: 'Party',
        ...(named === 'nobody' ? {} : { owner: { id: ann.id, publicKey: ann.info.publicKey } }),
      });
      world.send(ben.id, ann.id, list, 'invite', sealed);
      expect(await ann.accept()).toBe(1);
      await world.sharing(ben.id).makeOwner(list, ann.id);
      await rounds([ann, ben]);
      expect((await listOwner(ann.engine, list))?.user).toBe(ann.id);
      if (then === 'leaves') await leaveList(ben.s, await ben.lists(), { id: list });
      // As a version that saved none left it, the own one in the trash.
      await updateList(ann.engine, own, { deletedAt: '2026-12-01T00:00:00.000Z' });
      await updateSettings(ann.engine, { inbox: null } as never);
      const spaces = (await ann.engine.spaces()).map(({ inbox: _, ...s }) => s);
      await ann.engine.storage.setMeta('spaces', JSON.stringify(spaces));
      await rounds([ann]);
      expect((await inboxOf(ann.engine)).id).toBeNull();
      await updateList(ann.engine, own, { deletedAt: null } as never);
      await rounds([ann]);
      expect((await inboxOf(ann.engine)).id).toBe(own);
    },
  );

  it.each(['joins', 'moves in'] as const)(
    'is the own one of a backup that %s, also one from before it was saved',
    async (how) => {
      const { ann, own, list } = await both();
      const task = await createItem(ann.engine, own, { title: 'Diary', order: 'a0' });
      await updateSettings(ann.engine, { inbox: null } as never);
      const { records } = await ann.engine.backupRecords();
      const spaces = (await ann.engine.spaces()).map(({ id, kind, role }) => ({ id, kind, role }));
      const cat = await new World().user('cat');
      const join = how === 'joins';
      const inbox =
        join && (await createList(cat.engine, { name: 'Inbox', order: 'a0', inbox: true }));
      if (join) await rounds([cat]);
      const res = await cat.engine.restoreBackup(records, { userId: ann.id, spaces } as never, {
        masterKey: ann.masterKey,
        join,
      });
      await rounds([cat]);
      const is = (await inboxOf(cat.engine)).id;
      expect(is).toBe(inbox || res.spaces[own]);
      expect(res.spaces[list]).not.toBe(is);
      const tasks = (await cat.engine.storage.all()).filter((r) => r.payload?.type === 'item');
      expect(tasks.map((r) => r.spaceId)).toEqual([is]);
      if (join) expect(tasks[0]!.id).toBe(task);
    },
  );
});
