/**
 * The route policy matrix (RtOuA4pZ): every API route, called as every kind of caller, answers as
 * src/routes/policy.ts declares. Gates are told apart by their refusal codes, so a request that
 * passes a gate may still fail validation (400) or find nothing (404): that's fine here, only who
 * gets past the gate is checked. Owners, members and strangers of lists and of personal things
 * (agents, keys, sessions, …) are in the second half.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { SYNC_PROTOCOL, type IncomingShare } from '@ensydo/core/protocol';
import { afterAll, describe, expect, it } from 'vitest';
import { createAgent, setAgentFeedback } from '../src/agents';
import { createApp } from '../src/app';
import { createPasswordUser, createSession, hashToken, sessionCookieName } from '../src/auth';
import { connect } from '../src/db';
import { createPending } from '../src/pending-shares';
import { ROUTE_POLICIES, type RoutePolicy, type Scope } from '../src/routes/policy';
import { TEST_APP_URL, testConfig } from './env';
import { Client, kemKeyFor } from './helpers';

const sql = connect(testConfig.databaseUrl);
afterAll(() => sql.end());
// With a mail sender: inviting by email needs one before it looks at the list.
const app = createApp({ config: testConfig, sql, mail: async () => {} });

/** What a gate answers when it refuses (requireUser, requireHuman, requireAdmin, …). */
const GATE_CODES = new Set([
  'unauthenticated',
  'agent',
  'api_key',
  'not_admin',
  'not_allowed',
  'reauth_required',
]);

/** The kinds of caller, by what the gates look at. */
const CALLER_KINDS = {
  anonymous: { signedIn: false, human: false, admin: false, reader: false, recent: false },
  person: { signedIn: true, human: true, admin: false, reader: false, recent: true },
  stale: { signedIn: true, human: true, admin: false, reader: false, recent: false },
  agent: { signedIn: true, human: false, admin: false, reader: false, recent: false },
  apiKey: { signedIn: true, human: false, admin: false, reader: false, recent: false },
  admin: { signedIn: true, human: true, admin: true, reader: true, recent: true },
  staleAdmin: { signedIn: true, human: true, admin: true, reader: true, recent: false },
  // An admin's API key acts for the admin but is no admin: a leaked key can't make one.
  adminKey: { signedIn: true, human: false, admin: false, reader: false, recent: false },
  // An admin's agent: no admin, a feedback reader only once allowed.
  adminAgent: { signedIn: true, human: false, admin: false, reader: false, recent: false },
  reader: { signedIn: true, human: false, admin: false, reader: true, recent: false },
};
type CallerKind = keyof typeof CALLER_KINDS;
const CALLERS = Object.keys(CALLER_KINDS) as CallerKind[];

/** Whether `caller` gets past the gates of a route with `policy`. */
function passes(policy: RoutePolicy, caller: CallerKind): boolean {
  if (policy.access === 'public') return true;
  const kind = CALLER_KINDS[caller];
  if (!kind.signedIn || (policy.recent && !kind.recent)) return false;
  switch (policy.access) {
    case 'signedIn':
      return true;
    case 'human':
      return kind.human;
    case 'admin':
      return kind.admin;
    case 'feedback':
      return kind.reader;
  }
}

/**
 * Bodies for routes whose check sits in the handler, behind validation: with `{}` they'd answer
 * 400 before it. Everything else gets `{}` (the gates are middleware, before validation).
 */
const SAMPLE_BODIES: Record<string, unknown> = {
  'PUT /api/agents/:id/feedback': { on: true },
};

const routeKeys = () => {
  const keys = new Set<string>();
  // Middleware (`.use`) registers as ALL; every endpoint has a method.
  for (const r of app.routes) if (r.method !== 'ALL') keys.add(`${r.method} ${r.path}`);
  return [...keys];
};

/** A concrete path for a route pattern: random IDs that match each parameter's shape. */
function samplePath(pattern: string) {
  return pattern
    .replace(/:platform\{[^}]+\}/, 'linux')
    .replace(/\/links\/:id/, `/links/${'a'.repeat(22)}`)
    .replace(/:answer/, 'accept')
    .replace(/:\w+/g, () => randomUUID());
}

