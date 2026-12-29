import { describe, expect, it } from 'vitest';
import { joinList, receiveShares, ShareGoneError } from '@ensydo/kernel';
import type { AccountApi } from '../src/types/account';
import { fromBase64, toBase64 } from '@ensydo/kernel';
import {
  addAgentKey,
  agentKeys,
  agentPairing,
  forgetAgent,
  getAgent,
  newAgentKeys,
  openPairing,
  saveAgent,
} from '@ensydo/kernel';
import type { AgentKeysApi } from '../src/types/agents';
import { createList } from '@ensydo/kernel';
import {
  agentKeyAuth,
  agentPairingAuth,
  deriveIdentity,
  deriveKemIdentity,
  generateKey,
  newAgentKey,
  newAgentPairing,
  openAgentKey,
  openAgentPairing,
  openApiKeyName,
  WrongAgentCodeError,
  WrongApiKeyError,
} from '@ensydo/kernel';
import type { AgentPairingPayload } from '../src/types/keys';
import type { ApiKeyInfo, IncomingShare, PushRequest, PushResponse } from '../src/types/protocol';
import { checkKey, getContact, sealSpaceKey, trustContact } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';
import type { Transport } from '../src/types/sync/transport';

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const AGENT = '00000000-0000-4000-8000-0000000000a2';
const OTHER = '00000000-0000-4000-8000-0000000000a3';

/** A server that takes every write and has nothing new: enough for one engine on its own. */
function lonelyTransport(userId: string): Transport {
  let seq = 0;
  return {
    pull: async () => ({
      spaces: [{ id: userId, kind: 'personal', role: 'owner', members: 1 }],
      records: [],
      purged: [],
      cursors: {},
      more: false,
    }),
    push: async (req: PushRequest): Promise<PushResponse> => ({
      accepted: req.records.map((r) => ({ space_id: r.space_id, id: r.id, seq: ++seq })),
      conflicts: [],
      purged: [],
      deleted_spaces: [],
      refused: [],
    }),
  };
}

const engineFor = async (userId: string, masterKey?: Uint8Array) =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: lonelyTransport(userId),
    userId,
    masterKey: masterKey ?? (await generateKey()),
  });

const payload = async (agentId = AGENT): Promise<AgentPairingPayload> => ({
  v: 1,
  agentId,
  masterKey: 'AAAA',
  name: 'Claude',
  owner: { id: OWNER, email: 'ann@example.com', publicKey: 'cGs=' },
});

describe('agent pairing codes', () => {
  it('give the server `auth` and keep the key to themselves', async () => {
    const { code, auth, sealed } = await newAgentPairing(await payload());
    expect(code).toMatch(/^[\w-]{43}$/);
    expect(await agentPairingAuth(code)).toBe(auth);
    // Pasted with spaces around it still works.
    expect(await agentPairingAuth(` ${code}\n`)).toBe(auth);
    expect(await openAgentPairing(code, AGENT, sealed)).toEqual(await payload());
    // `auth` alone (what the server knows) doesn't open it.
    expect(sealed.ciphertext).not.toContain('Claude');
  });

  it('only open with their code, for their agent, unchanged', async () => {
    const { code, sealed } = await newAgentPairing(await payload());
    const other = await newAgentPairing(await payload());
    await expect(openAgentPairing(other.code, AGENT, sealed)).rejects.toThrow(WrongAgentCodeError);
    // Handed out for another agent (the server lied about whose session it is).
    await expect(openAgentPairing(code, OTHER, sealed)).rejects.toThrow(WrongAgentCodeError);
    const bytes = await fromBase64(sealed.ciphertext);
    bytes[0]! ^= 1;
    await expect(
      openAgentPairing(code, AGENT, { ...sealed, ciphertext: await toBase64(bytes) }),
    ).rejects.toThrow(WrongAgentCodeError);
    for (const bad of ['', 'short', `${code}x`, code.replace(/./, '!')])
      await expect(agentPairingAuth(bad)).rejects.toThrow(WrongAgentCodeError);
  });
});

