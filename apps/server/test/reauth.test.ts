import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createPasswordReset, REAUTH_MS, SESSION_DAYS, SESSION_MAX_DAYS } from '../src/auth';
import { TestAuthenticator } from './authenticator';
import { TEST_APP_URL, testConfig } from './env';
import { Client, setupApp, noteCode, signUp } from './helpers';
import { emailLookup } from '../src/data-key';

/*
 * Re-authentication for sign-in changes (task syR96ftc): adding a passkey and replacing the key
 * blob need a sign-in (or a re-check) within REAUTH_MS. Sessions end
 * SESSION_MAX_DAYS after they were made, however often they're used.
 */

const { sql } = setupApp();
const sent: { to: string; subject: string; text: string }[] = [];
const app = createApp({
  config: testConfig,
  sql,
  mail: async (to, subject, text) => {
    noteCode(to, subject);
    sent.push({ to, subject, text });
  },
});

const slot = {
  kdf: { alg: 'argon2id13', opslimit: 3, memlimit: 67108864 },
  salt: 'c2FsdHNhbHRzYWx0c2FsdA==',
  nonce: 'bm9uY2U=',
  ciphertext: 'Y2lwaGVydGV4dA==',
};
const blob = { v: 2, passphrase: slot, recovery: { nonce: 'bm9uY2U=', ciphertext: 'cmVj' } };
const pkSlot = { nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVydGV4dA==' };

const name = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

async function signedIn(prefix: string) {
  const c = new Client(app);
  const n = name(prefix);
  await c.login(n);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  return { c, id: me.id, email: `${n}@example.test` };
}

/** The session signed in longer ago than REAUTH_MS (or, with null, before this check existed). */
const stale = (userId: string, at: string | null = `${REAUTH_MS + 60_000} milliseconds`) =>
  at === null
    ? sql`update sessions set authed_at = null where user_id = ${userId}`
    : sql`update sessions set authed_at = now() - ${at}::interval where user_id = ${userId}`;

async function addPasskey(c: Client, auth = new TestAuthenticator(TEST_APP_URL)) {
  const opts = await c.json('/api/passkeys/options', 'POST', {});
  if (opts.status !== 200) return { status: opts.status, error: await opts.json(), auth };
  const { flow, options } = (await opts.json()) as {
    flow: string;
    options: { challenge: string; user: { id: string } };
  };
  const res = await c.json('/api/passkeys', 'POST', {
    flow,
    credential: auth.register(options),
    key: pkSlot,
  });
  return { status: res.status, error: res.status === 201 ? null : await res.json(), auth };
}

async function reauthWithPasskey(c: Client, auth: TestAuthenticator) {
  const opts = await c.json('/api/session/reauth/passkey/options', 'POST', {});
  if (opts.status !== 200) return opts;
  const { flow, options } = (await opts.json()) as { flow: string; options: { challenge: string } };
  return c.json('/api/session/reauth/passkey', 'POST', { flow, credential: auth.signIn(options) });
}

const b64 = (n = 32) => randomBytes(n).toString('base64');
const sealed = { nonce: b64(24), ciphertext: b64(48) };
const newKey = (c: Client) =>
  c.json('/api/api-keys', 'POST', {
    id: randomUUID(),
    auth: b64(),
    sealed,
    name: { nonce: b64(24), ciphertext: b64(20) },
  });
/** A Bearer request, like the CLI's. */
const bearer = (token: string, path: string, init: RequestInit = {}) =>
  app.request(new URL(path, TEST_APP_URL).href, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  });
const keyLogin = (auth: string) =>
  bearer('', '/api/auth/key', { method: 'POST', body: JSON.stringify({ auth }) });
const agentLogin = (auth: string) =>
  bearer('', '/api/auth/agent', { method: 'POST', body: JSON.stringify({ auth }) });

