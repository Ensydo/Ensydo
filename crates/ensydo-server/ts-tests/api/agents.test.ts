/**
 * Agents and API keys (black box): making them, pairing an agent with a code, logging in with a
 * key, what their sessions may do, signing them out and removing them, and the notice mail. From
 * the in-process agents.test.ts and api-keys.test.ts.
 */
import { randomUUID } from 'node:crypto';
import type {
  AgentInfo,
  AgentLoginResponse,
  ApiKeyInfo,
  ApiKeyLoginResponse,
} from '@ensydo/kernel/protocol';
import { describe, expect, it } from 'vitest';
import { b64, Client, kemKeyFor, mailIds, waitForMail } from './client';
import { user, type User } from './spaces';

/** What a code's or a key's `auth` looks like: 32 bytes, base64. */
const auth = () => b64(32);
const sealed = { nonce: b64(24), ciphertext: b64(80) };
const name = { nonce: b64(24), ciphertext: b64(40) };

/** An app or a script: a Bearer token, no cookies. */
function bearer(token: string) {
  const c = new Client();
  c.bearer = token;
  return c;
}

async function newAgent(owner: Client) {
  const publicKey = auth();
  const res = await owner.json('/api/agents', 'POST', { publicKey });
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  return { id, publicKey };
}

/** Opens a code for the agent; returns its `auth`. */
async function pair(owner: Client, agentId: string) {
  const a = auth();
  const res = await owner.json(`/api/agents/${agentId}/pairing`, 'POST', { auth: a, sealed });
  expect(res.status).toBe(201);
  const { expiresAt } = (await res.json()) as { expiresAt: string };
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
  return a;
}

/** Redeems a code as the CLI does: a client of its own, its own user agent. */
const redeem = (a: string) =>
  new Client().json('/api/auth/agent', 'POST', { auth: a }, { 'user-agent': 'ensydo-cli (box)' });

async function paired(owner: Client) {
  const agent = await newAgent(owner);
  const res = await redeem(await pair(owner, agent.id));
  expect(res.status).toBe(200);
  return { ...agent, client: bearer(((await res.json()) as AgentLoginResponse).token) };
}

const agentsOf = async (c: Client) => (await c.get<{ agents: AgentInfo[] }>('/api/agents')).agents;