describe('agent keys', () => {
  it('give the server `auth`, carry the pairing and a name only the agent opens', async () => {
    const masterKey = await generateKey();
    const p = { ...(await payload()), masterKey: await toBase64(masterKey) };
    const { agentKey, id, auth, sealed, name } = await newAgentKey(p, 'cloud');
    expect(agentKey).toMatch(/^ensydo_agent_[\w-]{43}$/);
    expect(await agentKeyAuth(agentKey)).toBe(auth);
    expect(await agentKeyAuth(` ${agentKey}\n`)).toBe(auth);
    expect(await openAgentKey(agentKey, AGENT, id, sealed)).toEqual(p);
    expect(await openApiKeyName(masterKey, id, name)).toBe('cloud');
    expect(await openApiKeyName(await generateKey(), id, name)).toBeNull();
    expect(sealed.ciphertext).not.toContain('Claude');
  });

  it('only open with their key, for their agent and ID, unchanged', async () => {
    const p = { ...(await payload()), masterKey: await toBase64(await generateKey()) };
    const { agentKey, id, sealed } = await newAgentKey(p, '');
    const other = await newAgentKey(p, '');
    await expect(openAgentKey(other.agentKey, AGENT, id, sealed)).rejects.toThrow(WrongApiKeyError);
    await expect(openAgentKey(agentKey, OTHER, id, sealed)).rejects.toThrow(WrongApiKeyError);
    await expect(openAgentKey(agentKey, AGENT, other.id, sealed)).rejects.toThrow(WrongApiKeyError);
    const bytes = await fromBase64(sealed.ciphertext);
    bytes[0]! ^= 1;
    await expect(
      openAgentKey(agentKey, AGENT, id, { ...sealed, ciphertext: await toBase64(bytes) }),
    ).rejects.toThrow(WrongApiKeyError);
    const body = agentKey.slice('ensydo_agent_'.length);
    for (const bad of ['', body, `ensydo_key_${body}`, `${agentKey}x`, 'ensydo_agent_short'])
      await expect(agentKeyAuth(bad)).rejects.toThrow(WrongApiKeyError);
  });

  it("are made by the agent's owner and listed with their names", async () => {
    const owner = await engineFor(OWNER);
    const { masterKey } = await newAgentKeys();
    await saveAgent(owner, AGENT, 'Claude', masterKey);
    const kept: (ApiKeyInfo & { auth: string; sealed: unknown })[] = [];
    const api: AgentKeysApi = {
      list: async (agentId) => {
        expect(agentId).toBe(AGENT);
        return kept.map(({ id, name, createdAt, lastUsedAt }) => ({
          id,
          name,
          createdAt,
          lastUsedAt,
        }));
      },
      create: async (agentId, key) => {
        expect(agentId).toBe(AGENT);
        kept.push({ ...key, createdAt: '2026-12-18T00:00:00.000Z', lastUsedAt: null });
      },
      revoke: async () => {},
    };
    const owned = { id: OWNER, email: 'ann@example.com' };
    const { id, agentKey } = await addAgentKey(owner, api, AGENT, owned, `  ${'k'.repeat(120)} `);
    expect(kept[0]!.auth).toBe(await agentKeyAuth(agentKey));
    const opened = await openAgentKey(agentKey, AGENT, id, kept[0]!.sealed as never);
    expect(await fromBase64(opened.masterKey)).toEqual(masterKey);
    expect(opened.owner.publicKey).toBe((await owner.identity()).publicKey);
    expect(await agentKeys(owner, api, AGENT)).toEqual([
      { id, name: 'k'.repeat(100), createdAt: '2026-12-18T00:00:00.000Z', lastUsedAt: null },
    ]);
    await expect(addAgentKey(owner, api, OTHER, owned, 'x')).rejects.toThrow();
    await expect(agentKeys(owner, api, OTHER)).rejects.toThrow();
  });
});

