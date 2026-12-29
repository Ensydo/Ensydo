import { describe, expect, it } from 'vitest';
import {
  checkKey,
  confirmKeyVersions,
  createArea,
  createItem,
  createList,
  createViewLink,
  ensureOwners,
  foldAreas,
  inviteToList,
  leaveList,
  listOwner,
  makeOwner,
  memberRecordId,
  nestList,
  newId,
  ownerRecordId,
  receiveShares,
  reencryptLists,
  removeFromList,
  resendInvites,
  setPlacement,
  setRole,
  stillInLists,
  takeNewKeys,
  trustContact,
  turnOffViewLink,
  updateList,
} from '@ensydo/kernel';
import type { MemberRole, ViewLinkCreate, ViewLinkInfo } from '../src/types/protocol';
import type { LinkSharer } from '../src/types/view-links';
import { version, World, type Person } from '../../test-support/src/test-world';

/** What sharing a list, leaving it or handing it on does to the lists inside it (JDkGkxN0). */

async function people<N extends string>(world: World, names: N[], how: { old?: boolean } = {}) {
  const all = {} as Record<N, Person>;
  for (const name of names) all[name] = await world.user(name, how);
  return all;
}

const nested = async (p: Person, id: string) => (await p.lists()).find((l) => l.id === id)!;

async function invite(from: Person, list: string, to: Person, role?: MemberRole) {
  await trustContact(from.engine, to.info, false);
  await inviteToList(from.s, await from.lists(), await nested(from, list), to.info, role);
}

/** A list of `owner`'s that the others are in. */
async function shared(owner: Person, name: string, others: Person[], role?: MemberRole) {
  const id = await createList(owner.engine, { name, order: 'a1' });
  await owner.engine.sync();
  for (const p of others) {
    await invite(owner, id, p, role);
    await p.accept();
    await p.housekeeping();
  }
  await owner.housekeeping();
  return id;
}

/** `owner` puts a list of theirs into `parent`, whose people join it unasked. */
async function inside(owner: Person, name: string, parent: string, others: Person[]) {
  const id = await createList(owner.engine, { name, order: 'a2' });
  await owner.engine.sync();
  await nestList(owner.s, await owner.lists(), await nested(owner, id), parent);
  for (const p of others) await p.housekeeping();
  await owner.housekeeping();
  return id;
}

/** `p` files a list under another one in their own sidebar only. */
async function filed(p: Person, list: string, parent: string) {
  await setPlacement(p.engine, list, parent);
  await p.engine.sync();
  expect(await nested(p, list)).toMatchObject({ parent, sharedParent: null });
}

/** As the server: an editor takes nobody out of a list but themselves. */
function refusing(world: World, p: Person): Person['s'] {
  const { removeMember } = p.s.api;
  return {
    ...p.s,
    api: {
      ...p.s.api,
      removeMember: async (space, user) => {
        if (user !== p.id && world.roleOf(space, p.id) !== 'owner')
          throw Object.assign(new Error('403'), { status: 403 });
        return removeMember(space, user);
      },
    },
  };
}

const invited = (world: World, p: Person) =>
  world.shares.filter((s) => s.to === p.id && s.kind === 'invite').map((s) => s.spaceId);

