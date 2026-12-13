import { randomUUID } from 'node:crypto';
import { SYNC_PROTOCOL, type MembersResponse } from '@ensydo/core/protocol';
import { encodeWire, WIRE_TYPE } from '@ensydo/core/wire';
import { describe, expect, it } from 'vitest';
import { APP_ORIGIN, createApp } from '../src/app';
import { SESSION_COOKIE } from '../src/auth';
import { emailLookup, sealEmail } from '../src/data-key';
import {
  limitKey,
  MemoryCounter,
  PgCounter,
  RateLimiter,
  SharedLimiter,
  startRateLimitSweep,
  WIDE_FACTOR,
  wideKey,
} from '../src/limits';
import { LoginThrottle, Slots } from '../src/passwords';
import { TEST_APP_URL, testConfig, testDataKey } from './env';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();
const email = () => `sec-${randomUUID()}@example.test`;
// Share box v2's first byte (oy3ABmLw), then whatever: opaque to the server.
const sealed = Buffer.from([2, ...Buffer.from('a key, encrypted for the recipient')]).toString(
  'base64',
);
const fakeKey = () =>
  Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';

async function person() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string; email: string };
  await c.json('/api/identity', 'PUT', { publicKey: fakeKey() });
  return Object.assign(c, me);
}

describe('rate limits', () => {
  it('counts hits per key within the window', () => {
    const r = new RateLimiter(2, 1000);
    expect([r.take('a', 0), r.take('a', 1), r.take('a', 2)]).toEqual([true, true, false]);
    expect(r.take('b', 2)).toBe(true);
    expect(r.take('a', 2000)).toBe(true);
  });

  it("gives a refused key's Retry-After in whole seconds until its window ends", () => {
    const r = new RateLimiter(1, 60_000);
    r.take('a', 1000);
    expect(r.take('a', 1500)).toBe(false);
    expect(r.retryAfter('a', 1500)).toBe(60);
    expect(r.retryAfter('a', 60_500)).toBe(1);
    expect(r.retryAfter('unknown', 0)).toBe(1);
  });

  it("failed logins from one address don't lock the account for others", async () => {
    const mail = email();
    await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    const login = (password: string, ip: string) =>
      app.request('http://app.test/api/auth/password/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ email: mail, password }),
      });
    for (let i = 0; i < 10; i++)
      expect((await login('wrong-pass', '203.0.113.7')).status).toBe(401);
    expect((await login('hunter22', '203.0.113.7')).status).toBe(429);
    expect((await login('hunter22', '198.51.100.9')).status).toBe(200);
  });

  const signUp = async () => {
    const mail = email();
    await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    return mail;
  };
  const loginAs = (mail: string, password: string, ip: string) =>
    app.request('http://app.test/api/auth/password/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email: mail, password }),
    });

  it('counts a login attempt before checking the password, so concurrency gets no extra tries', async () => {
    const mail = await signUp();
    const res = await Promise.all(
      Array.from({ length: 15 }, () => loginAs(mail, 'wrong-pass', '203.0.113.20')),
    );
    const statuses = res.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
  });

  it("gives a successful login's attempt back", async () => {
    const mail = await signUp();
    for (let i = 0; i < 9; i++)
      expect((await loginAs(mail, 'wrong-pass', '203.0.113.21')).status).toBe(401);
    for (let i = 0; i < 3; i++)
      expect((await loginAs(mail, 'hunter22', '203.0.113.21')).status).toBe(200);
    // The pair's count starts over after a success.
    expect((await loginAs(mail, 'wrong-pass', '203.0.113.21')).status).toBe(401);
  });

  it('answers 429 busy when too many password checks are waiting for argon2', async () => {
    const res = await Promise.all(
      Array.from({ length: 40 }, (_, i) => loginAs(email(), 'wrong-pass', `198.51.100.${i + 50}`)),
    );
    const bodies = await Promise.all(res.map((r) => r.json() as Promise<{ error: string }>));
    expect(bodies.filter((b) => b.error === 'busy').length).toBeGreaterThan(0);
    expect(bodies.filter((b) => b.error === 'invalid_credentials').length).toBeGreaterThanOrEqual(
      18,
    );
  });

  it('limits IPv6 clients by their /64', async () => {
    const mail = await signUp();
    for (let i = 0; i < 10; i++)
      expect((await loginAs(mail, 'wrong-pass', `2001:db8:1:2::${i + 1}`)).status).toBe(401);
    expect((await loginAs(mail, 'hunter22', '2001:db8:1:2:ffff::9')).status).toBe(429);
    expect((await loginAs(mail, 'hunter22', '2001:db8:1:3::1')).status).toBe(200);
  });

  it('keys addresses for limits', () => {
    expect(limitKey('203.0.113.7')).toBe('203.0.113.7');
    expect(limitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(limitKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(limitKey('2001:0DB8:0001:0002::1')).toBe('2001:db8:1:2::/64');
    expect(limitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(limitKey('::1')).toBe('0:0:0:0::/64');
    expect(limitKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(limitKey('64:ff9b::203.0.113.7')).toBe('64:ff9b:0:0::/64');
    expect(limitKey('not an ip')).toBe('not an ip');
  });

  it('also counts an IPv6 client by its /48, looser than by its /64', async () => {
    expect(wideKey('2001:db8:1:2::/64')).toBe('2001:db8:1::/48');
    expect(wideKey('203.0.113.7')).toBeUndefined();
    expect(wideKey('203.0.113.7|a@example.test')).toBeUndefined();
    expect(wideKey('2001:db8:1:2::/64|a@example.test')).toBeUndefined();
    const net = (i: number) => limitKey(`2001:db8:1:${i.toString(16)}::1`);
    const shared = new SharedLimiter(new MemoryCounter(), 'w', 2, 60_000);
    const throttle = new LoginThrottle(new MemoryCounter(), 'w', 2, 60_000);
    for (const limiter of [shared, throttle]) {
      // Each /64 gets its own two, until the /48 has had WIDE_FACTOR times that.
      for (let i = 0; i < WIDE_FACTOR; i++)
        expect([await limiter.take(net(i)), await limiter.take(net(i))]).toEqual([true, true]);
      expect(await limiter.take(net(WIDE_FACTOR))).toBe(false);
      expect(await limiter.take(net(0xffff))).toBe(false);
      // Another /48 and IPv4 aren't affected.
      expect(await limiter.take(limitKey('2001:db8:2:1::1'))).toBe(true);
      expect(await limiter.take('203.0.113.7')).toBe(true);
    }
    expect(await throttle.blocked(net(WIDE_FACTOR))).toBe(true);
    // A refused take isn't counted, a refund gives the /48's back too.
    await throttle.refund(net(0));
    expect(await throttle.blocked(net(WIDE_FACTOR))).toBe(false);
    expect(await throttle.take(net(WIDE_FACTOR))).toBe(true);
    // One success starts the /64's count over, not the /48's.
    await throttle.succeed(net(0));
    expect(await throttle.take(net(0))).toBe(false);
  });

  it('throttles: take counts before the check, refund gives it back', async () => {
    let now = 0;
    const t = new LoginThrottle(new MemoryCounter(() => now), 't', 2, 1000);
    expect([await t.take('a'), await t.take('a'), await t.take('a')]).toEqual([true, true, false]);
    await t.refund('a');
    expect(await t.take('a')).toBe(true);
    now = 2000;
    expect(await t.take('a')).toBe(true);
  });

  it('shares counts between instances through Postgres', async () => {
    const name = `shared-${randomUUID()}`;
    const a = new SharedLimiter(new PgCounter(sql), name, 2, 60_000);
    const b = new SharedLimiter(new PgCounter(sql), name, 2, 60_000);
    expect([await a.take('k'), await b.take('k'), await a.take('k')]).toEqual([true, true, false]);
    expect(await b.take('other')).toBe(true);
    const t = new LoginThrottle(new PgCounter(sql), name, 1, 60_000);
    expect([await t.take('x'), await t.take('x')]).toEqual([true, false]);
    await t.succeed('x');
    expect(await t.blocked('x')).toBe(false);
    // An ended window starts again.
    const short = new SharedLimiter(new PgCounter(sql), `${name}-short`, 1, 50);
    expect([await short.take('k'), await short.take('k')]).toEqual([true, false]);
    await new Promise((r) => setTimeout(r, 100));
    expect(await short.take('k')).toBe(true);
  });

  it('sweeps the rows past the longest window (a day) and keeps the rest', async () => {
    const counter = new PgCounter(sql);
    const name = `sweep-${randomUUID()}`;
    const limiter = new SharedLimiter(counter, name, 5, 60_000);
    await limiter.take('old');
    await limiter.take('new');
    const hash = (key: string) => testDataKey.lookup('limit', `${name}:${key}`);
    await sql`update rate_limits set since = now() - interval '25 hours' where key = ${hash('old')}`;
    expect(await counter.sweep()).toBeGreaterThanOrEqual(1);
    const left = await sql<{ key: Buffer }[]>`
      select key from rate_limits where key = any(${[hash('old'), hash('new')]}::bytea[])`;
    expect(left.map((r) => r.key)).toEqual([hash('new')]);
    // The server sweeps at start, then every hour.
    let swept = 0;
    const stop = startRateLimitSweep({ sweep: async () => ++swept } as unknown as PgCounter);
    stop();
    expect(swept).toBe(1);
  });

  it('runs at most a few argon2 jobs at once and refuses beyond the line', async () => {
    const slots = new Slots(2, 1);
    let running = 0;
    let most = 0;
    const job = async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return 'done';
    };
    const results = await Promise.all([1, 2, 3, 4].map(() => slots.run(job)));
    expect(results).toEqual(['done', 'done', 'done', undefined]);
    expect(most).toBe(2);
    expect(await slots.run(job)).toBe('done');
  });

  it('rate-limits passkey sign-in challenges per address', async () => {
    const options = (ip: string) =>
      app.request('http://app.test/api/auth/passkey/options', {
        method: 'POST',
        headers: { 'x-forwarded-for': ip },
      });
    for (let i = 0; i < 30; i++) expect((await options('2001:db8:9:9::1')).status).toBe(200);
    expect((await options('2001:db8:9:9::2')).status).toBe(429);
    expect((await options('2001:db8:9:a::1')).status).toBe(200);
  });
});

describe('verified emails', () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const withMail = createApp({
    config: testConfig,
    sql,
    mail: async (to, subject, text) => {
      sent.push({ to, subject, text });
    },
  });

  /**
   * A password account from before sign-up codes (nLGOWYoo): unconfirmed. Made without email,
   * where sign-up needs no code; signed in where the server has email.
   */
  async function beforeCodes(mail: string) {
    await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    await sql`update users set email_verified = false where email_hmac = ${emailLookup(mail)}`;
    const c = new Client(withMail);
    await c.json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' });
    return c;
  }
  /** Asks for a confirmation code (QTz8rUC7) and returns the one mailed to `to`. */
  async function confirmCode(c: Client, to: string) {
    expect((await c.json('/api/auth/email/code', 'POST', { purpose: 'confirm' })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 10)); // sending isn't awaited
    const mailed = sent.findLast((m) => m.to === to)!;
    // Nothing to click: only the code, which only the account that asked can use.
    expect(mailed.text).not.toMatch(/https?:\/\/\S+#|verify-email/);
    return /^(\d{6}) /.exec(mailed.subject)![1]!;
  }
  const confirm = (c: Client, code: string) => c.json('/api/auth/email/confirm', 'POST', { code });
  const verified = async (where: { id: string } | { email: string }) =>
    (
      await sql<{ v: boolean }[]>`
        select email_verified as v from users
        where ${'id' in where ? sql`id = ${where.id}` : sql`email_hmac = ${emailLookup(where.email)}`}`
    )[0]!.v;

  it('finds a password account for sharing only after its email is confirmed', async () => {
    const ann = await person();
    const mail = email();
    const bob = await beforeCodes(mail);
    await bob.json('/api/identity', 'PUT', { publicKey: fakeKey() });
    const lookup = () => ann.request(`/api/users?email=${encodeURIComponent(mail)}`);
    expect((await lookup()).status).toBe(404);

    const code = await confirmCode(bob, mail);
    expect((await confirm(bob, code)).status).toBe(204);
    expect((await lookup()).status).toBe(200);
    // Used up; and there's nothing left to ask for.
    expect((await confirm(bob, code)).status).toBe(400);
    const again = await bob.json('/api/auth/email/code', 'POST', { purpose: 'confirm' });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'already_verified' });
  });

  it('confirms only the account that asked for the code', async () => {
    // Mallory signs up with Bob's address and asks for a code, which reaches Bob: typed into his
    // own (unconfirmed) account, it confirms nothing.
    const mail = email();
    const mallory = await beforeCodes(mail);
    const bob = await beforeCodes(email());
    const bobId = ((await (await bob.request('/api/me')).json()) as { id: string }).id;
    const code = await confirmCode(mallory, mail);

    const signedOut = await withMail.request('http://app.test/api/auth/email/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
      headers: { 'content-type': 'application/json', origin: 'http://app.test' },
    });
    expect(signedOut.status).toBe(401);
    expect((await confirm(bob, code)).status).toBe(400);
    expect(await verified({ id: bobId })).toBe(false);
    expect(await verified({ email: mail })).toBe(false);

    // Bob's try didn't use Mallory's code up: only she can confirm her account with it.
    expect((await confirm(mallory, code)).status).toBe(204);
    expect(await verified({ id: bobId })).toBe(false);
  });

  it("can't use up the sign-up codes of the address's owner", async () => {
    // An unconfirmed account with someone else's address: its codes go to the owner, a few an
    // hour, and the owner can still ask for sign-up codes.
    const victim = email();
    const squatter = await beforeCodes(victim);
    const ask = () => squatter.json('/api/auth/email/code', 'POST', { purpose: 'confirm' });
    for (let i = 0; i < 3; i++) expect((await ask()).status).toBe(204);
    expect((await ask()).status).toBe(429);
    const owner = new Client(withMail);
    for (let i = 0; i < 5; i++)
      expect((await owner.json('/api/auth/signup/code', 'POST', { email: victim })).status).toBe(
        204,
      );
  });

  it('takes a few wrong codes, then asks for a new one', async () => {
    const mail = email();
    const ann = await beforeCodes(mail);
    const code = await confirmCode(ann, mail);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++)
      expect(await (await confirm(ann, wrong)).json()).toEqual({ error: 'wrong_code' });
    expect(await (await confirm(ann, wrong)).json()).toEqual({ error: 'wrong_code' });
    expect(await (await confirm(ann, code)).json()).toEqual({ error: 'expired_code' });
    expect(await verified({ email: mail })).toBe(false);
  });

  it("doesn't let a code confirm an address it wasn't sent to", async () => {
    // A code asked for the old address must not confirm the address the account has since (it
    // came from single sign-on then; any change of the address now).
    const [mine, theirs] = [email(), email()];
    const c = await beforeCodes(mine);
    const id = ((await (await c.request('/api/me')).json()) as { id: string }).id;
    const code = await confirmCode(c, mine);
    await sql`update users set email_enc = ${sealEmail(theirs)}, email_hmac = ${emailLookup(theirs)}
      where id = ${id}`;
    expect((await confirm(c, code)).status).toBe(400);
    expect(await verified({ id })).toBe(false);

    // A code sent to the address the account has now works.
    expect((await confirm(c, await confirmCode(c, theirs))).status).toBe(204);
    expect(await verified({ id })).toBe(true);
  });
});

