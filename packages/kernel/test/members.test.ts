import { describe, expect, it, vi } from 'vitest';
import { joinList, KeyConflictError, receiveShares } from '@ensydo/kernel';
import { fromBase64, toBase64 } from '@ensydo/kernel';
import { newId } from '@ensydo/kernel';
import {
  contactRecordId,
  deriveIdentity,
  deriveIdKey,
  generateKey,
  keyRecordId,
  ownerRecordId,
  personalAreaId,
  profileKeyRecordId,
  sealForUser,
} from '@ensydo/kernel';
import { listOwner, namedIn, vouch, vouched } from '@ensydo/kernel';
import { oldPersonalAreaIds } from '@ensydo/kernel';
import {
  completePendingInvites,
  createArea,
  ensurePersonalArea,
  foldAreas,
  foldPlan,
  invitedDone,
  inviteToList,
  leaveList,
  makeOwner,
  nestList,
  noteInvited,
  reencryptLists,
  rekeyLists,
  removeFromList,
  rotateListKey,
  setRole,
} from '@ensydo/kernel';
import type { SpaceRole, UserInfo, ViewLinkCreate, ViewLinkInfo } from '../src/types/protocol';
import { MAX_SHARE_SEALED } from '@ensydo/kernel';
import {
  createComment,
  createItem,
  createList,
  moveTree,
  updateItem,
  updateList,
} from '@ensydo/kernel';
import { setFields } from '@ensydo/kernel';
import { PAYLOAD_SCHEMA } from '@ensydo/kernel';
import {
  BadShareError,
  checkKey,
  ensureProfile,
  getContact,
  openSpaceKey,
  peekKey,
  rotateSpaceKey,
  sealSpaceKey,
  storeSpaceKey,
  trustContact,
  updateProfile,
} from '@ensydo/kernel';
import { parseKeyId, spaceKeyId, SyncEngine } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';
import { areaGroups } from '@ensydo/kernel';
import { createViewLink, viewLinkOf } from '@ensydo/kernel';
import type { LinkSharer } from '../src/types/view-links';
import { oldIdentity, version, World, type Person } from '../../test-support/src/test-world';

/** Ann's list with a task, shared with the people given (who accept). */
async function sharedList(world: World, ann: Person, people: Person[]) {
  const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
  await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
  await ann.engine.sync();
  for (const p of people) {
    await trustContact(ann.engine, p.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, p.info);
    expect(await p.accept()).toBe(1);
  }
  await ann.engine.sync();
  return list;
}

describe('someone invited after a key rotation', () => {
  it('reads what was written before it and can write', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob]);
    // Removing Bob makes version 2; Eggs is written under it.
    await removeFromList(ann.s, await ann.lists(), { id: list }, bob.id);
    expect(await version(ann, list)).toBe(2);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();

    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, cy.info);
    expect(await cy.accept()).toBe(1);
    // Before, Cy got only version 2: Milk stayed unreadable, and with no version 1 Cy's
    // device found no key to write with at all.
    expect(await cy.titles(list)).toEqual(['Eggs', 'Milk']);
    expect(await version(cy, list)).toBe(2);
    await createItem(cy.engine, list, { title: 'Bread', order: 'a2' });
    await cy.engine.sync();
    await ann.engine.sync();
    expect(await ann.titles(list)).toEqual(['Bread', 'Eggs', 'Milk']);
  });

  it('gets as many old keys as fit, the newest always', async () => {
    const world = new World();
    const [ann, cy] = [await world.user('ann'), await world.user('cy')];
    const list = await newId();
    for (let v = 1; v <= 600; v++)
      await storeSpaceKey(ann.engine, {
        spaceId: list,
        version: v,
        key: await toBase64(await generateKey()),
      });
    const sealed = await sealSpaceKey(ann.engine, list, cy.info);
    expect(sealed.length).toBeLessThanOrEqual(MAX_SHARE_SEALED);
    const msg = await openSpaceKey(cy.engine, { spaceId: list, sealed, from: ann.info });
    expect(msg.version).toBe(600);
    expect(msg.keys!.at(-1)!.version).toBe(599);
    expect(msg.keys!.length).toBeGreaterThan(300);
  });
});

/** A share message sealed by `from` for `to`, whatever it says (a sender playing tricks). */
const sealedBy = async (from: Person, to: Person, message: object) =>
  sealForUser(message, to.info, (await from.engine.identity()).secretKey);

describe('a share brings only key versions older than its own', () => {
  it('an invitation whose older keys hold its own version, a newer one or one twice is refused, nothing stored', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    const real = await toBase64((await ann.engine.spaceKey(list, 1))!);
    const planted = await toBase64(await generateKey());
    const owner = { id: ann.id, publicKey: ann.info.publicKey };
    // Ann invites Bob honestly as far as the server sees, but plants versions in `keys`: Bob's
    // device would write under version 2 (or 1's other key), which only Ann holds.
    const messages = [
      { spaceId: list, version: 1, key: real, keys: [{ version: 2, key: planted }], owner },
      { spaceId: list, version: 1, key: real, keys: [{ version: 1, key: planted }], owner },
      {
        spaceId: list,
        version: 3,
        key: planted,
        keys: [
          { version: 1, key: real },
          { version: 2, key: planted },
          { version: 2, key: real },
        ],
        owner,
      },
    ];
    for (const message of messages) {
      world.share(ann.id, list, {
        to: bob.id,
        kind: 'invite',
        sealed: await sealedBy(ann, bob, message),
      });
      const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: false });
      expect(invitations).toHaveLength(1);
      await expect(openSpaceKey(bob.engine, invitations[0]!)).rejects.toThrow(BadShareError);
      await expect(joinList(bob.acct, bob.engine, invitations[0]!, false)).rejects.toThrow(
        BadShareError,
      );
      for (const v of [1, 2, 3])
        expect(
          await bob.engine.personalRecord(await keyRecordId(bob.engine, list, v)),
        ).toBeUndefined();
      expect(await bob.engine.currentKeyId(list)).toBeUndefined();
      expect(await listOwner(bob.engine, list)).toBeNull();
      expect(world.spaces.get(list)!.has(bob.id)).toBe(false);
    }
  });

  it("an owner's new key version whose older keys name a newer one is declined, nothing stored", async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const before = await listOwner(bob.engine, list);
    const v1 = await toBase64((await ann.engine.spaceKey(list, 1))!);
    const message = {
      spaceId: list,
      version: 2,
      key: await toBase64(await generateKey()),
      keys: [
        { version: 1, key: v1 },
        { version: 3, key: await toBase64(await generateKey()) },
      ],
    };
    world.share(ann.id, list, {
      to: bob.id,
      kind: 'key',
      sealed: await sealedBy(ann, bob, message),
    });
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: false });
    for (const v of [2, 3])
      expect(
        await bob.engine.personalRecord(await keyRecordId(bob.engine, list, v)),
      ).toBeUndefined();
    expect(await version(bob, list)).toBe(1);
    expect(await listOwner(bob.engine, list)).toEqual(before);
    // Declined: it would stop the rest on every sync.
    expect(world.shares.filter((s) => s.to === bob.id)).toHaveLength(0);
  });
});

describe('no invitation for a list the device is in, or holds keys of, plants a key', () => {
  it('a made-up sender’s invitation naming only the next version of a list one is in: not offered, not joined', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const before = await listOwner(bob.engine, list);
    const mal = await world.madeUp('mal');
    const planted = await toBase64(await generateKey());
    // Version 2 only: no key the device holds is contradicted, and 1 has no gap up to 2.
    const message = {
      spaceId: list,
      version: 2,
      key: planted,
      name: 'Groceries',
      owner: { id: mal.id, publicKey: mal.info.publicKey },
    };
    world.send(mal.id, bob.id, list, 'invite', await sealForUser(message, bob.info, mal.secretKey));
    const got = await receiveShares(bob.acct, bob.engine, { profiles: false });
    expect(got.invitations.map((i) => i.spaceId)).not.toContain(list);
    // Not even a tap (an older app's list of invitations, the CLI) takes it.
    const share = (await bob.acct.getShares()).find((s) => s.spaceId === list)!;
    await expect(joinList(bob.acct, bob.engine, share, false)).rejects.toThrow(KeyConflictError);
    await bob.housekeeping();
    expect(await bob.engine.spaceKey(list, 2)).toBeUndefined();
    expect(await version(bob, list)).toBe(1);
    expect(await listOwner(bob.engine, list)).toEqual(before);
    // What Bob writes still goes under the list's own key.
    const task = await createItem(bob.engine, list, { title: 'Eggs', order: 'a1' });
    expect((await bob.engine.storage.get(task))?.keyId).toBe(spaceKeyId(list, 1));
  });

  it('nor one from someone who was in the list, naming its real key and a made-up newer one', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await bob.housekeeping();
    await cy.housekeeping();
    // The real key 1 confirms the invitation, so only being in the list already refuses it.
    const message = {
      spaceId: list,
      version: 2,
      key: await toBase64(await generateKey()),
      keys: [{ version: 1, key: await toBase64((await cy.engine.spaceKey(list, 1))!) }],
      name: 'Groceries',
      owner: { id: cy.id, publicKey: cy.info.publicKey },
    };
    world.send(cy.id, bob.id, list, 'invite', await sealedBy(cy, bob, message));
    const share = (await bob.acct.getShares()).find((s) => s.spaceId === list)!;
    await expect(joinList(bob.acct, bob.engine, share, false)).rejects.toThrow(KeyConflictError);
    // Else Bob would write under a key only Cy has, and the others couldn't read it.
    expect(await version(bob, list)).toBe(1);
    expect(await bob.engine.spaceKey(list, 2)).toBeUndefined();
    expect(await listOwner(bob.engine, list)).toMatchObject({ user: ann.id });
  });

  it('someone new joins a list whose oldest keys no longer fit in an invitation, to read but not write yet', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, []);
    const message = {
      spaceId: list,
      version: 401,
      key: await toBase64(await generateKey()),
      keys: [{ version: 400, key: await toBase64(await generateKey()) }],
      name: 'Groceries',
      owner: { id: ann.id, publicKey: ann.info.publicKey },
    };
    world.send(ann.id, bob.id, list, 'invite', await sealedBy(ann, bob, message));
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: true });
    await joinList(
      bob.acct,
      bob.engine,
      invitations.find((i) => i.spaceId === list)!,
      false,
    );
    expect(world.spaces.get(list)!.has(bob.id)).toBe(true);
    expect(await bob.engine.spaceKey(list, 401)).toBeDefined();
    // Nothing vouches for that key yet, so nothing is written under it.
    expect(await bob.engine.currentKeyId(list)).toBeUndefined();
  });

  it('a replayed old invitation inside a list one is in is not joined and doesn’t roll the owner back', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const outer = await sharedList(world, ann, [bob]);
    const list = await sharedList(world, ann, [bob, cy, dan]);
    await bob.housekeeping();
    // Ann's invitation as it once went out, the list inside one Bob is in (it joins unasked).
    const old = await sealSpaceKey(ann.engine, list, bob.info, {
      name: 'Groceries',
      parent: outer,
      owner: { id: ann.id, publicKey: ann.info.publicKey },
    });
    // Ann hands the list to Cy, who removes Dan: Bob takes Cy for its owner.
    await makeOwner(ann.s, await ann.lists(), { id: list }, cy.id);
    await bob.housekeeping();
    await cy.housekeeping();
    await removeFromList(cy.s, await cy.lists(), { id: list }, dan.id);
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: cy.id, next: null });
    expect(await version(bob, list)).toBe(2);
    // The server replays it.
    world.send(ann.id, bob.id, list, 'invite', old);
    const got = await bob.housekeeping();
    expect(got.joined).toBe(0);
    expect(got.invitations.map((i) => i.spaceId)).not.toContain(list);
    expect(await listOwner(bob.engine, list)).toEqual({ user: cy.id, next: null });
    expect(await version(bob, list)).toBe(2);
  });

  it('after leaving: a made-up sender’s next version is refused, the owner’s invitation joins again', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    await leaveList(bob.s, await bob.lists(), { id: list });
    await bob.housekeeping();
    expect((await bob.engine.spaces()).some((s) => s.id === list)).toBe(false);
    // Bob keeps version 1's key record (and the owner record) from before.
    expect(await bob.engine.spaceKey(list, 1)).toBeDefined();
    const mal = await world.madeUp('mal');
    const message = { spaceId: list, version: 2, key: await toBase64(await generateKey()) };
    world.send(mal.id, bob.id, list, 'invite', await sealForUser(message, bob.info, mal.secretKey));
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: false });
    const planted = invitations.find((i) => i.from.id === mal.id)!;
    await expect(joinList(bob.acct, bob.engine, planted, false)).rejects.toThrow(KeyConflictError);
    expect(await bob.engine.spaceKey(list, 2)).toBeUndefined();
    expect(world.spaces.get(list)!.has(bob.id)).toBe(false);
    expect(await listOwner(bob.engine, list)).toMatchObject({ user: ann.id });

    // Ann (who rotated when Bob left) invites him again: it names the version he kept.
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, bob.info);
    const again = (await receiveShares(bob.acct, bob.engine, { profiles: false })).invitations;
    await joinList(
      bob.acct,
      bob.engine,
      again.find((i) => i.from.id === ann.id)!,
      false,
    );
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
    expect(await bob.engine.spaceKey(list, 2)).toEqual(await ann.engine.spaceKey(list, 2));
    expect(await bob.titles(list)).toEqual(['Milk']);
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
  });

  it('after leaving, an invitation naming another owner than the one kept doesn’t replace it', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await bob.housekeeping();
    await leaveList(bob.s, await bob.lists(), { id: list });
    await bob.housekeeping();
    await ann.housekeeping();
    // Cy invites Bob again and names herself the owner.
    await trustContact(cy.engine, bob.info, false);
    await cy.housekeeping();
    const sealed = await sealSpaceKey(cy.engine, list, bob.info, {
      name: 'Groceries',
      owner: { id: cy.id, publicKey: cy.info.publicKey },
    });
    world.send(cy.id, bob.id, list, 'invite', sealed);
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: false });
    await joinList(
      bob.acct,
      bob.engine,
      invitations.find((i) => i.from.id === cy.id)!,
      false,
    );
    // The one Bob's devices knew stays the owner; Cy is only whom it may be going to.
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: cy.id });
  });

  it('the key an inviter names for the owner takes no known one’s place, not even one from before the identity reset', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    await trustContact(bob.engine, ann.info, false);
    const { engine } = bob;
    const id = await contactRecordId(engine, ann.id);
    const next = engine.editClock();
    await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) =>
      setFields(c!, { keyEpoch: 1 }, next),
    );
    const list = await createList(cy.engine, { name: 'Trip', order: 'a0' });
    await cy.engine.sync();
    const sealed = await sealSpaceKey(cy.engine, list, bob.info, {
      name: 'Trip',
      owner: { id: ann.id, publicKey: dan.info.publicKey },
    });
    world.send(cy.id, bob.id, list, 'invite', sealed);
    const { invitations } = await receiveShares(bob.acct, engine, { profiles: false });
    await joinList(
      bob.acct,
      engine,
      invitations.find((i) => i.from.id === cy.id)!,
      false,
    );
    expect(await getContact(engine, ann.id)).toMatchObject({
      publicKey: ann.info.publicKey,
      keyEpoch: 1,
    });
    // One the server itself has for Ann after the reset is still taken, once.
    const reset = await world.user('ann2');
    const now = { ...reset.info, id: ann.id };
    await checkKey(engine, now);
    expect(await getContact(engine, ann.id)).toMatchObject({
      publicKey: now.publicKey,
      keyEpoch: await engine.identityEpoch(),
    });
  });
});

describe('a handover is taken only fresh, and only to someone the list names', () => {
  /** Ann's list with Bob, Cy and Dan; Bob's devices hold the key and Ann for its owner. */
  const setUp = async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, cy, dan]);
    await bob.housekeeping();
    /** A key share as it reaches Bob from `from`, put first in line when `first`. */
    const keyTo = async (from: Person, message: object, first = false) => {
      world.send(from.id, bob.id, list, 'key', await sealedBy(from, bob, message));
      if (first) world.shares.unshift(world.shares.pop()!);
    };
    /** Cy, who the list was once going to, sends a key of her own for the next version. */
    const cysKey = async (version: number, first = false) => {
      const key = await toBase64(await generateKey());
      await keyTo(cy, { spaceId: list, version, key }, first);
      return key;
    };
    const handover = async (version: number) => ({
      spaceId: list,
      version,
      key: await toBase64((await ann.engine.spaceKey(list, version))!),
      owner: { id: cy.id, publicKey: cy.info.publicKey },
    });
    return { world, ann, bob, cy, dan, list, keyTo, cysKey, handover };
  };

  it('a replayed old handover doesn’t set whom the list goes to', async () => {
    const { ann, bob, dan, list, keyTo, cysKey, handover } = await setUp();
    // Ann once announced a handover to Cy at version 1 (never finished); the list moved on.
    const old = await handover(1);
    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
    // The server replays it, then passes on Cy's key for version 3.
    await keyTo(ann, old);
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
    const planted = await cysKey(3);
    await bob.housekeeping();
    expect(await bob.engine.spaceKey(list, 3)).toBeUndefined();
    expect(await version(bob, list)).toBe(2);
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
    expect(await toBase64((await bob.engine.spaceKey(list, 2))!)).not.toBe(planted);
  });

  it('a key from whom the list was going to, once the list took them out, isn’t taken', async () => {
    const { world, ann, bob, cy, list, cysKey, handover } = await setUp();
    // Ann's app announced Cy, then stopped before the handover; later Ann removes Cy.
    world.share(ann.id, list, {
      to: bob.id,
      kind: 'key',
      sealed: await sealedBy(ann, bob, await handover(1)),
    });
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: cy.id });
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    // Cy's own version 2 reaches Bob before Ann's.
    const planted = await cysKey(2, true);
    await bob.housekeeping();
    expect(await toBase64((await bob.engine.spaceKey(list, 2))!)).not.toBe(planted);
    expect(await bob.engine.spaceKey(list, 2)).toEqual(await ann.engine.spaceKey(list, 2));
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
  });

  it('a new key from the owner that names no one ends a handover it announced before', async () => {
    const { world, ann, bob, cy, dan, list, cysKey, handover } = await setUp();
    world.share(ann.id, list, {
      to: bob.id,
      kind: 'key',
      sealed: await sealedBy(ann, bob, await handover(1)),
    });
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: cy.id });
    // Ann stays the owner and rotates (removing Dan): her key names no one.
    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
    // Cy, still in the list, can't make herself its owner with a key of her own.
    await cysKey(3);
    await bob.housekeeping();
    expect(await bob.engine.spaceKey(list, 3)).toBeUndefined();
    expect(await version(bob, list)).toBe(2);
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
  });
});

