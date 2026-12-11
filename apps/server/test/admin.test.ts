import type { AccountInfo, CreatedInvitation, InvitationInfo } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { testConfig } from './env';
import { Client, noteCode, setupApp, signUp } from './helpers';
import { emailLookup } from '../src/data-key';

const { sql } = setupApp();
// Invite only: new accounts need an invitation.
// With SMTP: without it, new password accounts count as confirmed (task SmU5qJFE).
const app = createApp({
  config: { ...testConfig, passwordSignup: 'invite' },
  sql,
  mail: async (to, subject) => noteCode(to, subject),
});
const open = createApp({ config: testConfig, sql });

let n = 0;
const email = () => `adm${++n}-${Date.now()}@example.test`;

/** A password account (made on the open instance) and its session on the invite-only one. */
async function person(admin = false) {
  const mail = email();
  const c = new Client(open);
  const res = await c.json('/api/auth/password/signup', 'POST', {
    email: mail,
    password: 'hunter22',
  });
  expect(res.status).toBe(200);
  const me = (await (await c.request('/api/me')).json()) as { id: string };
  if (admin) await sql`update users set role = 'admin' where id = ${me.id}`;
  const client = new Client(app);
  await client.json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' });
  return { client, id: me.id, email: mail };
}

async function invite(admin: Client, to: string, name?: string) {
  const res = await admin.json('/api/admin/invitations', 'POST', { email: to, name });
  expect(res.status).toBe(200);
  const created = (await res.json()) as CreatedInvitation;
  const token = new URLSearchParams(new URL(created.link).hash.slice(1)).get('token')!;
  return { ...created, token };
}

/** Signs up as the app does: a code to the address first, unless the invitation came to it */
const signup = (body: { email: string; [key: string]: unknown }) =>
  signUp(new Client(app), { password: 'hunter22', ...body });

/** The join page's look at an invitation (the token in the body, not the URL). */
const peek = (token: string) => new Client(app).json('/api/auth/invitation', 'POST', { token });

