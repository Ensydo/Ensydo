/** Sign-up, sign-in, sessions and the apps' sign-in through the browser (black box). */
import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  b64,
  BASE,
  Client,
  codeMailed,
  emailFor,
  LOGIN_PASSWORD,
  loggedIn,
  mailIds,
  SESSION_COOKIE,
  signUp,
} from './client';

/** Where the Android app's sign-in comes back (its custom scheme) */
const APP_CALLBACK = 'com.ensydo.app://auth';
/** The Android app's WebView origin */
const APP_ORIGIN = 'https://localhost';

describe('the server', () => {
  it('answers its health check', async () => {
    const res = await new Client().request('/api/health');
    expect(res.status).toBe(200);
    // Public and on any host: nothing about the running code (that's /api/version).
    expect(await res.json()).toEqual({ ok: true, db: true });
  });

  it('names its version to signed-in callers only', async () => {
    expect((await new Client().request('/api/version')).status).toBe(401);
    const version = await (await loggedIn('version')).get('/api/version');
    expect(version).toMatchObject({ version: expect.any(String), build: expect.any(Number) });
  });

  it('describes itself to the apps', async () => {
    const info = await new Client().get('/api/instance');
    expect(info).toMatchObject({ email: true, files: true });
    const methods = await new Client().get('/api/auth/methods');
    expect(methods).toMatchObject({ password: true });
  });
});

