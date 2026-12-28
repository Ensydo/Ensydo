import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import { vouch } from '@ensydo/kernel';
import { nestList, removeFromList, stillInLists, StillInListsError } from '@ensydo/kernel';
import type { SharingApi } from '../src/types/nesting';
import type { MembersResponse, UserInfo } from '../src/types/protocol';
import { createList } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';

const engine = async (server = new FakeServer()) =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: server.transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });

const none = (): MembersResponse => ({ members: [], invited: [] }) as MembersResponse;

/**
 * Ann with an area shared with Bob and a list inside it; `fail` decides how the server answers a
 * removal from that list (by default as the real one: it takes Bob out).
 */
async function setUp() {
  const server = new FakeServer();
  const ann = await engine(server);
  const bob: UserInfo = {
    id: 'bob',
    email: 'bob@example.org',
    publicKey: (await (await engine()).identity()).publicKey,
    kemPublicKey: (await (await engine()).kemIdentity()).kemPublicKey,
  };
  const area = await createList(ann, { name: 'Area', order: 'a1' });
  const sub = await createList(ann, { name: 'Sub', order: 'a2' });
  const people = new Map<string, MembersResponse>([
    [area, { members: [{ ...bob, role: 'editor' }], invited: [] } as MembersResponse],
  ]);
  await vouch(ann, area, bob);
  const at: { fail?: () => never; offline?: boolean } = {};
  const api: SharingApi = {
    members: async (id) => {
      if (at.offline) throw Object.assign(new Error('fetch failed'), { name: 'NetworkError' });
      return people.get(id) ?? none();
    },
    shareKey: async (space, req) => {
      const cur = people.get(space) ?? none();
      if (req.kind === 'invite')
        people.set(space, { ...cur, members: [...cur.members, { ...bob, role: 'editor' }] });
    },
    makeOwner: async () => {},
    rekeyed: async () => {},
    getShares: async () => [],
    acceptShare: async () => true,
    declineShare: async () => {},
    removeMember: async (space, userId) => {
      if (space === sub && at.fail) at.fail();
      const cur = people.get(space)!;
      people.set(space, {
        members: cur.members.filter((p) => p.id !== userId),
        invited: cur.invited.filter((p) => p.id !== userId),
      });
    },
  };
  const s = { engine: ann, api, me: 'ann' };
  const lists = async () => project(await ann.storage.all()).lists;
  const find = async (id: string) => (await lists()).find((l) => l.id === id)!;
  await nestList(s, await lists(), await find(sub), area);
  expect(people.get(sub)!.members.map((p) => p.id)).toEqual(['bob']);
  const remove = async () => removeFromList(s, await lists(), await find(area), 'bob');
  const inSub = () => people.get(sub)!.members.map((p) => p.id);
  const still = async () => stillInLists(s, await lists(), await find(area), 'bob');
  return { ann, server, at, people, area, sub, remove, inSub, still };
}

describe('removing someone from an area', () => {
  it('says so when the server could not take them out of a list inside', async () => {
    const { at, people, area, sub, remove, inSub } = await setUp();
    // The connection drops after the area itself is done.
    at.fail = () => {
      throw Object.assign(new Error('fetch failed'), { name: 'NetworkError' });
    };
    const err = await remove().then(
      () => null,
      (e: unknown) => e,
    );
    expect(people.get(area)!.members).toEqual([]);
    expect(inSub()).toEqual(['bob']);
    // The share dialog shows an error only when this throws.
    expect(err, 'reported as done').not.toBeNull();
    expect(err).toBeInstanceOf(StillInListsError);
    expect((err as StillInListsError).lists).toEqual([sub]);
    // Removing them again (they're no longer in the area) finishes it.
    at.fail = undefined;
    expect(await remove()).toBe(false);
    expect(inSub()).toEqual([]);
  });

  it('leaves a list inside as it is when the server refuses there', async () => {
    const { at, people, area, remove, inSub } = await setUp();
    // An editor withdrawing only the invitations they sent: the server refuses the rest.
    at.fail = () => {
      throw Object.assign(new Error('remove member: HTTP 403'), { status: 403 });
    };
    expect(await remove()).toBe(true);
    expect(people.get(area)!.members).toEqual([]);
    expect(inSub()).toEqual(['bob']);
  });

  it('names the lists inside that someone else owns and they are still in', async () => {
    const { ann, server, at, people, area, sub, remove, still } = await setUp();
    // Handed to Cy, who alone can take Bob out of it.
    await ann.sync();
    server.roles.set(sub, 'editor');
    await ann.sync();
    const cy = { ...people.get(sub)!.members[0]!, id: 'cy', email: 'cy@example.org' };
    people.get(sub)!.members.push({ ...cy, role: 'owner' });
    at.fail = () => {
      throw Object.assign(new Error('remove member: HTTP 403'), { status: 403 });
    };
    await remove();
    expect(people.get(area)!.members).toEqual([]);
    expect(await still()).toEqual([{ list: sub, owner: { id: 'cy', email: 'cy@example.org' } }]);
    // They're out of the area already: no answer about the rest is no failure.
    at.offline = true;
    expect(await still()).toEqual([]);
    at.offline = false;
    // Out of it meanwhile: nothing to say.
    people.get(sub)!.members = people.get(sub)!.members.filter((p) => p.id !== 'bob');
    expect(await still()).toEqual([]);
  });
});
