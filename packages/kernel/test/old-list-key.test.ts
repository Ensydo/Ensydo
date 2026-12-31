import { describe, expect, it } from 'vitest';
import {
  createItem,
  createList,
  decryptJson,
  deriveIdKey,
  encryptJson,
  inviteToList,
  keyRecordId,
  listOwner,
  makeOwner,
  namedIn,
  parseKeyId,
  project,
  removeFromList,
  sealForUser,
  setFields,
  toBase64,
  trustContact,
  updateItem,
} from '@ensydo/kernel';
import type { ServerRecord, SyncEngine } from '@ensydo/kernel';
import { version, World, type Person } from '../../test-support/src/test-world';

/** 9RlP1tPL: a list's records keep to its newest key. */

async function people(world: World) {
  const all = [];
  for (const name of ['ann', 'bob', 'cy', 'dan']) all.push(await world.user(name));
  return all as [Person, Person, Person, Person];
}

async function invite(ann: Person, list: string, to: Person, role?: 'viewer') {
  await trustContact(ann.engine, to.info, false);
  await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, to.info, role);
}

async function sharedList(ann: Person, members: Person[]) {
  const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
  await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
  await ann.engine.sync();
  for (const p of members) {
    await invite(ann, list, p);
    expect(await p.accept()).toBe(1);
  }
  for (const p of [...members, ann]) await p.housekeeping();
  return list;
}

const remove = async (ann: Person, list: string, who: Person) =>
  removeFromList(ann.s, await ann.lists(), { id: list }, who.id);

const at = (world: World, list: string, id: string) => world.records.get(`${list}/${id}`)!;
/** The record that says someone is in the list */
const memberId = async (ann: Person, list: string, who: Person) =>
  (await ann.engine.storage.bySpace(list)).find(
    ({ payload: p }) => p?.type === 'member' && p.fields.user === who.id,
  )!.id;

const versionAt = (world: World, list: string, id: string) =>
  parseKeyId(at(world, list, id).key_id)!.version;

type Fields = Record<string, unknown>;

/** What the holder of a key makes of a record they once read: its fields changed, just now. */
async function forged(from: ServerRecord, key: Uint8Array, change: Fields): Promise<ServerRecord> {
  const address = { spaceId: from.space_id, id: from.id, keyId: from.key_id };
  const payload = (await decryptJson(address, key, from.ciphertext)) as never;
  const time = later(payload);
  const next = setFields(payload, change as never, () => time);
  return { ...from, ciphertext: await encryptJson(address, key, next) };
}

/** A time after every one in the payload */
function later({ t, ts }: { t: string; ts?: Record<string, string> }) {
  const top = [t, ...Object.values(ts ?? {})].sort().at(-1)!;
  return top.replace(/^\d+/, (n) => String(Number(n) + 5000).padStart(n.length, '0'));
}

/** The server puts a record in place, as if someone had pushed it. */
const plant = (world: World, r: ServerRecord) =>
  world.records.set(`${r.space_id}/${r.id}`, { ...r, seq: ++world.seq });

const titleOf = async (e: SyncEngine, id: string) =>
  project(await e.storage.all()).tasks.get(id)?.title;

const settled = async (e: SyncEngine) => {
  expect(await e.storage.dirty()).toEqual([]);
  expect(await e.storage.pending()).toEqual([]);
};