describe('agents of a person', () => {
  it("keeps the agent's key, pairs it with the owner pinned, forgets it", async () => {
    const owner = await engineFor(OWNER);
    const { masterKey, publicKey, kemPublicKey } = await newAgentKeys();
    expect((await deriveIdentity(masterKey)).publicKey).toBe(publicKey);
    expect((await deriveKemIdentity(masterKey)).kemPublicKey).toBe(kemPublicKey);
    await saveAgent(owner, AGENT, 'Claude (dev box)', masterKey);
    expect(await getAgent(owner, AGENT)).toEqual({
      agentId: AGENT,
      name: 'Claude (dev box)',
      masterKey,
    });
    // Renaming keeps the key.
    await saveAgent(owner, AGENT, 'Claude');
    expect((await getAgent(owner, AGENT))?.masterKey).toEqual(masterKey);

    const { code, sealed } = await agentPairing(owner, AGENT, {
      id: OWNER,
      email: 'ann@example.com',
    });
    const opened = await openPairing(code, AGENT, sealed);
    expect(opened.key).toEqual(masterKey);
    expect(opened.name).toBe('Claude');
    expect(opened.owner).toEqual({
      id: OWNER,
      email: 'ann@example.com',
      publicKey: (await owner.identity()).publicKey,
      kemPublicKey: (await owner.kemIdentity()).kemPublicKey,
    });

    await forgetAgent(owner, AGENT);
    expect(await getAgent(owner, AGENT)).toBeNull();
    await expect(agentPairing(owner, AGENT, { id: OWNER, email: null })).rejects.toThrow();
  });
});

describe("an agent's invitations", () => {
  async function setup() {
    const owner = await engineFor(OWNER);
    const other = await engineFor(OTHER);
    const { masterKey, publicKey, kemPublicKey } = await newAgentKeys();
    const agent = await engineFor(AGENT, masterKey);
    const agentInfo = { id: AGENT, email: null, publicKey, kemPublicKey };
    const ownerInfo = {
      id: OWNER,
      email: 'ann@example.com',
      publicKey: (await owner.identity()).publicKey,
      kemPublicKey: (await owner.kemIdentity()).kemPublicKey,
    };
    const otherInfo = {
      id: OTHER,
      email: 'bob@example.com',
      publicKey: (await other.identity()).publicKey,
      kemPublicKey: (await other.kemIdentity()).kemPublicKey,
    };
    const invite = async (from: SyncEngine, info: typeof ownerInfo, id: string) => {
      const list = await createList(from, { name: `List of ${info.email}`, order: 'a0' });
      return {
        id,
        spaceId: list,
        kind: 'invite',
        sealed: await sealSpaceKey(from, list, agentInfo, { name: `List of ${info.email}` }),
        from: info,
      } satisfies IncomingShare;
    };
    const shares = [await invite(owner, ownerInfo, 's1'), await invite(other, otherInfo, 's2')];
    const accepted: string[] = [];
    const api = {
      getShares: async () => shares,
      acceptShare: async (id: string) => accepted.push(id) > 0,
      declineShare: async () => {},
    } as unknown as AccountApi;
    return { agent, ownerInfo, shares, accepted, api };
  }

  it("joins its owner's at once, from the key pinned at pairing; asks for the rest", async () => {
    const { agent, ownerInfo, shares, accepted, api } = await setup();
    await trustContact(agent, ownerInfo, true);
    const got = await receiveShares(api, agent, { profiles: false, joinFrom: OWNER });
    expect(got.joined).toBe(1);
    expect(accepted).toEqual(['s1']);
    expect(got.invitations.map((i) => i.id)).toEqual(['s2']);
    expect(await agent.spaceKey(shares[0]!.spaceId, 1)).toBeDefined();
  });

  it("doesn't join without the pinned key, or for a client that isn't an agent", async () => {
    const first = await setup();
    // The owner's key never pinned: a server could claim anyone is the owner.
    let got = await receiveShares(first.api, first.agent, { profiles: false, joinFrom: OWNER });
    expect(first.accepted).toEqual([]);
    expect(got.invitations).toHaveLength(2);
    const second = await setup();
    await trustContact(second.agent, second.ownerInfo, true);
    got = await receiveShares(second.api, second.agent, { profiles: false });
    expect(second.accepted).toEqual([]);
    expect(got.invitations).toHaveLength(2);
  });
});

