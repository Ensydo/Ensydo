/**
 * Admin (black box): invitations, join requests and the accounts' list, for the instance's
 * admins only. The admin is the database's first account (setup.ts signs it up, the same one for
 * every file of a run), so on a database another run used first the admin's own tests are skipped.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BASE, Client, firstPerson, loggedIn } from './client';

interface Invitation {
  id: string;
  email: string;
  usedAt: string | null;
  usedBy: string | null;
  freePlan: boolean;
}

interface Account {
  id: string;
  email: string | null;
  admin: boolean;
  blocked: boolean;
  signIn: string[];
  plan?: { plan: string; given: boolean; syncs: boolean; until: string | null } | null;
}

/** The database's first account, when it is this run's (and so the instance's admin). */
async function admin() {
  const c = await firstPerson();
  return (await c.me()).admin === true ? c : undefined;
}

const invitee = () => `invitee-${randomUUID()}@example.test`;

describe('admin', () => {
  it('is for admins only', async () => {
    const anon = new Client();
    expect((await anon.request('/api/admin/users')).status).toBe(401);
    const person = await loggedIn('not-an-admin');
    for (const [method, path, body] of [
      ['GET', '/api/admin/users'],
      ['GET', '/api/admin/invitations'],
      ['GET', '/api/admin/join-requests'],
      ['POST', '/api/admin/invitations', { email: invitee() }],
      ['DELETE', `/api/admin/invitations/${randomUUID()}`],
      ['PUT', `/api/admin/users/${randomUUID()}`, { freePlan: { until: null } }],
      ['DELETE', `/api/admin/users/${randomUUID()}`],
    ] as const) {
      const res = await person.json(path, method, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(await res.json()).toEqual({ error: 'not_admin' });
    }
  });

  it('invites people, lists the invitations and withdraws them', async (ctx) => {
    const c = await admin();
    if (!c) return ctx.skip();
    const email = invitee();
    const res = await c.json('/api/admin/invitations', 'POST', {
      email: `  ${email.toUpperCase()} `,
    });
    expect(res.status).toBe(200);
    const made = (await res.json()) as { id: string; link: string; emailed: boolean };
    expect(made.link.startsWith(`${BASE}/join#token=`)).toBe(true);
    expect(made.link.slice(BASE.length)).toMatch(/^\/join#token=[\w-]{43}$/);
    expect(typeof made.emailed).toBe('boolean');
    const listed = await c.get<Invitation[]>('/api/admin/invitations');
    expect(listed.find((i) => i.id === made.id)).toMatchObject({
      email,
      usedAt: null,
      usedBy: null,
      freePlan: false,
    });
    // Inviting the address again replaces the open invitation.
    const again = (await (
      await c.json('/api/admin/invitations', 'POST', { email, name: 'Ann', locale: 'de' })
    ).json()) as { id: string };
    const now = await c.get<Invitation[]>('/api/admin/invitations');
    expect(now.some((i) => i.id === made.id)).toBe(false);
    expect((await c.json(`/api/admin/invitations/${again.id}`, 'DELETE', undefined)).status).toBe(
      204,
    );
    expect((await c.json(`/api/admin/invitations/${again.id}`, 'DELETE', undefined)).status).toBe(
      404,
    );
    expect((await c.json('/api/admin/invitations/nope', 'DELETE', undefined)).status).toBe(404);
    for (const bad of [{ email: 'nope' }, { email, locale: 'fr' }, { email, freePlan: 'yes' }])
      expect((await c.json('/api/admin/invitations', 'POST', bad)).status).toBe(400);
  });

  it('lists the accounts and gives or takes free sync', async (ctx) => {
    const c = await admin();
    if (!c) return ctx.skip();
    const person = await loggedIn(`account-${randomUUID()}`);
    const { id } = await person.me();
    const me = (await c.me()).id;
    const accounts = async () => c.get<Account[]>('/api/admin/users');
    const self = (await accounts()).find((a) => a.id === me);
    expect(self).toMatchObject({ admin: true, blocked: false, signIn: ['password'] });
    expect(self!.plan).toMatchObject({ plan: 'free', syncs: true, admin: true });
    expect((await accounts()).find((a) => a.id === id)).toMatchObject({
      email: person.email,
      admin: false,
      plan: null,
    });
    const put = (body: unknown, who = id) => c.json(`/api/admin/users/${who}`, 'PUT', body);
    expect((await put({ freePlan: { until: null } })).status).toBe(204);
    expect((await accounts()).find((a) => a.id === id)!.plan).toMatchObject({
      plan: 'free',
      given: true,
      syncs: true,
      until: null,
    });
    const until = '2030-01-02T03:04:05.678Z';
    expect((await put({ freePlan: { until } })).status).toBe(204);
    expect((await accounts()).find((a) => a.id === id)!.plan).toMatchObject({ until });
    expect((await put({ freePlan: false })).status).toBe(204);
    expect((await accounts()).find((a) => a.id === id)!.plan).toBeNull();
    // Nobody blocks themselves; unknown accounts and bodies the schema refuses.
    const self409 = await put({ blocked: true }, me);
    expect(self409.status).toBe(409);
    expect(await self409.json()).toEqual({ error: 'self' });
    expect((await put({ admin: true }, randomUUID())).status).toBe(404);
    expect((await put({ freePlan: true })).status).toBe(400);
    expect((await put({ freePlan: { until: 'soon' } })).status).toBe(400);
    expect((await put({ admin: null })).status).toBe(400);
  });

  it('blocks a person, which signs them out, and unblocks them', async (ctx) => {
    const c = await admin();
    if (!c) return ctx.skip();
    const person = await loggedIn(`blocked-${randomUUID()}`);
    const { id } = await person.me();
    expect((await c.json(`/api/admin/users/${id}`, 'PUT', { blocked: true })).status).toBe(204);
    expect((await person.request('/api/me')).status).toBe(401);
    const blocked = (await c.get<Account[]>('/api/admin/users')).find((a) => a.id === id);
    expect(blocked).toMatchObject({ blocked: true, admin: false });
    const res = await c.json(`/api/admin/users/${id}`, 'PUT', { admin: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'blocked' });
    expect((await c.json(`/api/admin/users/${id}`, 'PUT', { blocked: false })).status).toBe(204);
  });

  it("deletes someone else's account, not their own", async (ctx) => {
    const c = await admin();
    if (!c) return ctx.skip();
    const person = await loggedIn(`deleted-${randomUUID()}`);
    const { id } = await person.me();
    const res = await c.request(`/api/admin/users/${id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    // Nothing of theirs was shared: nothing handed over, no list deleted for others.
    expect(await res.json()).toEqual({ handedOver: {}, deletedLists: [] });
    expect((await person.request('/api/me')).status).toBe(401);
    expect((await c.get<Account[]>('/api/admin/users')).some((a) => a.id === id)).toBe(false);
    const again = await c.request(`/api/admin/users/${id}`, { method: 'DELETE' });
    expect(again.status).toBe(404);
    expect(await again.json()).toEqual({ error: 'not_found' });
    const self = await c.request(`/api/admin/users/${(await c.me()).id}`, { method: 'DELETE' });
    expect(self.status).toBe(409);
    expect(await self.json()).toEqual({ error: 'self' });
  });

  it('lists join requests and turns unknown ones down with 404', async (ctx) => {
    const c = await admin();
    if (!c) return ctx.skip();
    expect(Array.isArray(await c.get('/api/admin/join-requests'))).toBe(true);
    const res = await c.json('/api/admin/join-requests/dismiss', 'POST', { email: invitee() });
    expect(res.status).toBe(404);
    expect((await c.json('/api/admin/join-requests/dismiss', 'POST', { email: 'x' })).status).toBe(
      400,
    );
  });
});
