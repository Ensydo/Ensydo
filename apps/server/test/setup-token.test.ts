import { randomBytes } from 'node:crypto';
import * as crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { ConfigError, loadConfig, type Config } from '../src/config';
import { isSetupToken, staleSetupTokenWarning } from '../src/setup-token';
import { testConfig, TEST_DATA_KEY } from './env';
import { Client, noteCode, setupApp, signUp } from './helpers';
import { emailLookup } from '../src/data-key';

// The compare goes through timingSafeEqual (watched, not replaced).
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof import('node:crypto')>();
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) };
});

const { sql } = setupApp();
const token = () => randomBytes(32).toString('base64url');
const SETUP = token();

let n = 0;
const email = () => `setup${++n}-${Date.now()}@example.test`;

// A new instance has no admin: the other files' admins step down while this one runs.
let admins: string[] = [];
beforeAll(async () => {
  admins = (
    await sql<{ id: string }[]>`
    update users set role = 'user' where role = 'admin' returning id`
  ).map((r) => r.id);
});
afterEach(async () => {
  await sql`update users set role = 'user' where role = 'admin'`;
});
afterAll(async () => {
  if (admins.length) await sql`update users set role = 'admin' where id in ${sql(admins)}`;
});

/** A fresh server (it remembers once it has seen an admin). */
const server = (config: Partial<Config> = {}, mail = false) =>
  createApp({
    config: { ...testConfig, setupToken: SETUP, ...config },
    sql,
    ...(mail ? { mail: async (to: string, subject: string) => noteCode(to, subject) } : {}),
  });
type App = ReturnType<typeof server>;

const signup = (app: App, body: { email: string; invite?: string }) =>
  signUp(new Client(app), { password: 'hunter22', ...body });
const peek = (app: App, t: string) =>
  new Client(app).json('/api/auth/invitation', 'POST', { token: t });
const methods = async (app: App) =>
  (await (await new Client(app).request('/api/auth/methods')).json()) as Record<string, unknown>;
const role = async (address: string) =>
  (
    await sql<{ role: string }[]>`select role from users where email_hmac = ${emailLookup(address)}`
  )[0]?.role;

describe('setup token', () => {
  it('is the only way to an account while there is no admin, and that account is the admin', async () => {
    const app = server({}, true);
    // Open sign-up looks invite-only until then.
    expect(await methods(app)).toMatchObject({ signup: false, inviteOnly: true });

    const nobody = email();
    expect((await signup(app, { email: nobody })).status).toBe(403);
    expect((await signup(app, { email: nobody, invite: token() })).status).toBe(403);
    expect(
      (await new Client(app).json('/api/auth/signup/code', 'POST', { email: nobody })).status,
    ).toBe(403);
    expect(await role(nobody)).toBeUndefined();

    // The join page: no inviter, any address.
    expect(await (await peek(app, SETUP)).json()).toEqual({ from: null, email: '' });
    const first = email();
    const c = new Client(app);
    expect((await signUp(c, { email: first, password: 'hunter22', invite: SETUP })).status).toBe(
      200,
    );
    expect(await (await c.request('/api/me')).json()).toMatchObject({ admin: true });

    // Then it does nothing, and sign-up is as configured again.
    expect(await methods(app)).toMatchObject({ signup: true });
    expect((await peek(app, SETUP)).status).toBe(404);
    const again = await signup(app, { email: email(), invite: SETUP });
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: 'invalid_invite' });
    const later = email();
    expect((await signup(app, { email: later })).status).toBe(200);
    expect(await role(later)).toBe('user');
    expect(await staleSetupTokenWarning(sql, SETUP)).toMatch(/ENSYDO_SETUP_TOKEN is set/);
  });

  it('needs no email code on a server with email (the join page asks none)', async () => {
    const app = server({}, true);
    const first = email();
    const res = await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: first,
      password: 'hunter22',
      invite: SETUP,
    });
    expect(res.status).toBe(200);
    expect(await role(first)).toBe('admin');
  });

  it('works in invite mode', async () => {
    const app = server({ passwordSignup: 'invite' });
    expect((await signup(app, { email: email() })).status).toBe(403);
    const first = email();
    expect((await signup(app, { email: first, invite: SETUP })).status).toBe(200);
    expect(await role(first)).toBe('admin');
  });

  it('is refused once an admin exists', async () => {
    const admin = email();
    expect((await signup(createApp({ config: testConfig, sql }), { email: admin })).status).toBe(
      200,
    );
    expect(await role(admin)).toBe('admin');
    const app = server();
    expect((await peek(app, SETUP)).status).toBe(404);
    const late = email();
    expect((await signup(app, { email: late, invite: SETUP })).status).toBe(400);
    expect(await role(late)).toBeUndefined();
  });

  it('refuses it when an admin appears after the server last looked', async () => {
    const app = server();
    expect(await (await peek(app, SETUP)).json()).toEqual({ from: null, email: '' });
    const other = email();
    expect((await signup(createApp({ config: testConfig, sql }), { email: other })).status).toBe(
      200,
    );
    const late = email();
    expect((await signup(app, { email: late, invite: SETUP })).status).toBe(400);
    expect(await role(late)).toBeUndefined();
  });

  it('changes nothing when unset: the first account is the admin', async () => {
    const app = createApp({ config: testConfig, sql });
    expect(await methods(app)).toMatchObject({ signup: true });
    const first = email();
    expect((await signup(app, { email: first })).status).toBe(200);
    expect(await role(first)).toBe('admin');
    expect(await staleSetupTokenWarning(sql, undefined)).toBeUndefined();
  });

  it('compares in constant time', () => {
    const compare = vi.mocked(crypto.timingSafeEqual);
    compare.mockClear();
    expect(isSetupToken(SETUP, SETUP)).toBe(true);
    expect(isSetupToken(SETUP, token())).toBe(false);
    // Another length doesn't throw or return early.
    expect(isSetupToken(SETUP, 'short')).toBe(false);
    expect(compare).toHaveBeenCalledTimes(3);
    expect(isSetupToken(SETUP, undefined)).toBe(false);
    expect(isSetupToken(undefined, SETUP)).toBe(false);
  });

  it('is read from ENSYDO_SETUP_TOKEN, which must be long and random', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    expect(loadConfig(base).setupToken).toBeUndefined();
    expect(loadConfig({ ...base, ENSYDO_SETUP_TOKEN: SETUP }).setupToken).toBe(SETUP);
    expect(() => loadConfig({ ...base, ENSYDO_SETUP_TOKEN: 'admin' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, ENSYDO_SETUP_TOKEN: 'admin' })).toThrow(
      /ENSYDO_SETUP_TOKEN must be/,
    );
  });
});