describe('new key versions go only to people the list itself names', () => {
  it('a rekey mark on a list never shared is left alone; a made-up member gets nothing', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const list = await createList(ann.engine, { name: 'Private', order: 'a0' });
    await ann.engine.sync();
    const mal = await world.madeUp('mal');
    world.addMember(list, mal.id);
    world.rekey.set(list, 'x');
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(1);
    expect(world.shares.filter((s) => s.to === mal.id)).toEqual([]);
  });

  it('a rekey or a removal sends the key to the members, not to someone the server added', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    const mal = await world.madeUp('mal');
    world.addMember(list, mal.id);
    // Dee is real and known to Ann (another list), but nobody added her to this one.
    const dee = await world.user('dee');
    await trustContact(ann.engine, dee.info, false);
    world.addMember(list, dee.id);

    // A member deleted their account (the server's mark): a new key for those who stay.
    world.rekey.set(list, 'x');
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
    // Then Ann removes Cy: version 3.
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    expect(await version(ann, list)).toBe(3);

    // Before, both versions went to everyone the server listed: Mal opened them.
    expect(await world.opened(mal)).toEqual([]);
    expect(world.shares.filter((s) => s.to === dee.id)).toEqual([]);
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(bob, list)).toBe(3);
  });

  it("an editor's invitation counts: the one they invited gets the owner's new keys", async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, dan]);
    // Bob, an editor, invites Cy: Ann's devices never see the invitation.
    await bob.housekeeping();
    await inviteToList(bob.s, await bob.lists(), { id: list, name: 'Groceries' }, cy.info);
    expect(await cy.accept()).toBe(1);
    await ann.engine.sync();
    expect(await vouched(ann.engine, list, cy.info)).toBe(true);
    expect(await listOwner(cy.engine, list)).toEqual({ user: ann.id, next: null });

    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();
    await cy.housekeeping();
    expect(await cy.titles(list)).toEqual(['Eggs', 'Milk']);
  });
});

describe("new key versions are taken only from the list's owner", () => {
  it('none from someone made up, from a member who is not the owner, or for an own list', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    const own = await createList(bob.engine, { name: 'Mine', order: 'a0' });
    await bob.housekeeping();
    const planted = async (from: { id: string; secretKey: Uint8Array }, space: string) => {
      const message = { spaceId: space, version: 9, key: await toBase64(await generateKey()) };
      world.send(
        from.id,
        bob.id,
        space,
        'key',
        await sealForUser(message, bob.info, from.secretKey),
      );
    };
    const mal = await world.madeUp('mal');
    await planted(mal, list);
    await planted(mal, own);
    // Cy is in the list and a contact of Bob's, but not its owner; the server lets it through.
    const cyKeys = await cy.engine.identity();
    await trustContact(bob.engine, cy.info, false);
    await planted({ id: cy.id, secretKey: cyKeys.secretKey }, list);
    await planted({ id: cy.id, secretKey: cyKeys.secretKey }, own);

    expect(await bob.housekeeping()).toMatchObject({ gotKeys: false });
    for (const space of [list, own])
      expect(
        await bob.engine.personalRecord(await keyRecordId(bob.engine, space, 9)),
      ).toBeUndefined();
    // The owner's are.
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(bob, list)).toBe(2);
  });

  it('a handover: the members take the new owner’s keys, as the old owner told them', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, cy, dan]);
    await bob.housekeeping();
    await makeOwner(ann.s, await ann.lists(), { id: list }, cy.id);
    expect(await listOwner(ann.engine, list)).toEqual({ user: cy.id, next: null });
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: cy.id });
    await cy.housekeeping();

    // Cy, the owner now, removes Dan: Bob and Ann take Cy's new key.
    await removeFromList(cy.s, await cy.lists(), { id: list }, dan.id);
    await createItem(cy.engine, list, { title: 'Eggs', order: 'a1' });
    await cy.engine.sync();
    for (const p of [bob, ann]) {
      expect(await p.housekeeping()).toMatchObject({ gotKeys: true });
      expect(await p.titles(list)).toEqual(['Eggs', 'Milk']);
    }
    expect(await listOwner(bob.engine, list)).toEqual({ user: cy.id, next: null });
  });

  /** Bob owns the list now and removes `gone`, which makes a new key, and adds a task under it. */
  async function newKeyFrom(bob: Person, list: string, gone: Person) {
    await bob.housekeeping();
    await removeFromList(bob.s, await bob.lists(), { id: list }, gone.id);
    await createItem(bob.engine, list, { title: 'Eggs', order: 'a1' });
    await bob.engine.sync();
  }

  it.each(['the owner', 'an editor'])(
    'an invitation from %s that is open during a handover: the invitee takes the new owner’s keys (noykaVGa)',
    async (inviter) => {
      const world = new World();
      const [ann, bob, cy, dan] = [
        await world.user('ann'),
        await world.user('bob'),
        await world.user('cy'),
        await world.user('dan'),
      ];
      const list = await sharedList(world, ann, [bob, cy]);
      await cy.housekeeping();
      const by = inviter === 'the owner' ? ann : cy;
      await trustContact(by.engine, dan.info, false);
      await inviteToList(by.s, await by.lists(), { id: list, name: 'Groceries' }, dan.info);
      await by.engine.sync();

      await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
      expect(await dan.accept()).toBe(1);
      await dan.engine.sync();
      await newKeyFrom(bob, list, cy);
      expect(await dan.housekeeping()).toMatchObject({ gotKeys: true });
      expect(await dan.titles(list)).toEqual(['Eggs', 'Milk']);
      expect(await listOwner(dan.engine, list)).toEqual({ user: bob.id, next: null });
    },
  );

  it('an open invitation stays as it was sent, and a handover that fails leaves it working (noykaVGa)', async () => {
    const world = new World();
    const [ann, bob, dan, eve] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('dan'),
      await world.user('eve'),
    ];
    const list = await sharedList(world, ann, [bob, eve]);
    await trustContact(ann.engine, dan.info, false);
    const target = { id: list, name: 'Groceries' };
    await inviteToList(ann.s, await ann.lists(), target, dan.info, 'viewer');
    const open = () => world.shares.filter((s) => s.to === dan.id && s.kind === 'invite');
    open()[0]!.group = 'family';
    const sealed = open()[0]!.sealed;

    // The server refuses it after everyone was told.
    const api = { ...ann.s.api, makeOwner: () => Promise.reject(new Error('503')) };
    await expect(makeOwner({ ...ann.s, api }, await ann.lists(), target, bob.id)).rejects.toThrow();
    expect(open()).toMatchObject([{ role: 'viewer', group: 'family' }]);
    expect(open()[0]!.sealed).not.toBe(sealed);

    // Ann owns it still: Dan takes her next key.
    expect(await dan.accept()).toBe(1);
    expect(await listOwner(dan.engine, list)).toEqual({ user: ann.id, next: bob.id });
    await removeFromList(ann.s, await ann.lists(), { id: list }, eve.id);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();
    expect(await dan.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await dan.titles(list)).toEqual(['Eggs', 'Milk']);
    expect(await listOwner(dan.engine, list)).toEqual({ user: ann.id, next: null });
  });

  it('invited by a member who has no key from the new owner yet: the invitee takes their keys (noykaVGa)', async () => {
    const world = new World();
    const [ann, bob, cy, dan, eve] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
      await world.user('eve'),
    ];
    const list = await sharedList(world, ann, [bob, cy, eve]);
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    await cy.housekeeping();
    await trustContact(cy.engine, dan.info, false);
    await inviteToList(cy.s, await cy.lists(), { id: list, name: 'Groceries' }, dan.info);
    await cy.engine.sync();
    expect(await dan.accept()).toBe(1);
    await dan.engine.sync();
    await newKeyFrom(bob, list, eve);
    expect(await dan.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await dan.titles(list)).toEqual(['Eggs', 'Milk']);
  });

  it('invited together with a group: a handover leaves the invitation as it is (noykaVGa)', async () => {
    const world = new World();
    const [ann, bob, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob]);
    await trustContact(ann.engine, dan.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, dan.info);
    const open = () => world.shares.filter((s) => s.to === dan.id && s.kind === 'invite');
    Object.assign(open()[0]!, { group: 'family', bundled: true });
    const before = { ...open()[0]! };
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    // Sent again alone it would no longer come with the group's.
    expect(open()).toEqual([before]);
  });

  it.each(['fails', 'goes through'])(
    'back in a list they left, invited during a handover that %s: the invitee takes the owner’s keys (noykaVGa)',
    async (how) => {
      const world = new World();
      const [ann, bob, cy, dan, eve] = [
        await world.user('ann'),
        await world.user('bob'),
        await world.user('cy'),
        await world.user('dan'),
        await world.user('eve'),
      ];
      // Dan knew Ann as the owner when he left; it's Bob's now.
      const list = await sharedList(world, ann, [bob, cy, dan, eve]);
      await dan.housekeeping();
      await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
      await dan.housekeeping();
      await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
      await bob.housekeeping();
      await bob.housekeeping();
      await trustContact(bob.engine, dan.info, false);
      await inviteToList(bob.s, await bob.lists(), { id: list, name: 'Groceries' }, dan.info);
      await bob.engine.sync();

      const api =
        how === 'fails'
          ? { ...bob.s.api, makeOwner: () => Promise.reject(new Error('503')) }
          : bob.s.api;
      const handover = makeOwner({ ...bob.s, api }, await bob.lists(), { id: list }, cy.id);
      if (how === 'fails') await expect(handover).rejects.toThrow();
      else await handover;
      expect(await dan.accept()).toBe(1);
      expect(await listOwner(dan.engine, list)).toMatchObject({ user: ann.id, next: cy.id });

      await newKeyFrom(how === 'fails' ? bob : cy, list, eve);
      expect(await dan.housekeeping()).toMatchObject({ gotKeys: true });
      expect(await dan.titles(list)).toEqual(['Eggs', 'Milk']);
      const owner = how === 'fails' ? bob : cy;
      expect(await listOwner(dan.engine, list)).toEqual({ user: owner.id, next: null });
    },
  );

  it('back in a list during a handover: who handed it over gives no keys once taken out of it (noykaVGa)', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, cy, dan]);
    await dan.housekeeping();
    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await dan.housekeeping();
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    await bob.housekeeping();
    await bob.housekeeping();
    await trustContact(bob.engine, dan.info, false);
    await inviteToList(bob.s, await bob.lists(), { id: list, name: 'Groceries' }, dan.info);
    await bob.engine.sync();
    await makeOwner(bob.s, await bob.lists(), { id: list }, cy.id);
    expect(await dan.accept()).toBe(1);
    // The list says Bob is out (no key from Cy yet); the server lets one of his through anyway.
    await cy.engine.sync();
    await vouch(cy.engine, list, bob.info, true);
    await cy.engine.sync();
    await dan.engine.sync();
    const message = { spaceId: list, version: 9, key: await toBase64(await generateKey()) };
    const { secretKey } = await bob.engine.identity();
    world.send(bob.id, dan.id, list, 'key', await sealForUser(message, dan.info, secretKey));
    expect(await dan.housekeeping()).toMatchObject({ gotKeys: false });
    expect(await listOwner(dan.engine, list)).toEqual({ user: ann.id, next: cy.id });
  });

  it('back in a list whose noted owner it was going to again, and that handover fails: the invitee takes the owner’s keys (noykaVGa)', async () => {
    const world = new World();
    const [ann, bob, dan, eve] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('dan'),
      await world.user('eve'),
    ];
    const list = await sharedList(world, ann, [bob, dan, eve]);
    await dan.housekeeping();
    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await dan.housekeeping();
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    await bob.housekeeping();
    await bob.housekeeping();
    await trustContact(bob.engine, dan.info, false);
    await inviteToList(bob.s, await bob.lists(), { id: list, name: 'Groceries' }, dan.info);
    await bob.engine.sync();
    // Bob wants to give it back to Ann, whom Dan still takes for the owner.
    const api = { ...bob.s.api, makeOwner: () => Promise.reject(new Error('503')) };
    await expect(
      makeOwner({ ...bob.s, api }, await bob.lists(), { id: list }, ann.id),
    ).rejects.toThrow();
    expect(await dan.accept()).toBe(1);
    await newKeyFrom(bob, list, eve);
    expect(await dan.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await dan.titles(list)).toEqual(['Eggs', 'Milk']);
  });

  it('a handover to an account without room for the list: refused, and nobody is told of it', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await bob.housekeeping();
    world.full.add(cy.id);
    const shares = world.shares.length;
    await expect(makeOwner(ann.s, await ann.lists(), { id: list }, cy.id)).rejects.toMatchObject({
      status: 413,
    });
    expect(world.shares).toHaveLength(shares);
    expect(world.spaces.get(list)!.get(ann.id)).toBe('owner');
    expect(await listOwner(ann.engine, list)).toEqual({ user: ann.id, next: null });
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });

    // Once there's room it goes through as ever, and so it does with a client that can't ask.
    world.full.clear();
    const { checkOwner: _, ...api } = ann.s.api;
    await makeOwner({ ...ann.s, api }, await ann.lists(), { id: list }, cy.id);
    expect(world.spaces.get(list)!.get(cy.id)).toBe('owner');
  });

  it('a list inside that the next owner has no room for: none of them goes', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const outer = await sharedList(world, ann, [bob]);
    const inner = await createList(ann.engine, { name: 'Inside', order: 'a1' });
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === inner)!,
      outer,
    );
    await bob.housekeeping();
    expect(world.spaces.get(inner)!.has(bob.id)).toBe(true);
    const owners = () => [outer, inner].map((l) => world.spaces.get(l)!.get(ann.id));
    world.full.add(inner);
    await expect(makeOwner(ann.s, await ann.lists(), { id: outer }, bob.id)).rejects.toMatchObject({
      status: 413,
    });
    expect(owners()).toEqual(['owner', 'owner']);
    world.full.clear();
    await makeOwner(ann.s, await ann.lists(), { id: outer }, bob.id);
    expect(owners()).toEqual(['editor', 'editor']);
  });

  it("a handover nobody was told of (an older client): the new owner's keys wait", async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await bob.housekeeping();
    await world.sharing(ann.id).makeOwner(list, cy.id);
    await cy.housekeeping();
    expect(await listOwner(cy.engine, list)).toEqual({ user: ann.id, next: null });
    const share = await sealSpaceKey(cy.engine, list, bob.info);
    world.share(cy.id, list, { to: bob.id, kind: 'key', sealed: share });
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: false });
    // Left on the server for later.
    expect(world.shares.filter((s) => s.to === bob.id && s.kind === 'key')).toHaveLength(1);
  });
});

describe('a profile share never brings a key for a list', () => {
  it("none from someone made up or from a member, for an own list, a shared one or one's personal space", async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    const own = await createList(bob.engine, { name: 'Mine', order: 'a0' });
    await bob.housekeeping();
    await trustContact(bob.engine, cy.info, false);
    const before = {
      list: await bob.engine.currentKeyId(list),
      own: await bob.engine.currentKeyId(own),
    };
    const mal = await world.madeUp('mal');
    const cyKeys = { id: cy.id, secretKey: (await cy.engine.identity()).secretKey };
    for (const from of [mal, cyKeys])
      for (const space of [list, own, bob.id]) {
        const message = { spaceId: space, version: 2, key: await toBase64(await generateKey()) };
        world.send(
          from.id,
          bob.id,
          space,
          'profile',
          await sealForUser(message, bob.info, from.secretKey),
        );
      }

    // As the web and Android apps take them.
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: false,
    });
    for (const space of [list, own, bob.id])
      expect(
        await bob.engine.personalRecord(await keyRecordId(bob.engine, space, 2)),
      ).toBeUndefined();
    expect(await bob.engine.currentKeyId(list)).toBe(before.list);
    expect(await bob.engine.currentKeyId(own)).toBe(before.own);
  });

  it('a profile shared again (the two shared no list for a while) is taken again', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const space = await newId();
    const message = { spaceId: space, version: 1, key: await toBase64(await generateKey()) };
    const { secretKey } = await ann.engine.identity();
    const share = async () =>
      world.send(ann.id, bob.id, space, 'profile', await sealForUser(message, bob.info, secretKey));
    await share();
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: true,
    });
    // Bob's devices dropped the space (Ann took him off it), its key record stays; she shares
    // it again once they share a list again.
    await share();
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: true,
    });
    expect(world.shares.filter((s) => s.to === bob.id && s.kind === 'profile')).toHaveLength(0);
    // The same space with another key is left on the server.
    const other = { ...message, key: await toBase64(await generateKey()) };
    world.send(ann.id, bob.id, space, 'profile', await sealForUser(other, bob.info, secretKey));
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: false,
    });
    expect(await bob.engine.profileKey(space)).toEqual(await fromBase64(message.key));
  });
});

