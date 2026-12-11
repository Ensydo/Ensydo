import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APP_CALLBACK,
  APP_DONE,
  APP_LINK_CALLBACK,
  APP_ORIGIN,
  createApp,
  desktopCallback,
  DESKTOP_ORIGIN,
} from '../src/app';
import { hashToken, SESSION_COOKIE } from '../src/auth';
import { testConfig } from './env';
import { Client, setupApp, type TestApp } from './helpers';

const { app, sql } = setupApp();

describe('auth', () => {
  it('rejects requests without a session', async () => {
    const res = await new Client(app).request('/api/me');
    expect(res.status).toBe(401);
  });

  it('logs in, keeps a session and logs out', async () => {
    const client = new Client(app);
    await client.login('alice');
    const token = client.jar.get(SESSION_COOKIE);
    expect(token).toBeTruthy();

    const me = await client.request('/api/me');
    expect(me.status).toBe(200);
    const body = (await me.json()) as { id: string; email: string };
    expect(body).toMatchObject({ email: 'alice@example.test' });

    // The token is stored hashed, never in plain text.
    const rows = await sql`select token_hash from sessions where user_id = ${body.id}`;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => Buffer.from(r.token_hash).toString() === token)).toBe(false);

    const out = await client.request('/api/auth/logout', { method: 'POST' });
    expect(out.status).toBe(204);
    expect(client.jar.get(SESSION_COOKIE)).toBeUndefined();

    // The old token is dead even if replayed.
    const replay = await app.request('http://app.test/api/me', {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    });
    expect(replay.status).toBe(401);
  });

  it('a session in use lasts 180 days from its last use', async () => {
    const client = new Client(app);
    await client.login('sliding');
    const me = (await (await client.request('/api/me')).json()) as { id: string };
    // Logged in long ago: a day left, not seen for a while.
    await sql`update sessions set expires_at = now() + interval '1 day',
      last_seen_at = now() - interval '1 hour' where user_id = ${me.id}`;
    expect((await client.request('/api/me')).status).toBe(200);
    const [row] = await sql<{ days: number }[]>`
      select extract(epoch from expires_at - now()) / 86400 as days
      from sessions where user_id = ${me.id}`;
    expect(Number(row!.days)).toBeGreaterThan(179);
    // Gone once it has run out.
    await sql`update sessions set expires_at = now() - interval '1 second' where user_id = ${me.id}`;
    expect((await client.request('/api/me')).status).toBe(401);
  });

  it('a session seen recently is read, not written', async () => {
    const client = new Client(app);
    await client.login('quiet');
    const me = (await (await client.request('/api/me')).json()) as { id: string };
    const version = async () =>
      (await sql<{ xmin: string }[]>`select xmin from sessions where user_id = ${me.id}`)[0]!.xmin;
    const before = await version();
    expect((await client.request('/api/me')).status).toBe(200);
    expect(await version()).toBe(before);
  });

  it('logging in twice maps to the same user', async () => {
    const a = new Client(app);
    const b = new Client(app);
    await a.login('bob');
    await b.login('bob');
    const ida = ((await (await a.request('/api/me')).json()) as { id: string }).id;
    const idb = ((await (await b.request('/api/me')).json()) as { id: string }).id;
    expect(ida).toBe(idb);
  });
});