describe('profile spaces', () => {
  it('show their viewers only the owner and themselves', async () => {
    const [ann, bob, cy] = [await person(), await person(), await person()];
    const profile = (
      (await (await ann.json('/api/profile/space', 'POST', {})).json()) as { id: string }
    ).id;
    // People Ann shares a list with (a profile goes only to them).
    const list = randomUUID();
    await sql`insert into spaces (id, kind) values (${list}, 'list')`;
    await sql`insert into space_members (space_id, user_id, role) values
      (${list}, ${ann.id}, 'owner'), (${list}, ${bob.id}, 'editor'), (${list}, ${cy.id}, 'editor')`;
    for (const to of [bob, cy]) {
      await ann.json(`/api/spaces/${profile}/shares`, 'POST', {
        to: to.id,
        kind: 'profile',
        sealed,
      });
      const { shares } = (await (await to.request('/api/shares')).json()) as {
        shares: { id: string }[];
      };
      for (const s of shares) await to.request(`/api/shares/${s.id}/accept`, { method: 'POST' });
    }
    const members = async (c: Client) =>
      (await (await c.request(`/api/spaces/${profile}/members`)).json()) as MembersResponse;
    expect((await members(ann)).members.map((m) => m.id).sort()).toEqual(
      [ann.id, bob.id, cy.id].sort(),
    );
    const seen = await members(bob);
    expect(seen.members.map((m) => m.id).sort()).toEqual([ann.id, bob.id].sort());
    expect(seen.invited).toEqual([]);
  });
});

