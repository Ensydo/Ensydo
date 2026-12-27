/**
 * A list's view type follows the user to their other devices (6zRmgfRH): a `listLayout` record of
 * their own per list, in the personal space, newest pick wins; a choice from before, kept on one
 * device, is carried over once, under an old stamp, and never over a pick.
 */
import { describe, expect, it } from 'vitest';
import {
  createList,
  deleteList,
  duplicateList,
  encryptJson,
  generateKey,
  listLayoutRecordId,
  MemoryStorage,
  moveListLayouts,
  project,
  purgeList,
  setListLayout,
  SyncEngine,
} from '@ensydo/kernel';
import type { Transport } from '../../src/types/sync/transport';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

const userId = FAKE_USER_ID;

/** The user on `n` devices that can each go offline, with one list all of them have. */
async function setup(n: number) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = async () => {
    const net = { online: true };
    const inner = server.transport();
    const transport: Transport = {
      ...inner,
      pull: (...args) => (net.online ? inner.pull(...args) : Promise.reject(new Error('offline'))),
      push: (...args) => (net.online ? inner.push(...args) : Promise.reject(new Error('offline'))),
    };
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport,
      userId,
      masterKey,
      historyHoldMs: 0,
    });
    return { engine, net };
  };
  const devices = [];
  for (let i = 0; i < n; i++) devices.push(await device());
  const list = await createList(devices[0]!.engine, { name: 'Trip', order: 'a0' });
  await settle(devices.map((d) => d.engine));
  return { server, devices, list, device };
}

/** Syncs every device until nothing changes. */
async function settle(engines: SyncEngine[]) {
  for (let round = 0; round < 4; round++) for (const e of engines) await e.sync().catch(() => {});
}