describe('re-authentication', () => {
  it('a fresh sign-in may add a passkey; a stale or pre-existing session is asked first', async () => {
    const { c, id } = await signedIn('ra-pk');
    expect((await addPasskey(c)).status).toBe(201);

    await stale(id);
    expect(await addPasskey(c)).toMatchObject({ status: 403, error: { error: 'reauth_required' } });
    // Sessions from before this check have no time: asked as well, but still signed in.
    await stale(id, null);
    expect(await addPasskey(c)).toMatchObject({ status: 403, error: { error: 'reauth_required' } });
    expect((await c.request('/api/me')).status).toBe(200);
  });

  it('refuses the registration step too when the session went stale after the options', async () => {
    const { c, id } = await signedIn('ra-pk2');
    const auth = new TestAuthenticator(TEST_APP_URL);
    const { flow, options } = (await (
      await c.json('/api/passkeys/options', 'POST', {})
    ).json()) as {
      flow: string;
      options: { challenge: string; user: { id: string } };
    };
    await stale(id);
    const res = await c.json('/api/passkeys', 'POST', {
      flow,
      credential: auth.register(options),
      key: pkSlot,
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'reauth_required' });
  });

  it('tells the client whether it must re-check first', async () => {
    const { c, id } = await signedIn('ra-recent');
    expect((await c.request('/api/session/recent')).status).toBe(204);
    await stale(id);
    const res = await c.request('/api/session/recent');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'reauth_required' });
  });

  it('replacing the key blob needs a fresh sign-in; creating it does not', async () => {
    const { c, id } = await signedIn('ra-keys');
    await stale(id, null);
    // The first blob is part of setting up.
    expect((await c.json('/api/keys', 'PUT', { blob, rev: 0 })).status).toBe(200);
    const res = await c.json('/api/keys', 'PUT', { blob, rev: 1 });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'reauth_required' });
    const [row] = await sql<{ rev: number }[]>`select rev from key_blobs where user_id = ${id}`;
    expect(row!.rev).toBe(1);
  });

  it('the password re-checks the session', async () => {
    const c = new Client(app);
    const email = `${name('ra-pw')}@example.test`;
    await signUp(c, { email, password: 'hunter22' });
    const me = (await (await c.request('/api/me')).json()) as { id: string };
    await stale(me.id);
    expect((await addPasskey(c)).status).toBe(403);

    // A wrong password doesn't count.
    expect((await c.json('/api/auth/password/verify', 'POST', { password: 'wrong' })).status).toBe(
      401,
    );
    expect((await addPasskey(c)).status).toBe(403);
    expect(
      (await c.json('/api/auth/password/verify', 'POST', { password: 'hunter22' })).status,
    ).toBe(204);
    expect((await addPasskey(c)).status).toBe(201);
  });

  it("one of the user's own passkeys re-checks the session, not someone else's", async () => {
    const { c, id } = await signedIn('ra-own');
    const { auth } = await addPasskey(c);
    const other = await signedIn('ra-other');
    const { auth: theirs } = await addPasskey(other.c);
    await stale(id);

    // Another account's passkey isn't offered and isn't taken.
    expect((await reauthWithPasskey(c, theirs)).status).toBe(401);
    expect((await addPasskey(c)).status).toBe(403);
    // Nor one that isn't registered anywhere.
    expect((await reauthWithPasskey(c, new TestAuthenticator(TEST_APP_URL))).status).toBe(401);

    expect((await reauthWithPasskey(c, auth)).status).toBe(204);
    expect((await c.json('/api/keys', 'PUT', { blob, rev: 0 })).status).toBe(200);
    expect((await c.json('/api/keys', 'PUT', { blob, rev: 1 })).status).toBe(200);
  });

  it('a challenge for one user is no use to another, and only once', async () => {
    const { c, id } = await signedIn('ra-flow');
    const { auth } = await addPasskey(c);
    const other = await signedIn('ra-flow2');
    await addPasskey(other.c);
    await stale(id);
    const { flow, options } = (await (
      await c.json('/api/session/reauth/passkey/options', 'POST', {})
    ).json()) as { flow: string; options: { challenge: string; allowCredentials: unknown[] } };
    // Only the user's own passkeys are offered.
    expect(options.allowCredentials).toHaveLength(1);
    const credential = auth.signIn(options);
    // Taken by another session: refused, and used up.
    expect(
      (await other.c.json('/api/session/reauth/passkey', 'POST', { flow, credential })).status,
    ).toBe(400);
    expect((await c.json('/api/session/reauth/passkey', 'POST', { flow, credential })).status).toBe(
      400,
    );
  });

  it('a user without passkeys gets no passkey challenge', async () => {
    const { c } = await signedIn('ra-none');
    const res = await c.json('/api/session/reauth/passkey/options', 'POST', {});
    expect(res.status).toBe(400);
  });

  it('a session handed to the app from the browser must re-check', async () => {
    const { c, id } = await signedIn('ra-handoff');
    const res = await c.json('/api/auth/app-handoff', 'POST', {
      challenge: 'a'.repeat(43),
      state: 'b'.repeat(16),
    });
    expect(res.status).toBe(200);
    const rows = await sql<{ authed_at: Date | null }[]>`
      select authed_at from sessions where user_id = ${id} order by created_at`;
    expect(rows).toHaveLength(2);
    expect(rows[0]!.authed_at).not.toBeNull();
    expect(rows[1]!.authed_at).toBeNull();
  });

  it('sessions from an API key never count as signed in', async () => {
    const { createSession } = await import('../src/auth');
    const { id } = await signedIn('ra-key');
    const [key] = await sql<{ id: string }[]>`
      insert into api_keys (id, user_id, auth_hash, sealed, name)
      values (${randomUUID()}, ${id}, ${randomUUID()}, '{}', '{}') returning id`;
    const token = await createSession(sql, id, null, false, key!.id);
    const res = await app.request('http://app.test/api/keys', {
      method: 'PUT',
      body: JSON.stringify({ blob, rev: 1 }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
    expect(res.status).toBe(403);
    const [row] = await sql<{ authed_at: Date | null }[]>`
      select authed_at from sessions where api_key_id = ${key!.id}`;
    expect(row!.authed_at).toBeNull();
  });
});

describe('API keys and agents', () => {
  it('are made only right after a sign-in, and the person hears about each', async () => {
    const { c, id, email } = await signedIn('ra-keys');
    await stale(id);
    const refused = [await newKey(c), await c.json('/api/agents', 'POST', { publicKey: b64() })];
    for (const res of refused) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'reauth_required' });
    }
    expect(await sql`select 1 from api_keys where user_id = ${id}`).toHaveLength(0);
    expect(await sql`select 1 from users where owner_id = ${id}`).toHaveLength(0);

    // Signed in again: a key, an agent, its code; a stale session can't make another code.
    await c.login(email.split('@')[0]!);
    sent.length = 0;
    expect((await newKey(c)).status).toBe(201);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ to: email });
    expect(sent[0]!.text).toContain('An API key was added to your Ensydo account');
    expect(sent[0]!.text).toContain('/settings/agents');
    const agent = await c.json('/api/agents', 'POST', { publicKey: b64() });
    expect(agent.status).toBe(201);
    const { id: agentId } = (await agent.json()) as { id: string };
    const auth = b64();
    expect((await c.json(`/api/agents/${agentId}/pairing`, 'POST', { auth, sealed })).status).toBe(
      201,
    );
    await stale(id);
    const again = await c.json(`/api/agents/${agentId}/pairing`, 'POST', { auth: b64(), sealed });
    expect(again.status).toBe(403);
    // The code made before still pairs, and that's what the email is about.
    sent.length = 0;
    expect((await agentLogin(auth)).status).toBe(200);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.text).toContain('An agent was connected to your Ensydo account');
  });

  it('a password reset revokes every key, signs out the agents and drops open codes', async () => {
    const c = new Client(app);
    const email = `${name('ra-reset')}@example.test`;
    await signUp(c, { email, password: 'hunter22' });
    const key = { id: randomUUID(), auth: b64(), sealed, name: sealed };
    expect((await c.json('/api/api-keys', 'POST', key)).status).toBe(201);
    const { id: agentId } = (await (
      await c.json('/api/agents', 'POST', { publicKey: b64() })
    ).json()) as { id: string };
    const paired = b64();
    await c.json(`/api/agents/${agentId}/pairing`, 'POST', { auth: paired, sealed });
    const { token: agentToken } = (await (await agentLogin(paired)).json()) as { token: string };
    const open = b64();
    await c.json(`/api/agents/${agentId}/pairing`, 'POST', { auth: open, sealed });

    // A password change (the person knew the old one) ends the key's sessions, not the key; the
    // agents stay signed in.
    const change = await c.json('/api/auth/password/change', 'POST', {
      current: 'hunter22',
      password: 'changed-password',
    });
    expect(change.status).toBe(204);
    const login = await keyLogin(key.auth);
    expect(login.status).toBe(200);
    const { token: keyToken } = (await login.json()) as { token: string };
    expect((await bearer(agentToken, '/api/me')).status).toBe(200);

    // A reset: none of them gets in any more, and the answer says what went.
    const reset = await new Client(app).json('/api/auth/password/reset', 'POST', {
      token: await createPasswordReset(sql, email),
      email,
      password: 'reset-password',
    });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ revoked: { apiKeys: 1, agents: 1, passkeys: 0 } });
    expect((await bearer(keyToken, '/api/me')).status).toBe(401);
    expect((await keyLogin(key.auth)).status).toBe(404);
    expect((await bearer(agentToken, '/api/me')).status).toBe(401);
    expect((await agentLogin(open)).status).toBe(404);
    // The agent itself stays: a new code pairs it again.
    expect(await sql`select 1 from users where id = ${agentId}`).toHaveLength(1);

    // Nothing to revoke: nothing said.
    const quiet = await new Client(app).json('/api/auth/password/reset', 'POST', {
      token: await createPasswordReset(sql, email),
      email,
      password: 'another-password',
    });
    expect(await quiet.json()).toEqual({});
  });
});

