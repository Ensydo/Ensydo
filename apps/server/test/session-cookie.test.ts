import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  createPasswordUser,
  createSession,
  hashToken,
  HOST_SESSION_COOKIE,
  SESSION_COOKIE,
} from '../src/auth';
import { testConfig } from './env';
import { setupApp } from './helpers';

// The app on https, where the session cookie is `__Host-ensydo_session` (the other tests run on http).
const { sql } = setupApp();
const HTTPS_URL = 'https://app.test';
const app = createApp({ config: { ...testConfig, appUrl: new URL(HTTPS_URL) }, sql });

const request = (path: string, cookie: string, init: RequestInit = {}) =>
  app.request(new URL(path, HTTPS_URL).href, {
    ...init,
    headers: { cookie, origin: HTTPS_URL, 'sec-fetch-site': 'same-origin', ...init.headers },
  });

async function session(createdAt?: Date) {
  const id = (await createPasswordUser(sql, `cookie-${randomUUID()}@example.test`, 'x', null))!;
  const token = await createSession(sql, id);
  if (createdAt)
    await sql`update sessions set created_at = ${createdAt} where token_hash = ${hashToken(token)}`;
  return { id, token };
}

const setCookies = (res: Response) => res.headers.getSetCookie();
const cookieNamed = (res: Response, name: string) =>
  setCookies(res).find((c) => c.startsWith(`${name}=`));

describe('session cookie over https', () => {
  it('signs in with __Host-ensydo_session: Secure, Path=/, no Domain', async () => {
    const res = await request('/api/auth/password/signup', '', {
      method: 'POST',
      body: JSON.stringify({ email: `cookie-${randomUUID()}@example.test`, password: 'hunter22' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    const cookie = cookieNamed(res, HOST_SESSION_COOKIE);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookieNamed(res, SESSION_COOKIE)).toBeUndefined();
  });

  it("doesn't take a session from the old cookie (from before the rename, or planted)", async () => {
    for (const createdAt of [new Date('2026-10-01T00:00:00Z'), undefined]) {
      const { token } = await session(createdAt);
      const res = await request('/api/me', `${SESSION_COOKIE}=${token}`);
      expect(res.status).toBe(401);
      expect(cookieNamed(res, HOST_SESSION_COOKIE)).toBeUndefined();
    }
  });

  it('removes an old cookie at sign-in', async () => {
    const res = await request('/api/auth/password/signup', `${SESSION_COOKIE}=stale`, {
      method: 'POST',
      body: JSON.stringify({ email: `old-${randomUUID()}@example.test`, password: 'hunter22' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(cookieNamed(res, HOST_SESSION_COOKIE)).toBeDefined();
    expect(cookieNamed(res, SESSION_COOKIE)).toMatch(/Max-Age=0/);
  });

  it('uses the __Host- cookie when both are sent', async () => {
    const mine = await session();
    const planted = await session(new Date('2026-10-01T00:00:00Z'));
    const res = await request(
      '/api/me',
      `${SESSION_COOKIE}=${planted.token}; ${HOST_SESSION_COOKIE}=${mine.token}`,
    );
    expect(((await res.json()) as { id: string }).id).toBe(mine.id);
  });

  it('logging out clears both names', async () => {
    const { token } = await session(new Date('2026-10-01T00:00:00Z'));
    const res = await request(
      '/api/auth/logout',
      `${SESSION_COOKIE}=${token}; ${HOST_SESSION_COOKIE}=${token}`,
      { method: 'POST' },
    );
    expect(res.status).toBe(204);
    expect(cookieNamed(res, HOST_SESSION_COOKIE)).toMatch(/Max-Age=0/);
    expect(cookieNamed(res, SESSION_COOKIE)).toMatch(/Max-Age=0/);
    expect((await request('/api/me', `${HOST_SESSION_COOKIE}=${token}`)).status).toBe(401);
  });

  it('checks cross-origin writes for either cookie name', async () => {
    const { token } = await session();
    const res = await request('/api/sync/pull', `${HOST_SESSION_COOKIE}=${token}`, {
      method: 'POST',
      headers: { origin: 'https://evil.lab.test', 'sec-fetch-site': 'same-site' },
    });
    expect(res.status).toBe(403);
  });
});