const shownAs = async (e: SyncEngine, list: string) =>
  project(await e.storage.all()).listLayouts.get(list);

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('a list view type that follows the user (6zRmgfRH)', () => {
  it('is picked on one device and shown on the other, in the personal space', async () => {
    const { devices, list } = await setup(2);
    const [a, b] = devices.map((d) => d.engine) as [SyncEngine, SyncEngine];
    expect(await shownAs(b, list)).toBeUndefined();
    await setListLayout(a, list, 'board');
    await settle([a, b]);
    expect(await shownAs(b, list)).toBe('board');
    const rec = await b.storage.get(await listLayoutRecordId(b, list));
    expect(rec).toMatchObject({ spaceId: userId, keyId: 'master' });
  });

  it('works with no server, and stays when a server comes later', async () => {
    const { devices, list } = await setup(2);
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    a.net.online = false;
    await setListLayout(a.engine, list, 'notebook');
    await a.engine.sync().catch(() => {});
    expect(await shownAs(a.engine, list)).toBe('notebook');
    a.net.online = true;
    await settle([a.engine, b.engine]);
    expect(await shownAs(a.engine, list)).toBe('notebook');
    expect(await shownAs(b.engine, list)).toBe('notebook');
  });

  it('picked offline on both devices: the newer pick wins on both', async () => {
    const { devices, list } = await setup(2);
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    a.net.online = b.net.online = false;
    await setListLayout(a.engine, list, 'board');
    await tick();
    await setListLayout(b.engine, list, 'notebook');
    // The newer one comes online first, the older one later: still the newer wins.
    b.net.online = true;
    await settle([b.engine]);
    a.net.online = true;
    await settle([a.engine, b.engine]);
    expect(await shownAs(a.engine, list)).toBe('notebook');
    expect(await shownAs(b.engine, list)).toBe('notebook');
  });

  it('a device with no choice of its own carries nothing over the pick', async () => {
    const { devices, list } = await setup(2);
    const [a, b] = devices.map((d) => d.engine) as [SyncEngine, SyncEngine];
    await setListLayout(a, list, 'board');
    await settle([a, b]);
    // B's choices from before, as the apps read them: every list as it starts (no choice) is
    // left out, so nothing is carried over and nothing written.
    const kept = new Map<string, string>([[list, 'list']]);
    const toMove = Object.fromEntries([...kept].filter(([, type]) => type !== 'list'));
    expect(await moveListLayouts(b, toMove)).toEqual([]);
    await settle([a, b]);
    expect(await shownAs(a, list)).toBe('board');
    expect((await b.storage.dirty()).map((r) => r.id)).not.toContain(
      await listLayoutRecordId(b, list),
    );
  });

  it('takes only a view type: anything else is refused and nothing is written', async () => {
    const { devices, list } = await setup(1);
    const a = devices[0]!.engine;
    for (const bad of [null, undefined, 'grid', 'Board', 3])
      await expect(setListLayout(a, list, bad as never)).rejects.toThrow('Not a view type');
    await expect(moveListLayouts(a, { [list]: 'grid' } as never)).rejects.toThrow(
      'Not a view type',
    );
    await expect(moveListLayouts(a, { [list]: null } as never)).rejects.toThrow('Not a view type');
    expect(await a.storage.get(await listLayoutRecordId(a, list))).toBeUndefined();
    expect(await shownAs(a, list)).toBeUndefined();
  });

  it('a pick made earlier but synced later beats a choice carried over from before', async () => {
    const { devices, list } = await setup(2);
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    // A picks offline; B, which had chosen a notebook before, carries it over and syncs first.
    a.net.online = false;
    await setListLayout(a.engine, list, 'board');
    await tick();
    expect(await moveListLayouts(b.engine, { [list]: 'notebook' })).toEqual([list]);
    await settle([b.engine]);
    a.net.online = true;
    await settle([a.engine, b.engine]);
    expect(await shownAs(a.engine, list)).toBe('board');
    expect(await shownAs(b.engine, list)).toBe('board');
  });

  it('is carried over once, never over a pick already there', async () => {
    const { devices, list } = await setup(1);
    const a = devices[0]!.engine;
    await setListLayout(a, list, 'board');
    expect(await moveListLayouts(a, { [list]: 'notebook' })).toEqual([]);
    expect(await shownAs(a, list)).toBe('board');
  });

  it("two devices' choices from before, carried over offline, end the same on both", async () => {
    const { devices, list } = await setup(2);
    const [a, b] = devices as [(typeof devices)[0], (typeof devices)[0]];
    a.net.online = b.net.online = false;
    await moveListLayouts(a.engine, { [list]: 'board' });
    await moveListLayouts(b.engine, { [list]: 'notebook' });
    a.net.online = b.net.online = true;
    await settle([a.engine, b.engine]);
    const shown = await shownAs(a.engine, list);
    expect(shown).toBeDefined();
    expect(await shownAs(b.engine, list)).toBe(shown);
    // And a pick after that still wins over both.
    await setListLayout(b.engine, list, 'list');
    await settle([a.engine, b.engine]);
    expect(await shownAs(a.engine, list)).toBe('list');
  });

  it('an app that doesn’t know the record yet keeps it, and reads it once it does', async () => {
    const { server, devices, list } = await setup(2);
    const [a, b] = devices.map((d) => d.engine) as [SyncEngine, SyncEngine];
    await setListLayout(a, list, 'notebook');
    await settle([a, b]);
    // As an app from before keeps a type it doesn't know: unread, the server's version pending.
    const id = await listLayoutRecordId(b, list);
    const server_ = [...server.records.values()].find((r) => r.id === id)!;
    await b.storage.modify(
      [id],
      (cur) => cur && { ...cur, payload: null, synced: null, seq: 0, rev: 0, pending: server_ },
    );
    expect(await shownAs(b, list)).toBeUndefined();
    // Unread, it is still a pick: a choice from before isn't carried over it.
    expect(await moveListLayouts(b, { [list]: 'board' })).toEqual([]);
    // Updated, its next sync reads what it kept.
    await b.sync();
    expect(await shownAs(b, list)).toBe('notebook');
  });

  it('stays when the list goes to the trash, and comes along to its duplicate', async () => {
    const { devices, list } = await setup(1);
    const a = devices[0]!.engine;
    await setListLayout(a, list, 'notebook');
    const { id: copy } = await duplicateList(a, list, { name: 'Trip 2', order: 'a1' });
    expect(await shownAs(a, copy)).toBe('notebook');
    const id = await listLayoutRecordId(a, list);
    await deleteList(a, list);
    // Kept while the list is in the trash, so it shows as before when it comes back.
    expect((await a.storage.get(id))?.payload).toMatchObject({ fields: { layout: 'notebook' } });
    expect(await shownAs(a, list)).toBe('notebook');
    // Purged for good, the list is gone; its mark is left like its other personal ones.
    await purgeList(a, list);
    expect(await a.storage.get(list)).toBeUndefined();
    expect((await a.storage.get(id))?.payload).toMatchObject({ fields: { layout: 'notebook' } });
    expect(await shownAs(a, copy)).toBe('notebook');
  });

  describe('in a list shared with others', () => {
    it("isn't written there, and one a member puts there isn't taken for the user's", async () => {
      const { server, devices, list, device } = await setup(1);
      const a = devices[0]!.engine;
      server.roles.set(list, 'editor');
      await expect(
        a.write(
          { spaceId: list, id: await listLayoutRecordId(a, list), keyId: `${list}:1` },
          () =>
            ({
              type: 'listLayout',
              schema: 4,
              t: a.now(),
              fields: { list, layout: 'board' },
            }) as never,
        ),
      ).rejects.toThrow('belongs in the personal space');
      // What another member can do: push one into the list, encrypted with its key.
      const key = (await a.spaceKey(list, 1))!;
      const id = await listLayoutRecordId(a, list);
      const ciphertext = await encryptJson({ spaceId: list, id, keyId: `${list}:1` }, key, {
        type: 'listLayout',
        schema: 4,
        t: a.now(),
        fields: { list, layout: 'notebook' },
      });
      server.records.set(`${list}/${id}`, {
        space_id: list,
        id,
        key_id: `${list}:1`,
        ciphertext,
        seq: ++server.seq,
      });
      const b = (await device()).engine;
      await settle([b]);
      expect(await shownAs(b, list)).toBeUndefined();
      // The user's own pick is still theirs.
      await setListLayout(b, list, 'board');
      await settle([a, b]);
      expect(await shownAs(a, list)).toBe('board');
    });
  });
});