describe('passkeys after a password reset', () => {
  /** Signs in with a passkey, as the login page and the reset page do. */
  async function passkeySignIn(auth: TestAuthenticator) {
    const c = new Client(app);
    const opts = await c.json('/api/auth/passkey/options', 'POST', {});
    const { flow, options } = (await opts.json()) as {
      flow: string;
      options: { challenge: string };
    };
    return c.json('/api/auth/passkey', 'POST', { flow, credential: auth.signIn(options) });
  }

  /** A password account with data (a key blob) and two passkeys that unlock it. */
  async function withPasskeys() {
    const c = new Client(app);
    const email = `${name('ra-pk')}@example.test`;
    await signUp(c, { email, password: 'hunter22' });
    expect((await c.json('/api/keys', 'PUT', { blob, rev: 0 })).status).toBe(200);
    const mine = await addPasskey(c);
    const theirs = await addPasskey(c);
    expect([mine.status, theirs.status]).toEqual([201, 201]);
    const [row] = await sql<{ rev: number }[]>`
      select k.rev from key_blobs k join users u on u.id = k.user_id
      where u.email_hmac = ${emailLookup(email)}`;
    return { email, mine: mine.auth, theirs: theirs.auth, rev: row!.rev };
  }

  const reset = (email: string, rev: number, body: Record<string, unknown> = {}) =>
    createPasswordReset(sql, email).then((token) =>
      new Client(app).json('/api/auth/password/reset', 'POST', {
        token,
        email,
        password: 'reset-password',
        keys: { blob, rev },
        ...body,
      }),
    );

  it('removes every passkey but the one that opened the data on the reset page', async () => {
    const { email, mine, theirs, rev } = await withPasskeys();
    // Both sign in before (one of them someone else's, added while they had the account).
    expect((await passkeySignIn(theirs)).status).toBe(200);
    // The reset page: the owner's passkey signs in and opens the data.
    expect((await passkeySignIn(mine)).status).toBe(200);

    const res = await reset(email, rev, { passkey: mine.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: { apiKeys: 0, agents: 0, passkeys: 1 } });
    expect((await passkeySignIn(theirs)).status).toBe(401);
    expect((await passkeySignIn(mine)).status).toBe(200);
  });

  it('keeps none when the data was opened otherwise, or the named one did not sign in lately', async () => {
    // The recovery key opened the data: no passkey named, all go.
    const a = await withPasskeys();
    const opened = await reset(a.email, a.rev);
    expect(await opened.json()).toEqual({ revoked: { apiKeys: 0, agents: 0, passkeys: 2 } });
    expect((await passkeySignIn(a.mine)).status).toBe(401);

    // Named, but it never signed in (or longer ago than a reset link lasts): it goes too.
    const b = await withPasskeys();
    expect((await passkeySignIn(b.theirs)).status).toBe(200);
    await sql`update passkeys set last_used_at = now() - interval '2 hours' where id = ${b.theirs.id}`;
    const named = await reset(b.email, b.rev, { passkey: b.theirs.id });
    expect(await named.json()).toEqual({ revoked: { apiKeys: 0, agents: 0, passkeys: 2 } });
    expect((await passkeySignIn(b.theirs)).status).toBe(401);
  });
});

