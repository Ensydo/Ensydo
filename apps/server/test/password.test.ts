import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { SESSION_COOKIE } from '../src/auth';
import { planOf, setFreePlan, syncs } from '../src/billing';
import { MemoryCounter } from '../src/limits';
import { hashPassword, LoginThrottle, verifyPassword } from '../src/passwords';
import { TEST_APP_URL, testConfig } from './env';
import { Client, noteCode, setupApp, signUp } from './helpers';
import { emailLookup } from '../src/data-key';

const { app, sql } = setupApp();

let n = 0;
const email = () => `pw${++n}-${Date.now()}@example.test`;

describe('password hashing', () => {
  it('verifies the right password only', async () => {
    const hash = await hashPassword('correct horse');
    expect(hash).toMatch(/^\$argon2id\$v=19\$/);
    expect(await verifyPassword('correct horse', hash)).toBe(true);
    expect(await verifyPassword('correct hors', hash)).toBe(false);
    expect(await verifyPassword('x', 'not a hash')).toBe(false);
  });

  it('throttles repeated failures per key until the window passes', async () => {
    let now = 0;
    const t = new LoginThrottle(new MemoryCounter(() => now), 't', 3, 1000);
    for (let i = 0; i < 3; i++) await t.fail('a');
    now = 10;
    expect(await t.blocked('a')).toBe(true);
    expect(await t.blocked('b')).toBe(false);
    now = 2000;
    expect(await t.blocked('a')).toBe(false);
  });
});

