import { describe, expect, it } from 'vitest';
import {
  createItem,
  createList,
  generateKey,
  inviteToList,
  leaveList,
  MemoryStorage,
  rekeyLists,
  removeFromList,
  SyncEngine,
  rotateSpaceKey,
  trustContact,
  vouch,
} from '@ensydo/kernel';
import type { SharingApi } from '@ensydo/kernel';
import { deriveIdentity } from '@ensydo/kernel';
import { World } from '../../test-support/src/test-world';

/** Someone invited to a list again while another device of its owner makes the key for their
 * leaving (7sJk3b7t): back in only by the owner's own word, not the server's or theirs. */
describe('invited again', () => {
  const tick = () => new Promise((r) => setTimeout(r, 3));

  /** Ann's list with Bob in it, and a second device of Ann's */
  async function shared({ clock }: { clock?: () => number } = {}) {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    await trustContact(ann.engine, bob.info, false);
    const invite = async () =>
      inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, bob.info);
    await invite();
    expect(await bob.accept()).toBe(1);
    await bob.housekeeping();
    await ann.housekeeping();
    const second = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: world.transport(ann.id),
      userId: ann.id,
      masterKey: ann.masterKey,
      historyHoldMs: 0,
      ...(clock && { clock }),
    });
    await second.sync();
    /** All devices sync a few times; then whether Bob reads what Ann writes from now on */
    const bobReads = async (another = second) => {
      for (let i = 0; i < 4; i++) {
        await ann.housekeeping();
        await ann.housekeeping(another);
        await bob.housekeeping();
      }
      await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
      await ann.housekeeping();
      await bob.housekeeping();
      return (await bob.titles(list)).includes('Eggs');
    };
    /** Bob leaves; the second device makes the new key, and `meanwhile` runs once it has asked
     * who is in the list */
    const leaves = async (meanwhile: () => Promise<unknown>) => {
      await leaveList(bob.s, await bob.lists(), { id: list });
      await second.sync();
      await bob.housekeeping();
      let done = false;
      const api: SharingApi = {
        ...ann.s.api,
        members: async (id) => {
          const res = await ann.s.api.members(id);
          if (!done) {
            done = true;
            await tick();
            await meanwhile();
          }
          return res;
        },
      };
      expect(await rekeyLists({ ...ann.s, api, engine: second })).toBe(1);
      expect(done).toBe(true);
      await second.sync();
    };
    return { world, ann, bob, list, second, invite, bobReads, leaves };
  }

  it('while the other device makes the new key: they read what comes after', async () => {
    const { bob, invite, leaves, bobReads, list } = await shared();
    await leaves(invite);
    expect(await bob.accept()).toBe(1);
    expect(await bobReads()).toBe(true);
    expect(await bob.titles(list)).toEqual(['Eggs', 'Milk']);
  });

  it('after the new key: they read what comes after', async () => {
    const { bob, invite, leaves, bobReads } = await shared();
    await leaves(async () => undefined);
    await invite();
    expect(await bob.accept()).toBe(1);
    expect(await bobReads()).toBe(true);
  });

  it('left, and the server says they are still in it: no key', async () => {
    const { world, bob, list, leaves, bobReads } = await shared();
    await leaves(async () => undefined);
    world.addMember(list, bob.id);
    expect(await bobReads()).toBe(false);
  });

  it.each([
    ['', 0],
    [' on a device whose clock is an hour slow', -3_600_000],
  ])('taken out%s, and the server says they are still in it: no key', async (_, off) => {
    const { world, ann, bob, list, second, bobReads } = await shared({
      clock: () => Date.now() + off,
    });
    const on = { ...ann.s, engine: second };
    expect(await removeFromList(on, await ann.lists(), { id: list }, bob.id)).toBe(true);
    await second.sync();
    world.addMember(list, bob.id);
    expect(await bobReads()).toBe(false);
  });

  it('invited again, taken out again: no key', async () => {
    const { world, ann, bob, list, invite, leaves, bobReads } = await shared();
    await leaves(invite);
    expect(await bob.accept()).toBe(1);
    await ann.engine.sync();
    await removeFromList(ann.s, await ann.lists(), { id: list }, bob.id);
    world.addMember(list, bob.id);
    expect(await bobReads()).toBe(false);
  });

  it('invited again, left again before the new key: no key', async () => {
    const { world, bob, list, invite, leaves, bobReads } = await shared();
    await leaves(invite);
    expect(await bob.accept()).toBe(1);
    await leaves(async () => undefined);
    world.addMember(list, bob.id);
    expect(await bobReads()).toBe(false);
  });

  it('with another key than they were invited with: no key', async () => {
    const { world, bob, invite, leaves, bobReads } = await shared();
    await leaves(invite);
    expect(await bob.accept()).toBe(1);
    const { publicKey } = await deriveIdentity(await generateKey());
    world.users.set(bob.id, { ...bob.info, publicKey });
    expect(await bobReads()).toBe(false);
    expect(world.shares.some((s) => s.to === bob.id && s.kind === 'key')).toBe(false);
  });

  it('withdrawn before they joined: the server naming them later gets them no key', async () => {
    const { world, ann, bob, list, invite, leaves, bobReads } = await shared();
    await leaves(invite);
    await ann.engine.sync();
    await removeFromList(ann.s, await ann.lists(), { id: list }, bob.id);
    world.addMember(list, bob.id);
    expect(await bobReads()).toBe(false);
  });

  it.each([
    ['taken out', false],
    ['invited again, taken out', true],
  ])(
    '%s, the app closed before it could sync, and the server says they are still in it: no key',
    async (_, twice) => {
      const { world, ann, bob, list, invite, leaves, bobReads } = await shared();
      if (twice) {
        await leaves(invite);
        expect(await bob.accept()).toBe(1);
        await ann.engine.sync();
      }
      const storage = new MemoryStorage();
      const online = world.transport(ann.id);
      let cut = false;
      const offline = async () => {
        throw new Error('offline');
      };
      const device = async (transport: typeof online) =>
        SyncEngine.create({
          storage,
          transport,
          userId: ann.id,
          masterKey: ann.masterKey,
          historyHoldMs: 0,
        });
      const engine = await device({
        ...online,
        pull: async (...a) => (cut ? offline() : online.pull(...a)),
        push: async (...a) => (cut ? offline() : online.push(...a)),
      });
      await engine.sync();
      const api: SharingApi = {
        ...ann.s.api,
        removeMember: async (space, user) => {
          await ann.s.api.removeMember(space, user);
          cut = true;
        },
      };
      await expect(
        removeFromList({ ...ann.s, api, engine }, await ann.lists(), { id: list }, bob.id),
      ).rejects.toThrow('offline');
      world.addMember(list, bob.id);
      // Opened again, with a connection.
      const again = await device(online);
      await ann.housekeeping(again);
      expect(await bobReads(again)).toBe(false);
    },
  );

  it('invited again, then taken out by an app that only marks the list, before the new key: no key', async () => {
    const { world, ann, bob, list, invite, leaves, bobReads } = await shared();
    await leaves(invite);
    expect(await bob.accept()).toBe(1);
    await ann.engine.sync();
    await ann.s.api.removeMember(list, bob.id);
    await vouch(ann.engine, list, bob.info, true);
    await ann.engine.sync();
    expect(await rekeyLists(ann.s)).toBe(1);
    world.addMember(list, bob.id);
    expect(await bobReads()).toBe(false);
  });

  it('invited again, then taken out by an app that only marks the list, once they had the new key: no key', async () => {
    const { world, ann, bob, list, invite, leaves, bobReads } = await shared();
    await leaves(invite);
    expect(await bob.accept()).toBe(1);
    expect(await bobReads()).toBe(true);
    await vouch(ann.engine, list, bob.info, true);
    await rotateSpaceKey(ann.engine, list);
    await createItem(ann.engine, list, { title: 'Tea', order: 'a2' });
    await ann.housekeeping();
    for (let i = 0; i < 3; i++) {
      await ann.housekeeping();
      await bob.housekeeping();
    }
    expect(world.roleOf(list, bob.id)).toBe('editor');
    expect(await bob.titles(list)).not.toContain('Tea');
  });
});