describe('shares gone meanwhile', () => {
  it('takes a profile another device took first (404) without failing; a gone invitation fails', async () => {
    const owner = await engineFor(OWNER);
    const other = await engineFor(OTHER);
    const otherInfo = {
      id: OTHER,
      email: 'bob@example.com',
      publicKey: (await other.identity()).publicKey,
      kemPublicKey: (await other.kemIdentity()).kemPublicKey,
    };
    const ownerInfo = {
      id: OWNER,
      email: 'ann@example.com',
      publicKey: (await owner.identity()).publicKey,
      kemPublicKey: (await owner.kemIdentity()).kemPublicKey,
    };
    const space = await createList(other, { name: 'Profile', order: 'a0' });
    const profile = {
      id: 'p1',
      spaceId: space,
      kind: 'profile',
      sealed: await sealSpaceKey(other, space, ownerInfo),
      from: otherInfo,
    } satisfies IncomingShare;
    // Other invites the owner to a list: profiles come only from people one shares a list with.
    const trip = await createList(other, { name: 'Trip', order: 'a1' });
    const invite = {
      id: 'i1',
      spaceId: trip,
      kind: 'invite',
      sealed: await sealSpaceKey(other, trip, ownerInfo, { name: 'Trip' }),
      from: otherInfo,
    } satisfies IncomingShare;
    const gone = {
      getShares: async () => [invite, profile],
      acceptShare: async () => false,
      declineShare: async () => {},
    } as unknown as AccountApi;
    const got = await receiveShares(gone, owner, { profiles: true });
    expect(got.gotKeys).toBe(true);
    expect(await owner.profileKey(space)).toBeDefined();
    await expect(joinList(gone, owner, { ...profile, kind: 'invite' }, false)).rejects.toThrow(
      ShareGoneError,
    );
  });
});

describe('a verified contact stays verified when their invitation is accepted', () => {
  async function setup(verified = true) {
    const owner = await engineFor(OWNER);
    const { masterKey, publicKey, kemPublicKey } = await newAgentKeys();
    const me = await engineFor(AGENT, masterKey);
    const meInfo = { id: AGENT, email: null, publicKey, kemPublicKey };
    const ownerInfo = {
      id: OWNER,
      email: 'ann@example.com',
      publicKey: (await owner.identity()).publicKey,
      kemPublicKey: (await owner.kemIdentity()).kemPublicKey,
    };
    const list = await createList(owner, { name: 'Shared', order: 'a0' });
    const share = {
      id: 's1',
      spaceId: list,
      kind: 'invite',
      sealed: await sealSpaceKey(owner, list, meInfo, { name: 'Shared' }),
      from: ownerInfo,
    } satisfies IncomingShare;
    const api = {
      getShares: async () => [share],
      acceptShare: async () => true,
      declineShare: async () => {},
    } as unknown as AccountApi;
    // Security codes compared (or the owner pinned at pairing).
    await trustContact(me, ownerInfo, verified);
    return { me, ownerInfo, share, api };
  }

  it('accepted by hand, as the app does (verified: false)', async () => {
    const { me, ownerInfo, share, api } = await setup();
    await joinList(api, me, share, false);
    expect(await checkKey(me, ownerInfo)).toEqual({ status: 'known', verified: true });
  });

  it('one whose codes were never compared stays that way', async () => {
    const { me, ownerInfo, share, api } = await setup(false);
    await joinList(api, me, share, false);
    expect(await checkKey(me, ownerInfo)).toEqual({ status: 'known', verified: false });
  });

  it("joined by itself (an agent's owner pinned at pairing)", async () => {
    const { me, api } = await setup();
    const got = await receiveShares(api, me, { profiles: false, joinFrom: OWNER });
    expect(got.joined).toBe(1);
    expect((await getContact(me, OWNER))?.verified).toBe(true);
  });

  it('a new key is still noted as the caller says', async () => {
    const { me, ownerInfo, share, api } = await setup();
    await trustContact(me, { ...ownerInfo, publicKey: 'b3RoZXI=' }, true);
    // Trusting the changed key on accepting (the app asks first): not verified.
    await joinList(api, me, share, false);
    expect(await checkKey(me, ownerInfo)).toEqual({ status: 'known', verified: false });
  });
});