// A page on another subdomain (a preview, another app of the same site) is same-site, so the Lax session
// cookie goes along with its requests.
describe('writes with the session cookie from other pages', () => {
  const pull = encodeWire({ protocol: SYNC_PROTOCOL, cursors: {} });
  const send = (c: Client, path: string, headers: Record<string, string>) =>
    c.request(path, {
      method: 'POST',
      headers: { 'content-type': WIRE_TYPE, ...headers },
      body: pull,
    });

  it("refuses a sync body that isn't sent as MessagePack (no-cors fetch, form)", async () => {
    const c = await person();
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'])
      for (const path of ['/api/sync/push', '/api/sync/pull'])
        expect((await send(c, path, { 'content-type': type })).status).toBe(415);
    expect((await send(c, '/api/sync/pull', {})).status).toBe(200);
  });

  it('refuses another origin or a same-site request, even with the right type', async () => {
    const c = await person();
    const lab = 'https://x.lab.example.com';
    for (const headers of <Record<string, string>[]>[
      { origin: lab },
      { 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-site': 'cross-site', origin: lab },
      { origin: 'null' },
    ]) {
      for (const path of ['/api/sync/push', '/api/sync/pull'])
        expect((await send(c, path, headers)).status).toBe(403);
      const json = { 'content-type': 'application/json', ...headers };
      expect(
        (await c.request('/api/shares/x/accept', { method: 'POST', headers: json })).status,
      ).toBe(403);
    }
  });

  it("lets the app's own pages and the Bearer clients through", async () => {
    const c = await person();
    for (const headers of <Record<string, string>[]>[
      { origin: TEST_APP_URL, 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-site': 'none' },
      { origin: APP_ORIGIN },
      {},
    ])
      expect((await send(c, '/api/sync/pull', headers)).status).toBe(200);
    // A token in the header is no ambient credential: the extension sends one from its origin.
    const token = c.jar.get(SESSION_COOKIE)!;
    const bearer = new Client(app);
    const res = await send(bearer, '/api/sync/pull', {
      authorization: `Bearer ${token}`,
      origin: 'chrome-extension://abc',
      'sec-fetch-site': 'none',
    });
    expect(res.status).toBe(200);
    // Logging in has no cookie yet (the extension logs in from its own origin).
    const signup = await new Client(app).request('/api/auth/password/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'chrome-extension://abc' },
      body: JSON.stringify({ email: email(), password: 'hunter22' }),
    });
    expect(signup.status).toBe(200);
    // Trading a login code never reads the cookie: an extension in a browser that's logged in on
    // the web gets past the origin check (and is refused only for the made-up code).
    const trade = await c.request('/api/auth/app-token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'chrome-extension://abc' },
      body: JSON.stringify({ code: 'x'.repeat(43), verifier: 'y'.repeat(43) }),
    });
    expect(await trade.json()).not.toEqual({ error: 'cross_origin' });
  });

  it('takes client errors as JSON only', async () => {
    const res = await app.request('http://app.test/api/client-errors', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ errors: [{ at: 1, where: 'x', message: 'injected' }] }),
    });
    expect(res.status).toBe(415);
    const c = await person();
    const cross = await c.request('/api/client-errors', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://x.lab.example.com' },
      body: JSON.stringify({ errors: [] }),
    });
    expect(cross.status).toBe(403);
  });
});

