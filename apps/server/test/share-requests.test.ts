import { randomUUID } from 'node:crypto';
import type { GroupsResponse } from '@ensydo/core/protocol-groups';
import type {
  IncomingShare,
  InstanceInfo,
  Me,
  MembersResponse,
  PullResponse,
  SharesResponse,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { discoveryOn } from '../src/config';
import { testConfig } from './env';
import { Client, kemKeyFor, noteCode, setupApp, signUp, type TestApp } from './helpers';

/*
 * A server without user discovery (ENSYDO_USER_DISCOVERY off, `auto` on a server that proves
 * emails, as app.ensydo.com; yHxA385P): nobody can find out by sharing whether an address has an
 * account here. An invitation by email waits for the invitee's yes before the inviter learns the
 * account and sends the list's keys.
 */

const { sql } = setupApp();
type Sent = { to: string; subject: string };
const sent: Sent[] = [];
const mail = async (to: string, subject: string) => {
  noteCode(to, subject);
  sent.push({ to, subject });
};
/** As app.ensydo.com: addresses proven with codes, SMTP, `auto` discovery: off. */
const hidden = createApp({ config: { ...testConfig, userDiscovery: 'auto' }, sql, mail });
/** The same database, with discovery on (a self-hosted server). */
const found = createApp({ config: { ...testConfig, userDiscovery: 'on' }, sql, mail });

let n = 0;
const address = () => `req${++n}-${randomUUID().slice(0, 8)}@example.test`;
const settle = () => new Promise((r) => setTimeout(r, 30)); // emails aren't awaited
const publicKey = () =>
  Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';

/** A password account with a confirmed email and a key. */
async function person(on: TestApp = hidden) {
  const email = address();
  const c = new Client(on);
  expect((await signUp(c, { email, password: 'hunter22' })).status).toBe(200);
  const me = (await (await c.request('/api/me')).json()) as Me;
  const key = publicKey();
  expect((await c.json('/api/identity', 'PUT', { publicKey: key })).status).toBe(204);
  return Object.assign(c, { id: me.id, email, publicKey: key });
}
type Person = Awaited<ReturnType<typeof person>>;

const rec = (space: string) => ({
  space_id: space,
  id: space,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});
async function listOf(c: Client) {
  const list = randomUUID();
  await c.json('/api/sync/push', 'POST', { records: [rec(list)] });
  return list;
}
const pull = async (c: Client) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as PullResponse;
const spaceIn = async (c: Client, list: string) =>
  (await pull(c)).spaces.find((s) => s.id === list);
const members = async (c: Client, list: string) =>
  (await (await c.request(`/api/spaces/${list}/members`)).json()) as MembersResponse;
const shares = async (c: Client) =>
  (await (await c.request('/api/shares')).json()) as SharesResponse;
const lookup = (c: Client, email: string) =>
  c.request(`/api/users?email=${encodeURIComponent(email)}`);
const invitePending = (c: Client, list: string, email: string) =>
  c.json(`/api/spaces/${list}/pending`, 'POST', { email });
const answer = (c: Client, id: string, a: 'accept' | 'decline') =>
  c.json(`/api/shares/requests/${id}/${a}`, 'POST', {});
// Share box v2's first byte (oy3ABmLw), then whatever: opaque to the server.
const sealed = Buffer.from([2, ...Buffer.from('a list key, encrypted for the recipient')]).toString(
  'base64',
);
/** `from` invites `to` to a new list of theirs, and `to` joins it. */
async function shareAList(from: Person, to: Person) {
  const list = await listOf(from);
  const res = await from.json(`/api/spaces/${list}/shares`, 'POST', {
    to: to.id,
    kind: 'invite',
    sealed,
  });
  expect(res.status).toBe(204);
  const share = (await shares(to)).shares.find((s: IncomingShare) => s.spaceId === list)!;
  expect((await to.json(`/api/shares/${share.id}/accept`, 'POST', {})).status).toBe(204);
  return list;
}

describe('the discovery switch', () => {
  it('is off by default only where emails are proven', async () => {
    const proves = { emailsVerified: false };
    expect(discoveryOn(proves, mail)).toBe(false);
    expect(discoveryOn({ ...proves, userDiscovery: 'auto' }, mail)).toBe(false);
    // Self-hosters: addresses count as typed, or no SMTP to prove them with.
    expect(discoveryOn({ emailsVerified: true }, mail)).toBe(true);
    expect(discoveryOn(proves, undefined)).toBe(true);
    expect(discoveryOn({ emailsVerified: true, userDiscovery: 'off' }, mail)).toBe(false);
    expect(discoveryOn({ ...proves, userDiscovery: 'on' }, mail)).toBe(true);
  });

  it('is in /api/instance', async () => {
    const info = async (a: TestApp) =>
      ((await (await new Client(a).request('/api/instance')).json()) as InstanceInfo).discovery;
    expect(await info(hidden)).toBe(false);
    expect(await info(found)).toBe(true);
  });
});

describe('without user discovery', () => {
  it('finds only people in a list with the asker', async () => {
    const [ann, bob, cat] = [await person(), await person(), await person()];
    // Bob has a confirmed email and a key: on a self-hosted server he'd be found.
    expect((await lookup(ann, bob.email)).status).toBe(404);
    expect((await lookup(ann, address())).status).toBe(404);
    await shareAList(ann, bob);
    const hit = await lookup(ann, bob.email.toUpperCase());
    expect(hit.status).toBe(200);
    expect(await hit.json()).toEqual({
      id: bob.id,
      email: bob.email,
      publicKey: bob.publicKey,
      kemPublicKey: kemKeyFor(bob.publicKey),
    });
    // Being in a list with Bob says nothing of Cat.
    expect((await lookup(ann, cat.email)).status).toBe(404);
    expect((await lookup(bob, ann.email)).status).toBe(200);
  });

  it('answers the same for an address with an account and without, and tells nothing before a yes', async () => {
    const ann = await person();
    const bob = await person();
    const list = await listOf(ann);
    const nobody = address();
    for (const to of [bob.email, nobody]) {
      const res = await invitePending(ann, list, to);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ via: 'email' });
    }
    const pending = (await members(ann, list)).pending!;
    expect(pending.map((p) => p.email).sort()).toEqual([bob.email, nobody].sort());
    // The two rows look alike: no `user` for Bob before he accepts.
    expect(pending.map((p) => Object.keys(p).sort())).toEqual([
      ['email', 'expiresAt', 'id', 'invitedBy', 'via'],
      ['email', 'expiresAt', 'id', 'invitedBy', 'via'],
    ]);
    expect((await spaceIn(ann, list))?.pendingReady).toBeUndefined();
    // Bob's mail is the plain invitation (no list name); the stranger's a sign-up link.
    await settle();
    expect(sent.filter((m) => m.to === bob.email).map((m) => m.subject)).toContain(
      `${ann.email} invited you to a list`,
    );

    // Bob sees the request: who asks, with their key, for which list ID.
    const { requests } = await shares(bob);
    expect(requests).toEqual([
      {
        id: expect.any(String),
        spaceId: list,
        from: {
          id: ann.id,
          email: ann.email,
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor(ann.publicKey),
        },
        expiresAt: expect.any(String),
      },
    ]);
    // Nobody else answers it.
    const eve = await person();
    expect((await answer(eve, requests![0]!.id, 'accept')).status).toBe(404);
    expect((await shares(eve)).requests).toEqual([]);

    // Accepted: Ann's devices learn the account and send the invitation.
    const tagBefore = (await pull(bob)).shares;
    expect((await answer(bob, requests![0]!.id, 'accept')).status).toBe(204);
    expect((await shares(bob)).requests).toEqual([{ ...requests![0], accepted: true }]);
    expect((await pull(bob)).shares).not.toBe(tagBefore);
    const ready = (await members(ann, list)).pending!.find((p) => p.email === bob.email)!;
    expect(ready.user).toEqual({
      id: bob.id,
      email: bob.email,
      publicKey: bob.publicKey,
      kemPublicKey: kemKeyFor(bob.publicKey),
    });
    expect((await spaceIn(ann, list))?.pendingReady).toBe(true);
    // The stranger's row stays as it was.
    expect((await members(ann, list)).pending!.find((p) => p.email === nobody)!.user).toBe(
      undefined,
    );

    // The invitation takes the request's place.
    const res = await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed,
    });
    expect(res.status).toBe(204);
    expect((await shares(bob)).requests).toEqual([]);
    expect((await shares(bob)).shares.map((s) => s.spaceId)).toEqual([list]);
  });

  it('a decline looks to the inviter like nobody answering', async () => {
    const [ann, bob] = [await person(), await person()];
    const list = await listOf(ann);
    await invitePending(ann, list, bob.email);
    const before = (await members(ann, list)).pending;
    const [request] = (await shares(bob)).requests!;
    expect((await answer(bob, request!.id, 'decline')).status).toBe(204);
    expect((await shares(bob)).requests).toEqual([]);
    expect((await members(ann, list)).pending).toEqual(before);
    expect((await spaceIn(ann, list))?.pendingReady).toBeUndefined();
    // Said once.
    expect((await answer(bob, request!.id, 'accept')).status).toBe(404);
    // Asking again doesn't bring it back; another member of the list asking does.
    await invitePending(ann, list, bob.email);
    expect((await shares(bob)).requests).toEqual([]);
    // Cat, an editor of the list (as if she had joined), asks again.
    const cat = await person();
    await sql`insert into space_members (space_id, user_id, role)
      values (${list}, ${cat.id}, 'editor')`;
    expect((await invitePending(cat, list, bob.email)).status).toBe(200);
    expect((await shares(bob)).requests!.map((r) => r.from.id)).toEqual([cat.id]);
  });

  it('an accepted request is for good', async () => {
    // (One account per address since 052: no second one with Bob's to tell apart.)
    const [ann, bob] = [await person(), await person()];
    const list = await listOf(ann);
    await invitePending(ann, list, bob.email);
    const [request] = (await shares(bob)).requests!;
    expect((await answer(bob, request!.id, 'accept')).status).toBe(204);
    expect((await members(ann, list)).pending![0]!.user?.id).toBe(bob.id);
    // Neither a second yes nor a no afterwards changes it.
    expect((await answer(bob, request!.id, 'accept')).status).toBe(404);
    expect((await answer(bob, request!.id, 'decline')).status).toBe(404);
    expect((await spaceIn(ann, list))?.pendingReady).toBe(true);
  });

  it('with discovery on, nothing waits for a yes', async () => {
    const ann = await person(found);
    const bob = await person(found);
    const list = await listOf(ann);
    expect((await lookup(ann, bob.email)).status).toBe(200);
    await invitePending(ann, list, bob.email);
    expect((await members(ann, list)).pending![0]!.user?.id).toBe(bob.id);
    expect((await spaceIn(ann, list))?.pendingReady).toBe(true);
    expect(await shares(bob)).toEqual({ shares: [] });
  });
});