describe('invite-only sign-up', () => {
  it('needs an invitation for a password account, used up once', async () => {
    const admin = await person(true);
    const methods = await (await new Client(app).request('/api/auth/methods')).json();
    expect(methods).toMatchObject({ signup: false, inviteOnly: true });
    expect(await (await admin.client.request('/api/me')).json()).toMatchObject({ admin: true });

    expect((await signup({ email: email() })).status).toBe(403);
    const to = email();
    const inv = await invite(admin.client, to, 'Christoph');
    expect(inv.link).toMatch(/^http:\/\/app\.test\/join#token=/);
    const preview = await peek(inv.token);
    expect(await preview.json()).toEqual({ from: 'Christoph', email: to });
    // Not with the token in the query (older web bundles asked so).
    expect((await new Client(app).request(`/api/auth/invitation?token=${inv.token}`)).status).toBe(
      404,
    );

    // Any address works with the link; another one is confirmed by its code (nLGOWYoo).
    const other = email();
    expect((await signup({ email: other, invite: inv.token })).status).toBe(200);
    const [row] = await sql<{ email_verified: boolean }[]>`
      select email_verified from users where email_hmac = ${emailLookup(other)}`;
    expect(row!.email_verified).toBe(true);

    expect((await signup({ email: email(), invite: inv.token })).status).toBe(400);
    expect((await peek(inv.token)).status).toBe(404);
    const list = (await (
      await admin.client.request('/api/admin/invitations')
    ).json()) as InvitationInfo[];
    expect(list.find((i) => i.id === inv.id)).toMatchObject({ email: to, usedBy: other });
  });

  it('confirms the invited address, and a taken email leaves the invitation open', async () => {
    const admin = await person(true);
    const taken = await person();
    const to = email();
    const inv = await invite(admin.client, to);
    // An address with an account gets a "you already have one" mail, not a code: no sign-up.
    const twice = await signup({ email: taken.email, invite: inv.token });
    expect(await twice.json()).toEqual({ error: 'code_required' });
    expect((await signup({ email: to, invite: inv.token })).status).toBe(200);
    const [row] = await sql<{ email_verified: boolean }[]>`
      select email_verified from users where email_hmac = ${emailLookup(to)}`;
    expect(row!.email_verified).toBe(true);
  });

  it("doesn't tell without a valid invitation whether an email has an account", async () => {
    const taken = email();
    const admin = await person(true);
    const inv = await invite(admin.client, email());
    expect((await signup({ email: taken, invite: inv.token })).status).toBe(200);
    const bogus = 'A'.repeat(43);
    for (const to of [taken, email()]) {
      const res = await signup({ email: to, invite: bogus });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalid_invite' });
    }
  });

  it('replaces an open invitation to the same email, and withdraws one', async () => {
    const admin = await person(true);
    const to = email();
    const first = await invite(admin.client, to);
    const second = await invite(admin.client, to);
    expect((await peek(first.token)).status).toBe(404);
    expect((await peek(second.token)).status).toBe(200);
    expect(
      (await admin.client.request(`/api/admin/invitations/${second.id}`, { method: 'DELETE' }))
        .status,
    ).toBe(204);
    expect((await peek(second.token)).status).toBe(404);
    expect((await signup({ email: to, invite: second.token })).status).toBe(400);
  });

  it('is for admins only', async () => {
    const someone = await person();
    expect((await someone.client.request('/api/admin/invitations')).status).toBe(403);
    expect((await someone.client.request('/api/admin/users')).status).toBe(403);
    expect(
      (await someone.client.json('/api/admin/invitations', 'POST', { email: email() })).status,
    ).toBe(403);
  });
});

describe('accounts', () => {
  it('lists people with what the server knows, not their agents', async () => {
    const admin = await person(true);
    const res = await admin.client.request('/api/admin/users');
    const accounts = (await res.json()) as AccountInfo[];
    const me = accounts.find((a) => a.id === admin.id)!;
    expect(me).toMatchObject({ email: admin.email, admin: true, blocked: false });
    expect(me.signIn).toEqual(['password']);
    expect(me.devices).toBeGreaterThanOrEqual(1);
    expect(me.lastActiveAt).toBeTruthy();
    const agents = await sql<{ id: string }[]>`select id from users where owner_id is not null`;
    const listed = new Set(accounts.map((a) => a.id));
    expect(agents.filter((a) => listed.has(a.id))).toEqual([]);
  });

  it('shows database and file storage apart', async () => {
    const admin = await person(true);
    const space = crypto.randomUUID();
    await sql`insert into spaces (id, kind) values (${space}, 'list')`;
    await sql`insert into space_members (space_id, user_id, role) values (${space}, ${admin.id}, 'owner')`;
    await sql`insert into records (space_id, id, key_id, seq, ciphertext)
      values (${space}, ${crypto.randomUUID()}, 'k', 1, ${Buffer.alloc(300)})`;
    await sql`insert into files (space_id, id, item_id, size)
      values (${space}, ${crypto.randomUUID()}, ${crypto.randomUUID()}, 5000)`;
    const res = await admin.client.request('/api/admin/users');
    const me = ((await res.json()) as AccountInfo[]).find((a) => a.id === admin.id)!;
    expect(me.dataBytes).toBeGreaterThanOrEqual(300);
    expect(me.fileBytes).toBe(5000);
  });

  it('blocks and unblocks: sessions end, logins are refused', async () => {
    const admin = await person(true);
    const b = await person();
    const put = (id: string, body: unknown) =>
      admin.client.json(`/api/admin/users/${id}`, 'PUT', body);
    expect((await put(b.id, { blocked: true })).status).toBe(204);
    expect((await b.client.request('/api/me')).status).toBe(401);
    const again = await new Client(app).json('/api/auth/password/login', 'POST', {
      email: b.email,
      password: 'hunter22',
    });
    expect(again.status).toBe(403);
    expect(await again.json()).toEqual({ error: 'blocked' });
    expect((await put(b.id, { admin: true })).status).toBe(409);
    expect((await put(b.id, { blocked: false })).status).toBe(204);
    const back = await new Client(app).json('/api/auth/password/login', 'POST', {
      email: b.email,
      password: 'hunter22',
    });
    expect(back.status).toBe(200);
    expect((await put(admin.id, { blocked: true })).status).toBe(409);
  });

  it('makes or removes admins, blocks and deletes only right after a sign-in (01#3)', async () => {
    const admin = await person(true);
    const b = await person();
    const stale = () =>
      sql`update sessions set authed_at = now() - interval '1 hour' where user_id = ${admin.id}`;
    const put = (body: unknown) => admin.client.json(`/api/admin/users/${b.id}`, 'PUT', body);
    const refusedOk = async (res: Response) => {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'reauth_required' });
    };
    await stale();
    await refusedOk(await put({ admin: true }));
    await refusedOk(await put({ blocked: true }));
    await refusedOk(await put({ admin: false }));
    await refusedOk(await admin.client.request(`/api/admin/users/${b.id}`, { method: 'DELETE' }));
    // Looking and inviting don't need it.
    expect((await admin.client.request('/api/admin/users')).status).toBe(200);
    expect((await b.client.request('/api/me')).status).toBe(200);
    const [row] = await sql<{ role: string }[]>`select role from users where id = ${b.id}`;
    expect(row!.role).toBe('user');

    // Confirmed with the password: each goes through.
    const ok = await admin.client.json('/api/auth/password/verify', 'POST', {
      password: 'hunter22',
    });
    expect(ok.status).toBe(204);
    expect((await put({ admin: true })).status).toBe(204);
    expect((await put({ admin: false })).status).toBe(204);
    expect((await put({ blocked: true })).status).toBe(204);
    expect(
      (await admin.client.request(`/api/admin/users/${b.id}`, { method: 'DELETE' })).status,
    ).toBe(200);
  });

  it('makes and removes admins, never the last one', async () => {
    const a = await person();
    const b = await person();
    // a becomes the only admin in one statement, so other tests' sign-ups never see none.
    await sql`update users set role = case when id = ${a.id} then 'admin' else 'user' end
      where role = 'admin' or id = ${a.id}`;
    const put = (id: string, body: unknown) => a.client.json(`/api/admin/users/${id}`, 'PUT', body);
    const self = await put(a.id, { admin: false });
    expect(self.status).toBe(409);
    expect(await self.json()).toEqual({ error: 'last_admin' });
    expect((await put(b.id, { admin: true })).status).toBe(204);
    expect((await put(a.id, { admin: false })).status).toBe(204);
    expect((await a.client.request('/api/admin/users')).status).toBe(403);
  });
});
