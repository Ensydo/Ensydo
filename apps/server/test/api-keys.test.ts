import { randomBytes, randomUUID } from 'node:crypto';
import type {
  AgentLoginResponse,
  ApiKeyInfo,
  ApiKeyLoginResponse,
  Me,
  SessionInfo,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { MAX_API_KEYS } from '../src/api-keys';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();

const b64 = (n = 32) => randomBytes(n).toString('base64');

async function person() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as Me;
  expect((await c.json('/api/identity', 'PUT', { publicKey: b64() })).status).toBe(204);
  return Object.assign(c, { id: me.id });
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

const sealed = { nonce: b64(24), ciphertext: b64(48) };
const name = { nonce: b64(24), ciphertext: b64(20) };

async function newKey(c: {
  json(path: string, method: string, body: unknown): Response | Promise<Response>;
}) {
  const key = { id: randomUUID(), auth: b64(), sealed, name };
  const res = await c.json('/api/api-keys', 'POST', key);
  return { ...key, status: res.status };
}

const loginWith = (auth: string) =>
  app.request('http://app.test/api/auth/key', {
    method: 'POST',
    body: JSON.stringify({ auth }),
    headers: { 'content-type': 'application/json', 'user-agent': 'ensydo-cli (box)' },
  });

async function keySession(auth: string) {
  const res = await loginWith(auth);
  expect(res.status).toBe(200);
  return (await res.json()) as ApiKeyLoginResponse;
}

const list = async (c: Client) =>
  ((await (await c.request('/api/api-keys')).json()) as { keys: ApiKeyInfo[] }).keys;

describe('API keys', () => {
  it('are made by people and log in as them; the server keeps only what it was given', async () => {
    const ann = await person();
    const key = await newKey(ann);
    expect(key.status).toBe(201);
    // The same ID again is refused.
    expect((await ann.json('/api/api-keys', 'POST', { ...key, auth: b64() })).status).toBe(409);
    const [row] = await sql<{ auth_hash: string }[]>`
      select auth_hash from api_keys where id = ${key.id}`;
    expect(row!.auth_hash).not.toContain(key.auth);
    expect(row!.auth_hash).toMatch(/^[0-9a-f]{64}$/);

    expect(await list(ann)).toEqual([
      { id: key.id, name, createdAt: expect.any(String), lastUsedAt: null },
    ]);

    const login = await keySession(key.auth);
    expect(login).toEqual({ token: expect.any(String), userId: ann.id, keyId: key.id, sealed });
    const script = new Bearer(login.token);
    const me = (await (await script.request('/api/me')).json()) as Me;
    expect(me).toMatchObject({ id: ann.id, apiKey: key.id, agentOf: null });
    // The person's own sessions don't carry a key.
    expect(((await (await ann.request('/api/me')).json()) as Me).apiKey).toBeNull();
    // It works as the person: their shares, their profile space.
    expect((await script.request('/api/shares')).status).toBe(200);

    // Listed as used, and under Devices as made with the key.
    expect((await list(ann))[0]!.lastUsedAt).not.toBeNull();
    const sessions = (await (await ann.request('/api/sessions')).json()) as SessionInfo[];
    expect(sessions.find((s) => s.apiKeyId === key.id)).toMatchObject({ userAgent: 'CLI' });

    // A wrong auth is refused.
    expect((await loginWith(b64())).status).toBe(404);
  });

  it("can't manage keys, agents, sign-in or devices, nor delete the account", async () => {
    const ann = await person();
    const key = await newKey(ann);
    const script = new Bearer((await keySession(key.auth)).token);
    const refused = [
      await script.request('/api/api-keys'),
      await script.json('/api/api-keys', 'POST', { id: randomUUID(), auth: b64(), sealed, name }),
      await script.request(`/api/api-keys/${key.id}`, { method: 'DELETE' }),
      await script.request('/api/agents'),
      await script.json('/api/agents', 'POST', { publicKey: b64() }),
      await script.json('/api/keys', 'PUT', { blob: {}, rev: 1 }),
      await script.request('/api/passkeys/options', { method: 'POST' }),
      await script.request(`/api/passkeys/${randomUUID()}`, { method: 'DELETE' }),
      await script.request(`/api/sessions/${randomUUID()}`, { method: 'DELETE' }),
      await script.json('/api/auth/password/change', 'POST', {
        current: 'x',
        password: 'y',
        keys: {},
      }),
      await script.json('/api/me/delete', 'POST', { lists: [] }),
      // Confirming the owner's address (QTz8rUC7) is the owner's.
      await script.json('/api/auth/email/code', 'POST', { purpose: 'confirm' }),
      await script.json('/api/auth/email/confirm', 'POST', { code: '123456' }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'api_key' });
    }
    // Agents have no keys either.
    const { id: agentId } = (await (
      await ann.json('/api/agents', 'POST', { publicKey: b64() })
    ).json()) as { id: string };
    const auth = b64();
    await ann.json(`/api/agents/${agentId}/pairing`, 'POST', { auth, sealed });
    const agentLogin = (await (
      await app.request('http://app.test/api/auth/agent', {
        method: 'POST',
        body: JSON.stringify({ auth }),
        headers: { 'content-type': 'application/json' },
      })
    ).json()) as AgentLoginResponse;
    const agent = new Bearer(agentLogin.token);
    expect((await newKey(agent)).status).toBe(403);
    for (const res of [
      await agent.json('/api/auth/email/code', 'POST', { purpose: 'confirm' }),
      await agent.json('/api/auth/email/confirm', 'POST', { code: '123456' }),
    ])
      expect(res.status).toBe(403);
  });

  it("can't check the owner's password or lock the owner's password checks (audit 05-04)", async () => {
    const ann = new Client(app);
    const mail = `key-${randomUUID()}@example.test`;
    await ann.json('/api/auth/password/signup', 'POST', { email: mail, password: 'hunter22' });
    expect((await ann.json('/api/identity', 'PUT', { publicKey: b64() })).status).toBe(204);
    const script = new Bearer((await keySession((await newKey(ann)).auth)).token);
    for (let i = 0; i < 11; i++) {
      const res = await script.json('/api/auth/password/verify', 'POST', { password: 'wrong' });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'api_key' });
    }
    // The owner's own checks still work.
    const own = await ann.json('/api/auth/password/verify', 'POST', { password: 'hunter22' });
    expect(own.status).toBe(204);
  });

  it("can't do an admin's work: invitations, accounts (01#3)", async () => {
    const ann = await person();
    await sql`update users set role = 'admin' where id = ${ann.id}`;
    expect((await ann.request('/api/admin/users')).status).toBe(200);
    const script = new Bearer((await keySession((await newKey(ann)).auth)).token);
    const someone = await person();
    const refused = [
      await script.request('/api/admin/users'),
      await script.request('/api/admin/invitations'),
      await script.json('/api/admin/invitations', 'POST', { email: 'x@example.test' }),
      await script.request(`/api/admin/invitations/${randomUUID()}`, { method: 'DELETE' }),
      await script.request('/api/admin/join-requests'),
      await script.json('/api/admin/join-requests/dismiss', 'POST', { email: 'x@example.test' }),
      await script.json(`/api/admin/users/${someone.id}`, 'PUT', { admin: true }),
      await script.json(`/api/admin/users/${ann.id}`, 'PUT', { blocked: true }),
      await script.request(`/api/admin/users/${someone.id}`, { method: 'DELETE' }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'api_key' });
    }
    const [row] = await sql<{ role: string }[]>`select role from users where id = ${someone.id}`;
    expect(row!.role).toBe('user');
  });

  it('revoking ends the key and every session made with it, and only its person can', async () => {
    const ann = await person();
    const bob = await person();
    const key = await newKey(ann);
    const other = await newKey(ann);
    const one = new Bearer((await keySession(key.auth)).token);
    const two = new Bearer((await keySession(key.auth)).token);
    const kept = new Bearer((await keySession(other.auth)).token);
    expect((await bob.request(`/api/api-keys/${key.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await one.request('/api/me')).status).toBe(200);
    expect((await ann.request(`/api/api-keys/${key.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await one.request('/api/me')).status).toBe(401);
    expect((await two.request('/api/me')).status).toBe(401);
    expect((await loginWith(key.auth)).status).toBe(404);
    expect((await kept.request('/api/me')).status).toBe(200);
    expect((await ann.request('/api/me')).status).toBe(200);
    expect((await list(ann)).map((k) => k.id)).toEqual([other.id]);
    expect(await list(bob)).toEqual([]);
  });

  it('are limited per person, and go with them', async () => {
    const ann = await person();
    const made = await Promise.all(Array.from({ length: MAX_API_KEYS + 2 }, () => newKey(ann)));
    expect(made.filter((k) => k.status === 201)).toHaveLength(MAX_API_KEYS);
    expect(made.filter((k) => k.status === 409)).toHaveLength(2);
    await sql`delete from users where id = ${ann.id}`;
    expect(await sql`select 1 from api_keys where user_id = ${ann.id}`).toHaveLength(0);
  });

  it("don't log in a blocked person", async () => {
    const ann = await person();
    const key = await newKey(ann);
    await sql`update users set blocked_at = now() where id = ${ann.id}`;
    expect((await loginWith(key.auth)).status).toBe(403);
  });
});