describe('records under the list’s older key', () => {
  /** Ann's list, Cy taken out; `mark` is Cy's member record as it was before. */
  async function removed() {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy]);
    const id = await memberId(ann, list, cy);
    const mark = at(world, list, id);
    const old = (await cy.engine.spaceKey(list, 1))!;
    return { world, ann, bob, cy, dan, list, id, mark, old };
  }

  /** The server lists Cy again and asks for a new key. */
  async function serverListsAgain(world: World, list: string, ann: Person, cy: Person) {
    world.addMember(list, cy.id);
    world.rekey.set(list, 'again');
    await ann.housekeeping();
    await ann.housekeeping();
    expect(await version(ann, list)).toBeGreaterThan(2);
    expect(world.shares.filter((s) => s.to === cy.id && s.kind === 'key')).toEqual([]);
  }

  it('member records move to the new key at once and stay there', async () => {
    const { world, ann, bob, cy, list, id, mark, old } = await removed();
    await remove(ann, list, cy);
    await ann.engine.sync();
    // Bob hasn't said he holds version 2 yet: tasks stay under version 1, who is in it doesn't.
    expect(versionAt(world, list, id)).toBe(2);
    await bob.housekeeping();
    plant(world, await forged(mark, old, { removed: false }));
    await ann.engine.sync();
    await bob.engine.sync();
    for (const p of [ann, bob]) expect(await namedIn(p.engine, list, cy.id)).toBe(false);
    // The record goes out again under the new key.
    await ann.housekeeping();
    await bob.housekeeping();
    expect(versionAt(world, list, id)).toBe(2);
    await serverListsAgain(world, list, ann, cy);
    await bob.housekeeping();
    await ann.housekeeping();
    for (const p of [ann, bob]) await settled(p.engine);
  });

  it('also while the new key is being made', async () => {
    const { world, ann, cy, list, id, mark, old } = await removed();
    // As soon as the mark reaches the server, under the old key still, it's taken back.
    const back = await forged(mark, old, { removed: false });
    const set = world.records.set.bind(world.records);
    let planted = 0;
    world.records.set = (key, r) => {
      set(key, r);
      if (r.id === id && !planted && versionAt(world, list, id) === 1) {
        planted++;
        set(key, { ...back, seq: ++world.seq });
      }
      return world.records;
    };
    await remove(ann, list, cy);
    await ann.housekeeping();
    expect(planted).toBe(1);
    expect(versionAt(world, list, id)).toBe(2);
    expect(await namedIn(ann.engine, list, cy.id)).toBe(false);
    await serverListsAgain(world, list, ann, cy);
  });

  it('also with an unsent change here', async () => {
    const { world, ann, cy, list, id, mark, old } = await removed();
    await remove(ann, list, cy);
    await ann.engine.storage.modify([id], (cur) => (cur ? { ...cur, dirty: true } : undefined));
    plant(world, await forged(mark, old, { removed: false }));
    await ann.engine.sync();
    expect(await namedIn(ann.engine, list, cy.id)).toBe(false);
    expect(versionAt(world, list, id)).toBe(2);
    await settled(ann.engine);
  });

  it('only a member’s own app says which key they hold', async () => {
    const { world, ann, bob, cy, list, old } = await removed();
    const bobs = await memberId(ann, list, bob);
    const before = at(world, list, bobs);
    await remove(ann, list, cy);
    plant(world, await forged(before, old, { keyVersion: 2 }));
    // Else Ann re-encrypts everything while Bob can't read it yet.
    expect((await ann.housekeeping()).marked).toBe(0);
    await bob.housekeeping();
    expect((await ann.housekeeping()).marked).toBeGreaterThan(0);
    await bob.housekeeping();
    expect(await bob.titles(list)).toEqual(['Milk']);
  });

  it('tasks stay as they are; a viewer keeps theirs and sends nothing', async () => {
    const { world, ann, bob, cy, dan, list, old } = await removed();
    await invite(ann, list, dan, 'viewer');
    expect(await dan.accept()).toBe(1);
    await dan.housekeeping();
    const milk = [...project(await ann.engine.storage.all()).tasks.values()][0]!.id;
    const before = at(world, list, milk);
    await remove(ann, list, cy);
    for (const p of [bob, dan, ann, bob, dan]) await p.housekeeping();
    expect(versionAt(world, list, milk)).toBe(2);
    plant(world, await forged(before, old, { title: 'Poison' }));
    await dan.housekeeping();
    expect(await titleOf(dan.engine, milk)).toBe('Milk');
    await settled(dan.engine);
    await bob.housekeeping();
    expect(versionAt(world, list, milk)).toBe(2);
    for (const p of [ann, bob, dan]) {
      await p.housekeeping();
      expect(await titleOf(p.engine, milk)).toBe('Milk');
      await settled(p.engine);
    }
  });
});