describe('Android app login', () => {
  const secret = () => randomBytes(32).toString('base64url');
  const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

  const newState = () => randomBytes(16).toString('base64url');

  /**
   * The app's sign-in through a signed-in browser (POST /api/auth/app-handoff): where the browser
   * goes next, with the code. `on` is the server (`app` by default).
   */
  async function handoff(
    verifier: string,
    extra: { state?: string; to?: string; port?: number } = {},
    on: TestApp = app,
  ) {
    const browser = new Client(on);
    await browser.login('carol');
    const res = await browser.json('/api/auth/app-handoff', 'POST', {
      challenge: challenge(verifier),
      state: extra.state ?? newState(),
      ...extra,
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { redirect: string }).redirect;
  }

  async function appLogin(verifier: string) {
    const done = await handoff(verifier);
    expect(done.startsWith(`${APP_CALLBACK}?code=`)).toBe(true);
    return new URL(done).searchParams.get('code')!;
  }

  const exchange = (code: string, verifier: string) =>
    app.request('http://app.test/api/auth/app-token', {
      method: 'POST',
      body: JSON.stringify({ code, verifier }),
      headers: { 'content-type': 'application/json' },
    });

  it('hands the app a token for its code and secret, once', async () => {
    const verifier = secret();
    const code = await appLogin(verifier);
    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };

    const me = await app.request('http://app.test/api/me', {
      headers: { authorization: `Bearer ${token}`, origin: APP_ORIGIN },
    });
    expect(me.status).toBe(200);
    expect(me.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);

    expect((await exchange(code, verifier)).status).toBe(400);

    const out = await app.request('http://app.test/api/auth/logout', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(out.status).toBe(204);
    const after = await app.request('http://app.test/api/me', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(after.status).toBe(401);
  });

  it("signs the app in with the browser's session, with a device link for the key", async () => {
    const verifier = secret();
    const state = randomBytes(16).toString('base64url');
    const handoff = { challenge: challenge(verifier), state };
    // Only for a signed-in browser.
    expect((await new Client(app).json('/api/auth/app-handoff', 'POST', handoff)).status).toBe(401);
    const browser = new Client(app);
    await browser.login('handoff');
    const res = await browser.json('/api/auth/app-handoff', 'POST', handoff);
    expect(res.status).toBe(200);
    const { link, redirect } = (await res.json()) as { link: string; redirect: string };
    const back = new URL(redirect);
    expect(redirect.startsWith(`${APP_CALLBACK}?code=`)).toBe(true);
    expect(back.searchParams.get('link')).toBe(link);
    expect(back.searchParams.get('state')).toBe(state);

    // The browser hands over the sealed key; the app trades the code and fetches it once.
    const sealed = randomBytes(80).toString('base64');
    expect((await browser.json(`/api/links/${link}`, 'PUT', { sealed })).status).toBe(204);
    const traded = await exchange(back.searchParams.get('code')!, verifier);
    expect(traded.status).toBe(200);
    const { token } = (await traded.json()) as { token: string };
    const auth = { headers: { authorization: `Bearer ${token}` } };
    const me = (await (await app.request('http://app.test/api/me', auth)).json()) as {
      email: string;
    };
    expect(me.email).toBe('handoff@example.test');
    const got = await app.request(`http://app.test/api/links/${link}`, auth);
    expect(((await got.json()) as { sealed: string }).sealed).toBe(sealed);
    // A session of its own: the browser's stays.
    expect((await browser.request('/api/me')).status).toBe(200);
    expect(token).not.toBe(browser.jar.get(SESSION_COOKIE));
  });

  it('trades the code on another server instance, not after it expired', async () => {
    const other = createApp({ config: testConfig, sql });
    const verifier = secret();
    const code = await appLogin(verifier);
    const res = await other.request('http://app.test/api/auth/app-token', {
      method: 'POST',
      body: JSON.stringify({ code, verifier }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    // The database holds neither the code nor the token in the clear.
    const late = await appLogin(verifier);
    const [row] = await sql<{ code_hash: Buffer; token_sealed: Buffer }[]>`
      select code_hash, token_sealed from app_codes`;
    expect(row!.code_hash.toString('base64url')).not.toBe(late);
    await sql`update app_codes set expires_at = now() - interval '1 second'`;
    expect((await exchange(late, verifier)).status).toBe(400);
  });

  it('sends the desktop app its code on its loopback port, even where Android uses App Links', async () => {
    const linked = createApp({ config: { ...testConfig, appLinkLogin: true }, sql });
    const verifier = secret();
    const state = newState();
    const done = await handoff(verifier, { state, to: 'desktop', port: 51234 }, linked);
    expect(done.startsWith('http://127.0.0.1:51234/auth?code=')).toBe(true);
    expect(desktopCallback(51234)).toBe('http://127.0.0.1:51234/auth');
    const params = new URL(done).searchParams;
    expect(params.get('state')).toBe(state);
    const res = await exchange(params.get('code')!, verifier);
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    // Its window (app://local) may call the API with the token.
    const me = await linked.request('http://app.test/api/me', {
      headers: { authorization: `Bearer ${token}`, origin: DESKTOP_ORIGIN },
    });
    expect(me.status).toBe(200);
    expect(me.headers.get('access-control-allow-origin')).toBe(DESKTOP_ORIGIN);
    // Another origin isn't let in.
    const other = await linked.request('http://app.test/api/me', {
      headers: { authorization: `Bearer ${token}`, origin: 'app://evil' },
    });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it("signs the desktop app in with the browser's session on its loopback port", async () => {
    const verifier = secret();
    const state = randomBytes(16).toString('base64url');
    const browser = new Client(app);
    await browser.login('handoff-desktop');
    const handoff = { challenge: challenge(verifier), state, to: 'desktop', port: 40000 };
    const res = await browser.json('/api/auth/app-handoff', 'POST', handoff);
    expect(res.status).toBe(200);
    const { redirect } = (await res.json()) as { redirect: string };
    expect(redirect.startsWith('http://127.0.0.1:40000/auth?code=')).toBe(true);
    expect(new URL(redirect).searchParams.get('state')).toBe(state);
    for (const bad of [
      { ...handoff, to: 'evil' },
      { ...handoff, port: 80 },
      { ...handoff, port: 'ensydo://auth' },
    ])
      expect((await browser.json('/api/auth/app-handoff', 'POST', bad)).status).toBe(400);
  });

  it("signs the browser extension in with the browser's session, on its page with the code", async () => {
    const verifier = secret();
    const state = randomBytes(16).toString('base64url');
    const browser = new Client(app);
    await browser.login('handoff-extension');
    const handoff = { challenge: challenge(verifier), state, to: 'extension' };
    const res = await browser.json('/api/auth/app-handoff', 'POST', handoff);
    expect(res.status).toBe(200);
    const { link, redirect } = (await res.json()) as { link: string; redirect: string };
    // The server's own page (the extension watches its URL), not the Android app's callback.
    expect(redirect.startsWith(`${APP_DONE}?code=`)).toBe(true);
    const back = new URL(redirect, 'http://app.test');
    expect(back.searchParams.get('state')).toBe(state);
    expect(back.searchParams.get('link')).toBe(link);
    expect(await (await browser.request(redirect)).text()).toContain('Logged in');
    // Only the extension's secret trades the code: a session of its own.
    expect((await exchange(back.searchParams.get('code')!, secret())).status).toBe(400);
    const again = (await (
      await browser.request('/api/auth/app-handoff', {
        method: 'POST',
        body: JSON.stringify(handoff),
        headers: {
          'content-type': 'application/json',
          'user-agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36',
        },
      })
    ).json()) as { redirect: string };
    const code = new URL(again.redirect, 'http://app.test').searchParams.get('code')!;
    const traded = await exchange(code, verifier);
    expect(traded.status).toBe(200);
    const { token } = (await traded.json()) as { token: string };
    expect(token).not.toBe(browser.jar.get(SESSION_COOKIE));
    // Listed as the extension among the devices, not as the browser.
    const [row] = await sql<{ user_agent: string }[]>`
      select user_agent from sessions where token_hash = ${hashToken(token)}`;
    expect(row!.user_agent).toMatch(/extension/);
  });

  it('never sends a desktop sign-in to a scheme any app can claim, nor from a phone (01#1)', async () => {
    const PHONE =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36';
    const browser = new Client(app);
    await browser.login('handoff-phone');
    const ask = (headers: Record<string, string>, port: unknown = 51234) =>
      browser.request('/api/auth/app-handoff', {
        method: 'POST',
        body: JSON.stringify({
          challenge: challenge(secret()),
          state: newState(),
          to: 'desktop',
          ...(port === null ? {} : { port }),
        }),
        headers: { 'content-type': 'application/json', ...headers },
      });
    // Without a loopback port there's nowhere to go: no ensydo:// any more.
    for (const port of [null, 'x', 99999]) expect((await ask({}, port)).status).toBe(400);
    // A phone's browser didn't come from the desktop app: an app on the phone asked, which may
    // listen on 127.0.0.1 itself.
    expect((await ask({ 'user-agent': PHONE })).status).toBe(400);
    const desktop = await ask({
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/144.0',
    });
    expect(desktop.status).toBe(200);
    const { redirect } = (await desktop.json()) as { redirect: string };
    expect(redirect).not.toContain('ensydo://');
  });

  it('comes back through the App Link where the app verifies the host, with a page for browsers', async () => {
    const linked = createApp({ config: { ...testConfig, appLinkLogin: true }, sql });
    const verifier = secret();
    const state = newState();
    const url = new URL(await handoff(verifier, { state }, linked));
    expect(`${url.origin}${url.pathname}`).toBe(new URL(APP_LINK_CALLBACK, testConfig.appUrl).href);
    expect(url.searchParams.get('state')).toBe(state);
    // A browser that didn't hand it to the app: a button that does, by the app's package name.
    const page = await (await linked.request(`${url.pathname}${url.search}&x="><b>`)).text();
    expect(page).toContain(
      `href="intent://${testConfig.appUrl.host}${APP_LINK_CALLBACK}?code=${url.searchParams.get('code')}&amp;state=${state}#Intent;scheme=https;package=com.ensydo.app;end"`,
    );
    expect(page).not.toContain('<b>');
    expect((await exchange(url.searchParams.get('code')!, verifier)).status).toBe(200);
  });

  it('rejects a malformed state or challenge', async () => {
    const browser = new Client(app);
    await browser.login('carol');
    const ask = (body: object) =>
      browser.json('/api/auth/app-handoff', 'POST', {
        challenge: challenge(secret()),
        state: newState(),
        ...body,
      });
    expect((await ask({ state: 'a&b' })).status).toBe(400);
    expect((await ask({ challenge: 'short' })).status).toBe(400);
  });

  it('refuses a code without the right secret', async () => {
    const code = await appLogin(secret());
    expect((await exchange(code, secret())).status).toBe(400);
  });

  it('allows no other origin', async () => {
    const res = await app.request('http://app.test/api/me', {
      headers: { origin: 'https://evil.test' },
    });
    expect(res.headers.get('access-control-allow-origin')).not.toBe('https://evil.test');
  });
});

describe('session and user housekeeping', () => {
  it('drops expired sessions when someone logs in', async () => {
    const c = new Client(app);
    await c.login(`expiry-${Date.now()}`);
    const { id } = (await (await c.request('/api/me')).json()) as { id: string };
    await sql`
      insert into sessions (token_hash, user_id, expires_at)
      values (${Buffer.from('expired-token')}, ${id}, now() - interval '1 day')`;
    await new Client(app).login(`other-${Date.now()}`);
    const rows =
      await sql`select 1 from sessions where token_hash = ${Buffer.from('expired-token')}`;
    expect(rows).toHaveLength(0);
  });
});