describe('sign-up', () => {
  it('needs the code mailed to the address', async () => {
    const c = new Client();
    const email = emailFor('signup-code');
    const before = await mailIds(email);
    expect((await c.json('/api/auth/signup/code', 'POST', { email })).status).toBe(204);
    const code = await codeMailed(email, before);
    // A wrong code is refused, and the right one checks out.
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    const check = await c.json('/api/auth/signup/code/check', 'POST', { email, code: wrong });
    expect(check.ok).toBe(false);
    expect((await c.json('/api/auth/signup/code/check', 'POST', { email, code })).status).toBe(204);
    const res = await c.json('/api/auth/password/signup', 'POST', {
      email,
      password: LOGIN_PASSWORD,
      code,
    });
    expect(res.status).toBe(200);
    expect(c.jar.get(SESSION_COOKIE)).toBeTruthy();
    expect((await c.me()).email).toBe(email);
  });

  it('refuses no code and a wrong one', async () => {
    const c = new Client();
    const email = emailFor('signup-nocode');
    expect(
      (await c.json('/api/auth/password/signup', 'POST', { email, password: LOGIN_PASSWORD }))
        .status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (
        await c.json('/api/auth/password/signup', 'POST', {
          email,
          password: LOGIN_PASSWORD,
          code: '000000',
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect((await c.request('/api/me')).status).toBe(401);
  });

  it('signs up an address once', async () => {
    const first = await loggedIn('signup-twice');
    const again = await signUp(new Client(), { email: first.email, password: 'other-password-2' });
    expect(again.ok).toBe(false);
    // The first password still signs in.
    await new Client().login('signup-twice');
  });
});

describe('sessions', () => {
  it('rejects requests without a session', async () => {
    expect((await new Client().request('/api/me')).status).toBe(401);
  });

  it('logs in, keeps a session and logs out', async () => {
    const client = await loggedIn('alice');
    const token = client.jar.get(SESSION_COOKIE);
    expect(token).toBeTruthy();
    expect((await client.me()).email).toBe(emailFor('alice'));

    const out = await client.request('/api/auth/logout', { method: 'POST' });
    expect(out.status).toBe(204);
    expect(client.jar.get(SESSION_COOKIE)).toBeUndefined();

    // The old token is dead even if replayed.
    const replay = await new Client().request('/api/me', {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    });
    expect(replay.status).toBe(401);
  });

  it('refuses a wrong password, the same as an unknown address', async () => {
    await loggedIn('wrong-password');
    const wrong = await new Client().json('/api/auth/password/login', 'POST', {
      email: emailFor('wrong-password'),
      password: 'not-the-password',
    });
    const unknown = await new Client().json('/api/auth/password/login', 'POST', {
      email: emailFor('nobody-at-all'),
      password: 'not-the-password',
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(wrong.status);
    expect(await unknown.json()).toEqual(await wrong.json());
  });

  it('logging in twice maps to the same user', async () => {
    const a = await loggedIn('bob');
    const b = await loggedIn('bob');
    expect((await a.me()).id).toBe((await b.me()).id);
    expect(a.jar.get(SESSION_COOKIE)).not.toBe(b.jar.get(SESSION_COOKIE));
  });

  it('lists the sessions, and ends one or all the others', async () => {
    const a = await loggedIn('sessions');
    const b = await loggedIn('sessions');
    const list = await a.get<{ id: string; current: boolean }[]>('/api/sessions');
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    const other = list.find((s) => !s.current)!;
    expect((await a.request(`/api/sessions/${other.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await b.request('/api/me')).status).toBe(401);
    const c = await loggedIn('sessions');
    const ended = await a.request('/api/sessions', { method: 'DELETE' });
    expect(ended.status).toBe(200);
    expect(((await ended.json()) as { ended: number }).ended).toBeGreaterThanOrEqual(1);
    expect((await c.request('/api/me')).status).toBe(401);
    expect((await a.request('/api/me')).status).toBe(200);
  });

  it('tells the login form what the account signs in with', async () => {
    await loggedIn('params');
    const res = await new Client().json('/api/auth/password/params', 'POST', {
      email: emailFor('params'),
    });
    expect(res.status).toBe(200);
  });
});

describe('Android app login', () => {
  const secret = () => randomBytes(32).toString('base64url');
  const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
  const newState = () => randomBytes(16).toString('base64url');

  const exchange = (code: string, verifier: string) =>
    new Client().json('/api/auth/app-token', 'POST', { code, verifier });

  async function appLogin(browser: Client, verifier: string) {
    const res = await browser.json('/api/auth/app-handoff', 'POST', {
      challenge: challenge(verifier),
      state: newState(),
    });
    expect(res.status).toBe(200);
    const { redirect } = (await res.json()) as { redirect: string };
    expect(redirect.startsWith(`${APP_CALLBACK}?code=`)).toBe(true);
    return new URL(redirect).searchParams.get('code')!;
  }

  it('hands the app a token for its code and secret, once', async () => {
    const browser = await loggedIn('carol');
    const verifier = secret();
    const code = await appLogin(browser, verifier);
    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };

    const app = new Client();
    app.bearer = token;
    const me = await app.request('/api/me', { headers: { origin: APP_ORIGIN } });
    expect(me.status).toBe(200);
    expect(me.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
    // A session of its own: the browser's stays.
    expect(token).not.toBe(browser.jar.get(SESSION_COOKIE));

    expect((await exchange(code, verifier)).status).toBe(400);
    expect((await app.request('/api/auth/logout', { method: 'POST' })).status).toBe(204);
    expect((await app.request('/api/me')).status).toBe(401);
    expect((await browser.request('/api/me')).status).toBe(200);
  });

  it('hands over the key through a device link', async () => {
    const verifier = secret();
    const state = newState();
    const handoff = { challenge: challenge(verifier), state };
    // Only for a signed-in browser.
    expect((await new Client().json('/api/auth/app-handoff', 'POST', handoff)).status).toBe(401);
    const browser = await loggedIn('handoff');
    const res = await browser.json('/api/auth/app-handoff', 'POST', handoff);
    expect(res.status).toBe(200);
    const { link, redirect } = (await res.json()) as { link: string; redirect: string };
    const back = new URL(redirect);
    expect(back.searchParams.get('link')).toBe(link);
    expect(back.searchParams.get('state')).toBe(state);

    const sealed = b64(80);
    expect((await browser.json(`/api/links/${link}`, 'PUT', { sealed })).status).toBe(204);
    const traded = await exchange(back.searchParams.get('code')!, verifier);
    const { token } = (await traded.json()) as { token: string };
    const app = new Client();
    app.bearer = token;
    expect((await app.me()).email).toBe(emailFor('handoff'));
    expect((await app.get<{ sealed: string }>(`/api/links/${link}`)).sealed).toBe(sealed);
  });

  it('rejects a malformed state or challenge, and a code without the right secret', async () => {
    const browser = await loggedIn('carol');
    const ask = (body: object) =>
      browser.json('/api/auth/app-handoff', 'POST', {
        challenge: challenge(secret()),
        state: newState(),
        ...body,
      });
    expect((await ask({ state: 'a&b' })).status).toBe(400);
    expect((await ask({ challenge: 'short' })).status).toBe(400);
    const code = await appLogin(browser, secret());
    expect((await exchange(code, secret())).status).toBe(400);
  });

  it('allows no other origin', async () => {
    const res = await new Client().request('/api/me', { headers: { origin: 'https://evil.test' } });
    expect(res.headers.get('access-control-allow-origin')).not.toBe('https://evil.test');
  });

  it('refuses a cookie-borne write from another site', async () => {
    const c = await loggedIn('csrf');
    const res = await c.request('/api/auth/logout', {
      method: 'POST',
      headers: { origin: 'https://evil.test' },
    });
    expect(res.status).toBe(403);
    expect((await c.request('/api/me')).status).toBe(200);
    // From the app's own origin it goes through.
    const ok = await c.request('/api/auth/logout', { method: 'POST', headers: { origin: BASE } });
    expect(ok.status).toBe(204);
  });
});
