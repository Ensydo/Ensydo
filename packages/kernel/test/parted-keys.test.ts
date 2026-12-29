import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createItem,
  createList,
  inviteToList,
  leaveList,
  makeOwner,
  memberRecordId,
  parseKeyId,
  rekeyLists,
  rotateListKey,
  setFields,
  trustContact,
  updateItem,
  vouch,
} from '@ensydo/kernel';
import { version, World, type Person } from '../../test-support/src/test-world';

/**
 * Lists with two keys of one version (2UISYvKQ), as apps up to 0.716 left them: the new owner made
 * a version 2 of their own while the old owner's waited on the server. Each half of the list can't
 * read what the other writes. Up-to-date apps mend that by themselves (3ogqgHkQ).
 */
describe('a list with two keys of one version mends itself (3ogqgHkQ)', () => {
  afterEach(() => vi.useRealTimers());

  /** Ann and Cy hold Ann's version 2, Bob, the owner now, his own. */
  async function parted() {
    const world = new World();
    const ann = await world.user('ann');
    const bob = await world.user('bob');
    const cy = await world.user('cy');
    const dan = await world.user('dan');
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    const milk = await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    for (const p of [bob, cy, dan]) {
      await trustContact(ann.engine, p.info, false);
      await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, p.info);
      expect(await p.accept()).toBe(1);
    }
    await ann.engine.sync();
    for (const p of [bob, cy, dan]) await p.housekeeping();
    await leaveList(dan.s, await dan.lists(), { id: list });
    await ann.housekeeping();
    await cy.housekeeping();
    await createItem(ann.engine, list, { title: 'From Ann', order: 'a1' });
    await ann.engine.sync();
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    // The old app: makes a version without looking at what waits.
    await bob.engine.sync();
    const blind = { ...bob.s, api: { ...bob.s.api, getShares: () => Promise.resolve([]) } };
    await rotateListKey(blind, list);
    await createItem(bob.engine, list, { title: 'From Bob', order: 'a2' });
    await bob.engine.sync();
    for (const p of [ann, cy, bob]) await p.engine.sync();
    expect([await version(ann, list), await version(bob, list)]).toEqual([2, 2]);
    expect(await ann.titles(list)).toEqual(['From Ann', 'Milk']);
    expect(await cy.titles(list)).toEqual(['From Ann', 'Milk']);
    expect(await bob.titles(list)).toEqual(['From Bob', 'Milk']);
    return { world, ann, bob, cy, list, milk };
  }

  /** What the apps do after their syncs, a few times over. */
  const rounds = async (people: Person[], n = 5) => {
    for (let i = 0; i < n; i++) for (const p of people) await p.housekeeping();
  };
  const unread = async (p: Person, list: string) => {
    await p.engine.sync();
    return (await p.engine.storage.bySpace(list)).filter((r) => r.pending).length;
  };
  /** The key versions the server's records of the list are under. */
  const versions = (world: World, list: string) => [
    ...new Set(
      [...world.records.values()]
        .filter((r) => r.space_id === list && r.ciphertext)
        .map((r) => parseKeyId(r.key_id)?.version),
    ),
  ];
  const all = ['From Ann', 'From Bob', 'Milk'];

  it('everyone reads everything again, with one new version', async () => {
    const { ann, bob, cy, list } = await parted();
    await rounds([ann, bob, cy]);
    for (const p of [ann, bob, cy]) {
      expect(await p.titles(list)).toEqual(all);
      expect(await unread(p, list)).toBe(0);
      expect(await version(p, list)).toBe(3);
    }
  });

  it('also when the one who wrote it is away: another member writes it again', async () => {
    const { ann, bob, cy, list } = await parted();
    await rounds([bob, cy]);
    expect(await bob.titles(list)).toEqual(all);
    expect(await cy.titles(list)).toEqual(all);
    // Back later, their app just takes what's there.
    await rounds([ann, bob, cy], 2);
    expect(await ann.titles(list)).toEqual(all);
    expect(await unread(ann, list)).toBe(0);
  });

  it('keeps what both sides changed and couldn’t send meanwhile', async () => {
    const { ann, bob, cy, list, milk } = await parted();
    await updateItem(ann.engine, milk, { title: 'Oat milk' });
    await ann.engine.sync();
    await updateItem(bob.engine, milk, { notes: 'Two bottles' });
    await bob.engine.sync();
    await createItem(cy.engine, list, { title: 'From Cy', order: 'a3' });
    await rounds([bob, ann, cy]);
    for (const p of [ann, bob, cy]) {
      expect(await p.titles(list)).toEqual(['From Ann', 'From Bob', 'From Cy', 'Oat milk']);
      const item = (await p.engine.storage.get(milk))?.payload as { fields: { notes?: string } };
      expect(JSON.stringify(item.fields.notes)).toContain('Two bottles');
      expect(await unread(p, list)).toBe(0);
    }
  });

  it('the new owner’s app makes the new version by itself, whatever the others can say', async () => {
    const { bob, list } = await parted();
    // (It says so: the apps send what's under it at once.)
    expect([await rekeyLists(bob.s), await rekeyLists(bob.s)]).toEqual([1, 0]);
    expect(await version(bob, list)).toBe(3);
  });

  it('doesn’t write over what it can’t read', async () => {
    const { world, ann, bob, list, milk } = await parted();
    await updateItem(ann.engine, milk, { title: 'Oat milk' });
    await ann.engine.sync();
    await bob.engine.sync();
    const before = world.records.get(`${list}/${milk}`)!;
    expect(parseKeyId(before.key_id)?.version).toBe(2);
    // Bob has the old text, and Ann's version waits for a key.
    expect(await bob.titles(list)).toContain('Milk');
    await rounds([bob], 3);
    expect(world.records.get(`${list}/${milk}`)).toEqual(before);
  });

  it('a device that saw none of it writes its half again once asked', async () => {
    const { ann, bob, cy, list } = await parted();
    await rounds([bob], 2);
    // New devices of Ann's and Cy's: what Bob wrote is under version 3 by now.
    const fresh = [await ann.device(), await cy.device()];
    const on = [ann, cy];
    await ann.housekeeping(fresh[0]);
    expect(await bob.titles(list)).not.toContain('From Ann');
    for (let i = 0; i < 5; i++) {
      await bob.housekeeping();
      for (const [n, p] of on.entries()) await p.housekeeping(fresh[n]);
    }
    expect(await bob.titles(list)).toEqual(all);
    expect(await unread(bob, list)).toBe(0);
  });

  it('a new device still takes the new version after the others wrote the rest again', async () => {
    const { world, ann, bob, cy, list } = await parted();
    await rounds([bob, ann], 4);
    // Cy hasn't taken version 3 and knows Bob only as whom the list is going to: they take it
    // because the list names Bob, so its own and its member records stay readable until then.
    const mine = await cy.device();
    await cy.housekeeping(mine);
    await cy.housekeeping(mine);
    expect(parseKeyId((await mine.currentKeyId(list)) ?? '')?.version).toBe(3);
    for (let i = 0; i < 4; i++) {
      await bob.housekeeping();
      await ann.housekeeping();
      await cy.housekeeping(mine);
    }
    expect(versions(world, list)).toEqual([3]);
  });

  it('also when someone who asked owns the list since', async () => {
    const { ann, bob, cy, list } = await parted();
    await rounds([bob, ann], 2);
    // Ann asked for Bob's half. The list goes to her while Cy is still away.
    await makeOwner(bob.s, await bob.lists(), { id: list }, ann.id);
    await rounds([bob, ann], 4);
    const mine = await cy.device();
    for (let i = 0; i < 3; i++) await cy.housekeeping(mine);
    const newest = await version(ann, list);
    expect(parseKeyId((await mine.currentKeyId(list)) ?? '')?.version).toBe(newest);
    await rounds([ann, bob], 2);
    await cy.housekeeping(mine);
    const titles = (await mine.storage.bySpace(list)).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields.title] : [],
    );
    expect(titles.sort()).toEqual(all);
  });

  it('does nothing for someone taken out who asks', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await ann.engine.sync();
    for (const p of [bob, cy]) {
      await trustContact(ann.engine, p.info, false);
      await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, p.info);
      expect(await p.accept()).toBe(1);
    }
    await rounds([ann, bob, cy], 3);
    const milk = await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    await rotateListKey(ann.s, list);
    await rounds([bob], 1);
    // Cy hasn't taken the new version, so the item waits; Bob is asked by who asks.
    const ask = async (user: Person, removed: boolean) => {
      const id = await memberRecordId((await bob.engine.listIdKey(list))!, user.id);
      await bob.engine.write(
        { spaceId: list, id, keyId: (await bob.engine.currentKeyId(list))! },
        (cur) => setFields(cur as never, { rewrite: 2, removed } as never, bob.engine.editClock()),
      );
      await bob.engine.sync();
      await ann.engine.sync();
      await ann.housekeeping();
    };
    const at = () => parseKeyId(world.records.get(`${list}/${milk}`)!.key_id)?.version;
    await ask(cy, true);
    expect(at()).toBe(1);
    await ask(cy, false);
    expect(at()).toBe(2);
  });

  it('does nothing for someone the server put in, whom the list doesn’t name', async () => {
    const { world, ann, bob, cy, list, milk } = await parted();
    await rounds([ann, bob, cy]);
    const eve = await world.user('eve');
    world.addMember(list, eve.id);
    world.mark(list);
    // Cy hasn't taken version 4, so what's under 3 waits; a record in Eve's name asks for it.
    await rounds([bob, ann], 1);
    const names = async (publicKey: string) => {
      await vouch(ann.engine, list, { ...eve.info, publicKey }, false);
      const id = await memberRecordId((await ann.engine.listIdKey(list))!, eve.id);
      await ann.engine.write(
        { spaceId: list, id, keyId: (await ann.engine.currentKeyId(list))! },
        (cur) => setFields(cur as never, { rewrite: 4 } as never, ann.engine.editClock()),
      );
      await rounds([ann, bob], 2);
    };
    const milks = () => parseKeyId(world.records.get(`${list}/${milk}`)!.key_id)?.version;
    await names(cy.info.publicKey);
    expect(await version(ann, list)).toBe(4);
    expect(milks()).toBe(3);
    await names(eve.info.publicKey);
    expect(milks()).toBe(4);
  });

  it('a list renamed on one side has its new name everywhere', async () => {
    const { ann, bob, cy, list } = await parted();
    const rename = (p: Person, name: string) =>
      p.engine
        .currentKeyId(list)
        .then((keyId) =>
          p.engine.write({ spaceId: list, id: list, keyId: keyId! }, (cur) =>
            setFields(cur as never, { name } as never, p.engine.editClock()),
          ),
        );
    await rename(ann, 'Shopping');
    await ann.engine.sync();
    await rounds([bob, cy, ann], 6);
    for (const p of [ann, bob, cy]) {
      expect((await p.lists()).find((l) => l.id === list)?.name).toBe('Shopping');
      expect(await unread(p, list)).toBe(0);
    }
  });

  it('asks once: a later new version waits for everyone again, as always', async () => {
    const { world, ann, bob, cy, list } = await parted();
    await rounds([ann, bob, cy]);
    expect(versions(world, list)).toEqual([3]);
    world.mark(list);
    // Cy hasn't taken version 4, so nobody writes the rest again under it.
    await rounds([bob, ann], 3);
    expect(await version(ann, list)).toBe(4);
    expect(versions(world, list)).toContain(3);
    await rounds([cy, bob, ann], 3);
    expect(versions(world, list)).toEqual([4]);
  });

  it('a new version that couldn’t be made comes with the next sync, not a day later', async () => {
    const { bob, list } = await parted();
    const { members } = bob.s.api;
    bob.s.api.members = () => Promise.reject(new TypeError('fetch failed'));
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
    bob.s.api.members = members;
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(3);
  });

  it('a record nobody can open doesn’t ask for one new version after the other', async () => {
    const { world, ann, bob, cy, list, milk } = await parted();
    await rounds([ann, bob, cy]);
    const spoil = async () => {
      const id = await createItem(ann.engine, list, { title: 'Spoilt', order: 'a5' });
      await ann.engine.sync();
      const at = `${list}/${id}`;
      const r = world.records.get(at)!;
      const other = world.records.get(`${list}/${milk}`)!;
      world.records.set(at, { ...r, seq: ++world.seq, ciphertext: other.ciphertext });
    };
    // Bob's device made one for this list just now: not again today, also not started again.
    await spoil();
    await rounds([bob, cy, ann]);
    expect(await version(bob, list)).toBe(3);
    // A device that hasn't yet makes one, and then none until something else doesn't open.
    for (let n = 0; n < 2; n++) {
      const other = await bob.device();
      for (let i = 0; i < 4; i++) await bob.housekeeping(other);
      expect(parseKeyId((await other.currentKeyId(list)) ?? '')?.version).toBe(4);
    }
    await rounds([bob, cy, ann]);
    expect(await cy.titles(list)).toEqual(expect.arrayContaining(all));

    // Bob's own device looks again a day after it last did.
    const newest = (await version(bob, list))!;
    await spoil();
    await rounds([bob]);
    expect(await version(bob, list)).toBe(newest);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 25 * 60 * 60 * 1000 });
    await rounds([bob]);
    expect(await version(bob, list)).toBe(newest + 1);
  });
});