describe('a list someone only filed under a shared one in their own sidebar', () => {
  it('isn’t shared along when they invite someone to that one; what’s shared inside is', async () => {
    const world = new World();
    const { ann, bob, dan } = await people(world, ['ann', 'bob', 'dan']);
    const home = await shared(ann, 'Home', [bob]);
    const chores = await inside(ann, 'Chores', home, [bob]);
    const work = await shared(ann, 'Work', [bob]);
    await filed(bob, work, home);
    await invite(bob, home, dan);
    expect(invited(world, dan).sort()).toEqual([home, chores].sort());
  });

  it('stays theirs when they leave that one; what’s shared inside goes', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob']);
    const home = await shared(ann, 'Home', [bob]);
    const chores = await inside(ann, 'Chores', home, [bob]);
    const work = await shared(ann, 'Work', [bob]);
    await filed(bob, work, home);
    await leaveList(bob.s, await bob.lists(), { id: home });
    expect([home, chores, work].map((id) => world.roleOf(id, bob.id))).toEqual([
      undefined,
      undefined,
      'editor',
    ]);
  });

  it('isn’t handed over with that one; what’s shared inside is', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob']);
    const home = await shared(ann, 'Home', [bob]);
    const chores = await inside(ann, 'Chores', home, [bob]);
    const work = await shared(ann, 'Work', [bob]);
    await filed(ann, work, home);
    expect(await makeOwner(ann.s, await ann.lists(), { id: home }, bob.id)).toBe(1);
    expect([home, chores, work].map((id) => world.roleOf(id, bob.id))).toEqual([
      'owner',
      'owner',
      'editor',
    ]);
  });

  it('keeps its own rights when someone may only read that one', async () => {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy']);
    const home = await shared(ann, 'Home', [bob, cy]);
    const chores = await inside(ann, 'Chores', home, [bob, cy]);
    // Someone else's, which Ann can't change; and her own, filed there.
    const garden = await inside(cy, 'Garden', home, [ann, bob]);
    const work = await shared(ann, 'Work', [bob]);
    await filed(ann, work, home);
    await setRole(ann.s, await ann.lists(), { id: home }, bob.id, 'viewer');
    expect([home, chores, garden, work].map((id) => world.roleOf(id, bob.id))).toEqual([
      'viewer',
      'viewer',
      'editor',
      'editor',
    ]);
  });

  it('isn’t named as one that someone taken out of that one is still in; all others inside are', async () => {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy']);
    const home = await shared(ann, 'Home', [bob, cy]);
    const garden = await inside(cy, 'Garden', home, [ann, bob]);
    const pets = await inside(cy, 'Pets', home, [ann, bob]);
    const work = await shared(cy, 'Work', [ann, bob]);
    await filed(ann, work, home);
    await removeFromList(refusing(world, ann), await ann.lists(), { id: home }, bob.id);
    const still = await stillInLists(ann.s, await ann.lists(), { id: home }, bob.id);
    expect(still.map((s) => s.list).sort()).toEqual([garden, pets].sort());
    expect(new Set(still.map((s) => s.owner.id))).toEqual(new Set([cy.id]));
  });
});

it('someone who may only read a list moves it in their own sidebar without touching it', async () => {
  const world = new World();
  const { ann, bob } = await people(world, ['ann', 'bob']);
  const home = await shared(ann, 'Home', [bob], 'viewer');
  const chores = await createList(ann.engine, { name: 'Chores', order: 'a2' });
  await ann.engine.sync();
  await updateList(ann.engine, chores, { parent: home });
  await ann.engine.sync();
  await invite(ann, chores, bob, 'viewer');
  await bob.accept();
  await bob.housekeeping();
  const mine = await createList(bob.engine, { name: 'Mine', order: 'a3' });
  await bob.engine.sync();
  expect(await nested(bob, chores)).toMatchObject({ sharedParent: home });
  await nestList(bob.s, await bob.lists(), await nested(bob, chores), mine);
  // Nothing of the list waits to be sent, which the server would refuse for good.
  expect((await bob.engine.storage.dirty()).filter((r) => r.space_id === chores)).toEqual([]);
  expect(await nested(bob, chores)).toMatchObject({ sharedParent: home });
});