describe('password login', () => {
  it('signs up, logs in with any case of the email, and shows hasPassword', async () => {
    const mail = email();
    const a = new Client(app);
    const up = await a.json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    expect(up.status).toBe(200);
    expect(a.jar.get(SESSION_COOKIE)).toBeTruthy();
    const me = (await (await a.request('/api/me')).json()) as {
      email: string;
      hasPassword: boolean;
    };
    expect(me).toMatchObject({ email: mail, hasPassword: true });

    const b = new Client(app);
    const res = await b.json('/api/auth/password/login', 'POST', {
      email: ` ${mail.toUpperCase()} `,
      password: 'hunter22',
    });
    expect(res.status).toBe(200);
    expect((await b.request('/api/me')).status).toBe(200);
  });

  it('lists a login from the browser extension as the extension, not as the browser', async () => {
    const c = new Client(app);
    const res = await c.request('/api/auth/password/signup', {
      method: 'POST',
      body: JSON.stringify({ email: email(), password: 'hunter22', app: true }),
      headers: {
        'content-type': 'application/json',
        origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
      },
    });
    const { token } = (await res.json()) as { token: string };
    const list = (await (
      await app.request(new URL('/api/sessions', TEST_APP_URL).href, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as { userAgent: string | null }[];
    expect(list.map((s) => s.userAgent)).toEqual(['Chrome extension']);
  });

  it('gives the Android app its token instead of a cookie', async () => {
    const mail = email();
    const c = new Client(app);
    const res = await c.json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
      app: true,
    });
    const { token } = (await res.json()) as { token: string };
    expect(token).toBeTruthy();
    expect(c.jar.get(SESSION_COOKIE)).toBeUndefined();
    const me = await app.request('http://app.test/api/me', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.status).toBe(200);
  });

  it('rejects wrong passwords, unknown emails, taken emails and short passwords', async () => {
    const mail = email();
    const c = new Client(app);
    await c.json('/api/auth/password/signup', 'POST', { email: mail, password: 'hunter22' });
    const login = (e: string, p: string) =>
      new Client(app).json('/api/auth/password/login', 'POST', { email: e, password: p });
    expect((await login(mail, 'wrong')).status).toBe(401);
    expect((await login(email(), 'hunter22')).status).toBe(401);
    const again = await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'other-pass',
    });
    expect(again.status).toBe(409);
    const short = await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: email(),
      password: 'short',
    });
    expect(short.status).toBe(400);
  });

  it('blocks an email after too many wrong passwords', async () => {
    const mail = email();
    await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    const login = (p: string) =>
      new Client(app).json('/api/auth/password/login', 'POST', { email: mail, password: p });
    for (let i = 0; i < 10; i++) expect((await login('wrong')).status).toBe(401);
    expect((await login('hunter22')).status).toBe(429);
  });

  it('changes the password and ends the other sessions', async () => {
    const mail = email();
    const a = new Client(app);
    await a.json('/api/auth/password/signup', 'POST', { email: mail, password: 'hunter22' });
    const b = new Client(app);
    await b.json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' });

    const wrong = await a.json('/api/auth/password/change', 'POST', {
      current: 'nope',
      password: 'new-password',
    });
    expect(wrong.status).toBe(401);
    const ok = await a.json('/api/auth/password/change', 'POST', {
      current: 'hunter22',
      password: 'new-password',
    });
    expect(ok.status).toBe(204);
    expect((await a.request('/api/me')).status).toBe(200);
    expect((await b.request('/api/me')).status).toBe(401);

    const login = (p: string) =>
      new Client(app).json('/api/auth/password/login', 'POST', { email: mail, password: p });
    expect((await login('hunter22')).status).toBe(401);
    expect((await login('new-password')).status).toBe(200);
  });

  it('changes the key blob together with the password, or neither', async () => {
    const mail = email();
    const a = new Client(app);
    await a.json('/api/auth/password/signup', 'POST', { email: mail, password: 'hunter22' });
    const slot = (n: string) => ({
      login: true,
      nonce: Buffer.from(`nonce-${n}`).toString('base64'),
      ciphertext: Buffer.from(`wrapped-${n}`).toString('base64'),
    });
    const blob = (n: string) => ({
      v: 2,
      passphrase: slot(n),
      recovery: { nonce: 'AAAA', ciphertext: 'AAAA' },
    });
    expect((await a.json('/api/keys', 'PUT', { blob: blob('1'), rev: 0 })).status).toBe(200);

    // A stale rev: the password stays as it was.
    const stale = await a.json('/api/auth/password/change', 'POST', {
      current: 'hunter22',
      password: 'second-pw',
      keys: { blob: blob('2'), rev: 7 },
    });
    expect(stale.status).toBe(409);
    const login = (p: string) =>
      new Client(app).json('/api/auth/password/login', 'POST', { email: mail, password: p });
    expect((await login('hunter22')).status).toBe(200);

    const ok = await a.json('/api/auth/password/change', 'POST', {
      current: 'hunter22',
      password: 'second-pw',
      keys: { blob: blob('2'), rev: 1 },
    });
    expect(ok.status).toBe(204);
    const keys = (await (await a.request('/api/keys')).json()) as { blob: unknown; rev: number };
    expect(keys).toEqual({ blob: blob('2'), rev: 2 });
    expect((await login('second-pw')).status).toBe(200);

    const verify = (password: string) => a.json('/api/auth/password/verify', 'POST', { password });
    expect((await verify('hunter22')).status).toBe(401);
    expect((await verify('second-pw')).status).toBe(204);
  });

  it('follows the switches', async () => {
    const methods = async (a: ReturnType<typeof createApp>) =>
      (await a.request('http://app.test/api/auth/methods')).json();
    expect(await methods(app)).toEqual({ password: true, signup: true });

    const noSignup = createApp({ config: { ...testConfig, passwordSignup: 'invite' }, sql });
    expect(await methods(noSignup)).toEqual({ password: true, signup: false, inviteOnly: true });
    const res = await new Client(noSignup).json('/api/auth/password/signup', 'POST', {
      email: email(),
      password: 'hunter22',
    });
    expect(res.status).toBe(403);
    // Single sign-on is gone (docs/removed/oidc.md).
    expect((await new Client(app).request('/api/auth/login')).status).toBe(404);
    expect((await new Client(app).request('/api/auth/callback?code=x&state=y')).status).toBe(404);
  });
});

