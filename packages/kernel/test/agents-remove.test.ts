import { describe, expect, it } from 'vitest';
import {
  createList,
  generateKey,
  getAgent,
  MemoryStorage,
  newAgentKeys,
  removeAgent,
  saveAgent,
  SyncEngine,
  vouch,
} from '@ensydo/kernel';
import type { AgentsApi } from '../src/types/agents';
import type { SharingApi } from '../src/types/nesting';
import type { MembersResponse, UserInfo } from '../src/types/protocol';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';

const AGENT = '00000000-0000-4000-8000-0000000000a2';

const engineOn = async (server: FakeServer) =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: server.transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });

/**
 * Ann with four lists: one she shares with her agent and with Bob, one with the agent alone, one
 * of her own, and one she only reads. `done` notes what the server was asked, in order.
 */
async function setUp() {
  const server = new FakeServer();
  const ann = await engineOn(server);
  const keys = await newAgentKeys();
  await saveAgent(ann, AGENT, 'Claude', keys.masterKey);
  const agent: UserInfo = {
    id: AGENT,
    email: null,
    publicKey: keys.publicKey,
    kemPublicKey: keys.kemPublicKey,
  };
  const other = await engineOn(new FakeServer());
  const bob: UserInfo = {
    id: 'bob',
    email: 'bob@example.org',
    publicKey: (await other.identity()).publicKey,
    kemPublicKey: (await other.kemIdentity()).kemPublicKey,
  };
  const shared = await createList(ann, { name: 'Shared', order: 'a1' });
  const pair = await createList(ann, { name: 'With the agent', order: 'a4' });
  const own = await createList(ann, { name: 'Own', order: 'a2' });
  const read = await createList(ann, { name: 'Only read', order: 'a3' });
  for (const user of [agent, bob]) await vouch(ann, shared, user);
  await vouch(ann, pair, agent);
  await ann.sync();
  server.members.set(shared, 3).set(pair, 2).set(read, 2);
  server.roles.set(read, 'viewer');
  await ann.sync();
  const people = new Map([
    [shared, [agent, bob]],
    [pair, [agent]],
  ]);
  const done: string[] = [];
  const at = { offline: false };
  const api: SharingApi = {
    members: async (id) => {
      done.push(`members ${id}`);
      return {
        members: (people.get(id) ?? []).map((p) => ({ ...p, role: 'editor' })),
        invited: [],
      } as unknown as MembersResponse;
    },
    shareKey: async (id, req) => void done.push(`key ${id} to ${req.to}`),
    makeOwner: async () => {},
    rekeyed: async () => {},
    getShares: async () => [],
    acceptShare: async () => true,
    declineShare: async () => {},
    removeMember: async (id, userId) => {
      if (at.offline) throw Object.assign(new Error('fetch failed'), { name: 'NetworkError' });
      done.push(`out ${id} ${userId}`);
      people.set(
        id,
        people.get(id)!.filter((p) => p.id !== userId),
      );
    },
  };
  const agents = {
    remove: async (id: string) => void done.push(`account ${id}`),
  } as unknown as AgentsApi;
  const remove = () => removeAgent({ engine: ann, api, me: FAKE_USER_ID }, agents, [], AGENT);
  return { ann, at, done, shared, pair, own, read, remove };
}

describe('removing an agent', () => {
  it('takes it out of the lists it is in, which get a key it never sees', async () => {
    const { ann, done, shared, pair, own, read, remove } = await setUp();
    const before = await ann.currentKeyId(shared);
    const ownKey = await ann.currentKeyId(own);
    await remove();
    expect(done).toContain(`out ${shared} ${AGENT}`);
    expect(done).toContain(`out ${pair} ${AGENT}`);
    // What's written from now on is under a new key, which only Bob is sent.
    expect(await ann.currentKeyId(shared)).not.toBe(before);
    expect(done.filter((d) => d.startsWith('key'))).toEqual([`key ${shared} to bob`]);
    // Its account goes last: until then the user can try again.
    expect(done.at(-1)).toBe(`account ${AGENT}`);
    expect(await getAgent(ann, AGENT)).toBeNull();
    // The lists it was never in aren't asked about: only the owner of a list lets an agent in.
    expect(done.filter((d) => d.includes(own) || d.includes(read))).toEqual([]);
    expect(await ann.currentKeyId(own)).toBe(ownKey);
  });

  it('keeps the agent while it could not be taken out of a list', async () => {
    const { ann, at, done, remove } = await setUp();
    at.offline = true;
    await expect(remove()).rejects.toThrow();
    expect(done.filter((d) => d.startsWith('account'))).toEqual([]);
    expect(await getAgent(ann, AGENT)).not.toBeNull();
  });
});