/**
 * A contact naming a profile space as older apps did, the key stored with the list
 * keys: no `profileApart` (setContactProfile writes it since YfK36e1f).
 */
async function oldContactProfile(engine: SyncEngine, userId: string, spaceId: string) {
  const id = await contactRecordId(engine, userId);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) => {
    if (c?.type !== 'contact') throw new Error('No contact');
    return setFields(c, { profile: spaceId }, next);
  });
}

describe('a key from a profile share never serves a list (tD53bfvE)', () => {
  /** Shares from Mal (made up by the server), with an invitation of hers that satisfies sharesListWith. */
  const planter = async (world: World, to: Person) => {
    const mal = await world.madeUp('mal');
    const seal = (message: object) => sealForUser(message, to.info, mal.secretKey);
    const plant = async (spaceId: string, key: string) => {
      const decoy = await newId();
      world.send(mal.id, to.id, decoy, 'invite', await seal({ spaceId: decoy, version: 1, key }));
      world.send(mal.id, to.id, spaceId, 'profile', await seal({ spaceId, version: 1, key }));
    };
    return { mal, seal, plant };
  };

  it('a list the server lists under a planted key never shows, and gets no key to write with', async () => {
    const world = new World();
    const [bob, srv] = [await world.user('bob'), await world.user('srv')];
    // A list of the server's own (Srv stands for it), under a key it holds.
    const phantom = await createList(srv.engine, { name: 'Phantom', order: 'a0' });
    await createItem(srv.engine, phantom, { title: 'Bait', order: 'a0' });
    await srv.engine.sync();
    const key = await toBase64((await srv.engine.spaceKey(phantom, 1))!);
    const { plant } = await planter(world, bob);
    await plant(phantom, key);
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    // Then it lists that space as a list Bob is in.
    world.addMember(phantom, bob.id);
    await bob.housekeeping();
    expect((await bob.lists()).map((l) => l.id)).not.toContain(phantom);
    expect(await bob.titles(phantom)).toEqual([]);
    expect(await bob.engine.currentKeyId(phantom)).toBeUndefined();
    expect(await bob.engine.spaceKey(phantom, 1)).toBeUndefined();
    // The profile's key is kept, for the profile only.
    expect(await bob.engine.profileKey(phantom)).toEqual(await fromBase64(key));
  });

  it('a new device whose first pull the server trimmed takes no planted key for a real list', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    // Bob's new device: its first pull has neither the list nor its key and owner records.
    const held = [
      await keyRecordId(bob.engine, list, 1),
      await ownerRecordId(bob.engine, list),
    ].map((id) => [`${bob.id}/${id}`, world.records.get(`${bob.id}/${id}`)!] as const);
    for (const [k] of held) world.records.delete(k);
    world.spaces.get(list)!.delete(bob.id);
    const phone = await bob.device();
    await phone.sync();
    const { plant } = await planter(world, bob);
    const planted = await toBase64(await generateKey());
    await plant(list, planted);
    await receiveShares(bob.acct, phone, { profiles: true });
    // The list again, its records still under its real key; the key records still held back.
    world.addMember(list, bob.id);
    await phone.sync();
    expect(await phone.currentKeyId(list)).toBeUndefined();
    expect(await phone.spaceKey(list, 1)).toBeUndefined();
    // Once the server hands out Bob's key records, the device reads the list with its real key.
    for (const [k, r] of held) world.records.set(k, { ...r, seq: ++world.seq });
    await phone.sync();
    expect(await phone.spaceKey(list, 1)).toEqual(await ann.engine.spaceKey(list, 1));
    expect([...project(await phone.storage.all()).tasks.values()].map((t) => t.title)).toEqual([
      'Milk',
    ]);
  });

  it('a planted key for a list the user joins later doesn’t stop joining it', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    const { plant } = await planter(world, bob);
    await plant(list, await toBase64(await generateKey()));
    await receiveShares(bob.acct, bob.engine, { profiles: true });

    await trustContact(ann.engine, bob.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, bob.info);
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: true });
    const real = invitations.find((i) => i.spaceId === list)!;
    await joinList(bob.acct, bob.engine, real, false);
    await bob.engine.sync();
    expect(await bob.engine.spaceKey(list, 1)).toEqual(await ann.engine.spaceKey(list, 1));
    expect(await bob.titles(list)).toEqual(['Milk']);
  });

  it('a returning member holding a newer version than the inviter joins again', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await cy.housekeeping();
    // Bob holds version 2 (Cy's device hasn't got it yet), then leaves.
    const v2 = await toBase64(await generateKey());
    await storeSpaceKey(bob.engine, { spaceId: list, version: 2, key: v2 });
    await storeSpaceKey(ann.engine, { spaceId: list, version: 2, key: v2 });
    await bob.engine.sync();
    await ann.engine.sync();
    world.spaces.get(list)!.delete(bob.id);
    await bob.engine.sync();
    // Cy, still at version 1, invites him again.
    world.spaces.get(list)!.set(cy.id, 'editor');
    await trustContact(cy.engine, bob.info, false);
    await inviteToList(cy.s, await cy.lists(), { id: list, name: 'Groceries' }, bob.info);
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: true });
    const again = invitations.find((i) => i.spaceId === list)!;
    await expect(joinList(bob.acct, bob.engine, again, false)).resolves.toBeDefined();
    expect(await bob.engine.spaceKey(list, 2)).toEqual(await fromBase64(v2));
    // A key that disagrees with a version the invitation names is still refused.
    await trustContact(cy.engine, bob.info, false);
    world.spaces.get(list)!.delete(bob.id);
    const forged = { spaceId: list, version: 1, key: await toBase64(await generateKey()) };
    world.send(
      cy.id,
      bob.id,
      list,
      'invite',
      await sealForUser(forged, bob.info, (await cy.engine.identity()).secretKey),
    );
    const next = (await receiveShares(bob.acct, bob.engine, { profiles: true })).invitations;
    await expect(
      joinList(
        bob.acct,
        bob.engine,
        next.find((i) => i.spaceId === list)!,
        false,
      ),
    ).rejects.toThrow(KeyConflictError);
  });

  it('a returning member whose old version 1 would leave a gap to what the invitation names is refused', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    world.spaces.get(list)!.delete(bob.id);
    await bob.engine.sync();
    for (let v = 2; v <= 400; v++)
      await storeSpaceKey(ann.engine, {
        spaceId: list,
        version: v,
        key: await toBase64(await generateKey()),
      });
    await ann.engine.sync();
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, bob.info);
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: true });
    const again = invitations.find((i) => i.spaceId === list)!;
    const message = await openSpaceKey(bob.engine, again);
    expect(message.keys?.some((k) => k.version === 1)).toBe(false);
    // Joined, Bob's device would write under version 1 (the newest of the unbroken run from 1),
    // which everyone who was ever in the list holds.
    await expect(joinList(bob.acct, bob.engine, again, false)).rejects.toThrow(KeyConflictError);
    expect(await bob.engine.spaceKey(list, 400)).toBeUndefined();
    expect(world.spaces.get(list)!.has(bob.id)).toBe(false);
  });

  it('a returning member who holds old and new keys, but none between, is refused: they would write under the oldest', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    world.spaces.get(list)!.delete(bob.id);
    await bob.engine.sync();
    const key = await toBase64(await generateKey());
    // Bob kept versions 1 and 3; the invitation names 3 only, so nothing tells what 2 was.
    await storeSpaceKey(bob.engine, { spaceId: list, version: 3, key });
    const message = {
      spaceId: list,
      version: 3,
      key,
      name: 'Groceries',
      owner: { id: ann.id, publicKey: ann.info.publicKey },
    };
    world.send(ann.id, bob.id, list, 'invite', await sealedBy(ann, bob, message));
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: true });
    const again = invitations.find((i) => i.spaceId === list)!;
    await expect(joinList(bob.acct, bob.engine, again, false)).rejects.toThrow(KeyConflictError);
    expect(world.spaces.get(list)!.has(bob.id)).toBe(false);
  });

  it('a returning member learns whom the list is going to, but not from an invitation older than what the owner said since', async () => {
    for (const old of [false, true]) {
      const world = new World();
      const [ann, bob, cy, dan] = [
        await world.user('ann'),
        await world.user('bob'),
        await world.user('cy'),
        await world.user('dan'),
      ];
      const list = await sharedList(world, ann, [bob, cy, dan]);
      const v1 = await toBase64((await ann.engine.spaceKey(list, 1))!);
      // Taking Dan out makes version 2, which Bob gets from Ann, the owner.
      await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
      await bob.housekeeping();
      expect(await version(bob, list)).toBe(2);
      const v2 = await toBase64((await bob.engine.spaceKey(list, 2))!);
      world.spaces.get(list)!.delete(bob.id);
      await bob.engine.sync();
      const message = {
        spaceId: list,
        ...(old
          ? { version: 1, key: v1 }
          : { version: 2, key: v2, keys: [{ version: 1, key: v1 }] }),
        name: 'Groceries',
        owner: { id: ann.id, publicKey: ann.info.publicKey },
        next: { id: cy.id, publicKey: cy.info.publicKey },
      };
      world.send(ann.id, bob.id, list, 'invite', await sealedBy(ann, bob, message));
      const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: true });
      const again = invitations.find((i) => i.spaceId === list)!;
      await joinList(bob.acct, bob.engine, again, false);
      expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: old ? null : cy.id });
    }
  });

  it('a made-up sender’s list inside a real list, or holding one, is asked about, not joined', async () => {
    for (const into of ['parent', 'holds'] as const) {
      const world = new World();
      const [ann, bob, srv] = [
        await world.user('ann'),
        await world.user('bob'),
        await world.user('srv'),
      ];
      const real = await sharedList(world, ann, [bob]);
      await bob.housekeeping();
      const phantom = await createList(srv.engine, { name: 'Phantom', order: 'a0' });
      await createItem(srv.engine, phantom, { title: 'Bait', order: 'a0' });
      await srv.engine.sync();
      const key = await toBase64((await srv.engine.spaceKey(phantom, 1))!);
      // Mal's profile share makes her a contact first; then her invitation, inside Bob's list.
      const mal = await world.madeUp('mal');
      const seal = (m: object) => sealForUser(m, bob.info, mal.secretKey);
      const profile = await newId();
      world.send(
        mal.id,
        bob.id,
        profile,
        'profile',
        await seal({ spaceId: profile, version: 1, key }),
      );
      const where = into === 'parent' ? { parent: real } : { holds: [real] };
      const invite = { spaceId: phantom, version: 1, key, name: 'Phantom', ...where };
      world.send(mal.id, bob.id, phantom, 'invite', await seal(invite));
      const got = await receiveShares(bob.acct, bob.engine, { profiles: true });
      expect(got.joined, into).toBe(0);
      expect(got.invitations.map((i) => i.spaceId)).toEqual([phantom]);
      // A later sync, Mal now a known contact: still asked.
      const again = await receiveShares(bob.acct, bob.engine, { profiles: true });
      expect(again.joined, into).toBe(0);
      await bob.housekeeping();
      expect((await bob.lists()).map((l) => l.id)).not.toContain(phantom);
      expect(await bob.engine.spaceKey(phantom, 1)).toBeUndefined();
      expect(world.spaces.get(phantom)?.has(bob.id) ?? false).toBe(false);
    }
  });

  it('a list the server calls a profile for one pull takes no profile share, of its key or another', async () => {
    for (const which of ['its v1', 'a key of its own'] as const) {
      const world = new World();
      const [ann, bob] = [await world.user('ann'), await world.user('bob')];
      const list = await sharedList(world, ann, [bob]);
      await bob.housekeeping();
      const key =
        which === 'its v1'
          ? await toBase64((await ann.engine.spaceKey(list, 1))!)
          : await toBase64(await generateKey());
      world.kinds.set(list, 'profile');
      await bob.engine.sync();
      const { plant } = await planter(world, bob);
      await plant(list, key);
      await receiveShares(bob.acct, bob.engine, { profiles: true });
      world.kinds.delete(list);
      await bob.housekeeping();
      expect(await bob.engine.profileKey(list), which).toBeUndefined();
      expect(await bob.engine.profileSourced(list), which).toBe(false);
      expect(await bob.engine.currentKeyId(list), which).toBe(`${list}:1`);
      expect(await bob.titles(list)).toEqual(['Milk']);
      // A new device of Bob's, also when the server holds back a profile key record.
      world.records.delete(`${bob.id}/${await profileKeyRecordId(bob.engine, list)}`);
      const phone = await bob.device();
      await phone.sync();
      expect(await phone.profileSourced(list), which).toBe(false);
      expect(await phone.currentKeyId(list), which).toBe(`${list}:1`);
    }
  });

  it('a fresh device the server fed a profile share for a real list doesn’t lose it for the others (YfK36e1f)', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    // Bob's new phone: the server holds his personal records back and calls the list a profile.
    const stash = [...world.records].filter(([k]) => k.startsWith(`${bob.id}/`));
    for (const [k] of stash) world.records.delete(k);
    world.kinds.set(list, 'profile');
    const phone = await bob.device();
    await phone.sync();
    const { plant } = await planter(world, bob);
    const planted = await toBase64(await generateKey());
    await plant(list, planted);
    await receiveShares(bob.acct, phone, { profiles: true });
    await phone.sync();
    // The phone had nothing to tell the list by: it took the key, apart, and names it Mal's.
    expect(await phone.profileKey(list)).toEqual(await fromBase64(planted));
    // Bob's records back, and the phone's contact naming the list, but not its profile key record.
    for (const [k, r] of stash) world.records.set(k, r);
    world.kinds.delete(list);
    const apartId = `${bob.id}/${await profileKeyRecordId(bob.engine, list)}`;
    const apart = world.records.get(apartId)!;
    world.records.delete(apartId);
    await bob.engine.sync();
    expect(await bob.engine.profileSourced(list)).toBe(false);
    expect(await bob.engine.currentKeyId(list)).toBe(`${list}:1`);
    await createItem(bob.engine, list, { title: 'Eggs', order: 'a1' });
    await bob.engine.sync();
    // Mal's profile "moves" to another space: the list's version 1 isn't copied apart.
    await plant(await newId(), planted);
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    await bob.engine.sync();
    expect(world.records.has(apartId)).toBe(false);
    // An honest server from here on, the phone's profile key record too.
    world.records.set(apartId, { ...apart, seq: ++world.seq });
    await bob.housekeeping();
    expect(await bob.engine.profileSourced(list)).toBe(false);
    expect(await bob.titles(list)).toEqual(['Eggs', 'Milk']);
    for (const device of [phone, await bob.device()]) {
      await device.sync();
      expect(await device.profileSourced(list)).toBe(false);
      expect(await device.spaceKey(list, 1)).toEqual(await ann.engine.spaceKey(list, 1));
    }
    await ann.engine.sync();
    expect(await ann.titles(list)).toEqual(['Eggs', 'Milk']);
  });

  it('a profile stored the old way stays a profile’s when its contact’s profile moves', async () => {
    const world = new World();
    const [bob, srv] = [await world.user('bob'), await world.user('srv')];
    // A space of the server's, its key stored the old way as Mal's profile.
    const space = await createList(srv.engine, { name: 'Phantom', order: 'a0' });
    await srv.engine.sync();
    const key = await toBase64((await srv.engine.spaceKey(space, 1))!);
    const { mal, plant } = await planter(world, bob);
    await trustContact(bob.engine, mal.info, false);
    await storeSpaceKey(bob.engine, { spaceId: space, version: 1, key });
    await oldContactProfile(bob.engine, mal.id, space);
    expect(await bob.engine.profileSourced(space)).toBe(true);
    // Mal's profile moves: no contact names the space any more, its key was copied apart first.
    await plant(await newId(), await toBase64(await generateKey()));
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    world.addMember(space, bob.id);
    await bob.housekeeping();
    expect(await bob.engine.profileSourced(space)).toBe(true);
    expect(await bob.engine.currentKeyId(space)).toBeUndefined();
    expect((await bob.lists()).map((l) => l.id)).not.toContain(space);
  });

  it('a profile an older app names again over one taken apart still counts as a profile’s', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const { mal, plant } = await planter(world, bob);
    await trustContact(bob.engine, mal.info, false);
    await bob.engine.sync();
    // Another of Bob's devices, with an app from before profile keys were kept apart.
    const old = await bob.device();
    await old.sync();
    // This app takes Mal's profile share for a space, apart.
    const space = await newId();
    await plant(space, await toBase64(await generateKey()));
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    await bob.engine.sync();
    // The old app, not shown that, takes one for the same space, the old way, with another key.
    const legacy = await toBase64(await generateKey());
    await storeSpaceKey(old, { spaceId: space, version: 1, key: legacy });
    await oldContactProfile(old, mal.id, space);
    await old.sync();
    // A new device, its profile key record held back, the space listed as a list.
    world.records.delete(`${bob.id}/${await profileKeyRecordId(bob.engine, space)}`);
    world.spaces.set(space, new Map<string, SpaceRole>([[bob.id, 'owner']]));
    const phone = await bob.device();
    await phone.sync();
    expect(await phone.spaceKey(space, 1)).toBeUndefined();
    expect(await phone.profileSourced(space)).toBe(true);
    expect(await phone.currentKeyId(space)).toBeUndefined();
  });

  it('a device that took such a key for a list’s stops writing with it once the contact comes', async () => {
    const world = new World();
    const bob = await world.user('bob');
    const mal = await world.madeUp('mal');
    await trustContact(bob.engine, mal.info, false);
    await bob.engine.sync();
    const [old, phone] = [await bob.device(), await bob.device()];
    await old.sync();
    // The old app sends the profile's key first, and only then whose profile it is.
    const space = await newId();
    await storeSpaceKey(old, {
      spaceId: space,
      version: 1,
      key: await toBase64(await generateKey()),
    });
    await old.sync();
    await phone.sync();
    expect(await phone.currentKeyId(space)).toBe(spaceKeyId(space, 1));
    await oldContactProfile(old, mal.id, space);
    await old.sync();
    await phone.sync();
    expect(await phone.currentKeyId(space)).toBeUndefined();
  });

  it('a list the server calls a profile names no one a list inside it comes along from', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    world.spaces.get(list)!.set(cy.id, 'editor');
    await bob.housekeeping();
    await trustContact(bob.engine, cy.info, false);
    const trip = await createList(cy.engine, { name: 'Trip', order: 'a1' });
    await cy.engine.sync();
    world.kinds.set(list, 'profile');
    await bob.engine.sync();
    await nestList(
      cy.s,
      await cy.lists(),
      (await cy.lists()).find((l) => l.id === trip)!,
      list,
    );
    const got = await receiveShares(bob.acct, bob.engine, { profiles: true });
    expect(got.joined).toBe(0);
    expect(got.invitations.map((i) => i.spaceId)).toEqual([trip]);
  });

  it('a list an editor moves into a shared list still comes along without asking', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    world.spaces.get(list)!.set(cy.id, 'editor');
    await bob.housekeeping();
    await trustContact(bob.engine, cy.info, false);
    const trip = await createList(cy.engine, { name: 'Trip', order: 'a1' });
    await cy.engine.sync();
    await nestList(
      cy.s,
      await cy.lists(),
      (await cy.lists()).find((l) => l.id === trip)!,
      list,
    );
    await cy.engine.sync();
    expect(await bob.housekeeping()).toMatchObject({ joined: 1 });
    expect((await bob.lists()).find((l) => l.id === trip)?.parent).toBe(list);
  });

  it('a share whose message fails the schema is declined, and the rest are still taken', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const { secretKey } = await ann.engine.identity();
    const seal = (m: object) => sealForUser(m, bob.info, secretKey);
    // From the list's owner, a key of the wrong length (refused by the schema), and a profile.
    const short = await toBase64((await generateKey()).slice(0, 16));
    world.send(ann.id, bob.id, list, 'key', await seal({ spaceId: list, version: 2, key: short }));
    world.send(ann.id, bob.id, list, 'key', await seal({ spaceId: list, version: 2 }));
    const profile = await newId();
    const key = await toBase64(await generateKey());
    world.send(
      ann.id,
      bob.id,
      profile,
      'profile',
      await seal({ spaceId: profile, version: 1, key }),
    );
    await expect(receiveShares(bob.acct, bob.engine, { profiles: true })).resolves.toMatchObject({
      gotKeys: true,
    });
    expect(world.shares.filter((s) => s.to === bob.id)).toHaveLength(0);
    expect(await bob.engine.spaceKey(list, 2)).toBeUndefined();
    expect(await bob.engine.profileKey(profile)).toEqual(await fromBase64(key));
  });
});

