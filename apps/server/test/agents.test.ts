import { randomBytes, randomUUID } from 'node:crypto';
import type {
  AgentInfo,
  AgentLoginResponse,
  IncomingShare,
  MembersResponse,
  Me,
  PullResponse,
  PushResponse,
} from '@ensydo/core/protocol';
import { SYNC_PROTOCOL } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { MAX_AGENTS } from '../src/agents';
import { Client, kemKeyFor, setupApp } from './helpers';

const { app, sql } = setupApp();

const key = () => randomBytes(32).toString('base64');

async function person() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as Me;
  const publicKey = key();
  expect((await c.json('/api/identity', 'PUT', { publicKey })).status).toBe(204);
  return Object.assign(c, { id: me.id, email: me.email, publicKey });
}

/** A client with a Bearer token, like the CLI. */
class Bearer {
  constructor(public token: string) {}
  request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${this.token}`);
    return app.request(new URL(path, 'http://app.test').href, { ...init, headers });
  }
  json(path: string, method: string, body: unknown) {
    return this.request(path, {
      method,
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  }
}

const sealed = {
  nonce: key(),
  ciphertext: Buffer.from('the agent key, sealed').toString('base64'),
};

async function newAgent(owner: Client) {
  const publicKey = key();
  const res = await owner.json('/api/agents', 'POST', { publicKey });
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  return { id, publicKey };
}

async function pair(owner: Client, agentId: string) {
  const auth = key();
  const res = await owner.json(`/api/agents/${agentId}/pairing`, 'POST', { auth, sealed });
  expect(res.status).toBe(201);
  return auth;
}

/** Redeems a code with a raw request, as the CLI does (no cookies). */
const redeem = (auth: string) =>
  app.request('http://app.test/api/auth/agent', {
    method: 'POST',
    body: JSON.stringify({ auth }),
    headers: { 'content-type': 'application/json', 'user-agent': 'ensydo-cli (box)' },
  });

async function paired(owner: Client) {
  const agent = await newAgent(owner);
  const res = await redeem(await pair(owner, agent.id));
  expect(res.status).toBe(200);
  const body = (await res.json()) as AgentLoginResponse;
  return { ...agent, client: new Bearer(body.token) };
}

const rec = (space: string, id: string, keyId = `${space}:1`) => ({
  space_id: space,
  id,
  key_id: keyId,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});

/** Sync bodies through the cookie client (it translates MessagePack). */
const push = async (c: Client, records: ReturnType<typeof rec>[]) =>
  (await c.json('/api/sync/push', 'POST', { records })) as Response;

async function bearerSync(b: Bearer, path: string, body: unknown) {
  const { encodeWire, decodeWire, WIRE_TYPE } = await import('@ensydo/core/wire');
  const res = await b.request(path, {
    method: 'POST',
    body: encodeWire({ protocol: SYNC_PROTOCOL, ...(body as object) }),
    headers: { 'content-type': WIRE_TYPE },
  });
  if (res.headers.get('content-type') !== WIRE_TYPE) return { status: res.status, body: null };
  return { status: res.status, body: decodeWire(new Uint8Array(await res.arrayBuffer())) };
}

const wireRec = (space: string, id: string) => ({
  ...rec(space, id),
  ciphertext: new Uint8Array([3, ...Buffer.from('opaque')]),
});

describe('agents', () => {
  it('are made by people, listed, and limited per person', async () => {
    const ann = await person();
    const agent = await newAgent(ann);
    const { agents } = (await (await ann.request('/api/agents')).json()) as {
      agents: AgentInfo[];
    };
    expect(agents).toEqual([
      {
        id: agent.id,
        publicKey: agent.publicKey,
        createdAt: expect.any(String),
        sessions: [],
        pairingExpiresAt: null,
        feedbackDrafts: false,
      },
    ]);
    // A user row without a login, owned by Ann, with a personal space and the key.
    const [row] = await sql<
      { owner_id: string; email_enc: Buffer | null; password_hash: string | null }[]
    >`select owner_id, email_enc, password_hash from users where id = ${agent.id}`;
    expect(row).toEqual({ owner_id: ann.id, email_enc: null, password_hash: null });
    const [space] = await sql`select kind from spaces where id = ${agent.id}`;
    expect(space).toEqual({ kind: 'personal' });

    // Up to MAX_AGENTS.
    for (let i = 1; i < MAX_AGENTS; i++) await newAgent(ann);
    const over = await ann.json('/api/agents', 'POST', { publicKey: key() });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: 'too_many_agents' });
    // Others don't see them.
    const bob = await person();
    expect(await (await bob.request('/api/agents')).json()).toEqual({ agents: [] });
  });

  it('pairs once with a code; the server hands back only what the owner sealed', async () => {
    const ann = await person();
    const agent = await newAgent(ann);
    // Someone else's agent can't be paired.
    const bob = await person();
    const auth0 = key();
    expect(
      (await bob.json(`/api/agents/${agent.id}/pairing`, 'POST', { auth: auth0, sealed })).status,
    ).toBe(404);

    // A new code replaces the open one.
    const first = await pair(ann, agent.id);
    const auth = await pair(ann, agent.id);
    expect((await redeem(first)).status).toBe(404);
    const listed = (await (await ann.request('/api/agents')).json()) as { agents: AgentInfo[] };
    expect(listed.agents[0]!.pairingExpiresAt).toEqual(expect.any(String));

    expect((await redeem(key())).status).toBe(404);
    const res = await redeem(auth);
    expect(res.status).toBe(200);
    const body = (await res.json()) as AgentLoginResponse;
    expect(body).toEqual({ token: expect.any(String), userId: agent.id, sealed });
    // Once only.
    expect((await redeem(auth)).status).toBe(404);

    const me = (await (await new Bearer(body.token).request('/api/me')).json()) as Me;
    expect(me).toMatchObject({ id: agent.id, email: null, agentOf: ann.id, hasPassword: false });
    const after = (await (await ann.request('/api/agents')).json()) as { agents: AgentInfo[] };
    expect(after.agents[0]).toMatchObject({
      pairingExpiresAt: null,
      sessions: [expect.objectContaining({ userAgent: 'CLI' })],
    });
    // The person's own /me says they're not an agent.
    expect(((await (await ann.request('/api/me')).json()) as Me).agentOf).toBeNull();
  });

  it("can't do what only people do", async () => {
    const ann = await person();
    const { client: agent } = await paired(ann);
    // Session-bound unlock works like on any device.
    expect((await agent.json('/api/session/key', 'PUT', { key: key() })).status).toBe(204);
    // No key blob, no agents of its own, no passkeys.
    const blob = { v: 2, passphrase: {}, recovery: {} };
    expect((await agent.json('/api/keys', 'PUT', { blob, rev: 0 })).status).toBeOneOf([400, 403]);
    expect((await agent.json('/api/agents', 'POST', { publicKey: key() })).status).toBe(403);
    expect((await agent.request('/api/agents')).status).toBe(403);
    expect((await agent.request('/api/passkeys/options', { method: 'POST' })).status).toBe(403);
    // No lists of its own.
    const list = randomUUID();
    expect(
      (await bearerSync(agent, '/api/sync/push', { records: [wireRec(list, list)] })).status,
    ).toBe(403);
    const [space] = await sql`select 1 from spaces where id = ${list}`;
    expect(space).toBeUndefined();
  });

  it('sees only the lists it was added to, and only its owner adds it', async () => {
    const ann = await person();
    const bob = await person();
    const agent = await paired(ann);
    const shared = randomUUID();
    const privateList = randomUUID();
    for (const l of [shared, privateList])
      expect(((await (await push(ann, [rec(l, l)])).json()) as PushResponse).accepted).toHaveLength(
        1,
      );

    // Bob can't add Ann's agent to his list, even as its owner.
    const bobs = randomUUID();
    await push(bob, [rec(bobs, bobs)]);
    const invite = { to: agent.id, kind: 'invite', sealed: 'AnNlYWxlZA==' };
    const refused = await bob.json(`/api/spaces/${bobs}/shares`, 'POST', invite);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'not_your_agent' });
    // Nobody finds an agent by email (it has none).
    expect((await bob.request('/api/users?email=agent@app.test')).status).toBe(404);

    expect((await ann.json(`/api/spaces/${shared}/shares`, 'POST', invite)).status).toBe(204);
    const { shares } = (await (await agent.client.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(shares).toEqual([
      expect.objectContaining({
        spaceId: shared,
        kind: 'invite',
        from: {
          id: ann.id,
          email: ann.email,
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor(ann.publicKey),
          agentOf: null,
        },
      }),
    ]);
    // Before accepting, the list is out of reach.
    let pulled = await bearerSync(agent.client, '/api/sync/pull', { cursors: {} });
    expect((pulled.body as PullResponse).spaces.map((s) => s.id)).toEqual([agent.id]);
    expect(
      (await agent.client.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' }))
        .status,
    ).toBe(204);

    pulled = await bearerSync(agent.client, '/api/sync/pull', { cursors: {} });
    const body = pulled.body as PullResponse;
    expect(body.spaces.map((s) => s.id).sort()).toEqual([agent.id, shared].sort());
    expect(body.records.map((r) => r.id)).toEqual([shared]);
    // It writes in the shared list, not in Ann's other one.
    const write = (space: string) =>
      bearerSync(agent.client, '/api/sync/push', {
        records: [wireRec(space, randomUUID())],
      });
    expect((await write(shared)).status).toBe(200);
    expect((await write(privateList)).status).toBe(403);
    expect((await agent.client.request(`/api/spaces/${privateList}/members`)).status).toBe(404);

    // Members show it as Ann's agent.
    const members = (await (
      await ann.request(`/api/spaces/${shared}/members`)
    ).json()) as MembersResponse;
    expect(members.members.map((m) => [m.id, m.agentOf])).toEqual([
      [ann.id, null],
      [agent.id, ann.id],
    ]);
  });

  it("join someone else's list through their person, an editor; they invite nobody", async () => {
    // As with agents@: Ann owns the list, Carol edits it and adds his agent.
    const [ann, carol, bob, dana] = [
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    const agent = await paired(carol);
    const list = randomUUID();
    await push(ann, [rec(list, list)]);
    const sharesUrl = `/api/spaces/${list}/shares`;
    const invite = (to: string) => ({ to, kind: 'invite', sealed: 'AnNlYWxlZA==' });
    const accept = async (c: Pick<Bearer, 'request'>) => {
      const { shares: got } = (await (await c.request('/api/shares')).json()) as {
        shares: IncomingShare[];
      };
      const share = got.find((x) => x.spaceId === list)!;
      expect((await c.request(`/api/shares/${share.id}/accept`, { method: 'POST' })).status).toBe(
        204,
      );
      return share;
    };
    for (const c of [carol, bob]) {
      expect((await ann.json(sharesUrl, 'POST', invite(c.id))).status).toBe(204);
      await accept(c);
    }
    const members = async () =>
      (await (await ann.request(`/api/spaces/${list}/members`)).json()) as MembersResponse;

    // Carol, an editor, invites a person and his own agent; Bob can't add Carol's agent.
    expect((await carol.json(sharesUrl, 'POST', invite(dana.id))).status).toBe(204);
    expect((await members()).invited).toEqual([
      expect.objectContaining({ id: dana.id, invitedBy: carol.id }),
    ]);
    const bobs = await bob.json(sharesUrl, 'POST', invite(agent.id));
    expect(await bobs.json()).toEqual({ error: 'not_your_agent' });
    expect((await carol.json(sharesUrl, 'POST', invite(agent.id))).status).toBe(204);
    const joined = await accept(agent.client);
    expect(joined.from.id).toBe(carol.id);
    expect((await members()).members.map((m) => [m.id, m.role])).toEqual([
      [ann.id, 'owner'],
      [carol.id, 'editor'],
      [bob.id, 'editor'],
      [agent.id, 'editor'],
    ]);

    // The agent invites nobody, not even as an editor.
    const byAgent = await agent.client.json(sharesUrl, 'POST', invite(dana.id));
    expect(byAgent.status).toBe(403);
    expect(await byAgent.json()).toEqual({ error: 'agent_cannot_invite' });
    // Viewers don't invite; new key versions stay the owner's.
    await sql`update space_members set role = 'viewer' where space_id = ${list} and user_id = ${bob.id}`;
    expect((await bob.json(sharesUrl, 'POST', invite(randomUUID()))).status).toBe(403);
    const key = { to: bob.id, kind: 'key', sealed: 'AnNlYWxlZA==' };
    expect((await carol.json(sharesUrl, 'POST', key)).status).toBe(403);

    // Carol withdraws his own invitation, not the owner's, and removes nobody else...
    const remove = (c: Pick<Bearer, 'request'>, who: string) =>
      c.request(`/api/spaces/${list}/members/${who}`, { method: 'DELETE' });
    expect((await remove(carol, dana.id)).status).toBe(204);
    expect((await members()).invited).toEqual([]);
    await ann.json(sharesUrl, 'POST', invite(dana.id));
    expect((await remove(carol, dana.id)).status).toBe(403);
    expect((await remove(carol, bob.id)).status).toBe(403);
    expect((await remove(bob, agent.id)).status).toBe(403);
    // ...but takes his agent out.
    expect((await remove(carol, agent.id)).status).toBe(204);
    expect((await members()).members.map((m) => m.id)).not.toContain(agent.id);
  });

  it('signs out and is removed by its owner only', async () => {
    const ann = await person();
    const bob = await person();
    const agent = await paired(ann);
    expect((await agent.client.request('/api/me')).status).toBe(200);
    expect(
      (await bob.request(`/api/agents/${agent.id}/sessions`, { method: 'DELETE' })).status,
    ).toBe(404);
    expect(
      (await ann.request(`/api/agents/${agent.id}/sessions`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await agent.client.request('/api/me')).status).toBe(401);

    // Paired again, in a list, with a profile space; then removed.
    const again = new Bearer(
      ((await (await redeem(await pair(ann, agent.id))).json()) as AgentLoginResponse).token,
    );
    const list = randomUUID();
    await push(ann, [rec(list, list)]);
    await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: agent.id,
      kind: 'invite',
      sealed: 'AnNlYWxlZA==',
    });
    const [share] = await sql<
      { id: string }[]
    >`select id from space_shares where to_user = ${agent.id}`;
    await again.request(`/api/shares/${share!.id}/accept`, { method: 'POST' });
    const profile = (await (
      await again.request('/api/profile/space', { method: 'POST' })
    ).json()) as {
      id: string;
    };
    expect((await bob.request(`/api/agents/${agent.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(`/api/agents/${agent.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await again.request('/api/me')).status).toBe(401);
    expect(await sql`select 1 from users where id = ${agent.id}`).toHaveLength(0);
    expect(await sql`select 1 from spaces where id in ${sql([agent.id, profile.id])}`).toHaveLength(
      0,
    );
    const members = (await (
      await ann.request(`/api/spaces/${list}/members`)
    ).json()) as MembersResponse;
    expect(members.members.map((m) => m.id)).toEqual([ann.id]);
    expect(await (await ann.request('/api/agents')).json()).toEqual({ agents: [] });
  });

  it('signs out on one machine, the others stay', async () => {
    const ann = await person();
    const bob = await person();
    const agent = await newAgent(ann);
    const login = async () =>
      new Bearer(
        ((await (await redeem(await pair(ann, agent.id))).json()) as AgentLoginResponse).token,
      );
    const one = await login();
    const two = await login();
    const [listed] = ((await (await ann.request('/api/agents')).json()) as { agents: AgentInfo[] })
      .agents;
    expect(listed!.sessions).toHaveLength(2);
    const [s1, s2] = listed!.sessions;
    const path = (s: string) => `/api/agents/${agent.id}/sessions/${s}`;
    expect((await bob.request(path(s1!.id), { method: 'DELETE' })).status).toBe(404);
    // Someone else's session isn't the agent's.
    const [annSession] = await sql<
      { id: string }[]
    >`select id from sessions where user_id = ${ann.id}`;
    expect((await ann.request(path(annSession!.id), { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(path(s1!.id), { method: 'DELETE' })).status).toBe(204);
    const alive = [(await one.request('/api/me')).status, (await two.request('/api/me')).status];
    expect(alive.sort()).toEqual([200, 401]);
    expect((await ann.request(path(s2!.id), { method: 'DELETE' })).status).toBe(204);
    expect([(await one.request('/api/me')).status, (await two.request('/api/me')).status]).toEqual([
      401, 401,
    ]);
  });

  it("pass a converted account's lists to the owner when removed", async () => {
    const ann = await person();
    const agent = await newAgent(ann);
    // As if an account that owned a list shared with Ann had been turned into her agent.
    const list = randomUUID();
    await sql`insert into spaces (id, kind) values (${list}, 'list')`;
    await sql`insert into space_members (space_id, user_id, role)
      values (${list}, ${agent.id}, 'owner'), (${list}, ${ann.id}, 'editor')`;
    const alone = randomUUID();
    await sql`insert into spaces (id, kind) values (${alone}, 'list')`;
    await sql`insert into space_members (space_id, user_id, role) values (${alone}, ${agent.id}, 'owner')`;
    expect((await ann.request(`/api/agents/${agent.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(await sql`select user_id, role from space_members where space_id = ${list}`).toEqual([
      { user_id: ann.id, role: 'owner' },
    ]);
    const [gone] = await sql<{ deleted: boolean }[]>`
      select deleted_at is not null as deleted from spaces where id = ${alone}`;
    expect(gone).toEqual({ deleted: true });
  });

  it('go with their owner', async () => {
    const ann = await person();
    const agent = await newAgent(ann);
    await sql`delete from users where id = ${ann.id}`;
    expect(await sql`select 1 from users where id = ${agent.id}`).toHaveLength(0);
  });
});