describe('inviting someone to a group by email (gpdH6hma)', () => {
  const groupsOf = async (c: Client) =>
    (await (await c.request('/api/groups')).json()) as GroupsResponse;
  async function groupOf(owner: Person) {
    const id = randomUUID();
    const sealedName = Buffer.from('Family').toString('base64');
    expect((await owner.json('/api/groups', 'POST', { id, sealed: sealedName })).status).toBe(204);
    return id;
  }
  const inviteToGroup = (c: Client, group: string, email: string) =>
    c.json(`/api/groups/${group}/pending`, 'POST', { email });

  it('asks the address first, then tells the owner once they said yes', async () => {
    const [ann, bob, cat] = [await person(), await person(), await person()];
    const group = await groupOf(ann);
    // Only the owner invites; the same answer whether the address has an account.
    expect((await inviteToGroup(bob, group, cat.email)).status).toBe(404);
    expect((await (await inviteToGroup(ann, group, bob.email)).json()) as unknown).toEqual({
      via: 'email',
    });
    expect((await inviteToGroup(ann, group, address())).status).toBe(200);
    expect((await inviteToGroup(ann, group, ann.email)).status).toBe(400);
    const before = (await pull(ann)).shares;

    // Bob sees a request (not a list's), Ann sees him by address only.
    const [request] = (await groupsOf(bob)).requests!;
    expect(request).toMatchObject({ groupId: group, from: { id: ann.id, email: ann.email } });
    expect((await shares(bob)).requests).toEqual([]);
    const mine = (await groupsOf(ann)).groups[0]!.pending!;
    expect(mine.map((p) => p.email).sort()).toHaveLength(2);
    expect(mine.find((p) => p.email === bob.email)!.user).toBeUndefined();
    expect((await groupsOf(cat)).requests).toEqual([]);

    expect((await answer(bob, request!.id, 'accept')).status).toBe(204);
    const ready = (await groupsOf(ann)).groups[0]!.pending!.find((p) => p.email === bob.email)!;
    expect(ready.user).toMatchObject({ id: bob.id, publicKey: bob.publicKey });
    // Ann's devices fetch the groups again: the tag changed.
    expect((await pull(ann)).shares).not.toBe(before);

    // Ann's device sends the group invitation: it takes the request's place.
    const res = await ann.json(`/api/groups/${group}/invites`, 'POST', {
      to: bob.id,
      sealed: Buffer.from('\x02Family for Bob').toString('base64'),
      shares: [],
    });
    expect(res.status).toBe(204);
    expect((await groupsOf(ann)).groups[0]!.pending!.map((p) => p.email)).not.toContain(bob.email);
    expect((await groupsOf(bob)).requests).toEqual([]);
    expect((await groupsOf(bob)).invites).toHaveLength(1);
  });

  it('a decline looks like nobody; the owner withdraws; ending the group drops them', async () => {
    const [ann, bob] = [await person(), await person()];
    const group = await groupOf(ann);
    await inviteToGroup(ann, group, bob.email);
    const [request] = (await groupsOf(bob)).requests!;
    expect((await answer(bob, request!.id, 'decline')).status).toBe(204);
    expect((await groupsOf(bob)).requests).toEqual([]);
    const [p] = (await groupsOf(ann)).groups[0]!.pending!;
    expect(p!.user).toBeUndefined();
    // Withdrawn by its owner only.
    expect(
      (await bob.request(`/api/groups/${group}/pending/${p!.id}`, { method: 'DELETE' })).status,
    ).toBe(404);
    expect(
      (await ann.request(`/api/groups/${group}/pending/${p!.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await groupsOf(ann)).groups[0]!.pending).toBeUndefined();
    await inviteToGroup(ann, group, address());
    expect((await ann.request(`/api/groups/${group}`, { method: 'DELETE' })).status).toBe(204);
    const [left] = await sql<{ n: number }[]>`
      select count(*)::int as n from pending_shares where group_id = ${group}`;
    expect(left!.n).toBe(0);
  });

  it('handing the group over drops its invitations by email; they count to its people', async () => {
    const [ann, bob] = [await person(found), await person(found)];
    const group = await groupOf(ann);
    const res = await ann.json(`/api/groups/${group}/invites`, 'POST', {
      to: bob.id,
      sealed: Buffer.from('\x02Family for Bob').toString('base64'),
      shares: [],
    });
    expect(res.status).toBe(204);
    const [invite] = (await groupsOf(bob)).invites;
    expect((await bob.json(`/api/groups/invites/${invite!.id}/accept`, 'POST', {})).status).toBe(
      204,
    );
    // 2 members + 48 by email: full.
    await sql`
      insert into pending_shares (group_id, from_user, email_enc, email_hmac, via, expires_at)
      select ${group}, ${ann.id}, convert_to('x' || n, 'UTF8'), convert_to('h' || n, 'UTF8'),
        'email', now() + interval '1 day'
      from generate_series(1, 48) n`;
    const full = await inviteToGroup(ann, group, address());
    expect(full.status).toBe(409);
    expect(((await full.json()) as { error: string }).error).toBe('group_full');
    // Bob owns it now: Ann's devices noted them, so they go.
    expect((await ann.json(`/api/groups/${group}/owner`, 'POST', { to: bob.id })).status).toBe(204);
    expect((await groupsOf(bob)).groups[0]!.pending).toBeUndefined();
    expect((await inviteToGroup(bob, group, address())).status).toBe(200);
  });

  it('with discovery on, the owner learns a ready account at once', async () => {
    const [ann, bob] = [await person(found), await person(found)];
    const group = await groupOf(ann);
    await inviteToGroup(ann, group, bob.email);
    const [p] = (await groupsOf(ann)).groups[0]!.pending!;
    expect(p!.user?.id).toBe(bob.id);
    expect((await groupsOf(bob)).requests).toBeUndefined();
  });

  it('mails an address without an account a sign-up link that names a group', async () => {
    const ann = await person();
    const group = await groupOf(ann);
    const to = address();
    await inviteToGroup(ann, group, to);
    await settle();
    expect(sent.find((s) => s.to === to)?.subject).toBe(`${ann.email} wants to add you to a group`);
  });
});