describe('profiles still open, but a profile key opens nothing else (tD53bfvE)', () => {
  /** Ann's profile, shared with Bob as the server does it (a profile space he's a viewer of). */
  const annsProfile = async (world: World, ann: Person, bob: Person) => {
    const space = await newId();
    world.kinds.set(space, 'profile');
    world.spaces.set(
      space,
      new Map<string, SpaceRole>([
        [ann.id, 'owner'],
        [bob.id, 'viewer'],
      ]),
    );
    await ensureProfile(ann.engine, space);
    await updateProfile(ann.engine, space, { name: 'Ann' });
    await ann.engine.sync();
    const key = await toBase64((await ann.engine.spaceKey(space, 1))!);
    return { space, key };
  };
  const names = async (p: Person, e = p.engine) =>
    [...project(await e.storage.all()).profiles.values()].map((x) => x.name);

  it('one stored apart and one stored the old way (with the list keys) both open the profile', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const { space, key } = await annsProfile(world, ann, bob);
    // Stored the old way: in the list key records, the contact naming the space.
    await storeSpaceKey(bob.engine, { spaceId: space, version: 1, key });
    await oldContactProfile(bob.engine, ann.id, space);
    await bob.engine.sync();
    expect(await names(bob)).toEqual(['Ann']);
    // Another of Bob's devices gets both from the server.
    const phone = await bob.device();
    await phone.sync();
    expect(await names(bob, phone)).toEqual(['Ann']);
    // Taken now: stored apart.
    const other = await world.user('cy');
    await sharedList(world, other, [bob]);
    const p2 = await annsProfile(world, other, bob);
    const { secretKey } = await other.engine.identity();
    world.send(
      other.id,
      bob.id,
      p2.space,
      'profile',
      await sealForUser({ spaceId: p2.space, version: 1, key: p2.key }, bob.info, secretKey),
    );
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    await bob.engine.sync();
    expect(await bob.engine.spaceKey(p2.space, 1)).toBeUndefined();
    expect((await names(bob)).sort()).toEqual(['Ann', 'Ann']);
    // A new name still arrives, with the space long known as a profile.
    await updateProfile(other.engine, p2.space, { name: 'Cy' });
    await other.engine.sync();
    await bob.engine.sync();
    expect((await names(bob)).sort()).toEqual(['Ann', 'Cy']);
  });

  it('a list record under a profile key, or a profile key stored the old way for a list, shows nothing', async () => {
    const world = new World();
    const [bob, srv] = [await world.user('bob'), await world.user('srv')];
    // Two lists of the server's, under keys it holds.
    const asProfile = await createList(srv.engine, { name: 'Phantom', order: 'a0' });
    const asList = await createList(srv.engine, { name: 'Phantom 2', order: 'a1' });
    await createItem(srv.engine, asProfile, { title: 'Bait', order: 'a0' });
    await srv.engine.sync();
    const mal = await world.madeUp('mal');
    await trustContact(bob.engine, mal.info, false);
    // The first planted the old way: with the list keys, a contact naming it. The server lists
    // it as a list.
    const key = await toBase64((await srv.engine.spaceKey(asList, 1))!);
    await storeSpaceKey(bob.engine, { spaceId: asList, version: 1, key });
    await oldContactProfile(bob.engine, mal.id, asList);
    world.addMember(asList, bob.id);
    // The second taken apart; the server lists it as a profile, with list records in it.
    const seal = (m: object) => sealForUser(m, bob.info, mal.secretKey);
    const decoy = await newId();
    const k2 = await toBase64((await srv.engine.spaceKey(asProfile, 1))!);
    world.send(
      mal.id,
      bob.id,
      decoy,
      'invite',
      await seal({ spaceId: decoy, version: 1, key: k2 }),
    );
    world.send(
      mal.id,
      bob.id,
      asProfile,
      'profile',
      await seal({ spaceId: asProfile, version: 1, key: k2 }),
    );
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    world.addMember(asProfile, bob.id, 'viewer');
    world.kinds.set(asProfile, 'profile');
    await bob.housekeeping();
    expect((await bob.lists()).map((l) => l.id)).toEqual(
      expect.not.arrayContaining([asList, asProfile]),
    );
    // Nor does the task in the one listed as a profile, which would be in Today, Search and the reminders.
    expect(await bob.titles(asProfile)).toEqual([]);
    expect(await bob.engine.currentKeyId(asList)).toBeUndefined();
    // The old way, shared again with the same key: still not a list's.
    world.send(mal.id, bob.id, decoy, 'invite', await seal({ spaceId: decoy, version: 1, key }));
    world.send(mal.id, bob.id, asList, 'profile', await seal({ spaceId: asList, version: 1, key }));
    world.spaces.get(asList)!.delete(bob.id);
    await bob.engine.sync();
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    world.addMember(asList, bob.id);
    await bob.housekeeping();
    expect((await bob.lists()).map((l) => l.id)).not.toContain(asList);
    expect(await bob.engine.currentKeyId(asList)).toBeUndefined();
  });
});

describe('profiles are taken only from people this user shares a list with', () => {
  /** A profile space of `from`'s, its key sealed to `to` with `keys` (made-up older versions). */
  const profileShare = async (
    world: World,
    from: Person,
    to: Person,
    { version = 1, keys }: { version?: number; keys?: { version: number; key: string }[] } = {},
  ) => {
    const space = await newId();
    const key = await toBase64(await generateKey());
    const message = { spaceId: space, version, key, ...(keys ? { keys } : {}) };
    const { secretKey } = await from.engine.identity();
    world.send(from.id, to.id, space, 'profile', await sealForUser(message, to.info, secretKey));
    return space;
  };

  it("a stranger's waits on the server; a member's, an invitee's and an inviter's are taken", async () => {
    const world = new World();
    const [ann, bob, cy, dan, eve, mal] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
      await world.user('eve'),
      await world.user('mal'),
    ];
    // Bob and Cy are in Ann's list; Ann invited Eve, who hasn't answered yet.
    const list = await sharedList(world, ann, [bob, cy]);
    await trustContact(ann.engine, eve.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, eve.info);
    await bob.housekeeping();
    // Dan invites Bob to a list of his.
    const dans = await createList(dan.engine, { name: 'Trip', order: 'a0' });
    await dan.engine.sync();
    await trustContact(dan.engine, bob.info, false);
    await inviteToList(dan.s, await dan.lists(), { id: dans, name: 'Trip' }, bob.info);

    const from = {
      ann: await profileShare(world, ann, bob),
      cy: await profileShare(world, cy, bob),
      eve: await profileShare(world, eve, bob),
      dan: await profileShare(world, dan, bob),
      mal: await profileShare(world, mal, bob),
    };
    const got = await receiveShares(bob.acct, bob.engine, { profiles: true });
    expect(got.invitations.map((i) => i.from.id)).toEqual([dan.id]);
    for (const name of ['ann', 'cy', 'eve', 'dan'] as const)
      expect(await bob.engine.profileKey(from[name])).toBeDefined();
    // Mal shares no list with Bob: nothing of hers is stored, not even her key.
    expect(await bob.engine.profileKey(from.mal)).toBeUndefined();
    expect((await checkKey(bob.engine, mal.info)).status).toBe('new');
    expect(world.shares.filter((s) => s.to === bob.id && s.kind === 'profile')).toHaveLength(1);
  });

  it("none comes from a member's key that changed: the server could have swapped it", async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const mal = await world.madeUp('mal');
    world.users.set(ann.id, { ...ann.info, publicKey: mal.info.publicKey });
    const space = await newId();
    const message = { spaceId: space, version: 1, key: await toBase64(await generateKey()) };
    world.send(
      ann.id,
      bob.id,
      space,
      'profile',
      await sealForUser(message, bob.info, mal.secretKey),
    );
    await receiveShares(bob.acct, bob.engine, { profiles: true });
    // Ann would be shown to Bob with the name and picture whoever swapped it gave her.
    expect(await bob.engine.profileKey(space)).toBeUndefined();
  });

  it('a profile brings one key record, whatever older versions its message names', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const key = await toBase64(await generateKey());
    // An unbroken run from version 1, as many as fit.
    const keys = Array.from({ length: 300 }, (_, i) => ({ version: i + 1, key }));
    const before = (await bob.engine.storage.bySpace(bob.id)).length;
    // Versions newer than the message's own: no share message at all.
    const odd = await profileShare(world, ann, bob, { version: 1, keys: keys.slice(1) });
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: false,
    });
    expect(await bob.engine.profileKey(odd)).toBeUndefined();
    expect(await bob.engine.spaceKey(odd, 2)).toBeUndefined();
    const space = await profileShare(world, ann, bob, { version: 1 });
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: true,
    });
    expect(await bob.engine.profileKey(space)).toBeDefined();
    expect(await bob.engine.spaceKey(space, 1)).toBeUndefined();
    expect(await bob.engine.spaceKey(space, 2)).toBeUndefined();
    // A profile's key never rotates: another version is left on the server.
    const later = await profileShare(world, ann, bob, { version: 301, keys });
    expect(await receiveShares(bob.acct, bob.engine, { profiles: true })).toMatchObject({
      gotKeys: false,
    });
    expect(await bob.engine.profileKey(later)).toBeUndefined();
    expect(await bob.engine.spaceKey(later, 301)).toBeUndefined();
    // The key, and the contact's pointer to the profile.
    expect((await bob.engine.storage.bySpace(bob.id)).length - before).toBeLessThan(5);
  });
});

describe('an owner deletes their account (JdDcIzYx)', () => {
  it('the member the list goes to makes a new key, and the others take it', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    for (const p of [bob, cy]) await p.housekeeping();
    world.deleteUser(ann.id, bob.id);

    // Before, Bob's devices still took Ann for the owner: no new key, and the mark stayed.
    await bob.housekeeping();
    // Ann stays as `prior`, but Bob's device noted her gone before its key.
    expect(await listOwner(bob.engine, list)).toEqual({ user: bob.id, next: null, prior: ann.id });
    expect(await namedIn(bob.engine, list, ann.id)).toBe(false);
    expect(await version(bob, list)).toBe(2);
    expect(world.rekey.has(list)).toBe(false);
    await createItem(bob.engine, list, { title: 'Eggs', order: 'a1' });
    await bob.engine.sync();

    // Cy never met Bob; the list names him, so his new key is taken. Cy syncs only now, after
    // the server forgot that Ann left (pulls name no deleted members): the owner it names counts.
    expect(world.deleted.has(list)).toBe(false);
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await listOwner(cy.engine, list)).toEqual({ user: bob.id, next: null, prior: ann.id });
    expect(await version(cy, list)).toBe(2);
    expect(await cy.titles(list)).toEqual(['Eggs', 'Milk']);
  });

  it('an old key message of the owner who left is taken no more once the list notes them gone', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    for (const p of [bob, cy]) await p.housekeeping();
    await rotateListKey(ann.s, list);
    const old = { ...world.shares.find((x) => x.to === cy.id && x.kind === 'key')! };
    for (const p of [bob, cy]) expect(await p.housekeeping()).toMatchObject({ gotKeys: true });
    world.deleteUser(ann.id, bob.id);
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(3);
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await listOwner(cy.engine, list)).toEqual({ user: bob.id, next: null, prior: ann.id });

    // The server hands Cy Ann's version 2 again: Bob's device noted Ann gone, so it's left there.
    world.shares.push({ ...old, id: await newId() });
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: false });
    expect(world.shares.filter((x) => x.to === cy.id && x.kind === 'key')).toHaveLength(1);
    expect(await listOwner(cy.engine, list)).toMatchObject({ user: bob.id, next: null });
    expect(await version(cy, list)).toBe(3);
  });

  it('someone the server hands it to is taken for the owner only if the list names them', async () => {
    const world = new World();
    const [ann, bob, dee] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('dee'),
    ];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    const planted = async (from: { id: string; secretKey: Uint8Array }) => {
      const message = { spaceId: list, version: 2, key: await toBase64(await generateKey()) };
      const sealed = await sealForUser(message, bob.info, from.secretKey);
      world.send(from.id, bob.id, list, 'key', sealed);
    };
    // Ann deletes her account, and the server hands her list to someone it made up.
    const mal = await world.madeUp('mal');
    world.addMember(list, mal.id);
    world.deleteUser(ann.id, mal.id);
    await planted(mal);
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: false });
    // Then to Dee: real and known to Bob (another list), but nobody added her to this one.
    await trustContact(bob.engine, dee.info, false);
    world.addMember(list, mal.id);
    world.addMember(list, dee.id, 'owner');
    await planted({ id: dee.id, secretKey: (await dee.engine.identity()).secretKey });
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: false });

    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
    expect(await bob.engine.personalRecord(await keyRecordId(bob.engine, list, 2))).toBeUndefined();
  });
});

describe('lists from before these records (ensureOwners)', () => {
  /** A list as older clients made and shared it: no owner or member records. */
  async function oldList(world: World, ann: Person, people: Person[]) {
    const list = await newId();
    const key = await toBase64(await generateKey());
    await storeSpaceKey(ann.engine, { spaceId: list, version: 1, key });
    await ann.engine.write({ spaceId: list, id: list, keyId: spaceKeyId(list, 1) }, () => ({
      type: 'list',
      schema: PAYLOAD_SCHEMA,
      t: ann.engine.now(),
      fields: { name: 'Old', order: 'a0' },
    }));
    await ann.engine.sync();
    for (const p of people) {
      await trustContact(ann.engine, p.info, false);
      await trustContact(p.engine, ann.info, false);
      await storeSpaceKey(p.engine, { spaceId: list, version: 1, key });
      world.addMember(list, p.id);
      await p.engine.sync();
    }
    return list;
  }

  it('note their owner, and everyone in them notes themselves', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await oldList(world, ann, [bob]);
    expect(await listOwner(ann.engine, list)).toBeNull();
    await ann.housekeeping();
    await bob.housekeeping();
    expect(await listOwner(ann.engine, list)).toEqual({ user: ann.id, next: null });
    expect(await listOwner(bob.engine, list)).toEqual({ user: ann.id, next: null });
    await ann.housekeeping();
    expect(await vouched(ann.engine, list, bob.info)).toBe(true);

    // Someone the server adds after that gets nothing.
    const mal = await world.madeUp('mal');
    world.addMember(list, mal.id);
    world.rekey.set(list, 'x');
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
    expect(await world.opened(mal)).toEqual([]);
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
  });

  it('name nobody because the server lists them, not even a contact (3awzPYIs)', async () => {
    const world = new World();
    const [ann, bob, dee] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('dee'),
    ];
    const list = await oldList(world, ann, [bob]);
    await trustContact(ann.engine, dee.info, false);
    world.addMember(list, dee.id);
    world.rekey.set(list, 'x');
    // Bob's app is first: nobody in the list names its owner yet.
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toBeNull();
    await ann.housekeeping();
    expect(await vouched(ann.engine, list, dee.info)).toBe(false);
    expect(await vouched(ann.engine, list, bob.info)).toBe(true);
    expect(world.shares.filter((x) => x.to === dee.id)).toEqual([]);
    await bob.housekeeping();
    expect(await listOwner(bob.engine, list)).toMatchObject({ user: ann.id });
  });
});