describe('an archived list in an area someone was taken out of', () => {
  /** An area of Ann's with an archived list of `of`'s in it, Cy in both. */
  async function archived(ofBob: boolean) {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy']);
    const area = await createArea(ann.engine, { name: 'Family', order: 'a0' });
    await ann.engine.sync();
    for (const p of [bob, cy]) {
      await invite(ann, area, p);
      await p.accept();
      await p.housekeeping();
    }
    for (const p of [ann, bob]) await p.housekeeping();
    const [of, others] = ofBob ? [bob, [ann, cy]] : [ann, [bob, cy]];
    const list = await inside(of, 'Trip', area, others);
    // (Cy doesn't know Bob's key yet: she's asked.)
    if (ofBob) await cy.accept();
    await updateList(of.engine, list, { archivedAt: new Date().toISOString() });
    for (const p of [of, ...others]) await p.housekeeping();
    expect(world.roleOf(list, cy.id)).toBe('editor');
    const remove = async () => {
      await removeFromList(refusing(world, ann), await ann.lists(), { id: area }, cy.id);
    };
    return { world, ann, bob, cy, area, list, remove };
  }

  it('they go from it too, also where the area still has an old word on them', async () => {
    const { world, ann, cy, area, list, remove } = await archived(false);
    // Two copies of their member record from while they were in it (its ID changed once).
    const said = (await ann.engine.storage.bySpace(area)).find(
      (r) => r.payload?.type === 'member' && r.payload.fields.user === cy.id,
    )!;
    const keyId = (await ann.engine.currentKeyId(area))!;
    for (const first of ['0', 'z']) {
      const id = first + (await newId()).slice(1);
      await ann.engine.write({ spaceId: area, id, keyId }, () => said.payload!);
    }
    await remove();
    expect(world.roleOf(list, cy.id)).toBe('editor');
    await ann.housekeeping();
    expect(world.roleOf(list, cy.id)).toBeUndefined();
  });

  it('they stay in it when it’s another’s: only its owner says who is in it', async () => {
    const { world, bob, cy, list, remove } = await archived(true);
    await remove();
    await bob.housekeeping();
    await bob.housekeeping();
    expect(world.roleOf(list, cy.id)).toBe('editor');
  });

  it('they stay in it when the area is a group’s: people leave one without the other', async () => {
    const { world, ann, cy, area, list, remove } = await archived(false);
    await remove();
    const members = ann.s.api.members;
    ann.s.api.members = async (id) => ({
      ...(await members(id)),
      ...(id === area ? { groups: ['family'] } : {}),
    });
    await ann.housekeeping();
    expect(world.roleOf(list, cy.id)).toBe('editor');
  });
});

describe('lists from before areas', () => {
  it('an editor’s app puts a list into the area it’s in, one they filed there only for themselves', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob']);
    const area = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    await ann.engine.sync();
    await invite(ann, area, bob);
    await bob.accept();
    await bob.housekeeping();
    const garden = await inside(ann, 'Garden', area, [bob]);
    const beds = await inside(ann, 'Beds', garden, [bob]);
    const work = await shared(ann, 'Work', [bob]);
    await filed(bob, work, garden);
    expect(await foldAreas(bob.s)).toBe(true);
    await bob.engine.sync();
    await ann.engine.sync();
    expect(await nested(ann, beds)).toMatchObject({ name: 'Garden › Beds', parent: area });
    expect(await nested(bob, work)).toMatchObject({ parent: area, sharedParent: null });
    expect(await nested(ann, work)).toMatchObject({ parent: null });
  });

  it('the former parent comes first in its area, also when it was after its lists', async () => {
    const world = new World();
    const { ann } = await people(world, ['ann']);
    const home = await createList(ann.engine, { name: 'Home', order: 'a9' });
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a2' });
    await ann.engine.sync();
    await nestList(ann.s, await ann.lists(), await nested(ann, chores), home);
    await foldAreas(ann.s);
    const order = (await ann.lists()).filter((l) => l.kind === 'list' && !l.inbox);
    expect(order.map((l) => l.id)).toEqual([home, chores]);
  });

  it('two devices that make the area at once don’t invite someone in it again', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob']);
    const home = await shared(ann, 'Home', [bob]);
    await inside(ann, 'Garden', home, [bob]);
    const other = { ...ann.s, engine: await ann.device() };
    await other.engine.sync();
    expect(await foldAreas(ann.s)).toBe(true);
    await ann.housekeeping();
    await bob.housekeeping();
    expect((await bob.lists()).map((l) => l.kind)).toContain('area');
    const waiting = invited(world, bob);
    expect(await foldAreas(other)).toBe(true);
    expect(invited(world, bob)).toEqual(waiting);
  });

  it('tasks in an area go to its own first list, not to a list elsewhere', async () => {
    const world = new World();
    const { ann } = await people(world, ['ann']);
    await createList(ann.engine, { name: 'Elsewhere', order: 'a0' });
    const area = await createArea(ann.engine, { name: 'Home', order: 'a1' });
    // (The one whose ID comes last is the first in the area.)
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a5' });
    const garden = await createList(ann.engine, { name: 'Garden', order: 'a5' });
    const first = [chores, garden].sort()[1]!;
    await updateList(ann.engine, first, { order: 'a4' });
    for (const id of [chores, garden]) await setPlacement(ann.engine, id, area);
    await createItem(ann.engine, area, { title: 'Call plumber', order: 'a0' });
    expect(await foldAreas(ann.s, { local: true })).toBe(true);
    expect(await ann.titles(first)).toEqual(['Call plumber']);
  });

  it('tasks in an area someone may only read stay there, also when they filed a list of theirs in it', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob']);
    const area = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    await ann.engine.sync();
    await invite(ann, area, bob, 'viewer');
    await bob.accept();
    await createArea(bob.engine, { name: 'Mine', order: 'a1' });
    const own = await createList(bob.engine, { name: 'Notes', order: 'a2' });
    await filed(bob, own, area);
    await createItem(ann.engine, area, { title: 'Call plumber', order: 'a0' });
    await ann.engine.sync();
    await bob.engine.sync();
    await foldAreas(bob.s);
    expect(await bob.titles(own)).toEqual([]);
  });

  it('tasks in someone else’s list with lists inside stay where they are', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob']);
    const home = await shared(ann, 'Home', [bob]);
    await inside(ann, 'Chores', home, [bob]);
    await createItem(bob.engine, home, { title: 'Milk', order: 'a0' });
    expect(await foldAreas(bob.s)).toBe(false);
    expect(await bob.titles(home)).toEqual(['Milk']);
  });
});