async function person(admin = false) {
  const c = new Client(app);
  await c.login(`policy-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  // Explicitly: the instance's first person is its admin.
  await sql`update users set role = ${admin ? 'admin' : 'user'} where id = ${me.id}`;
  return me.id;
}

/** An agent's keys for createAgent, from a made-up public key */
const agentKeys = (publicKey: string) => ({ publicKey, kemPublicKey: kemKeyFor(publicKey) });

/** One user per kind of caller; each request gets a fresh session (a route may end it). */
async function callers() {
  const personId = await person();
  const adminId = await person(true);
  const agentId = await createAgent(sql, personId, agentKeys(randomUUID()));
  const readerId = await createAgent(sql, adminId, agentKeys(randomUUID()));
  await setAgentFeedback(sql, adminId, readerId, true);
  const adminAgentId = await createAgent(sql, adminId, agentKeys(randomUUID()));
  const apiKey = async (userId: string) => {
    const id = randomUUID();
    await sql`
      insert into api_keys (id, user_id, name, auth_hash, sealed)
      values (${id}, ${userId}, ${sql.json({ v: 1 })}, ${randomUUID()}, ${sql.json({ v: 1 })})`;
    return id;
  };
  const [keyId, adminKeyId] = [await apiKey(personId), await apiKey(adminId)];
  const cookie = (token: string) => ({ cookie: `${sessionCookieName(false)}=${token}` });
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const session: Record<CallerKind, () => Promise<Record<string, string>>> = {
    anonymous: async () => ({}),
    person: async () => cookie(await createSession(sql, personId)),
    stale: async () => cookie(await createSession(sql, personId, null, false, null, false)),
    agent: async () => bearer(await createSession(sql, agentId)),
    apiKey: async () => bearer(await createSession(sql, personId, null, false, keyId)),
    admin: async () => cookie(await createSession(sql, adminId)),
    staleAdmin: async () => cookie(await createSession(sql, adminId, null, false, null, false)),
    adminKey: async () => bearer(await createSession(sql, adminId, null, false, adminKeyId)),
    adminAgent: async () => bearer(await createSession(sql, adminAgentId)),
    reader: async () => bearer(await createSession(sql, readerId)),
  };
  return session;
}

/** Calls a route; answers its status and error code (if it sent one). */
async function call(
  method: string,
  path: string,
  headers: Record<string, string>,
  body: unknown = {},
) {
  const res = await app.request(new URL(path, TEST_APP_URL).href, {
    method,
    headers: { ...headers, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
  let error: string | undefined;
  if (res.headers.get('content-type')?.startsWith('application/json')) {
    const body = (await res.json().catch(() => undefined)) as { error?: unknown } | undefined;
    if (typeof body?.error === 'string') error = body.error;
  } else await res.body?.cancel(); // event streams never end by themselves
  return { status: res.status, error };
}

const refusedByGate = (r: { status: number; error?: string }) =>
  (r.status === 401 && r.error === 'unauthenticated') ||
  (r.status === 403 && r.error !== undefined && GATE_CODES.has(r.error));

describe('route policy', () => {
  it('declares a policy for every route, and only for routes that exist', () => {
    const keys = routeKeys();
    expect(
      keys.filter((k) => !(k in ROUTE_POLICIES)),
      'routes without a policy',
    ).toEqual([]);
    expect(
      Object.keys(ROUTE_POLICIES).filter((k) => !keys.includes(k)),
      'policies without a route',
    ).toEqual([]);
    for (const [key, policy] of Object.entries(ROUTE_POLICIES))
      if (policy.access === 'public')
        expect(policy.why.length, `${key}: why public`).toBeGreaterThan(10);
  });

  it('lets exactly the declared callers past the gates', async () => {
    const session = await callers();
    const wrong: string[] = [];
    for (const key of routeKeys()) {
      const policy = ROUTE_POLICIES[key];
      if (!policy) continue;
      const [method, pattern] = key.split(' ') as [string, string];
      for (const caller of CALLERS) {
        const r = await call(
          method,
          samplePath(pattern),
          await session[caller](),
          SAMPLE_BODIES[key],
        );
        const expected = passes(policy, caller);
        if (refusedByGate(r) === expected)
          wrong.push(
            `${key} as ${caller}: ${r.status} ${r.error ?? ''}, expected ${expected ? 'through' : 'refused'}`,
          );
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuses every cookie-authenticated write from another site, sign-out too', async () => {
    const session = await callers();
    const wrong: string[] = [];
    for (const key of routeKeys()) {
      const policy = ROUTE_POLICIES[key];
      const [method, pattern] = key.split(' ') as [string, string];
      if (method === 'GET' || !policy) continue;
      const cookieless = policy.access === 'public' && policy.cookieless !== undefined;
      for (const headers of [
        { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
        // A sibling subdomain is same-site: SameSite=Lax lets the cookie through.
        { origin: 'https://lab.app.test', 'sec-fetch-site': 'same-site' },
      ]) {
        const r = await call(method, samplePath(pattern), {
          ...(await session.person()),
          ...headers,
        });
        const refused = r.status === 403 && r.error === 'cross_origin';
        if (refused === cookieless)
          wrong.push(`${key} from ${headers.origin}: ${r.status} ${r.error ?? ''}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

/* ---- Who has a part in the thing in the path: owners, members, strangers ---- */

const b64 = (n = 32) => randomBytes(n).toString('base64');
const sealed = b64();
/** A share box: v2's first byte, then whatever (oy3ABmLw) */
const shareBox = Buffer.from([2, ...randomBytes(32)]).toString('base64');
/** A new device's link key (base64url, 1216 bytes) */
const linkKey = 'k'.repeat(1622);
const rec = (space: string, id: string) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});