describe('with a viewer in the list', () => {
  /** Ann's list with Bob, and Cy, who was made a viewer; Dan is taken out. */
  async function without() {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy, dan]);
    await ann.s.api.setRole!(list, cy.id, 'viewer');
    for (const p of [ann, bob, cy]) await p.housekeeping();
    const milk = [...project(await ann.engine.storage.all()).tasks.values()][0]!.id;
    return { world, ann, bob, cy, dan, list, milk };
  }

  it('the records wait under the old key until the new one was sent to them', async () => {
    const { world, ann, bob, cy, dan, list, milk } = await without();
    const { shareKey } = ann.s.api;
    ann.s.api.shareKey = async (space, req) => {
      if (req.to === cy.id && req.kind === 'key') throw new TypeError('Failed to fetch');
      return shareKey(space, req);
    };
    await remove(ann, list, dan).catch(() => undefined);
    for (const p of [ann, bob, ann, bob]) await p.housekeeping().catch(() => undefined);
    // Bob holds the new key, Cy doesn't: nothing they'd need it for is only under that.
    expect(versionAt(world, list, milk)).toBe(1);
    await cy.housekeeping();
    expect(await cy.titles(list)).toEqual(['Milk']);

    ann.s.api.shareKey = shareKey;
    for (const p of [ann, bob, ann]) await p.housekeeping();
    // (A new one was made with every try.)
    const newest = await version(ann, list);
    expect(newest).toBeGreaterThan(1);
    expect(versionAt(world, list, milk)).toBe(newest);
    await cy.housekeeping();
    expect(await version(cy, list)).toBe(newest);
    await updateItem(bob.engine, milk, { title: 'Oat milk' });
    await createItem(ann.engine, list, { title: 'Bread', order: 'a1' });
    for (const p of [bob, ann, cy]) await p.housekeeping();
    expect(await cy.titles(list)).toEqual(['Bread', 'Oat milk']);
    await settled(cy.engine);
  });

  it('they read all of it on a new device, and what was written before', async () => {
    const { ann, bob, cy, dan, list } = await without();
    await remove(ann, list, dan);
    for (const p of [ann, bob, cy, ann, bob, cy]) await p.housekeeping();
    const other = await cy.device();
    await cy.housekeeping(other);
    const seen = project(await other.storage.all()).tasks;
    expect([...seen.values()].map((t) => t.title)).toEqual(['Milk']);
    expect((await other.storage.bySpace(list)).every((r) => r.payload && !r.pending)).toBe(true);
  });

  it('nobody but the owner says that everyone has the new key', async () => {
    const { world, ann, bob, dan, list } = await without();
    const id = await memberId(ann, list, ann);
    await remove(ann, list, dan);
    const before = versionAt(world, list, id);
    for (let i = 0; i < 3; i++) await bob.housekeeping();
    expect(versionAt(world, list, id)).toBe(before);
  });
});