describe('invitations by email go only to addresses this user invited (cyy6scp7)', () => {
  /** The server's pending share: `by` invited `email` to `list`, and `user` is ready now. */
  function pendingShare(world: World, list: string, by: string, email: string, user: UserInfo) {
    world.pending.push({
      id: `p${world.pending.length}`,
      space: list,
      email,
      via: 'email',
      invitedBy: by,
      expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      user,
    });
  }

  it("none for a pending share the server made up, or for another account than the address's", async () => {
    const world = new World();
    const ann = await world.user('ann');
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await ann.engine.sync();
    // The server says Ann invited someone it made up: before, Ann's app sealed the list's keys
    // to them.
    const mal = await world.madeUp('mal');
    pendingShare(world, list, ann.id, mal.info.email!, mal.info);
    // Ann did invite Bob's address, but the server hands an account of its own for it.
    await noteInvited(ann.engine, list, 'Bob@example.org');
    const eve = await world.madeUp('eve');
    pendingShare(world, list, ann.id, 'bob@example.org', eve.info);
    await ann.engine.sync();
    expect(await completePendingInvites(ann.s)).toBe(0);
    expect(world.shares).toEqual([]);
  });

  it('sends the invitation to the account of an address this user invited, once', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    // Noted on one of Ann's devices, completed by another.
    const other = await ann.device();
    await other.sync();
    await noteInvited(other, list, 'bob@example.org');
    await other.sync();
    pendingShare(world, list, ann.id, 'bob@example.org', bob.info);
    await ann.engine.sync();
    expect(await completePendingInvites(ann.s)).toBe(1);
    expect(await bob.accept()).toBe(1);
    expect(await bob.titles(list)).toEqual(['Milk']);
    // The server keeps (or makes up again) a pending share for the same address: no second one.
    world.spaces.get(list)!.delete(bob.id);
    await ann.engine.sync();
    expect(await completePendingInvites(ann.s)).toBe(0);
  });

  // @feature:share.look-only
  it('to look only when the address was invited to look, in the lists inside too', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const area = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    const trip = await createList(ann.engine, { name: 'Trip', order: 'a1' });
    const lists = await ann.lists();
    await nestList(
      ann.s,
      lists,
      lists.find((l) => l.id === trip)!,
      area,
    );
    await ann.engine.sync();
    await noteInvited(ann.engine, area, 'bob@example.org');
    pendingShare(world, area, ann.id, 'bob@example.org', bob.info);
    world.pending[0]!.role = 'viewer';
    await ann.engine.sync();
    expect(await completePendingInvites(ann.s)).toBe(1);
    await bob.accept();
    await bob.housekeeping();
    expect(world.roleOf(area, bob.id)).toBe('viewer');
    expect(world.roleOf(trip, bob.id)).toBe('viewer');
  });

  it('none once withdrawn, or after the pending share would have run out', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await ann.engine.sync();
    await noteInvited(ann.engine, list, 'bob@example.org');
    await invitedDone(ann.engine, list, 'bob@example.org');
    pendingShare(world, list, ann.id, 'bob@example.org', bob.info);
    const day = 86_400_000;
    await noteInvited(ann.engine, list, 'cy@example.org', Date.now() - 16 * day);
    pendingShare(world, list, ann.id, 'cy@example.org', cy.info);
    await ann.engine.sync();
    expect(await completePendingInvites(ann.s)).toBe(0);
    // Inviting Bob again opens it again.
    await noteInvited(ann.engine, list, 'bob@example.org');
    expect(await completePendingInvites(ann.s)).toBe(1);
  });
});

describe('an invitation to an area, cut off on the way (AfgZ1ESQ)', () => {
  it('is finished by another tab that looked while it was being sent, unless it never got out', async () => {
    for (const arrives of [true, false]) {
      const world = new World();
      const [ann, bob] = [await world.user('ann'), await world.user('bob')];
      const home = await createArea(ann.engine, { name: 'Home', order: 'a0' });
      const trip = await createList(ann.engine, { name: 'Trip', order: 'a0', parent: home });
      await ann.engine.sync();
      const tab = { ...ann.s, engine: await ann.device(ann.engine.storage) };
      const noted = async () =>
        Object.keys(JSON.parse((await ann.engine.storage.getMeta('inviting')) ?? '{}'));
      // The other tab looks for invitations to finish just before the server has this one, and
      // this tab is closed right after it was sent.
      const sending = {
        ...ann.s,
        api: {
          ...ann.s.api,
          shareKey: async (...args: Parameters<typeof ann.s.api.shareKey>) => {
            expect(await completePendingInvites(tab)).toBe(0);
            if (arrives) await ann.s.api.shareKey(...args);
            throw new Error('closed');
          },
        },
      };
      const area = (await ann.lists()).find((l) => l.id === home)!;
      await expect(inviteToList(sending, await ann.lists(), area, bob.info)).rejects.toThrow();
      expect(await noted()).toEqual([`${home}:${bob.id}`]);

      vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
      try {
        expect(await completePendingInvites(tab)).toBe(arrives ? 1 : 0);
      } finally {
        vi.useRealTimers();
      }
      // Not kept for good where nobody was invited.
      expect(await noted()).toEqual([]);
      const invited = [home, trip].filter((list) =>
        world.shares.some((x) => x.kind === 'invite' && x.spaceId === list && x.to === bob.id),
      );
      expect(invited).toEqual(arrives ? [home, trip] : []);
      expect(await bob.accept()).toBe(arrives ? 1 : 0);
      // The list inside comes along with the area, without asking.
      expect(await bob.housekeeping()).toMatchObject({ joined: arrives ? 1 : 0, invitations: [] });
      expect(world.roleOf(trip, bob.id)).toBe(arrives ? 'editor' : undefined);
    }
  });
});

describe('re-encrypting after a key rotation (YVQr8X52)', () => {
  /** The key versions the server's copies of a list's records are under */
  const serverVersions = (world: World, list: string) =>
    new Set(
      [...world.records.values()]
        .filter((r) => r.space_id === list && r.ciphertext)
        .map((r) => parseKeyId(r.key_id)!.version),
    );

  /** Ann's list with Milk and Bread and a comment, shared with the people given. */
  async function fullList(world: World, ann: Person, people: Person[]) {
    const list = await sharedList(world, ann, people);
    const bread = await createItem(ann.engine, list, { title: 'Bread', order: 'a1' });
    await createComment(ann.engine, bread, { body: 'Wholegrain', author: ann.id });
    await ann.engine.sync();
    for (const p of people) await p.housekeeping();
    return list;
  }

  it('once everyone left says they hold the new key, nothing stays under the old one', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    expect(serverVersions(world, list)).toEqual(new Set([1]));
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    // The server's rekey mark for Cy's removal is the one Ann's app cleared: one new version.
    expect(world.rekey.has(list)).toBe(false);
    // Bob hasn't taken version 2 yet: nothing is re-encrypted, so he still reads everything.
    expect((await ann.housekeeping()).marked).toBe(0);
    expect(serverVersions(world, list).has(1)).toBe(true);
    await bob.housekeeping();
    expect((await ann.housekeeping()).marked).toBeGreaterThan(0);
    // Before, everything Ann wrote before removing Cy stayed under version 1, which Cy holds.
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    await bob.housekeeping();
    expect(await bob.titles(list)).toEqual(['Bread', 'Milk']);
    const comments = project(await bob.engine.storage.all()).tasks;
    expect([...comments.values()].flatMap((t) => t.comments.map((c) => c.body))).toEqual([
      'Wholegrain',
    ]);
    // Done: nothing more to mark, nothing left to push anywhere.
    expect((await ann.housekeeping()).marked).toBe(0);
    for (const p of [ann, bob]) expect(await p.engine.storage.dirty()).toEqual([]);
  });

  it("waits for a member whose app doesn't say, and for an invitation not answered yet", async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    // Bob's app here is from before keyVersion: it takes version 2 but never says so.
    const oldApp = async () => {
      await bob.engine.sync();
      await receiveShares(bob.acct, bob.engine, { profiles: false });
      await bob.engine.sync();
    };
    await oldApp();
    await ann.housekeeping();
    await ann.housekeeping();
    expect(serverVersions(world, list).has(1)).toBe(true);
    // His record still says version 1 (from an updated app before): the key went to him once
    // more, not on every sync.
    expect(world.shares.filter((x) => x.to === bob.id)).toHaveLength(1);
    await oldApp();
    await ann.housekeeping();
    expect(serverVersions(world, list).has(1)).toBe(true);

    // Updated, it says; but now Dan's invitation waits for his answer.
    await bob.housekeeping();
    await trustContact(ann.engine, dan.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, dan.info);
    await ann.housekeeping();
    expect(serverVersions(world, list).has(1)).toBe(true);
    expect(await dan.accept()).toBe(1);
    await dan.housekeeping();
    await ann.housekeeping();
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    for (const p of [bob, dan]) {
      await p.housekeeping();
      expect(await p.titles(list)).toEqual(['Bread', 'Milk']);
    }
  });

  it('someone who joined with an invitation from before the rotation gets the new key again', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    await trustContact(ann.engine, dan.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, dan.info);
    // Cy goes while Dan's invitation (version 1) waits: the new key goes only to members.
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a2' });
    await ann.engine.sync();
    expect(await dan.accept()).toBe(1);
    expect(await version(dan, list)).toBe(1);
    // Before, Dan never got version 2: Eggs stayed unreadable for him.
    await dan.housekeeping();
    await ann.housekeeping();
    await dan.housekeeping();
    expect(await version(dan, list)).toBe(2);
    await bob.housekeeping();
    await ann.housekeeping();
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    await dan.housekeeping();
    expect(await dan.titles(list)).toEqual(['Bread', 'Eggs', 'Milk']);
    // Sent again once, not on every sync.
    await ann.housekeeping();
    expect(world.shares.filter((x) => x.to === dan.id)).toEqual([]);
  });

  it('a removal makes one new key, also when a sync of the same app runs meanwhile', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    // The app's own sync (the server's event, Sync now) runs while the removal sends the key.
    const api = ann.s.api;
    const shareKey = api.shareKey;
    let meanwhile: Promise<unknown> | undefined;
    api.shareKey = async (space, req) => {
      meanwhile ??= ann.housekeeping();
      return shareKey(space, req);
    };
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    await meanwhile;
    api.shareKey = shareKey;
    // Before, that sync took the server's mark for the removal and made version 3 as well.
    expect(meanwhile).toBeDefined();
    expect(await version(ann, list)).toBe(2);
    expect(world.rekey.has(list)).toBe(false);
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
  });

  it('a removal whose app stopped before the new key: another of the owner’s devices makes it', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    // Ann's phone removes Cy on the server and is closed right then.
    await ann.s.api.removeMember(list, cy.id);
    const laptop = await ann.device();
    await ann.housekeeping(laptop);
    // Before, nothing made version 2: everything new stayed readable with Cy's key.
    expect(await version({ engine: laptop } as Person, list)).toBe(2);
    expect(world.rekey.has(list)).toBe(false);
    await bob.housekeeping();
    await ann.housekeeping(laptop);
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    await createItem(laptop, list, { title: 'Eggs', order: 'a2' });
    await laptop.sync();
    await bob.housekeeping();
    expect(await bob.titles(list)).toEqual(['Bread', 'Eggs', 'Milk']);
  });

  it('a member who leaves: the owner makes a new key and re-encrypts', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    await leaveList(cy.s, await cy.lists(), { id: list });
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
    await bob.housekeeping();
    await ann.housekeeping();
    // Before, leaving made no new key: Cy's version 1 kept opening what was written after.
    expect(serverVersions(world, list)).toEqual(new Set([2]));
  });

  it('a member moves a task out before taking the new key: what was written under it goes along', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    const mine = await createList(bob.engine, { name: 'Mine', order: 'b0' });
    await bob.engine.sync();
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    const milk = [...project(await ann.engine.storage.all()).tasks.values()].find(
      (t) => t.title === 'Milk',
    )!;
    await updateItem(ann.engine, milk.id, { title: 'Oat milk' });
    await ann.engine.sync();
    // Bob moves Milk to his own list; his device doesn't have version 2 yet.
    await moveTree(bob.engine, milk.id, mine);
    await bob.engine.sync();
    // Before, the move's purge went on the version it couldn't read: Ann's title was lost.
    expect(serverVersions(world, list).size).toBeGreaterThan(0);
    await bob.housekeeping();
    await bob.housekeeping();
    const titles = async (p: Person) =>
      [...project(await p.engine.storage.all()).tasks.values()].map((t) => t.title).sort();
    expect(await titles(bob)).toEqual(['Bread', 'Oat milk']);
    await ann.housekeeping();
    expect(await ann.titles(list)).toEqual(['Bread']);
  });

  it('two owner devices at once, one stopped halfway, and a member’s offline edit under the old key', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await fullList(world, ann, [bob, cy]);
    const laptop = await ann.device();
    await ann.housekeeping(laptop);
    // Bob's tablet is offline from here on, with version 1 only.
    const tablet = await bob.device();
    await bob.housekeeping(tablet);
    const milk = (await bob.lists()) && [...project(await tablet.storage.all()).tasks.values()];
    const milkId = milk.find((t) => t.title === 'Milk')!.id;

    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    await bob.housekeeping();
    // The tablet renames Milk offline, under version 1.
    await updateItem(tablet, milkId, { title: 'Oat milk' });
    expect((await tablet.storage.get(milkId))?.keyId).toBe(spaceKeyId(list, 1));

    // Ann's phone marks everything and is closed before it pushes; her laptop does it all too.
    await ann.engine.sync();
    await ann.housekeeping(laptop);
    await reencryptLists(ann.s);
    await ann.housekeeping(laptop);
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    // The phone comes back: its marks meet the laptop's versions and settle.
    await ann.housekeeping();
    // The tablet comes back: the new key comes with Bob's key records, its edit goes out under it.
    await bob.housekeeping(tablet);
    await bob.housekeeping(tablet);
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    for (const e of [ann.engine, laptop, bob.engine, tablet]) {
      await e.sync();
      expect(await e.storage.dirty()).toEqual([]);
      expect(await e.storage.pending()).toEqual([]);
      const titles = [...project(await e.storage.all()).tasks.values()].map((t) => t.title);
      expect(titles.sort()).toEqual(['Bread', 'Oat milk']);
    }
  });
});

describe('re-encrypting a list with a viewer in it (6p0xZrPZ)', () => {
  const serverVersions = (world: World, list: string) =>
    new Set(
      [...world.records.values()]
        .filter((r) => r.space_id === list && r.ciphertext)
        .map((r) => parseKeyId(r.key_id)!.version),
    );
  it('a viewer, who can’t say which key they hold, doesn’t hold it up', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [cy]);
    await trustContact(ann.engine, bob.info, false);
    await inviteToList(
      ann.s,
      await ann.lists(),
      { id: list, name: 'Groceries' },
      bob.info,
      'viewer',
    );
    expect(await bob.accept()).toBe(1);
    await bob.housekeeping();
    expect(world.roleOf(list, bob.id)).toBe('viewer');
    // Joining left nothing behind that can't go out.
    expect(await bob.engine.storage.dirty()).toEqual([]);
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    await ann.housekeeping();
    await ann.housekeeping();
    expect(serverVersions(world, list)).toEqual(new Set([2]));
    // Bob takes the new key and reads everything.
    await bob.housekeeping();
    expect(await bob.titles(list)).toEqual(['Milk']);
  });
});

