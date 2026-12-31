import { createList, foldAreas, inviteToList, nestList, trustContact } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { World, type Person } from '../../test-support/src/test-world';

/**
 * Which invitations say they need an answer (AbsnXt3G): the server tells the invitee of those
 * alone, and can't see it for itself, as an invitation is sealed. (For a group: groups.test.ts.)
 */

/** The invitations `from` sends from now on: which list, and whether it asks. */
function sent(from: Person) {
  const out = new Map<string, boolean>();
  const shareKey = from.s.api.shareKey;
  from.s.api.shareKey = async (space, req) => {
    if (req.kind === 'invite') out.set(space, req.asks === true);
    else expect(req.asks, 'a key asks nothing').toBeUndefined();
    await shareKey(space, req);
  };
  return out;
}

describe('invitations that need an answer', () => {
  it('a list’s own does, the ones for the lists inside it don’t', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const home = await createList(ann.engine, { name: 'Home', order: 'a0' });
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a1' });
    await ann.engine.sync();
    const byId = async (id: string) => (await ann.lists()).find((l) => l.id === id)!;
    await nestList(ann.s, await ann.lists(), await byId(chores), home);
    await trustContact(ann.engine, bob.info, false);
    const out = sent(ann);
    await inviteToList(ann.s, await ann.lists(), await byId(home), bob.info);
    expect(Object.fromEntries(out)).toEqual({ [home]: true, [chores]: false });
  });

  it('a list put into a shared one doesn’t: its people join by themselves', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const home = await createList(ann.engine, { name: 'Home', order: 'a0' });
    await ann.engine.sync();
    const byId = async (id: string) => (await ann.lists()).find((l) => l.id === id)!;
    await trustContact(ann.engine, bob.info, false);
    await inviteToList(ann.s, await ann.lists(), await byId(home), bob.info);
    await bob.accept();
    await ann.housekeeping();
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a1' });
    await ann.engine.sync();
    const out = sent(ann);
    await nestList(ann.s, await ann.lists(), await byId(chores), home);
    expect(Object.fromEntries(out)).toEqual({ [chores]: false });
  });

  it('the area made of a list they’re in doesn’t: they join it by themselves', async () => {
    const world = new World();
    const [ann, bob] = [await world.user('ann'), await world.user('bob')];
    const home = await createList(ann.engine, { name: 'Home', order: 'a0' });
    const chores = await createList(ann.engine, { name: 'Chores', order: 'a1' });
    await ann.engine.sync();
    const byId = async (id: string) => (await ann.lists()).find((l) => l.id === id)!;
    await trustContact(ann.engine, bob.info, false);
    await inviteToList(ann.s, await ann.lists(), await byId(home), bob.info);
    await bob.accept();
    await bob.housekeeping();
    await ann.housekeeping();
    await nestList(ann.s, await ann.lists(), await byId(chores), home);
    await bob.housekeeping();
    await ann.housekeeping();
    const out = sent(ann);
    expect(await foldAreas(ann.s)).toBe(true);
    const area = (await ann.lists()).find((l) => l.kind === 'area')!;
    expect(out.get(area.id)).toBe(false);
  });
});