describe('honest changes around a new key all arrive', () => {
  it('edits and new tasks written offline under the old key, and one of the same task under the new', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy, dan]);
    const milk = [...project(await ann.engine.storage.all()).tasks.values()][0]!.id;
    const tablet = await bob.device();
    await bob.housekeeping(tablet);
    // The tablet is offline: it renames Milk and adds Eggs under version 1.
    await updateItem(tablet, milk, { title: 'Oat milk' });
    const eggs = await createItem(tablet, list, { title: 'Eggs', order: 'a1' });
    await remove(ann, list, cy);
    // Dan, without version 2 yet, adds Bread and changes Milk as well.
    const bread = await createItem(dan.engine, list, { title: 'Bread', order: 'a2' });
    await updateItem(dan.engine, milk, { priority: 1 });
    await dan.engine.sync();
    expect(versionAt(world, list, bread)).toBe(1);
    // Ann has an unsent change of Milk under version 2 that meets Dan's under version 1.
    await updateItem(ann.engine, milk, { body: 'two' });
    for (let i = 0; i < 3; i++) {
      for (const p of [ann, bob, dan]) await p.housekeeping();
      await bob.housekeeping(tablet);
    }
    expect(versionAt(world, list, milk)).toBe(2);
    for (const e of [ann.engine, bob.engine, dan.engine, tablet]) {
      await e.sync();
      const { tasks } = project(await e.storage.all());
      expect(tasks.get(milk)).toMatchObject({ title: 'Oat milk', body: 'two', priority: 1 });
      expect(tasks.get(eggs)?.title).toBe('Eggs');
      expect(tasks.get(bread)?.title).toBe('Bread');
      await settled(e);
    }
  });

  it('a task that arrives under the old key long after goes under the new one too', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy, dan]);
    const tablet = await bob.device();
    await bob.housekeeping(tablet);
    await remove(ann, list, cy);
    for (let i = 0; i < 3; i++) for (const p of [ann, bob, dan]) await p.housekeeping();
    // Bob's tablet was offline all along; an older app, it sends what it wrote as it is.
    const eggs = await createItem(tablet, list, { title: 'Eggs', order: 'a1' });
    const { payload, keyId } = (await tablet.storage.get(eggs))!;
    expect(parseKeyId(keyId)!.version).toBe(1);
    const key = (await tablet.spaceKey(list, 1))!;
    plant(world, {
      space_id: list,
      id: eggs,
      key_id: keyId,
      seq: 0,
      ciphertext: await encryptJson({ spaceId: list, id: eggs, keyId }, key, payload!),
    });
    // Whoever was taken out holds the old key: nothing stays readable with it.
    await ann.housekeeping();
    expect(versionAt(world, list, eggs)).toBe(2);
    await dan.housekeeping();
    expect((await dan.titles(list)).sort()).toEqual(['Eggs', 'Milk']);
  });

  it('someone whose invitation is from before it still joins, says who they are and gets it', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy]);
    await invite(ann, list, dan);
    await remove(ann, list, cy);
    // Dan reads his own record with the invitation's key: it stays under that one.
    expect(versionAt(world, list, await memberId(ann, list, dan))).toBe(1);
    expect(await dan.accept()).toBe(1);
    for (let i = 0; i < 3; i++) for (const p of [dan, ann, bob]) await p.housekeeping();
    expect(await version(dan, list)).toBe(2);
    expect(await dan.titles(list)).toEqual(['Milk']);
    for (const p of [ann, bob, dan]) await settled(p.engine);
  });
});

