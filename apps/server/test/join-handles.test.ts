import type { CreatedInvitation } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { testConfig } from './env';
import { Client, noteCode, setupApp, signUp } from './helpers';

/*
 * Invitations through Google Play (vRcXnnYn): the join page on Android swaps the invitation's
 * token for a one-time handle that goes into the Play link's referrer, and the app Play installed
 * swaps it back on its first start. Play's logs see the handle, never the token.
 */

const { sql } = setupApp();
const config = { ...testConfig, passwordSignup: 'invite' as const, androidPlay: true };
const app = createApp({ config, sql, mail: async (to, subject) => noteCode(to, subject) });
const apk = createApp({ config: { ...config, androidPlay: false }, sql });
const open = createApp({ config: testConfig, sql });

let n = 0;
const email = () => `play${++n}-${Date.now()}@example.test`;
let ipN = 0;
/**
 * A client address no other request in this file used, so the per-address limit doesn't carry
 * over. The limits count in `app`'s own memory (MemoryCounter), so a plain counter is unique;
 * mixing the clock in once let a test's second address land on its first one (CFRaljMX).
 */
const freshIp = () => `198.51.100.${++ipN}`;

const post = (on: typeof app, path: string, body: object, ip = '203.0.113.210') =>
  new Client(on).request(path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
  });
const handleFor = (token: string, ip?: string) =>
  post(app, '/api/auth/invitation/handle', { token }, ip);
const claim = (handle: string, ip?: string) =>
  post(app, '/api/auth/invitation/claim', { handle }, ip);

/** An admin's invitation on the invite-only server: its token. */
async function invitation(to = email()) {
  const mail = email();
  const c = new Client(open);
  expect(
    (await c.json('/api/auth/password/signup', 'POST', { email: mail, password: 'hunter22' }))
      .status,
  ).toBe(200);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  await sql`update users set role = 'admin' where id = ${me.id}`;
  const admin = new Client(app);
  await admin.json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' });
  const res = await admin.json('/api/admin/invitations', 'POST', { email: to });
  expect(res.status).toBe(200);
  const created = (await res.json()) as CreatedInvitation;
  return new URLSearchParams(new URL(created.link).hash.slice(1)).get('token')!;
}

describe('join handles', () => {
  it('tells clients the app is on Play only where it is', async () => {
    const methods = async (on: typeof app) =>
      (await (await new Client(on).request('/api/auth/methods')).json()) as object;
    expect(await methods(app)).toMatchObject({ androidPlay: true });
    expect(await methods(apk)).not.toHaveProperty('androidPlay');
  });

  it('swaps an invitation for a handle and back, once, and the token still signs up', async () => {
    const to = email();
    const token = await invitation(to);
    const made = await handleFor(token);
    expect(made.status).toBe(200);
    const { handle } = (await made.json()) as { handle: string };
    expect(handle).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // The database has neither the handle nor the token in the clear.
    const rows = await sql<{ handle_hash: Buffer; token_sealed: Buffer }[]>`
      select handle_hash, token_sealed from join_handles`;
    const dump = rows.map(
      (r) => r.handle_hash.toString('latin1') + r.token_sealed.toString('latin1'),
    );
    expect(dump.some((d) => d.includes(token) || d.includes(handle))).toBe(false);

    const got = await claim(handle);
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual({ token });
    // Used up.
    expect((await claim(handle)).status).toBe(404);
    // The invitation itself is untouched: the email's link works as before.
    expect(
      (await signUp(new Client(app), { email: to, password: 'hunter22', invite: token })).status,
    ).toBe(200);
  });

  it('makes no handle for a link that no longer works', async () => {
    expect((await handleFor('A'.repeat(43))).status).toBe(404);
    // Not a token at all: refused before it's looked up.
    expect((await handleFor('short')).status).toBe(400);
  });

  it("an expired handle gives nothing, and an unknown one doesn't say more", async () => {
    const token = await invitation();
    const { handle } = (await (await handleFor(token)).json()) as { handle: string };
    await sql`update join_handles set expires_at = now() - interval '1 second'`;
    expect((await claim(handle)).status).toBe(404);
    expect(await (await claim('B'.repeat(43))).json()).toEqual({ error: 'not_found' });
  });

  it('lives as long as an invitation link', async () => {
    const token = await invitation();
    await handleFor(token);
    const [row] = await sql<{ days: number }[]>`
      select extract(epoch from max(expires_at) - now()) / 86400 as days from join_handles`;
    expect(Number(row!.days)).toBeGreaterThan(13.9);
    expect(Number(row!.days)).toBeLessThanOrEqual(14);
  });

  it('is rate-limited per address', async () => {
    const ip = freshIp();
    for (let i = 0; i < 30; i++) expect((await claim('C'.repeat(43), ip)).status).toBe(404);
    const over = await claim('C'.repeat(43), ip);
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: 'too_many_attempts' });
    expect((await claim('C'.repeat(43), freshIp())).status).toBe(404);
  });
});