describe('foldAreas: lists nested from before areas go into areas', () => {
  const shape = async (p: Person) => {
    const roles = new Map((await p.engine.spaces()).map((x) => [x.id, x.role]));
    const all = project(await p.engine.storage.all()).lists;
    return areaGroups(all, (id) => (roles.get(id) ?? 'owner') === 'owner').map((g) => [
      g.area?.name ?? g.key,
      g.legacy,
      g.lists.map((x) => x.name),
    ]);
  };

  /** Ann's Home with Chores and Garden inside, Beds inside Garden, and Loose at the top */
  async function home(ann: Person) {
    const e = ann.engine;
    const homeId = await createList(e, { name: 'Home', order: 'a1' });
    await createItem(e, homeId, { title: 'Fix door', order: 'a0' });
    const chores = await createList(e, { name: 'Chores', order: 'a2' });
    const garden = await createList(e, { name: 'Garden', order: 'a3' });
    const beds = await createList(e, { name: 'Beds', order: 'a4' });
    await createList(e, { name: 'Loose', order: 'a5' });
    await e.sync();
    for (const [id, parent] of [
      [chores, homeId],
      [garden, homeId],
      [beds, garden],
    ] as const)
      await nestList(
        ann.s,
        await ann.lists(),
        (await ann.lists()).find((l) => l.id === id)!,
        parent,
      );
    await e.sync();
    return homeId;
  }

  it('makes an area of a list with lists inside, with that list first and the deeper ones named by path', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const homeId = await home(ann);
    expect(await shape(ann)).toEqual([
      ['default-area', false, ['Loose']],
      ['Home', true, ['Home', 'Chores', 'Garden', 'Garden › Beds']],
    ]);
    expect(await foldAreas(ann.s)).toBe(true);
    await ann.engine.sync();
    // Loose shows in the first area; Home keeps its ID and its tasks; no task moved.
    expect(await shape(ann)).toEqual([
      ['Home', false, ['Home', 'Chores', 'Garden', 'Garden › Beds', 'Loose']],
    ]);
    expect(await ann.titles(homeId)).toEqual(['Fix door']);
    expect((await ann.lists()).find((l) => l.id === homeId)?.kind).toBe('list');
    // Done: nothing more to do, on this device or another.
    expect(await foldAreas(ann.s)).toBe(false);
    const other = await ann.device();
    await other.sync();
    expect(await foldAreas({ ...ann.s, engine: other })).toBe(false);
  });

  it("folds from the caller's view, and with nothing to fold reads no records (MGrNUS0B, bszVigRP)", async () => {
    const world = new World();
    const ann = await world.user('ann');
    await home(ann);
    const view = async () => project(await ann.engine.storage.all());
    expect(await foldAreas(ann.s, { view: await view() })).toBe(true);
    await ann.engine.sync();
    expect((await shape(ann))[0]![0]).toBe('Home');
    // After every sync: the app's view is up to date, and opening every record again (three
    // times, with ensurePersonalArea) held a phone's main thread for seconds.
    const current = await view();
    const storage = ann.engine.storage;
    let reads = 0;
    const all = storage.all.bind(storage);
    storage.all = () => (reads++, all());
    // Nor every task, for one put into an area (bszVigRP): only the areas' own.
    let walked = 0;
    const counted = {
      ...current,
      get tasks() {
        walked++;
        return current.tasks;
      },
    };
    expect(await foldAreas(ann.s, { view: counted })).toBe(false);
    expect(walked).toBe(0);
    expect(await ensurePersonalArea(ann.engine, 'Personal', current)).toBeNull();
    expect(reads).toBe(0);
  });

  it('puts the former parent first, before the lists that were inside it', async () => {
    const world = new World();
    const ann = await world.user('ann');
    await home(ann);
    await foldAreas(ann.s);
    const lists = await ann.lists();
    const area = lists.find((l) => l.kind === 'area')!;
    const inArea = lists
      .filter((l) => l.parent === area.id)
      .sort((a, b) => (a.order < b.order ? -1 : 1));
    expect(inArea.map((l) => l.name)).toEqual(['Home', 'Chores', 'Garden', 'Garden › Beds']);
  });

  it('works without a server (local mode)', async () => {
    const world = new World();
    const ann = await world.user('ann');
    await home(ann);
    expect(await foldAreas(ann.s, { local: true })).toBe(true);
    expect((await shape(ann))[0]).toEqual([
      'Home',
      false,
      ['Home', 'Chores', 'Garden', 'Garden › Beds', 'Loose'],
    ]);
  });

  it('two devices folding at once make one area', async () => {
    const world = new World();
    const ann = await world.user('ann');
    await home(ann);
    const other = await ann.device();
    await other.sync();
    // Each folds before it sees what the other did.
    expect(await foldAreas(ann.s, { local: true })).toBe(true);
    expect(await foldAreas({ ...ann.s, engine: other }, { local: true })).toBe(true);
    for (const e of [ann.engine, other, ann.engine, other]) await e.sync();
    for (const e of [ann.engine, other]) {
      const lists = project(await e.storage.all()).lists;
      const areas = lists.filter((l) => l.kind === 'area');
      expect(areas).toHaveLength(1);
      expect(
        lists
          .filter((l) => l.parent === areas[0]!.id)
          .map((l) => l.name)
          .sort(),
      ).toEqual(['Chores', 'Garden', 'Garden › Beds', 'Home']);
    }
    // Both opened it with the same key (the server's).
    expect(await other.currentKeyId((await ann.lists()).find((l) => l.kind === 'area')!.id)).toBe(
      await ann.engine.currentKeyId((await ann.lists()).find((l) => l.kind === 'area')!.id),
    );
    expect(await foldAreas(ann.s)).toBe(false);
  });

  it('shares the area of a shared list with its people, who join it without being asked', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const bob = await world.user('bob');
    const homeId = await sharedList(world, ann, [bob]);
    await updateList(ann.engine, homeId, { name: 'Home' });
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a2' });
    await ann.engine.sync();
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === chores)!,
      homeId,
    );
    await ann.engine.sync();
    await bob.housekeeping();
    expect(await shape(bob)).toEqual([['Home', true, ['Home', 'Chores']]]);
    // Bob's app leaves Ann's lists alone.
    expect(await foldAreas(bob.s)).toBe(false);

    expect(await foldAreas(ann.s)).toBe(true);
    await ann.engine.sync();
    expect(await bob.housekeeping()).toMatchObject({ joined: 1 });
    await bob.housekeeping();
    expect(await shape(bob)).toEqual([['Home', false, ['Home', 'Chores']]]);
    const area = (await bob.lists()).find((l) => l.kind === 'area')!;
    expect(area.name).toBe('Home');
    expect((await bob.lists()).find((l) => l.id === homeId)?.parent).toBe(area.id);
    expect(await bob.titles(homeId)).toEqual(['Milk']);
  });

  it('moves tasks an older client put into an area to its first list, once, whoever does it', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const bob = await world.user('bob');
    const homeId = await sharedList(world, ann, [bob]);
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a2' });
    await ann.engine.sync();
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === chores)!,
      homeId,
    );
    await ann.engine.sync();
    await bob.housekeeping();
    await foldAreas(ann.s);
    await ann.engine.sync();
    await bob.housekeeping();
    await bob.housekeeping();
    const area = (await ann.lists()).find((l) => l.kind === 'area')!;
    // An older app of Bob's shows the area as a list and adds a task with a subtask to it.
    const task = await createItem(bob.engine, area.id, { title: 'Call plumber', order: 'a0' });
    await createItem(bob.engine, area.id, { title: 'Find number', order: 'a0', parent: task });
    await bob.engine.sync();
    await ann.engine.sync();
    // Both apps move it before either hears of the other's move.
    expect(await foldAreas(ann.s, { local: true })).toBe(true);
    expect(await foldAreas(bob.s, { local: true })).toBe(true);
    for (const e of [ann.engine, bob.engine, ann.engine, bob.engine]) await e.sync();
    for (const p of [ann, bob]) {
      expect(await p.titles(area.id)).toEqual([]);
      expect(await p.titles(homeId)).toEqual(['Call plumber', 'Find number', 'Milk']);
    }
    expect(await foldAreas(ann.s)).toBe(false);
  });

  it('leaves someone else’s list with lists inside for its owner, and folds own lists inside another’s area', () => {
    const l = (id: string, extra: Partial<Parameters<typeof foldPlan>[0][number]> = {}) => ({
      id,
      name: id,
      inbox: false,
      order: 'a0',
      parent: null,
      sharedParent: null,
      kind: 'list' as const,
      icon: null,
      color: null,
      ...extra,
    });
    const plan = foldPlan(
      [
        l('theirs'),
        l('in-theirs', { parent: 'theirs' }),
        l('area', { kind: 'area' }),
        l('a', { parent: 'area' }),
        l('b', { parent: 'a' }),
        l('c', { parent: 'b' }),
      ],
      (id) => id !== 'theirs' && id !== 'area',
    );
    expect(plan.areas).toEqual([]);
    expect(plan.moves).toEqual([
      { list: 'b', area: 'area', name: 'a › b' },
      { list: 'c', area: 'area', name: 'a › b › c' },
    ]);
  });
});

describe('ensurePersonalArea: every user has an area of their own (2026-11-10)', () => {
  const areas = async (e: SyncEngine) =>
    project(await e.storage.all()).lists.filter((l) => l.kind === 'area');

  it('makes "Personal" first for a user with lists and no area; their lists show in it', async () => {
    const world = new World();
    const ann = await world.user('ann');
    await createList(ann.engine, { name: 'Todo App', order: 'a1' });
    await createList(ann.engine, { name: 'Errands', order: 'a2' });
    const made = await ensurePersonalArea(ann.engine, 'Personal');
    expect(made).not.toBeNull();
    expect(made!.order < 'a1').toBe(true);
    expect((await areas(ann.engine)).map((a) => [a.id, a.name, a.icon, a.color])).toEqual([
      [made!.id, 'Personal', 'lucide:house', 'teal'],
    ]);
    // One place for lists: no headings; the lists are in it.
    const groups = areaGroups(project(await ann.engine.storage.all()).lists, () => true);
    expect(groups.map((g) => [g.key, g.lists.map((x) => x.name)])).toEqual([
      [made!.id, ['Todo App', 'Errands']],
    ]);
    expect(await ensurePersonalArea(ann.engine, 'Personal')).toBeNull();
  });

  it('two devices at once make one', async () => {
    const world = new World();
    const ann = await world.user('ann');
    await createList(ann.engine, { name: 'Errands', order: 'a1' });
    await ann.engine.sync();
    const other = await ann.device();
    await other.sync();
    const a = await ensurePersonalArea(ann.engine, 'Personal');
    const b = await ensurePersonalArea(other, 'Persönlich');
    expect(a!.id).toBe(b!.id);
    for (const e of [ann.engine, other, ann.engine, other]) await e.sync();
    for (const e of [ann.engine, other]) expect(await areas(e)).toHaveLength(1);
  });

  it('none while the user has an area of their own; not again once deleted', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const work = await createList(ann.engine, { name: 'Work', order: 'a1' });
    await updateList(ann.engine, work, { kind: 'area' });
    expect(await ensurePersonalArea(ann.engine, 'Personal')).toBeNull();
    // Without it: made; deleted: the user's lists with no area show in the built-in group.
    await updateList(ann.engine, work, { deletedAt: new Date().toISOString() });
    const made = await ensurePersonalArea(ann.engine, 'Personal');
    expect(made).not.toBeNull();
    await updateList(ann.engine, made!.id, { deletedAt: new Date().toISOString() });
    expect(await ensurePersonalArea(ann.engine, 'Personal')).toBeNull();
  });

  it('has an ID of its own per account, even with the same master key; one made before counts', async () => {
    // Its ID names a space, which the server keeps apart across accounts: two accounts with the
    // same keys (every user of an e2e worker) each make their own, not one the other can't write.
    const key = await deriveIdKey(await generateKey());
    expect(await personalAreaId(key, 'space-a')).not.toBe(await personalAreaId(key, 'space-b'));
    const world = new World();
    const ann = await world.user('ann');
    const made = await ensurePersonalArea(ann.engine, 'Personal');
    expect(made!.id).toBe(await personalAreaId(ann.engine, ann.engine.personalSpace));
    // A "Personal" made with an ID from before (todo's labels; with or, in older builds,
    // without the personal space), then deleted: not made again.
    for (const which of [0, 1]) {
      const bob = await world.user(`bob${which}`);
      const old = (
        await oldPersonalAreaIds((await bob.engine.oldIdKey())!, bob.engine.personalSpace)
      )[which]!;
      await createArea(bob.engine, { name: 'Personal', order: 'a0' }, old);
      await updateList(bob.engine, old, { deletedAt: new Date().toISOString() });
      expect(await ensurePersonalArea(bob.engine, 'Personal')).toBeNull();
    }
  });

  it('makes it when the user’s only area is shared (their lists would look shared there)', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const bob = await world.user('bob');
    const family = await sharedList(world, ann, [bob]);
    await updateList(ann.engine, family, { kind: 'area' });
    expect(await ensurePersonalArea(ann.engine, 'Personal')).not.toBeNull();
  });
});

describe('the identity reset (M51bVT2d): every key changes once, shared lists keep working', () => {
  /** Ann's list shared with Bob and Cy, Dan invited and not answered yet: all with old keys. */
  async function before() {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann', { old: true }),
      await world.user('bob', { old: true }),
      await world.user('cy', { old: true }),
      await world.user('dan', { old: true }),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await trustContact(ann.engine, dan.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, dan.info);
    for (const p of [bob, cy]) await p.housekeeping();
    const old = { ann: ann.info.publicKey, bob: bob.info.publicKey };
    world.reset();
    return { world, ann, bob, cy, dan, list, old };
  }

  it('makes the new keys with the new label, not the old one', async () => {
    // A fixed master key: a later change of the label goes red here.
    const mk = new Uint8Array(32).map((_, i) => i);
    const now = await deriveIdentity(mk);
    expect(now.publicKey).toBe('Y00qjH1eaT4ortjo4nnDKe+jK9d32bthgdY0fSzQFSU=');
    expect(now.publicKey).not.toBe((await oldIdentity(mk)).publicKey);
  });

  it('takes everyone’s new key once, without a warning, and the lists go on', async () => {
    const { world, ann, bob, dan, list, old } = await before();
    // Ann's app starts first: Bob has no key yet, so nobody is taken for anyone.
    await ann.restart();
    await bob.restart();
    expect(bob.info.publicKey).not.toBe(old.bob);
    await ann.housekeeping();
    // Ann's devices know Bob by his new key now, not verified; the list says it too.
    expect(await checkKey(ann.engine, bob.info)).toEqual({ status: 'known', verified: false });
    expect(await vouched(ann.engine, list, bob.info)).toBe(true);
    expect(await checkKey(bob.engine, ann.info)).toEqual({ status: 'known', verified: false });
    expect(await bob.titles(list)).toEqual(['Milk']);

    // Dan's invitation was sealed to the old keys: Ann's app sends it again once he has one.
    await dan.restart();
    await ann.housekeeping();
    expect(world.shares.filter((x) => x.to === dan.id && x.kind === 'invite')).toHaveLength(1);
    expect(await dan.accept()).toBe(1);
    await dan.housekeeping();
    expect(await dan.titles(list)).toEqual(['Milk']);
    // Once: nothing flagged any more, nothing sent again.
    const sent = world.shares.length;
    await ann.housekeeping();
    expect(world.shares.length).toBe(sent);
  });

  it('someone whose security code was compared counts as not compared under their new key', async () => {
    const world = new World();
    const [ann, bob] = [
      await world.user('ann', { old: true }),
      await world.user('bob', { old: true }),
    ];
    await trustContact(ann.engine, bob.info, true);
    expect(await checkKey(ann.engine, bob.info)).toEqual({ status: 'known', verified: true });
    world.reset();
    await ann.restart();
    await bob.restart();
    // The first look takes the new key, the later ones find it noted.
    for (let i = 0; i < 2; i++)
      expect(await checkKey(ann.engine, bob.info)).toEqual({ status: 'known', verified: false });
  });

  it('sends an invitation bundled with a group’s again without it, and goes on after a refused one (noykaVGa)', async () => {
    const world = new World();
    const people = [];
    for (const name of ['ann', 'bob', 'dan', 'eve', 'fay'])
      people.push(await world.user(name, { old: true }));
    const [ann, bob, dan, eve, fay] = people as [Person, Person, Person, Person, Person];
    const list = await sharedList(world, ann, [bob]);
    for (const p of [dan, eve, fay]) {
      await trustContact(ann.engine, p.info, false);
      await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, p.info);
    }
    const invite = (p: Person) => world.shares.find((s) => s.to === p.id && s.kind === 'invite')!;
    // Neither is in the group: Dan's came with its invitation, Eve left it meanwhile.
    world.groupMembers.set('family', new Set());
    Object.assign(invite(dan), { group: 'family', bundled: true });
    Object.assign(invite(eve), { group: 'family' });
    world.reset();
    await ann.restart();
    for (const p of [dan, eve, fay]) await p.restart();
    const old = invite(eve).sealed;
    await ann.housekeeping();
    expect(invite(eve).sealed).toBe(old);
    for (const p of [dan, fay]) {
      expect(await p.accept()).toBe(1);
      await p.housekeeping();
      expect(await p.titles(list)).toEqual(['Milk']);
    }
  });

  it('a removal after it: the new key goes to the new keys only, and Cy without one gets nothing', async () => {
    const { world, ann, bob, cy, list } = await before();
    await ann.restart();
    await bob.restart();
    await bob.housekeeping();
    await ann.housekeeping();
    // Cy hasn't opened her app since: no key on the server. Ann removes her.
    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    expect(await version(ann, list)).toBe(2);
    expect(world.shares.filter((x) => x.to === cy.id)).toEqual([]);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(bob, list)).toBe(2);
    expect(await bob.titles(list)).toEqual(['Eggs', 'Milk']);
  });

  it('a key change after the reset still warns, and gets no list key', async () => {
    const { world, ann, bob, list } = await before();
    await ann.restart();
    await bob.restart();
    await bob.housekeeping();
    await ann.housekeeping();
    // The server swaps Bob's key for one of its own.
    const mal = await world.madeUp('mal');
    const swapped = { ...bob.info, publicKey: mal.info.publicKey };
    world.users.set(bob.id, swapped);
    expect(await checkKey(ann.engine, swapped)).toEqual({ status: 'changed', verified: false });
    expect(await vouched(ann.engine, list, swapped)).toBe(false);
    world.mark(list);
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
    expect(await world.opened({ ...mal, id: bob.id })).toEqual([]);
  });

  it('no key yet is no new key: nothing is taken for an empty one', async () => {
    const { ann, bob, list } = await before();
    await ann.restart();
    const keyless = { ...bob.info, publicKey: '' };
    expect(await checkKey(ann.engine, keyless)).toEqual({ status: 'changed', verified: false });
    expect(await vouched(ann.engine, list, keyless)).toBe(false);
    // Bob's old key stays noted until he has a new one.
    await bob.restart();
    expect(await checkKey(ann.engine, bob.info)).toEqual({ status: 'known', verified: false });
  });

  it('peekKey answers as checkKey but takes no key: a list on screen remembers nothing', async () => {
    const { world, ann, bob } = await before();
    await ann.restart();
    await bob.restart();
    const was = await getContact(ann.engine, bob.id);
    expect(was?.publicKey).not.toBe(bob.info.publicKey);
    // Bob's key after the reset: known, unverified, yet Ann's contact stays as it was.
    expect(await peekKey(ann.engine, bob.info)).toEqual({ status: 'known', verified: false });
    expect(await getContact(ann.engine, bob.id)).toEqual(was);
    // checkKey takes it.
    expect(await checkKey(ann.engine, bob.info)).toEqual({ status: 'known', verified: false });
    expect((await getContact(ann.engine, bob.id))?.publicKey).toBe(bob.info.publicKey);
    // A key swapped after that warns, as checkKey's does.
    const mal = await world.madeUp('mal');
    const swapped = { ...bob.info, publicKey: mal.info.publicKey };
    expect(await peekKey(ann.engine, swapped)).toEqual({ status: 'changed', verified: false });
    expect(await checkKey(ann.engine, swapped)).toEqual({ status: 'changed', verified: false });
    expect(await peekKey(ann.engine, mal.info)).toEqual({ status: 'new', verified: false });
    // A first post-quantum key: known, and not pinned by a peek.
    const cy = await world.madeUp('cy');
    await trustContact(ann.engine, { ...cy.info, kemPublicKey: null }, true);
    expect((await getContact(ann.engine, cy.id))?.kemPublicKey).toBeFalsy();
    expect(await peekKey(ann.engine, cy.info)).toEqual({ status: 'known', verified: true });
    expect((await getContact(ann.engine, cy.id))?.kemPublicKey).toBeFalsy();
    expect(await checkKey(ann.engine, cy.info)).toEqual({ status: 'known', verified: true });
    expect((await getContact(ann.engine, cy.id))?.kemPublicKey).toBe(cy.info.kemPublicKey);
  });

  it('a server that says nothing of a reset gets no key taken', async () => {
    const { world, ann, bob, list } = await before();
    world.identity = 1;
    await ann.restart();
    await bob.restart();
    await ann.housekeeping();
    expect(await checkKey(ann.engine, bob.info)).toEqual({ status: 'changed', verified: false });
    expect(await vouched(ann.engine, list, bob.info)).toBe(false);
  });
});

