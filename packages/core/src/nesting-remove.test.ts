import { describe, expect, it } from 'vitest';
import { generateKey } from './keys';
import { vouch } from './members';
import { nestList, removeFromList, StillInListsError, type SharingApi } from './nesting';
import type { MembersResponse, UserInfo } from './protocol';
import { createList } from './repo';
import { SyncEngine } from './sync/engine';
import { FAKE_USER_ID, FakeServer } from './sync/fake-server';
import { MemoryStorage } from './sync/storage';
import { project } from './view';

const engine = async () =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });

const none = (): MembersResponse => ({ members: [], invited: [] }) as MembersResponse;

/**
 * Ann with an area shared with Bob and a list inside it; `fail` decides how the server answers a
 * removal from that list (by default as the real one: it takes Bob out).
 */
async function setUp() {
  const ann = await engine();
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
  const at: { fail?: () => never } = {};
  const api: SharingApi = {
    members: async (id) => people.get(id) ?? none(),
    shareKey: async (space, req) => {
      const cur = people.get(space) ?? none();
      if (req.kind === 'invite')
        people.set(space, { ...cur, members: [...cur.members, { ...bob, role: 'editor' }] });
    },
    makeOwner: async () => {},
    rekeyed: async () => {},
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
  return { at, people, area, sub, remove, inSub };
}

describe('removing someone from an area', () => {
  it('says so when the server could not take them out of a list inside (audit 02-06)', async () => {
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
});