describe('someone invited around a new key gets it', () => {
  /** Ann takes Cy out; `during` runs right after the server told her who's in the list. */
  async function removeWhile(ann: Person, list: string, cy: Person, during: () => Promise<void>) {
    let done = false;
    const api = {
      ...ann.s.api,
      members: async (id: string) => {
        const res = await ann.s.api.members(id);
        if (!done) {
          done = true;
          await during();
        }
        return res;
      },
    };
    await removeFromList({ ...ann.s, api }, await ann.lists(), { id: list }, cy.id);
  }

  const settle = async (people: Person[]) => {
    for (let i = 0; i < 4; i++) for (const p of people) await p.housekeeping();
  };

  /** Dan joins, reads what's written from now on and is in the list for everyone. */
  async function joins(ann: Person, bob: Person, dan: Person, list: string) {
    expect(await dan.accept()).toBe(1);
    await createItem(ann.engine, list, { title: 'New', order: 'a1' });
    await settle([dan, ann, bob]);
    expect(await version(dan, list)).toBe(await version(ann, list));
    expect((await dan.titles(list)).sort()).toEqual(['Milk', 'New']);
    for (const p of [ann, bob, dan]) {
      expect(await namedIn(p.engine, list, dan.id)).toBe(true);
      await settled(p.engine);
    }
  }

  it.each(['an editor', 'the owner on another device', 'the owner on this device'])(
    'invited by %s while it’s being made',
    async (by) => {
      const world = new World();
      const [ann, bob, cy, dan] = await people(world);
      const list = await sharedList(ann, [bob, cy]);
      const laptop = await ann.device();
      await ann.housekeeping(laptop);
      const from = by === 'an editor' ? bob : ann;
      const engine =
        by === 'an editor' ? bob.engine : by.endsWith('this device') ? ann.engine : laptop;
      await removeWhile(ann, list, cy, async () => {
        await trustContact(engine, dan.info, false);
        const lists = project(await engine.storage.all()).lists;
        await inviteToList({ ...from.s, engine }, lists, { id: list, name: 'Groceries' }, dan.info);
        await engine.sync();
      });
      expect(await namedIn(ann.engine, list, cy.id)).toBe(false);
      await joins(ann, bob, dan, list);
    },
  );

  it('invited again, by an editor without the new key, after the invitation was taken back', async () => {
    const world = new World();
    const [ann, bob, , dan] = await people(world);
    const list = await sharedList(ann, [bob]);
    await invite(ann, list, dan);
    await ann.engine.sync();
    await bob.housekeeping();
    await remove(ann, list, dan);
    await ann.engine.sync();
    // Bob can't read yet that Dan was taken out.
    await invite(bob, list, dan);
    await bob.engine.sync();
    await joins(ann, bob, dan, list);
  });

  it('invited again, by someone who joined with an invitation from before the new key', async () => {
    const world = new World();
    const [ann, bob, , dan] = await people(world);
    const list = await sharedList(ann, [dan]);
    await invite(ann, list, bob);
    await remove(ann, list, dan);
    await ann.housekeeping();
    await dan.housekeeping();
    expect(await bob.accept()).toBe(1);
    // Bob never saw what the list says about Dan: it's under the key he doesn't have yet.
    await invite(bob, list, dan);
    await bob.engine.sync();
    await joins(ann, bob, dan, list);
  });

  it('while someone else hasn’t answered their invitation', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const eve = await world.user('eve');
    const list = await sharedList(ann, [bob, cy]);
    await invite(ann, list, dan);
    await invite(ann, list, eve);
    await remove(ann, list, cy);
    expect(await dan.accept()).toBe(1);
    await settle([dan, ann, bob]);
    expect(await version(dan, list)).toBe(2);
  });

  it('whoever was taken out stays out, even if the server lists them meanwhile', async () => {
    const world = new World();
    const [ann, bob, cy] = await people(world);
    const list = await sharedList(ann, [bob, cy]);
    await removeWhile(ann, list, cy, () => {
      const remove = world.spaces.get(list)!.delete.bind(world.spaces.get(list));
      world.spaces.get(list)!.delete = (id) => id !== cy.id && remove(id);
      return Promise.resolve();
    });
    await settle([ann, bob]);
    expect(await namedIn(ann.engine, list, cy.id)).toBe(false);
    expect(world.shares.filter((s) => s.to === cy.id && s.kind === 'key')).toEqual([]);
  });
});

it('a server put back to before the new key gets every change again', async () => {
  const world = new World();
  world.epoch = 'a';
  const [ann, bob, cy, dan] = await people(world);
  const list = await sharedList(ann, [bob, cy]);
  await invite(ann, list, dan, 'viewer');
  await dan.accept();
  for (const p of [ann, bob, dan]) await p.housekeeping();
  const milk = [...project(await ann.engine.storage.all()).tasks.values()][0]!.id;
  const dump = {
    records: new Map(world.records),
    fixed: new Set(world.fixed),
    seq: world.seq,
    spaces: new Map([...world.spaces].map(([id, m]) => [id, new Map(m)])),
  };
  await remove(ann, list, cy);
  for (let i = 0; i < 3; i++) for (const p of [bob, dan, ann]) await p.housekeeping();
  await updateItem(bob.engine, milk, { title: 'Oat milk' });
  await bob.engine.sync();
  await updateItem(ann.engine, milk, { body: 'two' });
  Object.assign(world, dump, { epoch: 'b' });
  for (let i = 0; i < 4; i++) for (const p of [dan, bob, ann]) await p.housekeeping();
  for (const p of [ann, bob, dan]) {
    const { tasks } = project(await p.engine.storage.all());
    expect(tasks.get(milk)).toMatchObject({ title: 'Oat milk', body: 'two' });
    await settled(p.engine);
  }
});