describe('a handover names only an heir the list vouches for', () => {
  /** What was sealed to someone, opened with their real key. */
  const openedBy = async (world: World, p: Person) =>
    (await world.opened({ id: p.id, ...(await p.engine.shareIdentity()) })) as {
      owner?: { id: string; publicKey: string };
    }[];

  it('refuses an heir whose key the server swapped, or whom the list never named', async () => {
    const world = new World();
    const [ann, bob, cy, dee] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dee'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await bob.housekeeping();
    const mal = await world.madeUp('mal');
    // The server gives Cy a key of its own: Bob would pin it as the next owner's.
    world.users.set(cy.id, { ...cy.info, publicKey: mal.info.publicKey });
    await expect(makeOwner(ann.s, await ann.lists(), { id: list }, cy.id)).rejects.toThrow();
    // Dee is real and known to Ann, but the server added her to the list by itself.
    world.users.set(cy.id, cy.info);
    await trustContact(ann.engine, dee.info, false);
    world.addMember(list, dee.id);
    await expect(makeOwner(ann.s, await ann.lists(), { id: list }, dee.id)).rejects.toThrow();

    expect(world.roleOf(list, ann.id)).toBe('owner');
    expect(await listOwner(ann.engine, list)).toEqual({ user: ann.id, next: null });
    const owners = (await openedBy(world, bob)).map((m) => m.owner).filter(Boolean);
    expect(owners).toEqual([]);
    // Cy with her own key: handed over as before.
    await makeOwner(ann.s, await ann.lists(), { id: list }, cy.id);
    expect((await openedBy(world, bob)).map((m) => m.owner)).toContainEqual({
      id: cy.id,
      publicKey: cy.info.publicKey,
    });
  });
});

describe('someone who went on their own is noted as gone at the next key', () => {
  it('a server listing a leaver or a decliner again gets them no later key', async () => {
    const world = new World();
    const [ann, bob, cy, dee] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dee'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await trustContact(ann.engine, dee.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, dee.info);
    // Cy leaves; Dee declines: each a rekey mark, and Ann's device makes version 2.
    await leaveList(cy.s, await cy.lists(), { id: list });
    const invite = world.shares.find((x) => x.to === dee.id && x.kind === 'invite')!;
    await dee.acct.declineShare(invite.id);
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(2);
    expect(await vouched(ann.engine, list, cy.info)).toBe(false);
    expect(await vouched(ann.engine, list, dee.info)).toBe(false);

    // The server lists both again, by itself, and marks the list for a new key.
    world.addMember(list, cy.id);
    world.addMember(list, dee.id);
    world.mark(list);
    await ann.housekeeping();
    expect(await version(ann, list)).toBe(3);
    for (const p of [cy, dee])
      expect(world.shares.filter((x) => x.to === p.id && x.kind === 'key')).toEqual([]);
    expect(await bob.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(bob, list)).toBe(3);
  });

  it('inviting them again by hand still works', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await leaveList(cy.s, await cy.lists(), { id: list });
    await ann.housekeeping();
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, cy.info);
    // As the app: a sync first, so Cy's device no longer counts itself in the list.
    await cy.engine.sync();
    expect(await cy.accept()).toBe(1);
    await removeFromList(ann.s, await ann.lists(), { id: list }, bob.id);
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(cy, list)).toBe(3);
  });
});

describe("the server's word that the owner left can be undone by the owner", () => {
  it('a member who followed a made-up heir still takes the real owner’s next key', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, cy, dan]);
    await cy.housekeeping();
    // For Cy's pulls only, the server says Ann left and handed the list to Bob (a real member).
    const m = world.spaces.get(list)!;
    m.delete(ann.id);
    m.set(bob.id, 'owner');
    await cy.housekeeping();
    expect(await listOwner(cy.engine, list)).toEqual({ user: bob.id, next: null, prior: ann.id });
    m.set(ann.id, 'owner');
    m.set(bob.id, 'editor');

    // Ann never left: she removes Dan, and her new key reaches Cy.
    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(cy, list)).toBe(2);
    expect(await cy.titles(list)).toEqual(['Eggs', 'Milk']);
    expect(await listOwner(cy.engine, list)).toEqual({ user: ann.id, next: null });
  });
});

/** A list of Ann's with Bob, Cy and Dan; Dan left, so the list waits for a new key. */
async function danLeft(world: World) {
  const [ann, bob, cy, dan] = [
    await world.user('ann'),
    await world.user('bob'),
    await world.user('cy'),
    await world.user('dan'),
  ];
  const list = await sharedList(world, ann, [bob, cy, dan]);
  for (const p of [bob, cy, dan]) await p.housekeeping();
  await leaveList(dan.s, await dan.lists(), { id: list });
  return { ann, bob, cy, dan, list };
}

describe('two owners never make two keys of one version (2UISYvKQ)', () => {
  /**
   * Ann made version 2, wrote under it and handed the list to Bob, who saw none of it yet. He
   * knows it goes to him: a first try, cut off after its message, told him.
   */
  async function handedOver(world: World) {
    const t = await danLeft(world);
    world.rekey.delete(t.list);
    const api = { ...t.ann.s.api, makeOwner: () => Promise.reject(new Error('503')) };
    await expect(
      makeOwner({ ...t.ann.s, api }, await t.ann.lists(), { id: t.list }, t.bob.id),
    ).rejects.toThrow('503');
    await t.bob.housekeeping();
    expect(await listOwner(t.bob.engine, t.list)).toEqual({ user: t.ann.id, next: t.bob.id });
    world.mark(t.list);
    await t.ann.housekeeping();
    expect(await version(t.ann, t.list)).toBe(2);
    await createItem(t.ann.engine, t.list, { title: 'Eggs', order: 'a1' });
    await t.ann.engine.sync();
    await makeOwner(t.ann.s, await t.ann.lists(), { id: t.list }, t.bob.id);
    expect(await version(t.bob, t.list)).toBe(1);
    return t;
  }

  it('the new owner takes the old owner’s waiting key before making one', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await handedOver(world);
    await leaveList(cy.s, await cy.lists(), { id: list });
    await bob.housekeeping();
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(3);
    expect(await bob.titles(list)).toEqual(['Eggs', 'Milk']);
    expect(await listOwner(bob.engine, list)).toEqual({ user: bob.id, next: null });
    await createItem(bob.engine, list, { title: 'Bread', order: 'a2' });
    await bob.engine.sync();
    await ann.housekeeping();
    expect(await ann.titles(list)).toEqual(['Bread', 'Eggs', 'Milk']);
  });

  it('also when the new owner’s first step is to remove the old one', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await handedOver(world);
    // Bob's app hasn't even synced since: only the members it asks for say the list is his.
    await removeFromList(bob.s, await bob.lists(), { id: list }, ann.id);
    expect(await version(bob, list)).toBe(3);
    await bob.housekeeping();
    expect(await bob.titles(list)).toEqual(['Eggs', 'Milk']);
    await createItem(bob.engine, list, { title: 'Bread', order: 'a2' });
    await bob.engine.sync();
    await cy.housekeeping();
    await cy.housekeeping();
    expect(await cy.titles(list)).toEqual(['Bread', 'Eggs', 'Milk']);
    // Ann, taken out, gets none of it.
    expect(world.shares.filter((s) => s.to === ann.id && s.spaceId === list)).toEqual([]);
  });

  it('a handover makes the key the list waits for first, also with a read-only link', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await danLeft(world);
    const links = new Map<string, ViewLinkCreate>();
    const ls: LinkSharer = {
      ...ann.s,
      links: {
        get: async (id) => (links.has(id) ? ({ id: links.get(id)!.id } as ViewLinkInfo) : null),
        create: async (id, req) => void links.set(id, req),
        update: async (id) => links.has(id),
        remove: async (id) => void links.delete(id),
      },
      people: async () => [],
    };
    await createViewLink(ls, list, null);
    expect(world.rekey.has(list)).toBe(true);
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    // One new version, for both.
    expect(await version(ann, list)).toBe(2);
    expect(world.rekey.has(list)).toBe(false);
    const told = (await world.opened({
      id: cy.id,
      ...(await cy.engine.shareIdentity()),
    })) as { version: number; owner?: { id: string } }[];
    expect(told.filter((m) => m.owner?.id === bob.id).map((m) => m.version)).toEqual([2]);
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
  });

  it('a new key that fails stops the handover before anyone is told', async () => {
    const world = new World();
    const { ann, bob, list } = await danLeft(world);
    const api = { ...ann.s.api, shareKey: () => Promise.reject(new Error('503')) };
    await expect(
      makeOwner({ ...ann.s, api }, await ann.lists(), { id: list }, bob.id),
    ).rejects.toThrow('503');
    expect(world.roleOf(list, ann.id)).toBe('owner');
    expect(world.rekey.has(list)).toBe(true);
    expect(world.shares.filter((s) => s.spaceId === list)).toEqual([]);
  });

  it('a key from someone who isn’t the owner, or an unusable one, doesn’t hold up the new key', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await danLeft(world);
    // Made up by the server: Cy, a member, sends Bob a version 2; and Ann's name on nonsense.
    const planted = await toBase64(await generateKey());
    const message = { spaceId: list, version: 2, key: planted };
    world.send(cy.id, bob.id, list, 'key', await sealedBy(cy, bob, message));
    world.send(ann.id, bob.id, list, 'key', 'AAAA');
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    await leaveList(cy.s, await cy.lists(), { id: list });
    await bob.housekeeping();
    // Ann's version 2, then Bob's own: Cy's counted for nothing.
    expect(await version(bob, list)).toBe(3);
    const held = await bob.engine.personalRecord(await keyRecordId(bob.engine, list, 2));
    expect(held?.payload).toBeTruthy();
    expect(JSON.stringify(held!.payload)).not.toContain(planted);
    expect(await listOwner(bob.engine, list)).toEqual({ user: bob.id, next: null });
  });

  it('when the waiting keys can’t be fetched nobody is removed, and no key is made until they can', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await handedOver(world);
    await bob.engine.sync();
    const api = { ...bob.s.api, getShares: () => Promise.reject(new Error('503')) };
    await expect(
      removeFromList({ ...bob.s, api }, await bob.lists(), { id: list }, ann.id),
    ).rejects.toThrow('503');
    expect(world.roleOf(list, ann.id)).toBe('editor');
    await leaveList(cy.s, await cy.lists(), { id: list });
    await bob.engine.sync();
    expect(await rekeyLists({ ...bob.s, api })).toBe(0);
    expect(await version(bob, list)).toBe(1);
    expect(await rekeyLists(bob.s)).toBe(1);
    expect(await version(bob, list)).toBe(3);
  });

  // A share is accepted, and so gone, only once its key is on the server for the user's other
  // devices: one of them making a key right then comes after it.
  it.each(['new key', 'pull'])(
    'the new owner’s second device doesn’t miss the waiting key either (%s)',
    async (how) => {
      const world = new World();
      const { bob, cy, list } = await handedOver(world);
      const second = await bob.device();
      await second.sync();
      await leaveList(cy.s, await cy.lists(), { id: list });
      await bob.engine.sync();
      let made = 0;
      const other = async () => {
        if (made) return;
        await second.sync();
        made += await rekeyLists({ ...bob.s, engine: second });
      };
      if (how === 'pull') {
        const acct = {
          ...bob.acct,
          acceptShare: async (id: string) => {
            const res = await bob.acct.acceptShare(id);
            await other();
            return res;
          },
        };
        await receiveShares(acct, bob.engine, { profiles: false });
      } else {
        const api = {
          ...bob.s.api,
          acceptShare: async (id: string) => {
            const res = await bob.s.api.acceptShare(id);
            await other();
            return res;
          },
        };
        await rekeyLists({ ...bob.s, api });
      }
      expect(made).toBe(1);
      await bob.housekeeping();
      await second.sync();
      expect(await bob.titles(list)).toEqual(['Eggs', 'Milk']);
      expect(await second.currentKeyId(list)).toBe(await bob.engine.currentKeyId(list));
    },
  );

  it('handing the list on takes the waiting key first, so the members believe who gets it', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await handedOver(world);
    await cy.housekeeping();
    expect(await version(cy, list)).toBe(2);
    await makeOwner(bob.s, await bob.lists(), { id: list }, cy.id);
    expect(await version(bob, list)).toBe(2);
    await cy.housekeeping();
    expect(await listOwner(cy.engine, list)).toEqual({ user: cy.id, next: null });
    await ann.housekeeping();
    // Cy's next key counts for Ann, who's still in it.
    await leaveList(bob.s, await bob.lists(), { id: list });
    await cy.housekeeping();
    await ann.housekeeping();
    expect(await version(cy, list)).toBe(3);
    expect(await version(ann, list)).toBe(3);
  });

  // 3ogqgHkQ: the first owner left, so the two away know only whom that one handed it to.
  it('handed on twice while the last owner and a member were away, everyone reads it', async () => {
    const world = new World();
    const people = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ] as const;
    const [ann, bob, cy, dan] = people;
    const list = await createList(ann.engine, { name: 'Groceries', order: 'a0' });
    await createItem(ann.engine, list, { title: 'Milk', order: 'a0' });
    await ann.engine.sync();
    for (const p of [bob, cy, dan]) {
      await trustContact(ann.engine, p.info, false);
      await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Groceries' }, p.info);
      expect(await p.accept()).toBe(1);
    }
    for (let i = 0; i < 2; i++) for (const p of people) await p.housekeeping();
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    // They hear that it goes to Bob, then nothing more.
    for (const p of [cy, dan]) await p.housekeeping();
    await bob.housekeeping();
    await leaveList(ann.s, await ann.lists(), { id: list });
    await bob.housekeeping();
    await createItem(bob.engine, list, { title: 'Eggs', order: 'a1' });
    await bob.engine.sync();
    await makeOwner(bob.s, await bob.lists(), { id: list }, cy.id);
    for (let i = 0; i < 3; i++) for (const p of [dan, cy, bob]) await p.housekeeping();
    for (const p of [bob, cy, dan]) {
      expect(await p.titles(list)).toEqual(['Eggs', 'Milk']);
      const owner = await listOwner(p.engine, list);
      // (Named as the next one until their own first key version.)
      expect([owner?.user, owner?.next]).toContain(cy.id);
    }
  });

  it('a device that hasn’t heard of the handover makes no key any more', async () => {
    const world = new World();
    const { ann, bob, list } = await danLeft(world);
    await ann.engine.sync();
    const second = await ann.device();
    await second.sync();
    await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
    await expect(rotateListKey({ ...ann.s, engine: second }, list)).rejects.toThrow();
    await ann.engine.sync();
    expect(await version(ann, list)).toBe(2);
  });

  // The other device's key reaches people before the members are told again, or only after.
  it.each([
    ['before', 2],
    ['after', 6],
  ])(
    'the old owner’s second device sends a new key %s the members are told again',
    async (_, arrives) => {
      const world = new World();
      const { ann, bob, cy, dan, list } = await danLeft(world);
      await ann.engine.sync();
      const second = await ann.device();
      await second.sync();
      world.rekey.delete(list);
      const late: (() => Promise<unknown>)[] = [];
      const slow = {
        ...ann.s.api,
        shareKey: async (...args: Parameters<typeof ann.s.api.shareKey>) =>
          void late.push(() => ann.s.api.shareKey(...args)),
      };
      let sent = 0;
      const api = {
        ...ann.s.api,
        shareKey: async (...args: Parameters<typeof ann.s.api.shareKey>) => {
          await ann.s.api.shareKey(...args);
          sent++;
          // Bob and Cy were told: now Ann's other device removes someone.
          if (sent === 2) {
            world.addMember(list, dan.id);
            const other = { ...ann.s, engine: second, api: slow };
            await removeFromList(other, await ann.lists(), { id: list }, dan.id);
          }
          if (sent === arrives) for (const send of late.splice(0)) await send();
        },
      };
      await makeOwner({ ...ann.s, api }, await ann.lists(), { id: list }, bob.id);
      expect(late).toEqual([]);
      // Told, a newer key, told again.
      expect(sent).toBe(6);
      expect(await version(ann, list)).toBe(3);
      await cy.housekeeping();
      expect(await listOwner(cy.engine, list)).toEqual({ user: ann.id, next: bob.id });
      // Bob can make keys: when someone goes he makes one, and Cy takes it from him.
      await leaveList(ann.s, await ann.lists(), { id: list });
      await bob.housekeeping();
      await bob.housekeeping();
      expect(await version(bob, list)).toBe(4);
      expect(await listOwner(bob.engine, list)).toEqual({ user: bob.id, next: null });
      await createItem(bob.engine, list, { title: 'Bread', order: 'a2' });
      await bob.engine.sync();
      await cy.housekeeping();
      await cy.housekeeping();
      expect(await version(cy, list)).toBe(4);
      expect(await cy.titles(list)).toEqual(['Bread', 'Milk']);
    },
  );

  // Whoever hands a list on and leaves it can't send their newest key again (cF2edxRv).
  describe.each([['before'], ['after']])('the old owner leaves, Cy syncs %s Bob', (when) => {
    async function left(world: World) {
      const t = await handedOver(world);
      await leaveList(t.ann.s, await t.ann.lists(), { id: t.list });
      expect(world.rekey.has(t.list)).toBe(true);
      return t;
    }

    async function settled(world: World, { ann, bob, cy, list }: Awaited<ReturnType<typeof left>>) {
      if (when === 'before') await cy.housekeeping();
      for (const p of [bob, bob, cy, cy]) await p.housekeeping();
      expect(await version(bob, list)).toBe(3);
      expect(world.rekey.has(list)).toBe(false);
      await createItem(bob.engine, list, { title: 'Bread', order: 'a2' });
      await bob.engine.sync();
      await cy.housekeeping();
      for (const p of [bob, cy]) {
        expect(await version(p, list)).toBe(3);
        expect(await p.titles(list)).toEqual(['Bread', 'Eggs', 'Milk']);
        expect(await listOwner(p.engine, list)).toMatchObject({ user: bob.id, next: null });
      }
      expect(world.shares.filter((s) => s.to === ann.id && s.spaceId === list)).toEqual([]);
    }

    it('the new owner has the old one’s key, and makes the next', async () => {
      const world = new World();
      await settled(world, await left(world));
    });

    it('also when the newest share doesn’t say who gets the list', async () => {
      const world = new World();
      const t = await left(world);
      // Only the new key's own message arrives, not the one the handover sent.
      const keys = world.shares.filter((s) => s.to === t.bob.id);
      const says = (await world.opened({
        id: t.bob.id,
        ...(await t.bob.engine.shareIdentity()),
      })) as { owner?: object }[];
      const quiet = keys.filter((_, i) => !says[i]!.owner);
      expect(quiet.length).toBeGreaterThan(0);
      expect(quiet.length).toBeLessThan(keys.length);
      world.shares = world.shares.filter((s) => !keys.includes(s) || quiet.includes(s));
      await settled(world, t);
    });

    it('and one who comes back as an editor changes nothing with an old key', async () => {
      const world = new World();
      const t = await left(world);
      const { ann, bob, cy, list } = t;
      for (let i = 0; i < 2; i++) await bob.housekeeping();
      await inviteToList(bob.s, await bob.lists(), { id: list, name: 'Home' }, ann.info);
      await ann.engine.sync();
      expect(await ann.accept()).toBe(1);
      await ann.housekeeping();
      expect(world.roleOf(list, ann.id)).toBe('editor');
      for (let i = 0; i < 2; i++) await cy.housekeeping();
      for (const p of [bob, cy]) {
        expect(await version(p, list)).toBe(3);
        expect(await listOwner(p.engine, list)).toEqual({ user: bob.id, next: null });
        expect(await p.titles(list)).toEqual(['Eggs', 'Milk']);
      }
    });

    it('makes no key while the waiting ones can’t be fetched', async () => {
      const world = new World();
      const t = await left(world);
      await t.bob.engine.sync();
      const api = { ...t.bob.s.api, getShares: () => Promise.reject(new Error('503')) };
      expect(await rekeyLists({ ...t.bob.s, api })).toBe(0);
      expect(await version(t.bob, t.list)).toBe(1);
      expect(world.rekey.has(t.list)).toBe(true);
      await settled(world, t);
    });
  });

  it('a key another device sent right before the handover makes another round, and everyone ends with one key', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await danLeft(world);
    await ann.engine.sync();
    const second = await ann.device();
    await second.sync();
    world.rekey.delete(list);
    const asked: (number | undefined)[] = [];
    const api = {
      ...ann.s.api,
      makeOwner: async (space: string, user: string, version?: number) => {
        // After this device's last look: the other one knows nothing of the handover.
        if (!asked.length) {
          await second.sync();
          await rotateListKey({ ...ann.s, engine: second }, list);
        }
        asked.push(version);
        await ann.s.api.makeOwner(space, user, version);
      },
    };
    await makeOwner({ ...ann.s, api }, await ann.lists(), { id: list }, bob.id);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBeGreaterThan(asked[0]! + 1);
    expect(world.roleOf(list, bob.id)).toBe('owner');
    // The number was Ann's word: Bob's own handover isn't held to it.
    expect(world.keyVersions.has(list)).toBe(false);
    for (const p of [bob, cy, ann, bob, cy]) await p.housekeeping();
    const newest = await version(ann, list);
    expect(newest).toBe(asked[1]);
    for (const p of [bob, cy]) {
      expect(await version(p, list)).toBe(newest);
      expect(await p.engine.spaceKey(list, newest)).toEqual(
        await ann.engine.spaceKey(list, newest),
      );
      expect(await listOwner(p.engine, list)).toMatchObject({ user: bob.id });
    }
  });

  it('a handover the server keeps refusing for a newer key leaves the owner the owner', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await danLeft(world);
    await ann.engine.sync();
    world.rekey.delete(list);
    world.keyVersions.set(list, 1000);
    await expect(makeOwner(ann.s, await ann.lists(), { id: list }, bob.id)).rejects.toThrow(
      'kept changing',
    );
    expect(world.roleOf(list, ann.id)).toBe('owner');
    for (const p of [bob, cy]) {
      await p.housekeeping();
      expect(await listOwner(p.engine, list)).toEqual({ user: ann.id, next: null });
    }
  });

  it('a new key is the newest, also when it fills a gap below another', async () => {
    const world = new World();
    const ann = await world.user('ann');
    const list = await sharedList(world, ann, [await world.user('bob')]);
    // A higher version is there already.
    await storeSpaceKey(ann.engine, {
      spaceId: list,
      version: 3,
      key: await toBase64(await generateKey()),
    });
    expect(await version(ann, list)).toBe(1);
    expect(await rotateSpaceKey(ann.engine, list)).toBe(4);
    expect(await version(ann, list)).toBe(4);
  });

  it('keys that keep changing stop the handover, and the owner stays the owner for everyone', async () => {
    const world = new World();
    const { ann, bob, cy, list } = await danLeft(world);
    await ann.engine.sync();
    const second = await ann.device();
    await second.sync();
    world.rekey.delete(list);
    // Eve is invited only.
    const eve = await world.user('eve');
    await trustContact(ann.engine, eve.info, false);
    await inviteToList(ann.s, await ann.lists(), { id: list, name: 'Home' }, eve.info);
    let sent = 0;
    let handed = 0;
    const api = {
      ...ann.s.api,
      shareKey: async (...args: Parameters<typeof ann.s.api.shareKey>) => {
        await ann.s.api.shareKey(...args);
        // Each time both were told, the other device makes a key (a read-only link turned off).
        if (args[1].kind !== 'key' || ++sent % 4 !== 2) return;
        await second.sync();
        await rotateListKey({ ...ann.s, engine: second }, list);
      },
      makeOwner: async () => void handed++,
    };
    await expect(
      makeOwner({ ...ann.s, api }, await ann.lists(), { id: list }, bob.id),
    ).rejects.toThrow('kept changing');
    expect(handed).toBe(0);
    expect(world.roleOf(list, ann.id)).toBe('owner');
    for (const p of [bob, cy]) {
      await p.housekeeping();
      expect(await listOwner(p.engine, list)).toEqual({ user: ann.id, next: null });
      expect(await version(p, list)).toBe(await version(ann, list));
    }
    // Her invitation no longer names Bob.
    expect(await eve.accept()).toBe(1);
    expect(await listOwner(eve.engine, list)).toEqual({ user: ann.id, next: null });
  });
});