describe('agents', () => {
  it('are made by people, listed, and limited per person', async () => {
    const ann = await user();
    const agent = await newAgent(ann);
    const res = await ann.request('/api/agents');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(((await res.json()) as { agents: AgentInfo[] }).agents).toEqual([
      {
        id: agent.id,
        publicKey: agent.publicKey,
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
        feedbackDrafts: false,
        sessions: [],
        pairingExpiresAt: null,
      },
    ]);
    for (let i = 1; i < 10; i++) await newAgent(ann);
    const over = await ann.json('/api/agents', 'POST', { publicKey: auth() });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: 'too_many_agents' });
    // Others don't see them.
    const bob = await user();
    expect(await agentsOf(bob)).toEqual([]);
  });

  it('take only well-formed keys', async () => {
    const ann = await user();
    for (const body of [
      {},
      { publicKey: 'short=' },
      { publicKey: auth(), kemPublicKey: 'short==' },
      { publicKey: 42 },
    ])
      expect((await ann.json('/api/agents', 'POST', body)).status).toBe(400);
    // The X-Wing key must be there too.
    const res = await ann.request('/api/agents', {
      method: 'POST',
      body: JSON.stringify({ publicKey: auth() }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(400);
    expect(
      (await ann.json('/api/agents', 'POST', { publicKey: auth(), kemPublicKey: kemKeyFor('x') }))
        .status,
    ).toBe(201);
  });

  it('pair once with a code; the server hands back only what the owner sealed', async () => {
    const ann = await user();
    const before = await mailIds(ann.email);
    const agent = await newAgent(ann);
    // Someone else's agent can't be paired, nor an id that isn't one.
    const bob = await user();
    const other = await bob.json(`/api/agents/${agent.id}/pairing`, 'POST', {
      auth: auth(),
      sealed,
    });
    expect(other.status).toBe(404);
    expect(
      (await ann.json('/api/agents/not-an-id/pairing', 'POST', { auth: auth(), sealed })).status,
    ).toBe(404);
    expect(
      (await ann.json(`/api/agents/${agent.id}/pairing`, 'POST', { auth: 'x', sealed })).status,
    ).toBe(400);

    // A new code replaces the open one.
    const first = await pair(ann, agent.id);
    const a = await pair(ann, agent.id);
    expect((await redeem(first)).status).toBe(404);
    expect((await agentsOf(ann))[0]!.pairingExpiresAt).toEqual(expect.any(String));

    const unknown = await redeem(auth());
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: 'invalid_code' });
    const res = await redeem(a);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as AgentLoginResponse;
    expect(body).toEqual({ token: expect.any(String), userId: agent.id, sealed });
    // Once only.
    expect((await redeem(a)).status).toBe(404);

    const me = await bearer(body.token).me();
    expect(me).toMatchObject({ id: agent.id, email: null, agentOf: ann.id, hasPassword: false });
    expect((await agentsOf(ann))[0]).toMatchObject({
      pairingExpiresAt: null,
      sessions: [
        {
          id: expect.any(String),
          createdAt: expect.any(String),
          lastSeenAt: expect.any(String),
          userAgent: 'CLI',
        },
      ],
    });
    expect((await ann.me()).agentOf).toBeNull();
    // The person hears about it.
    const mail = await waitForMail(ann.email, /An agent was connected/, before);
    expect(mail.subject).toBe('A new way to sign in to your Ensydo account');
    expect(mail.text).toContain('/settings/agents');
  });

  it('close an open code', async () => {
    const ann = await user();
    const agent = await newAgent(ann);
    const a = await pair(ann, agent.id);
    const bob = await user();
    // Someone else's: nothing happens, and nothing tells.
    expect(
      (await bob.request(`/api/agents/${agent.id}/pairing`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await agentsOf(ann))[0]!.pairingExpiresAt).not.toBeNull();
    expect(
      (await ann.request(`/api/agents/${agent.id}/pairing`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await agentsOf(ann))[0]!.pairingExpiresAt).toBeNull();
    expect((await redeem(a)).status).toBe(404);
  });

  it("can't do what only people do", async () => {
    const ann = await user();
    const { client: agent, id } = await paired(ann);
    for (const [path, method] of [
      ['/api/agents', 'GET'],
      ['/api/agents', 'POST'],
      ['/api/api-keys', 'GET'],
      ['/api/api-keys', 'POST'],
      [`/api/agents/${id}`, 'DELETE'],
    ] as const) {
      const res = await agent.json(path, method, method === 'GET' ? undefined : {});
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toEqual({ error: 'agent' });
    }
  });

  it('sign out everywhere, and are removed, by their owner only', async () => {
    const ann = await user();
    const bob = await user();
    const agent = await paired(ann);
    const sessions = `/api/agents/${agent.id}/sessions`;
    expect((await bob.request(sessions, { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(sessions, { method: 'DELETE' })).status).toBe(204);
    expect((await agent.client.request('/api/me')).status).toBe(401);

    const again = bearer(
      ((await (await redeem(await pair(ann, agent.id))).json()) as AgentLoginResponse).token,
    );
    expect((await again.request('/api/me')).status).toBe(200);
    expect((await bob.request(`/api/agents/${agent.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(`/api/agents/${agent.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await again.request('/api/me')).status).toBe(401);
    expect(await agentsOf(ann)).toEqual([]);
    expect((await ann.request(`/api/agents/${agent.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(sessions, { method: 'DELETE' })).status).toBe(404);
  });

  it('sign out on one machine, the others stay', async () => {
    const ann: User = await user();
    const bob = await user();
    const agent = await newAgent(ann);
    const login = async () =>
      bearer(
        ((await (await redeem(await pair(ann, agent.id))).json()) as AgentLoginResponse).token,
      );
    const one = await login();
    const two = await login();
    const listed = (await agentsOf(ann))[0]!;
    expect(listed.sessions).toHaveLength(2);
    const [s1, s2] = listed.sessions;
    const path = (s: string) => `/api/agents/${agent.id}/sessions/${s}`;
    expect((await bob.request(path(s1!.id), { method: 'DELETE' })).status).toBe(404);
    // A session that isn't the agent's.
    expect((await ann.request(path(randomUUID()), { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(path('nope'), { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request(path(s1!.id), { method: 'DELETE' })).status).toBe(204);
    const alive = [(await one.request('/api/me')).status, (await two.request('/api/me')).status];
    expect(alive.sort()).toEqual([200, 401]);
    expect((await ann.request(path(s2!.id), { method: 'DELETE' })).status).toBe(204);
    expect([(await one.request('/api/me')).status, (await two.request('/api/me')).status]).toEqual([
      401, 401,
    ]);
  });

  it('read feedback only when an admin allows it', async () => {
    const ann = await user();
    const agent = await newAgent(ann);
    const res = await ann.json(`/api/agents/${agent.id}/feedback`, 'PUT', { on: true });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'not_admin' });
  });
});

async function newKey(c: Client) {
  const key = { id: randomUUID(), auth: auth(), sealed, name };
  const res = await c.json('/api/api-keys', 'POST', key);
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ id: key.id });
  return key;
}

const keyLogin = (a: string) =>
  new Client().json('/api/auth/key', 'POST', { auth: a }, { 'user-agent': 'curl/8.0' });

describe('API keys', () => {
  it('are made by people and log in as them; the server keeps only what it was given', async () => {
    const ann = await user();
    const before = await mailIds(ann.email);
    const key = await newKey(ann);
    const list = await ann.request('/api/api-keys');
    expect(list.headers.get('cache-control')).toBe('no-store');
    expect(((await list.json()) as { keys: ApiKeyInfo[] }).keys).toEqual([
      { id: key.id, name, createdAt: expect.any(String), lastUsedAt: null },
    ]);

    const res = await keyLogin(key.auth);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as ApiKeyLoginResponse;
    expect(body).toEqual({ token: expect.any(String), userId: ann.id, keyId: key.id, sealed });
    const script = bearer(body.token);
    expect(await script.me()).toMatchObject({ id: ann.id, apiKey: key.id, agentOf: null });
    expect((await ann.me()).apiKey).toBeNull();
    const [listed] = (await ann.get<{ keys: ApiKeyInfo[] }>('/api/api-keys')).keys;
    expect(listed!.lastUsedAt).toEqual(expect.any(String));

    const mail = await waitForMail(ann.email, /An API key was added/, before);
    expect(mail.subject).toBe('A new way to sign in to your Ensydo account');

    const wrong = await keyLogin(auth());
    expect(wrong.status).toBe(404);
    expect(await wrong.json()).toEqual({ error: 'invalid_key' });
    expect((await keyLogin('nope')).status).toBe(400);
  });

  it("can't manage keys or agents", async () => {
    const ann = await user();
    const key = await newKey(ann);
    const script = bearer(((await (await keyLogin(key.auth)).json()) as ApiKeyLoginResponse).token);
    for (const [path, method] of [
      ['/api/api-keys', 'GET'],
      ['/api/api-keys', 'POST'],
      [`/api/api-keys/${key.id}`, 'DELETE'],
      ['/api/agents', 'GET'],
      ['/api/agents', 'POST'],
    ] as const) {
      const res = await script.json(path, method, method === 'GET' ? undefined : {});
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toEqual({ error: 'api_key' });
    }
  });

  it('take a key id once, and only well-formed bodies', async () => {
    const ann = await user();
    const key = await newKey(ann);
    const again = await ann.json('/api/api-keys', 'POST', { ...key, auth: auth() });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'conflict' });
    for (const body of [
      { ...key, id: 'nope' },
      { ...key, id: randomUUID(), auth: 'x' },
      { ...key, id: randomUUID(), sealed: { nonce: '!', ciphertext: b64(8) } },
      { ...key, id: randomUUID(), name: { nonce: b64(24), ciphertext: b64(2000) } },
      { id: randomUUID(), auth: auth(), sealed },
    ])
      expect((await ann.json('/api/api-keys', 'POST', body)).status).toBe(400);
  });

  it('revoking ends the key and every session made with it, and only its person can', async () => {
    const ann = await user();
    const bob = await user();
    const key = await newKey(ann);
    const script = bearer(((await (await keyLogin(key.auth)).json()) as ApiKeyLoginResponse).token);
    expect((await bob.request(`/api/api-keys/${key.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await ann.request('/api/api-keys/nope', { method: 'DELETE' })).status).toBe(404);
    expect((await script.request('/api/me')).status).toBe(200);
    expect((await ann.request(`/api/api-keys/${key.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await script.request('/api/me')).status).toBe(401);
    expect((await keyLogin(key.auth)).status).toBe(404);
    expect((await ann.get<{ keys: ApiKeyInfo[] }>('/api/api-keys')).keys).toEqual([]);
  });

  it('are limited per person', async () => {
    const ann = await user();
    for (let i = 0; i < 10; i++) await newKey(ann);
    const over = await ann.json('/api/api-keys', 'POST', {
      id: randomUUID(),
      auth: auth(),
      sealed,
      name,
    });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: 'too_many_api_keys' });
  });
});