it('someone whose app is too old for the new keys keeps nobody else from getting them', async () => {
  const world = new World();
  const { ann, bob, cy, dan } = await people(world, ['ann', 'bob', 'cy', 'dan']);
  const list = await shared(ann, 'Home', [bob, cy, dan]);
  world.users.set(bob.id, { ...bob.info, kemPublicKey: null });
  await removeFromList(ann.s, await ann.lists(), { id: list }, dan.id);
  await cy.housekeeping();
  expect([await version(ann, list), await version(cy, list)]).toEqual([2, 2]);
});

it('someone taken out of a list inside isn’t called still in it when only its new key failed', async () => {
  const world = new World();
  const { ann, bob } = await people(world, ['ann', 'bob']);
  const home = await shared(ann, 'Home', [bob]);
  const chores = await inside(ann, 'Chores', home, [bob]);
  const { members } = ann.s.api;
  ann.s.api.members = async (id) => {
    if (id === chores && !world.roleOf(chores, bob.id))
      throw Object.assign(new Error('fetch failed'), { name: 'NetworkError' });
    return members(id);
  };
  expect(await removeFromList(ann.s, await ann.lists(), { id: home }, bob.id)).toBe(true);
  expect(world.roleOf(chores, bob.id)).toBeUndefined();
});

describe('whom an invitation names as the owner', () => {
  const message = async (world: World, to: Person) => {
    const all = await world.opened({ id: to.id, ...(await to.engine.shareIdentity()) });
    return all.at(-1) as { owner?: { id: string; publicKey: string }; next?: unknown };
  };

  it('nobody next after a handover that didn’t go through', async () => {
    const world = new World();
    const { ann, bob, dan } = await people(world, ['ann', 'bob', 'dan']);
    const list = await shared(ann, 'Home', [bob]);
    const off = {
      ...ann.s,
      api: { ...ann.s.api, makeOwner: () => Promise.reject(new TypeError('fetch failed')) },
    };
    await expect(makeOwner(off, await ann.lists(), { id: list }, bob.id)).rejects.toThrow();
    expect(await listOwner(ann.engine, list)).toEqual({ user: ann.id, next: bob.id });
    await invite(ann, list, dan);
    const said = await message(world, dan);
    expect(said.owner?.id).toBe(ann.id);
    expect(said.next).toBeUndefined();
  });

  it('the owner with their key from after the identity reset, once they have one', async () => {
    const world = new World();
    const { ann, bob, cy, dan } = await people(world, ['ann', 'bob', 'cy', 'dan'], { old: true });
    const list = await shared(ann, 'Home', [bob, cy]);
    world.reset();
    // Bob's app has looked before Ann had her new key.
    for (const p of [cy, bob, dan]) await p.restart();
    await ann.restart();
    await invite(bob, list, dan);
    expect((await message(world, dan)).owner).toEqual({
      id: ann.id,
      publicKey: ann.info.publicKey,
    });
  });
});