describe('password reset by email', () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const withMail = createApp({
    config: testConfig,
    sql,
    mail: async (to, subject, text) => {
      noteCode(to, subject);
      sent.push({ to, subject, text });
    },
  });
  const forgot = (e: string, locale?: string) =>
    new Client(withMail).json('/api/auth/password/forgot', 'POST', { email: e, locale });
  /** The token and email from the last link sent to `to`. */
  const linkTo = async (to: string) => {
    await new Promise((r) => setTimeout(r, 10)); // sending isn't awaited
    const mail = sent.findLast((m) => m.to === to)!;
    const url = new URL(/https?:\/\/\S+/.exec(mail.text)![0]);
    expect(url.pathname).toBe('/reset-password');
    const params = new URLSearchParams(url.hash.slice(1));
    return { token: params.get('token')!, email: params.get('email')!, mail };
  };

  it('is offered only with SMTP', async () => {
    const methods = async (a: ReturnType<typeof createApp>) =>
      (await a.request('http://app.test/api/auth/methods')).json();
    expect(await methods(withMail)).toMatchObject({ reset: true });
    expect(await methods(app)).not.toHaveProperty('reset');
    const res = await new Client(app).json('/api/auth/password/forgot', 'POST', { email: email() });
    expect(res.status).toBe(404);
  });

  it('emails a one-time link that sets a new password, logs in and ends other sessions', async () => {
    const mail = email();
    const a = new Client(withMail);
    await signUp(a, { email: mail, password: 'hunter22' });
    // An account from before sign-up codes (nLGOWYoo) may not be confirmed, and the reset goes
    // there all the same: otherwise someone who never confirmed the address would be
    // locked out. Reminder emails wait for a confirmed address (15a22249); a reset can't.
    await sql`update users set email_verified = false where email_hmac = ${emailLookup(mail)}`;
    const [row] = await sql<{ verified: boolean }[]>`
      select email_verified as verified from users where email_hmac = ${emailLookup(mail)}`;
    expect(row?.verified).toBe(false);

    expect((await forgot(mail.toUpperCase(), 'de')).status).toBe(204);
    const link = await linkTo(mail);
    expect(link.email).toBe(mail);
    expect(link.mail.subject).toBe('Passwort zurücksetzen');

    const reset = (body: object) =>
      new Client(withMail).json('/api/auth/password/reset', 'POST', body);
    // Another email with the same token doesn't work, and doesn't use it up.
    expect((await reset({ ...link, email: email(), password: 'new-password' })).status).toBe(400);
    expect((await reset({ ...link, password: 'short' })).status).toBe(400);

    const b = new Client(withMail);
    const ok = await b.json('/api/auth/password/reset', 'POST', {
      token: link.token,
      email: link.email,
      password: 'new-password',
    });
    expect(ok.status).toBe(200);
    expect((await b.request('/api/me')).status).toBe(200);
    expect((await a.request('/api/me')).status).toBe(401);

    // Used up.
    expect((await reset({ ...link, password: 'third-password' })).status).toBe(400);
    const login = (p: string) =>
      new Client(withMail).json('/api/auth/password/login', 'POST', { email: mail, password: p });
    expect((await login('hunter22')).status).toBe(401);
    expect((await login('new-password')).status).toBe(200);
  });

  it('waits for the same database work whether the account exists or not (yHxA385P)', async () => {
    // Every statement the request awaits, by its text: a missing account must not skip any
    // (a few ms less would tell who has an account).
    let seen: string[] = [];
    const recording = new Proxy(sql, {
      apply(target, self, args: unknown[]) {
        const [strings] = args;
        if (Array.isArray(strings) && 'raw' in strings) seen.push(strings.join('$'));
        return Reflect.apply(target, self, args) as unknown;
      },
    });
    const watched = createApp({ config: testConfig, sql: recording, mail: async () => {} });
    const statements = async (to: string) => {
      seen = [];
      const res = await new Client(watched).json('/api/auth/password/forgot', 'POST', {
        email: to,
      });
      expect(res.status).toBe(204);
      return seen;
    };
    const mail = email();
    await signUp(new Client(withMail), { email: mail, password: 'hunter22' });
    const known = await statements(mail);
    expect(known.some((q) => q.includes('password_resets'))).toBe(true);
    expect(await statements(email())).toEqual(known);
  });

  /** A password account with a key blob (its data is set up), and a fresh reset link. */
  const withData = async () => {
    const mail = email();
    const a = new Client(withMail);
    await signUp(a, { email: mail, password: 'hunter22' });
    const recovery = { nonce: 'bm9uY2U=', ciphertext: 'cmVj' };
    const old = {
      v: 2,
      passphrase: { login: true, nonce: 'bm9uY2U=', ciphertext: 'b2xk' },
      recovery,
    };
    expect((await a.json('/api/keys', 'PUT', { blob: old, rev: 0 })).status).toBe(200);
    await forgot(mail);
    return { mail, a, recovery, link: await linkTo(mail) };
  };
  const reset = (body: object, c = new Client(withMail)) =>
    c.json('/api/auth/password/reset', 'POST', body);
  const login = (mail: string, password: string) =>
    new Client(withMail).json('/api/auth/password/login', 'POST', { email: mail, password });

  it('with data, a reset needs the master key wrapped with the new password', async () => {
    const { mail, a, recovery, link } = await withData();
    const check = (body: object) =>
      new Client(withMail).json('/api/auth/password/reset/check', 'POST', body);
    expect((await check({ ...link, email: email() })).status).toBe(400);
    const checked = await check({ token: link.token, email: link.email });
    expect(checked.status).toBe(200);
    // The recovery slot to open it with, never the login slot (the old password to guess at).
    expect(await checked.json()).toEqual({
      keys: { recovery, rev: 1 },
      publicKey: null,
      passkeys: 0,
    });

    const body = { token: link.token, email: link.email, password: 'new-password' };
    expect(await (await reset(body)).json()).toEqual({ error: 'keys_required' });
    const next = {
      v: 2,
      passphrase: { login: true, nonce: 'bm9uY2U=', ciphertext: 'bmV3' },
      recovery,
    };
    expect((await reset({ ...body, keys: { blob: next, rev: 1 }, startOver: true })).status).toBe(
      400,
    );
    // None of that used the link up.
    const b = new Client(withMail);
    expect((await reset({ ...body, keys: { blob: next, rev: 1 } }, b)).status).toBe(200);
    expect(await (await b.request('/api/keys')).json()).toEqual({ blob: next, rev: 2 });
    expect((await a.request('/api/me')).status).toBe(401);
    expect((await login(mail, 'hunter22')).status).toBe(401);
    expect((await login(mail, 'new-password')).status).toBe(200);
  });

  it('a reset whose keys changed meanwhile fails', async () => {
    const { recovery, link } = await withData();
    const next = {
      v: 2,
      passphrase: { login: true, nonce: 'bm9uY2U=', ciphertext: 'bmV3' },
      recovery,
    };
    const res = await reset({ ...link, password: 'new-password', keys: { blob: next, rev: 7 } });
    expect(res.status).toBe(409);
  });

  it("a reset link alone can't replace the recovery slot (the copy the recovery key opens)", async () => {
    const { a, recovery, link } = await withData();
    const body = { ...link, password: 'new-password' };
    const blob = (r: object) => ({
      v: 2,
      passphrase: { login: true, nonce: 'bm9uY2U=', ciphertext: 'bmV3' },
      recovery: r,
    });
    for (const other of [
      { nonce: 'bm9uY2U=', ciphertext: 'ZXZpbA==' },
      { ...recovery, nonce: 'eHg=' },
      { ...recovery, labels: 2 },
    ]) {
      const res = await reset({ ...body, keys: { blob: blob(other), rev: 1 } });
      expect(await res.json()).toEqual({ error: 'invalid_request' });
      expect(res.status).toBe(400);
    }
    // Nothing changed and the link isn't used up: the honest app's reset (the slot copied
    // unchanged from /reset/check) still goes through.
    expect(((await (await a.request('/api/keys')).json()) as { rev: number }).rev).toBe(1);
    const b = new Client(withMail);
    expect((await reset({ ...body, keys: { blob: blob(recovery), rev: 1 } }, b)).status).toBe(200);
    expect(await (await b.request('/api/keys')).json()).toEqual({ blob: blob(recovery), rev: 2 });
  });

  it('starting over deletes the data and makes an empty account with the same login', async () => {
    const { mail, a, link } = await withData();
    const before = (await (await a.request('/api/me')).json()) as { id: string };
    await sql`update users set role = 'admin', locale = 'de' where id = ${before.id}`;
    const b = new Client(withMail);
    const res = await reset({ ...link, password: 'new-password', startOver: true }, b);
    expect(res.status).toBe(200);
    const after = (await (await b.request('/api/me')).json()) as { id: string; email: string };
    expect(after.id).not.toBe(before.id);
    expect(after.email).toBe(mail);
    expect((await b.request('/api/keys')).status).toBe(404);
    expect((await a.request('/api/me')).status).toBe(401);
    const [row] = await sql<{ role: string; locale: string; email_verified: boolean }[]>`
      select role, locale, email_verified from users where id = ${after.id}`;
    expect(row).toEqual({ role: 'admin', locale: 'de', email_verified: true });
    expect(await sql`select 1 from users where id = ${before.id}`).toHaveLength(0);
    expect(
      await sql`select 1 from spaces where id = ${after.id} and kind = 'personal'`,
    ).toHaveLength(1);
    expect((await login(mail, 'new-password')).status).toBe(200);
  });

  it("starting over keeps the account's plan (audit 05-03)", async () => {
    const { a, link } = await withData();
    const before = (await (await a.request('/api/me')).json()) as { id: string };
    // Given by an admin to themselves: the giver's old ID goes too.
    expect(await setFreePlan(sql, before.id, before.id, null)).toBe(true);
    const b = new Client(withMail);
    const res = await reset({ ...link, password: 'new-password', startOver: true }, b);
    expect(res.status).toBe(200);
    const after = (await (await b.request('/api/me')).json()) as { id: string };
    expect(after.id).not.toBe(before.id);
    const plan = await planOf(sql, after.id);
    expect(plan.grants).toEqual([{ kind: 'free', until: null, given_by: after.id }]);
    expect(syncs(plan)).toBe(true);
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    const before = sent.length;
    expect((await forgot(email())).status).toBe(204);
    await new Promise((r) => setTimeout(r, 10));
    expect(sent.length).toBe(before);
  });

  it('expires links, and a password change ends them', async () => {
    const mail = email();
    const a = new Client(withMail);
    await signUp(a, { email: mail, password: 'hunter22' });
    await forgot(mail);
    const old = await linkTo(mail);
    await sql`update password_resets set expires_at = now() - interval '1 second'`;
    const reset = (token: string) =>
      new Client(withMail).json('/api/auth/password/reset', 'POST', {
        token,
        email: mail,
        password: 'new-password',
      });
    expect((await reset(old.token)).status).toBe(400);

    await forgot(mail);
    const fresh = await linkTo(mail);
    await a.json('/api/auth/password/change', 'POST', {
      current: 'hunter22',
      password: 'second-pw',
    });
    expect((await reset(fresh.token)).status).toBe(400);
  });

  it('sends only a few emails per address', async () => {
    const mail = email();
    await signUp(new Client(withMail), {
      email: mail,
      password: 'hunter22',
    });
    for (let i = 0; i < 3; i++) expect((await forgot(mail)).status).toBe(204);
    expect((await forgot(mail)).status).toBe(429);
  });
});