describe('login device tokens', () => {
  const counter = new MemoryCounter();
  const withCounter = createApp({ config: testConfig, sql, counter });
  const login = (mail: string, password: string, ip: string, device?: string) =>
    withCounter.request('http://app.test/api/auth/password/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email: mail, password, ...(device ? { device } : {}) }),
    });
  /** Failed logins spread over many addresses have used up the address's limit. */
  const lockedOut = (mail: string) => counter.add(`login-email:${mail}`, 60 * 60_000, 100);

  it('let a device that signed in before past the per-address limit on failed logins', async () => {
    const mail = email();
    const up = await new Client(withCounter).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    const { device } = (await up.json()) as { device: string };
    expect(device).toEqual(expect.any(String));
    await lockedOut(mail);
    expect((await login(mail, 'hunter22', '203.0.113.30')).status).toBe(429);
    const ok = await login(mail, 'hunter22', '203.0.113.31', device);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ device });
    // Not a made-up token, nor another address's.
    const other = email();
    await new Client(withCounter).json('/api/auth/password/signup', 'POST', {
      email: other,
      password: 'hunter22',
    });
    await lockedOut(other);
    for (const token of [device, `${device.split('.')[0]}.x`, 'x'])
      expect((await login(other, 'hunter22', '203.0.113.32', token)).status).toBe(429);
  });

  it('gives a device its token at login, and still counts its failures per address and IP', async () => {
    const mail = email();
    await new Client(withCounter).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    const { device } = (await (await login(mail, 'hunter22', '203.0.113.33')).json()) as {
      device: string;
    };
    for (let i = 0; i < 10; i++)
      expect((await login(mail, 'wrong-pass', '203.0.113.34', device)).status).toBe(401);
    expect((await login(mail, 'hunter22', '203.0.113.34', device)).status).toBe(429);
    await lockedOut(mail);
    expect((await login(mail, 'hunter22', '203.0.113.35', device)).status).toBe(200);
  });

  it("counts a device's failed logins per token, from anywhere", async () => {
    const mail = email();
    const up = await new Client(withCounter).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    const { device } = (await up.json()) as { device: string };
    await lockedOut(mail);
    for (let i = 0; i < 20; i++)
      expect((await login(mail, 'wrong-pass', `198.51.100.${i + 100}`, device)).status).toBe(401);
    expect((await login(mail, 'hunter22', '198.51.100.200', device)).status).toBe(429);
  });
});