describe('after the identity reset', () => {
  const named = async (p: Person, list: string, who: Person) => {
    const id = await memberRecordId(await p.engine.listIdKey(list), who.id);
    const r = (await p.engine.storage.get(id))?.payload;
    return (r?.fields as { publicKey?: string }).publicKey;
  };

  it('every list two people share names the new key, not only the first', async () => {
    const world = new World();
    const { ann, bob } = await people(world, ['ann', 'bob'], { old: true });
    const lists = [await shared(ann, 'Home', [bob]), await shared(ann, 'Work', [bob])];
    world.reset();
    await bob.restart();
    await ann.restart();
    for (const id of lists) expect(await named(ann, id, bob)).toBe(bob.info.publicKey);
  });

  it('a list that names the new key already: a key swapped in later still warns', async () => {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy'], { old: true });
    const list = await shared(ann, 'Home', [bob, cy]);
    world.reset();
    await bob.restart();
    await cy.restart();
    expect(await named(cy, list, bob)).toBe(bob.info.publicKey);
    await ann.restart();
    const swapped = { ...bob.info, publicKey: (await world.madeUp('mal')).info.publicKey };
    world.users.set(bob.id, swapped);
    expect((await checkKey(ann.engine, swapped)).status).toBe('changed');
  });

  it('the key the server shows for someone one never met isn’t written into the list', async () => {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy'], { old: true });
    const list = await shared(ann, 'Home', [bob]);
    // Cy is only Bob's friend.
    await invite(bob, list, cy);
    await cy.accept();
    await cy.housekeeping();
    await ann.engine.sync();
    const before = await named(ann, list, cy);
    expect(before).toBe(cy.info.publicKey);
    expect((await checkKey(ann.engine, cy.info)).status).toBe('new');
    world.reset();
    await bob.restart();
    const swapped = { ...cy.info, publicKey: (await world.madeUp('mal')).info.publicKey };
    world.users.set(cy.id, swapped);
    await ann.restart();
    await takeNewKeys(ann.s);
    expect(await named(ann, list, cy)).toBe(before);
    expect(await named(ann, list, bob)).toBe(bob.info.publicKey);
  });

  it('only the invitations that need it go out again, and only one’s own', async () => {
    const world = new World();
    const { ann, bob, dan, eve, fay } = await people(world, ['ann', 'bob', 'dan', 'eve', 'fay'], {
      old: true,
    });
    const list = await shared(ann, 'Home', [bob]);
    const other = await shared(ann, 'Work', [bob]);
    await invite(ann, list, dan);
    await invite(bob, list, eve);
    await trustContact(ann.engine, eve.info, false);
    world.reset();
    for (const p of [bob, dan, eve, fay]) await p.restart();
    await ann.engine.sync();
    const sent = (p: Person) => world.shares.find((s) => s.to === p.id && s.kind === 'invite')!;
    const before = { dan: sent(dan).id, eve: sent(eve) };
    await ann.restart();
    expect(sent(dan).id).not.toBe(before.dan);
    expect(sent(eve).from.id).toBe(bob.id);
    // One that is fine as it is stays as it is.
    await invite(ann, other, fay);
    const { id } = sent(fay);
    await ann.housekeeping();
    expect(sent(fay).id).toBe(id);
  });
});