describe('a device with only the older key gets the new one from a new owner', () => {
  const settle = async (people: Person[]) => {
    for (let i = 0; i < 4; i++) for (const p of people) await p.housekeeping();
  };

  /** Dan's app holds the newest key and reads what's written under it. */
  async function reads(owner: Person, dan: Person, engine: SyncEngine, list: string) {
    for (let i = 0; i < 4; i++) {
      await dan.housekeeping(engine);
      await owner.housekeeping();
    }
    const id = await createItem(owner.engine, list, { title: 'New', order: 'a5' });
    await owner.engine.sync();
    await dan.housekeeping(engine);
    expect(await version({ ...dan, engine }, list)).toBe(await version(owner, list));
    expect(await titleOf(engine, id)).toBe('New');
  }

  it('signing in after the owner deleted their account', async () => {
    const world = new World();
    const [ann, bob, , dan] = await people(world);
    const list = await sharedList(ann, [bob, dan]);
    await settle([ann, bob, dan]);
    world.deleteUser(ann.id, bob.id);
    await settle([bob]);
    expect(await version(bob, list)).toBe(2);
    await reads(bob, dan, await dan.device(), list);
  });

  it('signing in after a handover, once the new owner took someone out', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy, dan]);
    await settle([ann, bob, cy, dan]);
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    await settle([bob, ann]);
    await remove(bob, list, cy);
    await reads(bob, dan, await dan.device(), list);
  });

  it('joining after the owner deleted their account', async () => {
    const world = new World();
    const [ann, bob, , dan] = await people(world);
    const list = await sharedList(ann, [bob]);
    await invite(bob, list, dan);
    await bob.engine.sync();
    world.deleteUser(ann.id, bob.id);
    await settle([bob]);
    expect(await version(bob, list)).toBe(2);
    expect(await dan.accept()).toBe(1);
    await reads(bob, dan, dan.engine, list);
  });
});

describe('handovers and key versions', () => {
  const sealed = async (from: Person, to: Person, message: object) =>
    sealForUser(message, to.info, (await from.engine.identity()).secretKey);

  const handover = async (from: Person, heir: Person, list: string, v: number) => ({
    spaceId: list,
    version: v,
    key: await toBase64((await from.engine.spaceKey(list, v))!),
    owner: { id: heir.id, publicKey: heir.info.publicKey },
  });

  it('a new device goes by the newest version its owner sent', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy, dan]);
    const old = await sealed(ann, bob, await handover(ann, dan, list, 1));
    await remove(ann, list, cy);
    await bob.housekeeping();
    // Bob's new tablet, before it has his record of version 2.
    const v2 = await keyRecordId(await deriveIdKey(bob.masterKey), list, 2);
    const rec = at(world, bob.id, v2);
    world.records.delete(`${bob.id}/${v2}`);
    const tablet = await bob.device();
    await bob.housekeeping(tablet);
    world.send(ann.id, bob.id, list, 'key', old);
    await bob.housekeeping(tablet);
    expect(await listOwner(tablet, list)).toEqual({ user: ann.id, next: null });
    plant(world, rec);
    await bob.housekeeping(tablet);
    expect(await version({ engine: tablet } as Person, list)).toBe(2);
  });

  it('the version an editor’s invitation names isn’t taken for the owner’s word', async () => {
    const world = new World();
    const [ann, bob, , dan] = await people(world);
    const list = await sharedList(ann, [bob]);
    const seen = async (p: Person) => {
      const r = (await p.engine.storage.all()).find(
        ({ payload: x }) => x?.type === 'owner' && x.fields.list === list,
      );
      return r?.payload?.type === 'owner' ? r.payload.fields.seen : undefined;
    };
    await invite(bob, list, dan);
    expect(await dan.accept()).toBe(1);
    expect(await listOwner(dan.engine, list)).toEqual({ user: ann.id, next: null });
    expect(await seen(dan)).toBeUndefined();
    // The owner's own invitation is.
    expect(await seen(bob)).toBe(1);
  });

  it('a real one still does', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = await people(world);
    const list = await sharedList(ann, [bob, cy, dan]);
    await remove(ann, list, cy);
    await bob.housekeeping();
    world.send(
      ann.id,
      bob.id,
      list,
      'key',
      await sealed(ann, bob, await handover(ann, dan, list, 2)),
    );
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: dan.id });
  });
});
