import { randomBytes, randomUUID } from 'node:crypto';
import type {
  AgentLoginResponse,
  ApiKeyLoginResponse,
  FeedbackAdminThread,
  FeedbackInboxItem,
  FeedbackThreadInfo,
  InstanceInfo,
  Me,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

const { sql } = setupApp();
const mails: { to: string; subject: string; text: string }[] = [];
const config = { ...testConfig, limits: { feedbackSends: 1000 } };
const app = createApp({
  config,
  sql,
  mail: async (to, subject, text) => void mails.push({ to, subject, text }),
});

const b64 = (n = 32) => randomBytes(n).toString('base64');
/** A device's reply key */
const replyKey = () => randomBytes(32).toString('base64url');

const call = (
  target: ReturnType<typeof createApp>,
  path: string,
  method: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  target.request(new URL(path, 'http://app.test').href, {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  });
const post = (path: string, body: unknown, headers?: Record<string, string>) =>
  call(app, path, 'POST', body, headers);

/** Someone sends feedback from the app, without being signed in here (local mode, other servers). */
async function send(key = replyKey(), extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  const res = await post('/api/feedback', {
    id,
    key,
    text: 'Dragging a task on the board puts it back.',
    locale: 'en',
    mode: 'local',
    ...extra,
  });
  expect(res.status).toBe(201);
  return { id, key };
}

const replies = async (key: string) => {
  const res = await post('/api/feedback/replies', { key });
  expect(res.status).toBe(200);
  return ((await res.json()) as { threads: FeedbackThreadInfo[] }).threads;
};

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

async function person(admin = false) {
  const c = new Client(app);
  await c.login(`fb-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as Me;
  expect((await c.json('/api/identity', 'PUT', { publicKey: b64() })).status).toBe(204);
  if (admin) await sql`update users set role = 'admin' where id = ${me.id}`;
  return Object.assign(c, { id: me.id, email: me.email });
}

/** An agent of `owner`, paired: its own session (Bearer), like the CLI. */
async function agentOf(owner: Client) {
  const made = await owner.json('/api/agents', 'POST', { publicKey: b64() });
  expect(made.status).toBe(201);
  const { id } = (await made.json()) as { id: string };
  const auth = b64();
  const sealed = { nonce: b64(), ciphertext: b64(48) };
  expect((await owner.json(`/api/agents/${id}/pairing`, 'POST', { auth, sealed })).status).toBe(
    201,
  );
  const res = await post('/api/auth/agent', { auth });
  expect(res.status).toBe(200);
  return { id, client: new Bearer(((await res.json()) as AgentLoginResponse).token) };
}

/** An API key of `owner`, signed in: a session as its person. */
async function keyOf(owner: Client) {
  const key = {
    id: randomUUID(),
    auth: b64(),
    sealed: { nonce: b64(24), ciphertext: b64(48) },
    name: { nonce: b64(24), ciphertext: b64(20) },
  };
  expect((await owner.json('/api/api-keys', 'POST', key)).status).toBe(201);
  const res = await post('/api/auth/key', { auth: key.auth });
  expect(res.status).toBe(200);
  return new Bearer(((await res.json()) as ApiKeyLoginResponse).token);
}

const inbox = async (c: { request(path: string): Response | Promise<Response> }) =>
  ((await (await c.request('/api/feedback/admin')).json()) as { items: FeedbackInboxItem[] }).items;

describe('sending feedback', () => {
  it('only the reply key reads a thread, and the server keeps only its hash', async () => {
    const { id, key } = await send(replyKey(), {
      device: {
        version: '0.650.0',
        platform: 'Android 16',
        device: 'Pixel 8',
        language: 'de-DE',
        errors: ['Upload failed: 502 · attachments'],
      },
      error: 'Upload failed: 502 · attachments · just now',
      screenshot: { type: 'image/png', data: b64(100) },
    });
    const [row] = await sql<{ key_hash: Buffer; email: Buffer | null; user_id: string | null }[]>`
      select key_hash, email_enc as email, user_id from feedback_threads where id = ${id}`;
    expect(row!.key_hash.toString('base64url')).not.toBe(key);
    expect(row!.key_hash).toHaveLength(32);
    expect(row!.user_id).toBeNull();

    const mine = await replies(key);
    expect(mine).toEqual([
      expect.objectContaining({
        id,
        status: 'sent',
        messages: [
          expect.objectContaining({
            team: false,
            text: 'Dragging a task on the board puts it back.',
            screenshot: true,
            error: true,
          }),
        ],
      }),
    ]);
    // Another key sees nothing of it, and can't answer in it.
    const other = replyKey();
    expect(await replies(other)).toEqual([]);
    const answer = (k: string) =>
      post(`/api/feedback/threads/${id}`, { key: k, messageId: randomUUID(), text: 'Me too' });
    expect((await answer(other)).status).toBe(404);
    expect((await answer(key)).status).toBe(204);
    expect((await replies(key))[0]!.messages).toHaveLength(2);
  });

  it('a send tried again makes no second thread; another key can’t take its id', async () => {
    const key = replyKey();
    const body = { id: randomUUID(), key, text: 'Twice', locale: 'en', mode: 'synced' };
    expect((await post('/api/feedback', body)).status).toBe(201);
    expect((await post('/api/feedback', body)).status).toBe(200);
    expect((await replies(key))[0]!.messages).toHaveLength(1);
    expect((await post('/api/feedback', { ...body, key: replyKey() })).status).toBe(409);
  });

  it('a signed-in person’s account goes along, not an agent’s or an API key’s', async () => {
    const sam = await person();
    const key = replyKey();
    const id = randomUUID();
    const res = await sam.json('/api/feedback', 'POST', {
      id,
      key,
      text: 'From my account',
      locale: 'en',
      mode: 'synced',
      email: 'typed@example.test',
    });
    expect(res.status).toBe(201);
    const [row] = await sql<{ user_id: string | null; email: Buffer | null }[]>`
      select user_id, email_enc as email from feedback_threads where id = ${id}`;
    expect(row).toEqual({ user_id: sam.id, email: null });

    const apiKey = await keyOf(sam);
    const viaKey = randomUUID();
    expect(
      (
        await apiKey.json('/api/feedback', 'POST', {
          id: viaKey,
          key,
          text: 'From a script',
          locale: 'en',
          mode: 'synced',
        })
      ).status,
    ).toBe(201);
    const [keyed] = await sql<{ user_id: string | null }[]>`
      select user_id from feedback_threads where id = ${viaKey}`;
    expect(keyed!.user_id).toBeNull();
  });

  it('anyone may send from any page, without cookies; nothing else is open that way', async () => {
    const preflight = (path: string) =>
      app.request(new URL(path, 'http://app.test').href, {
        method: 'OPTIONS',
        headers: {
          origin: 'https://ensydo.example.org',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'content-type',
        },
      });
    for (const path of [
      '/api/feedback',
      '/api/feedback/replies',
      `/api/feedback/threads/${randomUUID()}`,
    ]) {
      const res = await preflight(path);
      expect(res.headers.get('access-control-allow-origin')).toBe('https://ensydo.example.org');
      expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    }
    for (const path of ['/api/feedback/admin', '/api/me', '/api/sync/push']) {
      expect((await preflight(path)).headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('5 messages per address and hour, counted in memory', async () => {
    const strict = createApp({ config: testConfig, sql });
    const key = replyKey();
    const one = () =>
      call(strict, '/api/feedback', 'POST', {
        id: randomUUID(),
        key,
        text: 'Spam',
        locale: 'en',
        mode: 'local',
      });
    for (let i = 0; i < 5; i++) expect((await one()).status).toBe(201);
    expect((await one()).status).toBe(429);
  });

  it('a server that doesn’t take feedback refuses it', async () => {
    const own = createApp({ config: { ...testConfig, feedback: false }, sql });
    const res = await call(own, '/api/feedback', 'POST', {
      id: randomUUID(),
      key: replyKey(),
      text: 'Hi',
      locale: 'en',
      mode: 'local',
    });
    expect(res.status).toBe(404);
    // The web app asks its own server first: this one says no, so it sends to app.ensydo.com.
    const info = async (target: ReturnType<typeof createApp>) =>
      ((await (await target.request('http://app.test/api/instance')).json()) as InstanceInfo)
        .feedback;
    expect(await info(own)).toBe(false);
    expect(await info(app)).toBe(true);
  });

  it('a screenshot is at most 2 MB', async () => {
    const big = randomBytes(2 * 1024 * 1024 + 1024).toString('base64');
    const res = await post('/api/feedback', {
      id: randomUUID(),
      key: replyKey(),
      text: 'Big',
      locale: 'en',
      mode: 'local',
      screenshot: { type: 'image/png', data: big },
    });
    expect(res.status).toBe(400);
  });

  it('keeps no telemetry of any feedback request, whatever anyone’s diagnostics choice', async () => {
    const dropped: (boolean | null)[] = [];
    const traced = createApp({
      config,
      sql,
      telemetry: {
        config: {
          endpoints: {},
          headers: {},
          serviceName: 'ensydo',
          defaultOn: true,
        },
        middleware: (_c, next) => next(),
        identify: () => {},
        honourOptOut: (user) => void dropped.push(user.telemetry),
        wants: () => true,
        forward: async () => 200,
        shutdown: async () => {},
      },
    });
    const key = replyKey();
    const id = randomUUID();
    const sent = await call(traced, '/api/feedback', 'POST', {
      id,
      key,
      text: 'Hi',
      locale: 'en',
      mode: 'local',
    });
    expect(sent.status).toBe(201);
    await call(traced, `/api/feedback/threads/${id}`, 'POST', {
      key,
      messageId: randomUUID(),
      text: 'And again',
    });
    await call(traced, '/api/feedback/replies', 'POST', { key });
    await traced.request('http://app.test/api/feedback/admin');
    // Each request dropped its span as an opted-out user's would be
    expect(dropped).toEqual([false, false, false, false]);
  });

  it('threads go 180 days after their last message', async () => {
    const old = await send();
    await sql`update feedback_threads set last_message_at = now() - interval '181 days'
      where id = ${old.id}`;
    // Any new thread sweeps the old ones, after it answered.
    await send();
    await expect.poll(() => replies(old.key)).toEqual([]);
  });
});

describe('the inbox', () => {
  it('admins read, reply as the team, mark fixed; the sender sees it and gets an email', async () => {
    const admin = await person(true);
    mails.length = 0;
    const { id, key } = await send(replyKey(), { email: 'lea@example.test', locale: 'de' });
    // One email per new thread to the admins, with only a link.
    await expect.poll(() => mails.find((m) => m.to === admin.email)).toBeTruthy();
    const notice = mails.find((m) => m.to === admin.email)!;
    expect(notice.text).toContain('http://app.test/settings/feedback');
    expect(notice.text).not.toContain('Dragging');
    // Answers in the thread send no second one.
    await post(`/api/feedback/threads/${id}`, { key, messageId: randomUUID(), text: 'And more' });
    expect(mails.filter((m) => m.to === admin.email)).toHaveLength(1);

    const me = (await (await admin.request('/api/me')).json()) as Me;
    expect(me.feedback?.new).toBeGreaterThan(0);
    expect((await inbox(admin)).find((i) => i.id === id)).toMatchObject({
      status: 'new',
      locale: 'de',
      mode: 'local',
      preview: 'And more',
    });
    const thread = (await (
      await admin.request(`/api/feedback/admin/${id}`)
    ).json()) as FeedbackAdminThread;
    expect(thread.email).toEqual({ address: 'lea@example.test', account: false });

    mails.length = 0;
    expect(
      (await admin.json(`/api/feedback/admin/${id}/reply`, 'POST', { text: 'Danke, behoben!' }))
        .status,
    ).toBe(204);
    expect(
      (
        await admin.json(`/api/feedback/admin/${id}/status`, 'POST', {
          status: 'fixed',
          version: '1.15',
        })
      ).status,
    ).toBe(204);
    const [seen] = await replies(key);
    expect(seen).toMatchObject({ status: 'fixed', fixedIn: '1.15' });
    expect(seen!.messages.at(-1)).toMatchObject({ team: true, text: 'Danke, behoben!' });
    await expect.poll(() => mails.find((m) => m.to === 'lea@example.test')).toBeTruthy();
    expect(mails.find((m) => m.to === 'lea@example.test')!.text).toContain('Danke, behoben!');

    // The sender writes again: it waits for us again.
    await post(`/api/feedback/threads/${id}`, {
      key,
      messageId: randomUUID(),
      text: 'Still there',
    });
    expect((await inbox(admin)).find((i) => i.id === id)!.status).toBe('waiting');
  });

  it('an allowed agent reads and drafts but can never send, mark fixed or close', async () => {
    const admin = await person(true);
    const agent = await agentOf(admin);
    const { id, key } = await send();
    // Not allowed yet: no feedback for it.
    expect((await agent.client.request('/api/feedback/admin')).status).toBe(403);
    expect(((await (await agent.client.request('/api/me')).json()) as Me).feedback).toBeUndefined();

    expect((await admin.json(`/api/agents/${agent.id}/feedback`, 'PUT', { on: true })).status).toBe(
      204,
    );
    const agents = (await (await admin.request('/api/agents')).json()) as {
      agents: { id: string; feedbackDrafts?: boolean }[];
    };
    expect(agents.agents.find((a) => a.id === agent.id)?.feedbackDrafts).toBe(true);

    expect((await inbox(agent.client)).some((i) => i.id === id)).toBe(true);
    expect(
      (await agent.client.json(`/api/feedback/admin/${id}/draft`, 'PUT', { text: 'Thanks!' }))
        .status,
    ).toBe(204);
    expect((await inbox(admin)).find((i) => i.id === id)!.draft).toBe(true);
    const thread = (await (
      await admin.request(`/api/feedback/admin/${id}`)
    ).json()) as FeedbackAdminThread;
    expect(thread.draft).toMatchObject({ text: 'Thanks!', by: agent.id });

    expect(
      (await agent.client.json(`/api/feedback/admin/${id}/reply`, 'POST', { text: 'Thanks!' }))
        .status,
    ).toBe(403);
    expect(
      (await agent.client.json(`/api/feedback/admin/${id}/status`, 'POST', { status: 'closed' }))
        .status,
    ).toBe(403);
    expect(
      (
        await agent.client.json(`/api/feedback/admin/${id}/status`, 'POST', {
          status: 'fixed',
          version: '1.0',
        })
      ).status,
    ).toBe(403);
    // Nothing reached the sender.
    expect((await replies(key))[0]!.messages).toHaveLength(1);
    // An agent can't give itself (or another agent) the permission.
    expect(
      (await agent.client.json(`/api/agents/${agent.id}/feedback`, 'PUT', { on: true })).status,
    ).toBe(403);

    // The admin sends the draft: it's gone after.
    expect(
      (await admin.json(`/api/feedback/admin/${id}/reply`, 'POST', { text: 'Thanks!' })).status,
    ).toBe(204);
    const after = (await (
      await admin.request(`/api/feedback/admin/${id}`)
    ).json()) as FeedbackAdminThread;
    expect(after.draft).toBeNull();
    expect(after.status).toBe('replied');

    // Turned off again, or its owner no longer an admin: no feedback.
    await sql`update users set role = 'user' where id = ${admin.id}`;
    expect((await agent.client.request('/api/feedback/admin')).status).toBe(403);
  });

  it('an API key never reads feedback, even an admin’s; nor do people who aren’t admins', async () => {
    const admin = await person(true);
    const key = await keyOf(admin);
    expect((await key.request('/api/feedback/admin')).status).toBe(403);
    expect(((await (await key.request('/api/me')).json()) as Me).feedback).toBeUndefined();
    const { id } = await send();
    expect((await key.request(`/api/feedback/admin/${id}`)).status).toBe(403);
    expect((await key.json(`/api/feedback/admin/${id}/reply`, 'POST', { text: 'x' })).status).toBe(
      403,
    );

    const sam = await person();
    expect((await sam.request('/api/feedback/admin')).status).toBe(403);
    expect(((await (await sam.request('/api/me')).json()) as Me).feedback).toBeUndefined();
    // A person who isn't an admin can't allow their agent.
    const agent = await agentOf(sam);
    expect((await sam.json(`/api/agents/${agent.id}/feedback`, 'PUT', { on: true })).status).toBe(
      403,
    );
    // Nor can an admin allow someone else's agent.
    expect((await admin.json(`/api/agents/${agent.id}/feedback`, 'PUT', { on: true })).status).toBe(
      404,
    );
  });

  it('the screenshot comes as a picture that can’t run as a page', async () => {
    const admin = await person(true);
    const png = randomBytes(64);
    const { id } = await send(replyKey(), {
      screenshot: { type: 'image/png', data: png.toString('base64') },
    });
    const thread = (await (
      await admin.request(`/api/feedback/admin/${id}`)
    ).json()) as FeedbackAdminThread;
    const msg = thread.messages[0]!;
    expect(msg.screenshot).toBe(true);
    const res = await admin.request(`/api/feedback/admin/${id}/screenshot/${msg.id}`);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true);
  });
});