describe('sign-in notice', () => {
  it('emails the user when a passkey is added, with how the account signs in now', async () => {
    const { c, email } = await signedIn('ra-mail');
    sent.length = 0;
    await addPasskey(c);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ to: email });
    expect(sent[0]!.text).toContain('A passkey was added to your Ensydo account');
    expect(sent[0]!.text).toContain('Your account signs in with: your password, 1 passkey.');
  });

  it('goes only to a confirmed address', async () => {
    const c = new Client(app);
    const email = `${name('ra-unconfirmed')}@example.test`;
    await signUp(c, { email, password: 'hunter22' });
    // An account from before sign-up codes (nLGOWYoo) may be unconfirmed.
    await sql`update users set email_verified = false where email_hmac = ${emailLookup(email)}`;
    sent.length = 0;
    expect((await addPasskey(c)).status).toBe(201);
    // Only the sign-up's code went out (sent before the count was reset), nothing now.
    await new Promise((r) => setTimeout(r, 200));
    expect(sent.filter((m) => m.to === email)).toEqual([]);
  });

  it('in German for German users', async () => {
    const { c, id } = await signedIn('ra-de');
    await sql`update users set locale = 'de' where id = ${id}`;
    sent.length = 0;
    await addPasskey(c);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.subject).toBe('Eine neue Anmeldemöglichkeit für dein Ensydo-Konto');
  });
});

describe('session lifetime', () => {
  it(`slides by ${SESSION_DAYS} days, but never past ${SESSION_MAX_DAYS} days after creation`, async () => {
    const { c, id } = await signedIn('ra-cap');
    // Made 300 days ago, last seen an hour ago: the next use slides only up to the cap.
    await sql`update sessions set created_at = now() - interval '300 days',
      last_seen_at = now() - interval '1 hour' where user_id = ${id}`;
    expect((await c.request('/api/me')).status).toBe(200);
    const [row] = await sql<{ days: number }[]>`
      select extract(epoch from expires_at - now()) / 86400 as days from sessions
      where user_id = ${id}`;
    expect(Number(row!.days)).toBeGreaterThan(64.9);
    expect(Number(row!.days)).toBeLessThan(65.1);

    // Past the cap it's over, even if expires_at says otherwise (set before the cap existed).
    await sql`update sessions set created_at = now() - make_interval(days => ${SESSION_MAX_DAYS + 1}),
      expires_at = now() + interval '100 days' where user_id = ${id}`;
    expect((await c.request('/api/me')).status).toBe(401);
  });
});