describe('a handover ends the list’s read-only link with a new key', () => {
  it('the members are told of the new owner with a version the link never had', async () => {
    const world = new World();
    const [ann, bob, cy] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
    ];
    const list = await sharedList(world, ann, [bob, cy]);
    await bob.housekeeping();
    // A server that keeps serving the link after the handover (the real one deletes it then).
    const links = new Map<string, ViewLinkCreate>();
    const ls: LinkSharer = {
      ...ann.s,
      links: {
        get: async (id) => (links.has(id) ? ({ id: links.get(id)!.id } as ViewLinkInfo) : null),
        create: async (id, req) => void links.set(id, req),
        update: async (id) => links.has(id),
        remove: async (id) => void links.delete(id),
      },
      people: async () => [],
    };
    await createViewLink(ls, list, null);
    await makeOwner(ann.s, await ann.lists(), { id: list }, cy.id);

    expect(await version(ann, list)).toBe(2);
    const told = (await world.opened({
      id: bob.id,
      ...(await bob.engine.shareIdentity()),
    })) as { version: number; owner?: { id: string } }[];
    expect(told.filter((m) => m.owner?.id === cy.id).map((m) => m.version)).toEqual([2]);
    expect(await viewLinkOf(ann.engine, list)).toMatchObject({ off: true, secret: '' });
    // The new owner holds it, and Bob takes it.
    await cy.housekeeping();
    expect(await version(cy, list)).toBe(2);
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
    expect(await listOwner(bob.engine, list)).toEqual({ user: cy.id, next: null });
  });
});

describe("a fresh device takes the server's owner only if the list names them", () => {
  it('none for a member the server made owner while withholding the owner record', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await sharedList(world, ann, [bob]);
    await bob.housekeeping();
    // The server withholds Bob's owner record from his new device, and names Mal the owner.
    const withheld = `${bob.id}/${await ownerRecordId(bob.engine, list)}`;
    expect(world.records.has(withheld)).toBe(true);
    world.records.delete(withheld);
    const mal = await world.madeUp('mal');
    world.addMember(list, mal.id, 'owner');
    world.addMember(list, ann.id, 'editor');
    const phone = await bob.device();
    await bob.housekeeping(phone);
    expect(await listOwner(phone, list)).toBeNull();
    // Mal's key isn't taken, nor is Mal noted in the list.
    const message = { spaceId: list, version: 2, key: await toBase64(await generateKey()) };
    world.send(mal.id, bob.id, list, 'key', await sealForUser(message, bob.info, mal.secretKey));
    expect(await bob.housekeeping(phone)).toMatchObject({ gotKeys: false });
    expect(await phone.personalRecord(await keyRecordId(phone, list, 2))).toBeUndefined();
    expect(await vouched(phone, list, mal.info)).toBe(false);

    // With Ann the owner again, a new device takes her: the list names her.
    world.addMember(list, ann.id, 'owner');
    world.spaces.get(list)!.delete(mal.id);
    world.shares = world.shares.filter((x) => x.from.id !== mal.id);
    const tablet = await bob.device();
    await bob.housekeeping(tablet);
    expect(await listOwner(tablet, list)).toEqual({ user: ann.id, next: null });
  });

  it('the heir’s own new key leaves the real owner noted, so their later key still counts', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, cy, dan]);
    for (const p of [bob, cy]) await p.housekeeping();
    // For Bob's and Cy's pulls, the server says Ann left and handed the list to Bob.
    const m = world.spaces.get(list)!;
    m.delete(ann.id);
    m.set(bob.id, 'owner');
    for (const p of [bob, cy]) await p.housekeeping();
    expect(await listOwner(bob.engine, list)).toEqual({ user: bob.id, next: null, prior: ann.id });
    // Bob's device makes a new key (a rekey mark); Cy takes it from the owner she knows now.
    m.set(ann.id, 'editor');
    world.mark(list);
    await bob.housekeeping();
    expect(await version(bob, list)).toBe(2);
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    // Before, Bob's key ended the fallback (`next` cleared).
    expect(await listOwner(cy.engine, list)).toEqual({ user: bob.id, next: null, prior: ann.id });
    m.set(ann.id, 'owner');
    m.set(bob.id, 'editor');
    world.rekey.delete(list);

    // Ann never left: she removes Dan, and then makes another key. Her first new version is the
    // one Bob made too (not stored over his), the second reaches Cy and Bob.
    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await listOwner(cy.engine, list)).toEqual({ user: ann.id, next: null });
    await rotateListKey(ann.s, list);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();
    for (const p of [cy, bob]) {
      expect(await p.housekeeping()).toMatchObject({ gotKeys: true });
      expect(await version(p, list)).toBe(3);
      expect(await p.titles(list)).toContain('Eggs');
      expect(await listOwner(p.engine, list)).toEqual({ user: ann.id, next: null });
    }
  });

  it('a member the server called the owner takes the real owner’s next key and gives the list back', async () => {
    const world = new World();
    const [ann, bob, cy, dan] = [
      await world.user('ann'),
      await world.user('bob'),
      await world.user('cy'),
      await world.user('dan'),
    ];
    const list = await sharedList(world, ann, [bob, cy, dan]);
    await cy.housekeeping();
    // For Cy's pulls only, the server says Ann left and Cy owns the list now.
    const m = world.spaces.get(list)!;
    m.delete(ann.id);
    m.set(cy.id, 'owner');
    await cy.housekeeping();
    expect(await listOwner(cy.engine, list)).toEqual({ user: cy.id, next: null, prior: ann.id });
    m.set(ann.id, 'owner');
    m.set(cy.id, 'editor');

    await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
    await createItem(ann.engine, list, { title: 'Eggs', order: 'a1' });
    await ann.engine.sync();
    expect(await cy.housekeeping()).toMatchObject({ gotKeys: true });
    expect(await version(cy, list)).toBe(2);
    expect(await cy.titles(list)).toEqual(['Eggs', 'Milk']);
    expect(await listOwner(cy.engine, list)).toEqual({ user: ann.id, next: null });
  });
});

describe('viewers: watching a routine (6p0xZrPZ)', () => {
  it('invited to read only, they join as a viewer, push nothing, and the owner switches them', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const list = await createList(ann.engine, { name: 'Meditate', order: 'a0' });
    await createItem(ann.engine, list, { title: 'Sit', order: 'a0' });
    const inner = await createList(ann.engine, { name: 'Notes', order: 'a1' });
    await ann.engine.sync();
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === inner)!,
      list,
    );
    await trustContact(ann.engine, bob.info, false);
    await inviteToList(
      ann.s,
      await ann.lists(),
      { id: list, name: 'Meditate' },
      bob.info,
      'viewer',
    );
    // Shared along inside it, read only too.
    expect(world.members(list).invited).toEqual([expect.objectContaining({ role: 'viewer' })]);
    expect(world.members(inner).invited).toEqual([expect.objectContaining({ role: 'viewer' })]);
    expect(await bob.accept()).toBe(1);
    // The list inside it joins by itself after (housekeeping), as any list shared along.
    expect(await bob.housekeeping()).toMatchObject({ joined: 1 });
    expect(world.roleOf(list, bob.id)).toBe('viewer');
    expect(world.roleOf(inner, bob.id)).toBe('viewer');
    // He reads it; writing there is refused right away (TZUZD20X), so nothing of his waits.
    expect(await bob.titles(list)).toEqual(['Sit']);
    await expect(
      createItem(bob.engine, list, { title: 'Sneaky', order: 'a1' }),
    ).rejects.toMatchObject({ name: 'LookOnlyError' });
    expect(await bob.titles(list)).toEqual(['Sit']);
    await bob.engine.sync();
    await ann.engine.sync();
    expect(await ann.titles(list)).toEqual(['Sit']);
    // Made an editor: in the list and the one inside it the owner owns.
    await setRole(ann.s, await ann.lists(), { id: list }, bob.id, 'editor');
    expect(world.roleOf(list, bob.id)).toBe('editor');
    expect(world.roleOf(inner, bob.id)).toBe('editor');
  });
});

describe('an invitation to a list made for a routine (List.forRoutine)', () => {
  it('comes through as an invitation to the routine; an ordinary list’s as a list', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const floss = await createList(ann.engine, { name: 'Floss', order: 'a0', forRoutine: true });
    const flat = await createList(ann.engine, { name: 'Flat', order: 'a1' });
    await ann.engine.sync();
    await trustContact(ann.engine, bob.info, false);
    const lists = await ann.lists();
    await inviteToList(ann.s, lists, { id: floss, name: 'Floss', forRoutine: true }, bob.info);
    await inviteToList(ann.s, lists, { id: flat, name: 'Flat' }, bob.info);
    const { invitations } = await receiveShares(bob.acct, bob.engine, { profiles: false });
    const of = (id: string) => invitations.find((i) => i.spaceId === id);
    expect(of(floss)).toMatchObject({ name: 'Floss', routine: true });
    expect(of(flat)).toMatchObject({ name: 'Flat', routine: false });
  });
});