/** Each says whether it wrote something, which the apps then send at once, or no sync may come for long. */
describe('what the apps do by themselves after a sync says how much it did, and nothing once done', () => {
  it('noting a list’s owner, saying which key one holds, and writing the rest again under it', async () => {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy']);
    const list = await shared(ann, 'Home', [bob, cy]);
    world.records.delete(`${bob.id}/${await ownerRecordId(bob.engine, list)}`);
    const phone = { ...bob.s, engine: await bob.device() };
    await phone.engine.sync();
    expect([await ensureOwners(phone), await ensureOwners(phone)]).toEqual([1, 0]);

    await removeFromList(ann.s, await ann.lists(), { id: list }, cy.id);
    await bob.engine.sync();
    await receiveShares(bob.acct, bob.engine, { profiles: false });
    expect([await confirmKeyVersions(bob.s), await confirmKeyVersions(bob.s)]).toEqual([1, 0]);
    await bob.engine.sync();
    await ann.engine.sync();
    expect(await reencryptLists(ann.s)).toBe(3);
    await ann.engine.sync();
    expect(await reencryptLists(ann.s)).toBe(0);
  });

  it('after the identity reset: taking the new keys, and sending invitations again', async () => {
    const world = new World();
    const { ann, bob, dan } = await people(world, ['ann', 'bob', 'dan'], { old: true });
    const list = await shared(ann, 'Home', [bob]);
    await invite(ann, list, dan);
    world.reset();
    await ann.restart();
    for (const p of [bob, dan]) await p.restart();
    await ann.engine.sync();
    expect([await takeNewKeys(ann.s), await takeNewKeys(ann.s)]).toEqual([1, 0]);
    expect(await resendInvites(ann.s)).toBe(1);
    await ann.engine.sync();
    expect(await resendInvites(ann.s)).toBe(0);
  });
});

it('a new device doesn’t ask again for keys that another one took after the identity reset', async () => {
  const world = new World();
  const { ann, bob } = await people(world, ['ann', 'bob'], { old: true });
  await shared(ann, 'Home', [bob]);
  world.reset();
  await ann.restart();
  await bob.restart();
  await ann.engine.sync();
  expect(await takeNewKeys(ann.s)).toBe(1);
  await ann.engine.sync();
  const next = { ...ann.s, engine: await ann.device() };
  await next.engine.sync();
  expect(await takeNewKeys(next)).toBe(0);
});

describe('a new device that finds no word on who owns a list', () => {
  const compared = async (known: boolean) => {
    const world = new World();
    const { ann, bob, cy } = await people(world, ['ann', 'bob', 'cy']);
    const list = await shared(ann, 'Home', [bob, cy]);
    if (known) await trustContact(bob.engine, ann.info, true);
    await bob.engine.sync();
    world.records.delete(`${bob.id}/${await ownerRecordId(bob.engine, list)}`);
    if (!known)
      for (const [at, r] of world.records)
        if (r.space_id === bob.id && !at.includes(list)) {
          const mine = await bob.engine.personalRecord(r.id);
          if (mine?.payload?.type === 'contact') world.records.delete(at);
        }
    const phone = await bob.device();
    await bob.housekeeping(phone);
    expect(await listOwner(phone, list)).toEqual({ user: ann.id, next: null });
    return checkKey(phone, ann.info);
  };

  it('keeps that the owner’s security code was compared', async () => {
    expect(await compared(true)).toEqual({ status: 'known', verified: true });
  });

  it('remembers the owner’s key, so another one warns', async () => {
    expect(await compared(false)).toEqual({ status: 'known', verified: false });
  });
});

it('a read-only link whose new key failed still ends with a handover', async () => {
  const world = new World();
  const { ann, bob } = await people(world, ['ann', 'bob']);
  const list = await shared(ann, 'Home', [bob]);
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
  const off = { ...ls, api: { ...ls.api, members: () => Promise.reject(new Error('offline')) } };
  await turnOffViewLink(off, list).catch(() => {});
  expect(await version(ann, list)).toBe(1);
  await makeOwner(ann.s, await ann.lists(), { id: list }, bob.id);
  await bob.housekeeping();
  expect([await version(ann, list), await version(bob, list)]).toEqual([2, 2]);
});
