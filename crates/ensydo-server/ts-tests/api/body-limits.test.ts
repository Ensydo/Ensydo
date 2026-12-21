/**
 * Body limits (black box): `defaultBodyLimit` refuses a body over 64 KiB before the session check,
 * except on the routes that take more (`largeBody`), whose own limit comes after it. From the
 * in-process body-limit.test.ts.
 */
import { WIRE_TYPE } from '@ensydo/kernel/wire';
import { describe, expect, it } from 'vitest';
import { BASE, call, loggedIn } from './client';

const DEFAULT_BODY_LIMIT = 64 * 1024;
const PULL_LIMIT = 1024 * 1024;

const post = (path: string, size: number, headers: Record<string, string> = {}) =>
  call(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: Buffer.alloc(size, 0x20),
  });

describe('body limits', () => {
  it('refuses a body over the default before the session check', async () => {
    const res = await post('/api/agents', DEFAULT_BODY_LIMIT + 1);
    expect(res.status).toBe(413);
  });

  it('checks the session first on a route that takes more', async () => {
    // Over the route's own limit, without a session: the session check answers.
    const res = await post('/api/sync/pull', PULL_LIMIT + 1, { 'content-type': WIRE_TYPE });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthenticated' });
    // Signed in, the route's limit answers.
    const c = await loggedIn('body-limits');
    const signedIn = await c.request('/api/sync/pull', {
      method: 'POST',
      headers: { 'content-type': WIRE_TYPE, origin: BASE },
      body: Buffer.alloc(PULL_LIMIT + 1, 0x20),
    });
    expect(signedIn.status).toBe(413);
  });
});