type User = Client & { id: string; email: string; token: string };

/** A person with a confirmed address and a key, signed in (no password check: fast). */
async function fastUser(): Promise<User> {
  const email = `scope-${randomUUID()}@example.test`;
  const id = (await createPasswordUser(sql, email, 'unused', null, true))!;
  await sql`update users set role = 'user' where id = ${id}`;
  const token = await createSession(sql, id);
  const c = new Client(app);
  c.jar.store(
    new Response(null, { headers: { 'set-cookie': `${sessionCookieName(false)}=${token}` } }),
  );
  expect((await c.json('/api/identity', 'PUT', { publicKey: b64() })).status).toBe(204);
  return Object.assign(c, { id, email, token });
}

/** Offers `list` to `to`; answers the share's ID. */
async function invite(from: User, to: User, list: string) {
  const res = await from.json(`/api/spaces/${list}/shares`, 'POST', {
    to: to.id,
    kind: 'invite',
    sealed: shareBox,
  });
  expect(res.status).toBe(204);
  const { shares } = (await (await to.request('/api/shares')).json()) as {
    shares: IncomingShare[];
  };
  return shares.find((s) => s.spaceId === list)!.id;
}

/** An agent's client: its session token as a Bearer header, like the CLI. */
class BearerClient extends Client {
  constructor(private readonly token: string) {
    super(app);
  }
  override request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${this.token}`);
    return super.request(path, { ...init, headers });
  }
}

/**
 * Fresh for every call: the owner's list with an item, shared with a member; a stranger; the
 * owner's agent (another user: the owner's personal things aren't its).
 */
async function world() {
  const [owner, member, stranger] = [await fastUser(), await fastUser(), await fastUser()];
  const list = randomUUID();
  const item = randomUUID();
  await owner.json('/api/sync/push', 'POST', { records: [rec(list, list), rec(list, item)] });
  const share = await invite(owner, member, list);
  expect((await member.request(`/api/shares/${share}/accept`, { method: 'POST' })).status).toBe(
    204,
  );
  const ownerAgent = new BearerClient(
    await createSession(sql, await createAgent(sql, owner.id, agentKeys(b64()))),
  );
  return { owner, member, stranger, ownerAgent, list, item };
}
type World = Awaited<ReturnType<typeof world>>;

interface Req {
  path: string;
  /**
   * For a write that answers a stranger like a success but changes nothing (an idempotent
   * delete scoped to the caller): whether the owner's thing is still there.
   */
  intact?: () => Promise<boolean>;
  body?: unknown;
  /** A file's bytes (PUT) */
  bytes?: Uint8Array;
}

const putFile = (c: Client, list: string, id: string, item: string) =>
  c.request(`/api/spaces/${list}/files/${id}?item=${item}`, {
    method: 'PUT',
    body: new Uint8Array(16),
    headers: { 'content-type': 'application/octet-stream', 'content-length': '16' },
  });
const viewLink = async (w: World) => {
  const res = await w.owner.json(`/api/spaces/${w.list}/link`, 'POST', {
    id: randomUUID(),
    token: randomBytes(32).toString('base64url'),
    sealed,
    expiresAt: null,
  });
  expect(res.status).toBeLessThan(300);
};
const agentOf = (w: World) => createAgent(sql, w.owner.id, agentKeys(b64()));
const sessionId = async (token: string) =>
  (await sql<{ id: string }[]>`select id from sessions where token_hash = ${hashToken(token)}`)[0]!
    .id;
const deviceLink = async (w: World) =>
  (
    (await (await w.owner.json('/api/links', 'POST', { publicKey: linkKey })).json()) as {
      id: string;
    }
  ).id;

/**
 * How to call each scoped route on a fresh world, as its rightful caller would. Who that is and
 * who's refused comes from the route's `scope` (SCOPE_CALLERS).
 */
const SCENARIOS: Record<string, (w: World) => Promise<Req>> = {
  'GET /api/spaces/:id/members': async (w) => ({ path: `/api/spaces/${w.list}/members` }),
  'POST /api/spaces/:id/shares': async (w) => ({
    path: `/api/spaces/${w.list}/shares`,
    body: { to: (await fastUser()).id, kind: 'invite', sealed: shareBox },
  }),
  'POST /api/spaces/:id/pending': async (w) => ({
    path: `/api/spaces/${w.list}/pending`,
    body: { email: `nobody-${randomUUID()}@example.test` },
  }),
  'DELETE /api/spaces/:id/pending/:pending': async (w) => {
    const { id } = await createPending(
      sql,
      w.list,
      { ...w.owner, agentOf: null },
      `p-${randomUUID()}@example.test`,
      'email',
    );
    return { path: `/api/spaces/${w.list}/pending/${id}` };
  },
  // A member may leave; only the owner may remove someone else.
  'DELETE /api/spaces/:id/members/:user': async (w) => ({
    path: `/api/spaces/${w.list}/members/${w.member.id}`,
  }),
  // To another member: the member calling it mustn't make themselves the owner.
  'POST /api/spaces/:id/owner': async (w) => {
    const next = await fastUser();
    const share = await invite(w.owner, next, w.list);
    expect((await next.request(`/api/shares/${share}/accept`, { method: 'POST' })).status).toBe(
      204,
    );
    return { path: `/api/spaces/${w.list}/owner`, body: { protocol: SYNC_PROTOCOL, to: next.id } };
  },
  'PUT /api/spaces/:id/members/:user': async (w) => {
    const watcher = await fastUser();
    const share = await invite(w.owner, watcher, w.list);
    await watcher.request(`/api/shares/${share}/accept`, { method: 'POST' });
    return { path: `/api/spaces/${w.list}/members/${watcher.id}`, body: { role: 'viewer' } };
  },
  'DELETE /api/spaces/:id/rekey': async (w) => {
    const leaver = await fastUser();
    const share = await invite(w.owner, leaver, w.list);
    await leaver.request(`/api/shares/${share}/accept`, { method: 'POST' });
    await leaver.request(`/api/spaces/${w.list}/members/${leaver.id}`, { method: 'DELETE' });
    return {
      path: `/api/spaces/${w.list}/rekey?seen=${new Date(Date.now() + 1000).toISOString()}`,
    };
  },
  // The recipient is the world's member here, offered a second list of the owner's.
  'POST /api/shares/:id/accept': async (w) => {
    const other = randomUUID();
    await w.owner.json('/api/sync/push', 'POST', { records: [rec(other, other)] });
    const share = await invite(w.owner, w.member, other);
    return { path: `/api/shares/${share}/accept` };
  },
  'DELETE /api/shares/:id': async (w) => {
    const other = randomUUID();
    await w.owner.json('/api/sync/push', 'POST', { records: [rec(other, other)] });
    return { path: `/api/shares/${await invite(w.owner, w.member, other)}` };
  },
  'POST /api/shares/requests/:id/:answer': async (w) => {
    const other = randomUUID();
    await w.owner.json('/api/sync/push', 'POST', { records: [rec(other, other)] });
    const { id } = await createPending(
      sql,
      other,
      { ...w.owner, agentOf: null },
      w.member.email,
      'email',
    );
    return { path: `/api/shares/requests/${id}/decline` };
  },

  'PUT /api/spaces/:space/files/:id': async (w) => ({
    path: `/api/spaces/${w.list}/files/${randomUUID()}?item=${w.item}`,
    bytes: new Uint8Array(16),
  }),
  'GET /api/spaces/:space/files/:id': async (w) => {
    const id = randomUUID();
    expect((await putFile(w.owner, w.list, id, w.item)).status).toBe(204);
    return { path: `/api/spaces/${w.list}/files/${id}` };
  },
  'DELETE /api/spaces/:space/files/:id': async (w) => {
    const id = randomUUID();
    expect((await putFile(w.owner, w.list, id, w.item)).status).toBe(204);
    return { path: `/api/spaces/${w.list}/files/${id}` };
  },
  'POST /api/spaces/:space/files/:id/copy': async (w) => {
    const id = randomUUID();
    expect((await putFile(w.owner, w.list, id, w.item)).status).toBe(204);
    return {
      path: `/api/spaces/${w.list}/files/${randomUUID()}/copy`,
      body: { from: w.list, item: w.item, source: id },
    };
  },

  'GET /api/spaces/:id/link': async (w) => (
    await viewLink(w),
    { path: `/api/spaces/${w.list}/link` }
  ),
  'POST /api/spaces/:id/link': async (w) => ({
    path: `/api/spaces/${w.list}/link`,
    body: {
      id: randomUUID(),
      token: randomBytes(32).toString('base64url'),
      sealed,
      expiresAt: null,
    },
  }),
  'PUT /api/spaces/:id/link': async (w) => (
    await viewLink(w),
    { path: `/api/spaces/${w.list}/link`, body: { sealed } }
  ),
  'DELETE /api/spaces/:id/link': async (w) => (
    await viewLink(w),
    { path: `/api/spaces/${w.list}/link` }
  ),

  'DELETE /api/sessions/:id': async (w) => ({
    path: `/api/sessions/${await sessionId(await createSession(sql, w.owner.id))}`,
  }),
  'PUT /api/passkeys/:id/key': async (w) => ({
    path: `/api/passkeys/${await passkey(w)}/key`,
    body: { key: { nonce: b64(12), ciphertext: b64() } },
  }),
  'POST /api/passkeys/:id/used': async (w) => ({
    path: `/api/passkeys/${await passkey(w)}/used`,
    body: {},
  }),
  'DELETE /api/passkeys/:id': async (w) => ({ path: `/api/passkeys/${await passkey(w)}` }),
  'GET /api/links/:id': async (w) => ({ path: `/api/links/${await deviceLink(w)}` }),
  'GET /api/links/:id/key': async (w) => ({ path: `/api/links/${await deviceLink(w)}/key` }),
  'PUT /api/links/:id': async (w) => ({
    path: `/api/links/${await deviceLink(w)}`,
    body: { sealed },
  }),
  'DELETE /api/links/:id': async (w) => {
    const id = await deviceLink(w);
    return {
      path: `/api/links/${id}`,
      intact: async () =>
        (await sql`select 1 from handshakes where kind = 'link' and id = ${id}`).length === 1,
    };
  },

  'DELETE /api/agents/:id': async (w) => ({ path: `/api/agents/${await agentOf(w)}` }),
  'DELETE /api/agents/:id/sessions': async (w) => ({
    path: `/api/agents/${await agentOf(w)}/sessions`,
  }),
  'DELETE /api/agents/:id/sessions/:session': async (w) => {
    const agent = await agentOf(w);
    return {
      path: `/api/agents/${agent}/sessions/${await sessionId(await createSession(sql, agent))}`,
    };
  },
  // Only admins let agents read the inbox: here everyone is one, so only whose agent it is counts.
  'PUT /api/agents/:id/feedback': async (w) => {
    for (const u of [w.owner, w.member, w.stranger])
      await sql`update users set role = 'admin' where id = ${u.id}`;
    return { path: `/api/agents/${await agentOf(w)}/feedback`, body: { on: true } };
  },
  'POST /api/agents/:id/pairing': async (w) => ({
    path: `/api/agents/${await agentOf(w)}/pairing`,
    body: { auth: b64(), sealed: { nonce: b64(), ciphertext: b64() } },
  }),
  'DELETE /api/agents/:id/pairing': async (w) => {
    const agent = await agentOf(w);
    const paired = await w.owner.json(`/api/agents/${agent}/pairing`, 'POST', {
      auth: b64(),
      sealed: { nonce: b64(), ciphertext: b64() },
    });
    expect(paired.status).toBe(201);
    return {
      path: `/api/agents/${agent}/pairing`,
      intact: async () =>
        (await sql`select 1 from handshakes where kind = 'pairing' and agent_id = ${agent}`)
          .length === 1,
    };
  },
  'DELETE /api/api-keys/:id': async (w) => {
    const id = randomUUID();
    await sql`
      insert into api_keys (id, user_id, name, auth_hash, sealed)
      values (${id}, ${w.owner.id}, ${sql.json({ v: 1 })}, ${randomUUID()}, ${sql.json({ v: 1 })})`;
    return { path: `/api/api-keys/${id}` };
  },
};

async function passkey(w: World) {
  const id = randomBytes(16).toString('base64url');
  await sql`insert into passkeys (id, user_id, public_key) values (${id}, ${w.owner.id}, '\\x01')`;
  return id;
}

type Role = 'owner' | 'member' | 'stranger' | 'ownerAgent';
/** Who gets through, and who's refused, per scope. */
const SCOPE_CALLERS: Record<Scope, { through: Role[]; refused: Role[] }> = {
  owner: { through: ['owner'], refused: ['member', 'stranger'] },
  member: { through: ['owner', 'member'], refused: ['stranger'] },
  own: { through: ['owner'], refused: ['member', 'stranger', 'ownerAgent'] },
  recipient: { through: ['member'], refused: ['owner', 'stranger'] },
};

describe('route policy: owners, members and strangers', () => {
  const scoped = Object.entries(ROUTE_POLICIES).filter(
    (e): e is [string, RoutePolicy & { scope: Scope }] => 'scope' in e[1] && !!e[1].scope,
  );

  it('has a scenario for every scoped route', () => {
    expect(scoped.map(([k]) => k).filter((k) => !(k in SCENARIOS))).toEqual([]);
    expect(Object.keys(SCENARIOS).filter((k) => !scoped.some(([s]) => s === k))).toEqual([]);
  });

  it('lets only who has a part in it through', async () => {
    const wrong: string[] = [];
    for (const [key, { scope }] of scoped) {
      const scenario = SCENARIOS[key];
      if (!scenario) continue;
      const method = key.split(' ')[0]!;
      const { through, refused } = SCOPE_CALLERS[scope];
      for (const role of [...refused, ...through]) {
        const w = await world();
        const req = await scenario(w);
        const c = w[role];
        const res = req.bytes
          ? await c.request(req.path, {
              method,
              body: req.bytes,
              headers: {
                'content-type': 'application/octet-stream',
                'content-length': String(req.bytes.length),
              },
            })
          : req.body === undefined
            ? await c.request(req.path, { method })
            : await c.json(req.path, method, req.body);
        const text = res.headers.get('content-type')?.includes('json') ? await res.text() : '';
        if (!text) await res.body?.cancel();
        const ok = res.status < 300 && (req.intact ? !(await req.intact()) : true);
        const shouldPass = through.includes(role);
        if (ok !== shouldPass)
          wrong.push(
            `${key} as ${role}: ${res.status} ${text.slice(0, 80)}, expected ${shouldPass ? 'through' : 'refused'}`,
          );
        else if (!ok && !req.intact && ![403, 404].includes(res.status))
          wrong.push(
            `${key} as ${role}: refused with ${res.status} ${text.slice(0, 80)}, not 403/404`,
          );
      }
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it('lets a member remove only themselves or whom they invited, not someone the owner invited', async () => {
    const w = await world();
    const other = await fastUser();
    const share = await invite(w.owner, other, w.list);
    expect((await other.request(`/api/shares/${share}/accept`, { method: 'POST' })).status).toBe(
      204,
    );
    const remove = (c: Client, who: string) =>
      c.request(`/api/spaces/${w.list}/members/${who}`, { method: 'DELETE' });
    expect((await remove(w.member, other.id)).status).toBe(403);
    expect((await remove(w.stranger, other.id)).status).toBe(404);
    const invitee = await fastUser();
    await invite(w.member, invitee, w.list);
    expect((await remove(w.member, invitee.id)).status).toBe(204);
    expect((await remove(w.owner, other.id)).status).toBe(204);
  });
});
