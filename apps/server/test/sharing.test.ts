import { randomUUID } from 'node:crypto';
import {
  MAX_SHARE_SEALED,
  SYNC_PROTOCOL,
  type IncomingShare,
  type MembersResponse,
  type PullResponse,
  type PushResponse,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { MAX_OPEN_KEY_SHARES, removeMember, share, ShareError } from '../src/sharing';
import { PgCounter } from '../src/limits';
import { testConfig, testDataKey } from './env';
import { Client, kemKeyFor, setupApp, type TestApp } from './helpers';

const { app, sql } = setupApp();

async function user(on: TestApp = app) {
  const c = new Client(on);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string; email: string };
  // A made-up public key per user (the server doesn't look inside).
  const publicKey =
    Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';
  return Object.assign(c, { id: me.id, email: me.email, publicKey });
}

const rec = (space: string, id: string) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  // Opaque to the server, but it starts with the record format (3).
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});
const pull = async (c: Client) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as PullResponse;
// Share box v2's first byte (oy3ABmLw), then whatever: opaque to the server.
const sealed = Buffer.from([2, ...Buffer.from('a list key, encrypted for the recipient')]).toString(
  'base64',
);

describe('sharing lists', () => {
  it('shares a list: identity, lookup, invite, accept, sync, remove, leave', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    for (const u of [ann, bob, cy])
      expect((await u.json('/api/identity', 'PUT', { publicKey: u.publicKey })).status).toBe(204);
    // Same keys again are fine; another one isn't (they're derived from the master key).
    expect((await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey })).status).toBe(204);
    expect((await ann.json('/api/identity', 'PUT', { publicKey: bob.publicKey })).status).toBe(409);
    expect(
      (
        await ann.json('/api/identity', 'PUT', {
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor(bob.publicKey),
        })
      ).status,
    ).toBe(409);

    const list = randomUUID();
    const push = await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    expect(((await push.json()) as PushResponse).accepted).toHaveLength(1);

    // Lookup by email (any case), not yourself.
    const found = await ann.request(
      `/api/users?email=${encodeURIComponent(bob.email.toUpperCase())}`,
    );
    expect(await found.json()).toEqual({
      id: bob.id,
      email: bob.email,
      publicKey: bob.publicKey,
      kemPublicKey: kemKeyFor(bob.publicKey),
    });
    expect((await ann.request(`/api/users?email=${ann.email}`)).status).toBe(404);

    // Only the owner invites; Bob sees the invitation with Ann's key.
    expect(
      (await bob.json(`/api/spaces/${list}/shares`, 'POST', { to: cy.id, kind: 'invite', sealed }))
        .status,
    ).toBe(403);
    const invite = { to: bob.id, kind: 'invite', sealed };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', invite)).status).toBe(204);
    const members = async (c: Client) =>
      (await (await c.request(`/api/spaces/${list}/members`)).json()) as MembersResponse;
    expect((await members(ann)).invited.map((u) => u.id)).toEqual([bob.id]);
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(shares).toEqual([
      {
        id: expect.any(String),
        spaceId: list,
        kind: 'invite',
        sealed,
        from: {
          id: ann.id,
          email: ann.email,
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor(ann.publicKey),
          agentOf: null,
        },
      },
    ]);
    // Not a member yet: the list's records stay out of reach.
    expect((await pull(bob)).spaces.some((s) => s.id === list)).toBe(false);

    expect(
      (await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' })).status,
    ).toBe(204);
    const bobSpace = (await pull(bob)).spaces.find((s) => s.id === list);
    expect(bobSpace).toEqual({
      id: list,
      kind: 'list',
      role: 'editor',
      members: 2,
      membersTag: expect.any(String),
      owner: ann.id,
    });
    expect((await pull(bob)).records.some((r) => r.id === list)).toBe(true);
    expect((await members(bob)).members.map((m) => [m.id, m.role])).toEqual([
      [ann.id, 'owner'],
      [bob.id, 'editor'],
    ]);
    // Bob can write; he can't delete the list or invite.
    const write = await bob.json('/api/sync/push', 'POST', { records: [rec(list, randomUUID())] });
    expect(((await write.json()) as PushResponse).accepted).toHaveLength(1);
    const del = await bob.json('/api/sync/push', 'POST', { records: [], delete_spaces: [list] });
    expect(((await del.json()) as PushResponse).refused).toEqual([list]);
    expect((await pull(bob)).spaces.some((s) => s.id === list)).toBe(true);
    // A new key version goes to members only.
    const key = (to: string) =>
      ann.json(`/api/spaces/${list}/shares`, 'POST', { to, kind: 'key', sealed });
    expect((await key(cy.id)).status).toBe(409);
    expect((await key(bob.id)).status).toBe(204);
    // An invitation or key carries every key version of the list (A57iWmtk): up to 32 KiB.
    const big = (n: number) =>
      ann.json(`/api/spaces/${list}/shares`, 'POST', {
        to: bob.id,
        kind: 'key',
        sealed: Buffer.alloc((n / 4) * 3, 2).toString('base64'),
      });
    expect((await big(MAX_SHARE_SEALED)).status).toBe(204);
    expect((await big(MAX_SHARE_SEALED + 4)).status).toBe(400);

    // Ann removes Bob: his pending key goes too, and the list drops out of his pulls.
    expect(
      (await ann.request(`/api/spaces/${list}/members/${bob.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await pull(bob)).spaces.some((s) => s.id === list)).toBe(false);
    expect(((await (await bob.request('/api/shares')).json()) as { shares: [] }).shares).toEqual(
      [],
    );

    // Cy joins, then leaves; the owner can't leave.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: cy.id, kind: 'invite', sealed });
    const cyShares = (await (await cy.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    await cy.request(`/api/shares/${cyShares.shares[0]!.id}/accept`, { method: 'POST' });
    expect(
      (await cy.request(`/api/spaces/${list}/members/${ann.id}`, { method: 'DELETE' })).status,
    ).toBe(403);
    expect(
      (await cy.request(`/api/spaces/${list}/members/${cy.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect(
      (await ann.request(`/api/spaces/${list}/members/${ann.id}`, { method: 'DELETE' })).status,
    ).toBe(400);
    // Strangers see nothing.
    expect((await bob.request(`/api/spaces/${list}/members`)).status).toBe(404);
  });

  it('hands a list to another member: roles swap, the new owner removes and rotates', async () => {
    const [ann, bob, cy, dee] = [await user(), await user(), await user(), await user()];
    for (const u of [ann, bob, cy, dee])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    for (const u of [bob, cy]) {
      await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: u.id, kind: 'invite', sealed });
      const { shares } = (await (await u.request('/api/shares')).json()) as {
        shares: IncomingShare[];
      };
      await u.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    }
    // One of Ann's agents is in it too.
    const agentRes = await ann.json('/api/agents', 'POST', { publicKey: ann.publicKey });
    const agent = ((await agentRes.json()) as { id: string }).id;
    await sql`insert into space_members (space_id, user_id, role) values (${list}, ${agent}, 'editor')`;

    const owner = (c: Client, to: string, space: string = list) =>
      c.json(`/api/spaces/${space}/owner`, 'POST', { protocol: SYNC_PROTOCOL, to });
    const roles = async (c: Client) =>
      ((await (await c.request(`/api/spaces/${list}/members`)).json()) as MembersResponse).members
        .map((m) => [m.id, m.role])
        .sort();

    // Only the owner, only to a person in the list.
    expect((await owner(bob, cy.id)).status).toBe(403);
    expect((await owner(dee, bob.id)).status).toBe(404);
    expect((await owner(ann, dee.id)).status).toBe(409);
    expect((await owner(ann, ann.id)).status).toBe(400);
    expect((await owner(ann, agent)).status).toBe(403);
    expect((await owner(ann, bob.id, ann.id)).status).toBe(404); // the personal space
    expect((await ann.json(`/api/spaces/${list}/owner`, 'POST', { to: 'x' })).status).toBe(400);
    // An app that doesn't say its protocol (one from before owner records hands a list over
    // without telling the members first) is told to update, and nothing changes (uzCAxe9z).
    for (const body of [{ to: bob.id }, { protocol: SYNC_PROTOCOL - 1, to: bob.id }]) {
      const old = await ann.json(`/api/spaces/${list}/owner`, 'POST', body);
      expect([old.status, await old.json()]).toEqual([426, { error: 'update' }]);
    }
    expect((await pull(ann)).spaces.find((s) => s.id === list)?.role).toBe('owner');

    expect((await owner(ann, bob.id)).status).toBe(204);
    expect(await roles(cy)).toEqual(
      [
        [ann.id, 'editor'],
        [bob.id, 'owner'],
        [cy.id, 'editor'],
        [agent, 'editor'],
      ].sort(),
    );
    expect((await pull(bob)).spaces.find((s) => s.id === list)?.role).toBe('owner');
    expect((await pull(ann)).spaces.find((s) => s.id === list)?.role).toBe('editor');

    // Ann has the rights of an editor now: she can't hand it back, remove anyone or delete it,
    // and she may leave.
    expect((await owner(ann, bob.id)).status).toBe(403);
    expect(
      (await ann.request(`/api/spaces/${list}/members/${cy.id}`, { method: 'DELETE' })).status,
    ).toBe(403);
    const del = await ann.json('/api/sync/push', 'POST', { records: [], delete_spaces: [list] });
    expect(((await del.json()) as PushResponse).refused).toEqual([list]);

    // Bob removes Ann's agent and sends a new key version to whoever stays; Ann gets hers.
    expect(
      (await bob.request(`/api/spaces/${list}/members/${agent}`, { method: 'DELETE' })).status,
    ).toBe(204);
    const key2 = { ...rec(list, randomUUID()), key_id: `${list}:2` };
    expect(
      (
        (await (
          await bob.json('/api/sync/push', 'POST', { records: [key2] })
        ).json()) as PushResponse
      ).accepted,
    ).toHaveLength(1);
    for (const u of [ann, cy])
      expect(
        (await bob.json(`/api/spaces/${list}/shares`, 'POST', { to: u.id, kind: 'key', sealed }))
          .status,
      ).toBe(204);
    expect(
      (await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: cy.id, kind: 'key', sealed }))
        .status,
    ).toBe(403);
    const annShares = (await (await ann.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(annShares.shares.map((x) => [x.kind, x.from.id])).toEqual([['key', bob.id]]);
    // The owner can't leave, the old one can.
    expect(
      (await bob.request(`/api/spaces/${list}/members/${bob.id}`, { method: 'DELETE' })).status,
    ).toBe(400);
    expect(
      (await ann.request(`/api/spaces/${list}/members/${ann.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
  });

  it('marks a list for a new key whenever someone who held it goes (YVQr8X52)', async () => {
    const [ann, bob, cy, dan, eve, fay] = [
      await user(),
      await user(),
      await user(),
      await user(),
      await user(),
      await user(),
    ];
    for (const u of [ann, bob, cy, dan, eve, fay])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const invite = (to: string) =>
      ann.json(`/api/spaces/${list}/shares`, 'POST', { to, kind: 'invite', sealed });
    const shareOf = async (c: Client) =>
      ((await (await c.request('/api/shares')).json()) as { shares: IncomingShare[] }).shares[0]!;
    for (const u of [bob, cy, fay]) {
      await invite(u.id);
      await u.request(`/api/shares/${(await shareOf(u)).id}/accept`, { method: 'POST' });
    }
    await invite(dan.id);
    await invite(eve.id);
    const mark = async (c: Client = ann) =>
      (await pull(c)).spaces.find((sp) => sp.id === list)!.rekey;
    const remove = async (by: Client, who: string) =>
      (await by.request(`/api/spaces/${list}/members/${who}`, { method: 'DELETE' })).status;
    const clear = async (seen: string) =>
      (await ann.request(`/api/spaces/${list}/rekey?seen=${seen}`, { method: 'DELETE' })).status;
    expect(await mark()).toBeUndefined();

    // Ann removes Bob: her app clears the mark once it made the new key (rekeyLists if it
    // stopped before). Only the owner sees it.
    expect(await remove(ann, bob.id)).toBe(204);
    const removed = (await mark())!;
    expect(removed).toEqual(expect.any(String));
    expect(await mark(fay)).toBeUndefined();
    expect(await clear(removed)).toBe(204);
    // Cy leaves: before, nothing marked it, and no new key shut him out.
    expect(await remove(cy, cy.id)).toBe(204);
    const left = (await mark())!;
    expect(left > removed).toBe(true);
    expect(await clear(left)).toBe(204);

    // A withdrawn invitation: Dan could open it.
    expect(await remove(ann, dan.id)).toBe(204);
    expect(await clear((await mark())!)).toBe(204);
    // A declined one: so could Eve.
    const declined = await eve.request(`/api/shares/${(await shareOf(eve)).id}`, {
      method: 'DELETE',
    });
    expect(declined.status).toBe(204);
    expect(await clear((await mark())!)).toBe(204);

    // A dropped key (the member stays) and someone who was never in it: nothing to make new.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: fay.id, kind: 'key', sealed });
    const dropped = await fay.request(`/api/shares/${(await shareOf(fay)).id}`, {
      method: 'DELETE',
    });
    expect(dropped.status).toBe(204);
    expect(await remove(ann, eve.id)).toBe(204);
    expect(await mark()).toBeUndefined();
  });

  it('declines an invitation, and the personal space is never shared', async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect((await bob.request(`/api/shares/${shares[0]!.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await pull(bob)).spaces.some((s) => s.id === list)).toBe(false);
    const personal = await ann.json(`/api/spaces/${ann.id}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed,
    });
    expect(personal.status).toBe(403);
  });

  it("pulls tag the shares and each space's members, so clients ask only when they change", async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    for (const u of [ann, bob, cy])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const tags = async (c: Client) => {
      const p = await pull(c);
      return { shares: p.shares, members: p.spaces.find((s) => s.id === list)?.membersTag };
    };
    const none = await tags(bob);
    expect(none.shares).toBe('');
    const alone = (await tags(ann)).members;
    expect(alone).toBeUndefined(); // not shared: no members to ask for

    // An invitation: Bob's shares tag changes; a write to the list changes neither tag.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    const invited = await tags(bob);
    expect(invited.shares).toMatch(/^[0-9a-f]{12}$/);
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, randomUUID())] });
    expect(await tags(bob)).toEqual(invited);
    expect((await tags(ann)).members).toBe(alone);
    // Sent again (it replaces the first): changed.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    expect((await tags(bob)).shares).not.toBe(invited.shares);

    // Accepted: no shares left, and the list's members changed, for both of them.
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    const joined = await tags(bob);
    expect(joined.shares).toBe('');
    expect(joined.members).not.toBe(alone);
    expect((await tags(ann)).members).toBe(joined.members);

    // Cy in, Bob out: still two members, but not the same ones.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: cy.id, kind: 'invite', sealed });
    const cyShares = (await (await cy.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    await cy.request(`/api/shares/${cyShares.shares[0]!.id}/accept`, { method: 'POST' });
    await ann.request(`/api/spaces/${list}/members/${bob.id}`, { method: 'DELETE' });
    const swapped = await tags(ann);
    expect((await pull(ann)).spaces.find((s) => s.id === list)?.members).toBe(2);
    expect(swapped.members).not.toBe(joined.members);
  });

  it('profiles: one space per user, its key goes out as a profile share, read only', async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const space = async (c: Client) =>
      ((await (await c.json('/api/profile/space', 'POST', {})).json()) as { id: string }).id;
    const profile = await space(ann);
    expect(await space(ann)).toBe(profile);
    expect(await space(bob)).not.toBe(profile);
    const write = await ann.json('/api/sync/push', 'POST', { records: [rec(profile, profile)] });
    expect(((await write.json()) as PushResponse).accepted).toHaveLength(1);

    // Only as a profile share; a list can't be shared that way.
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    expect(
      (
        await ann.json(`/api/spaces/${profile}/shares`, 'POST', {
          to: bob.id,
          kind: 'invite',
          sealed,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await ann.json(`/api/spaces/${list}/shares`, 'POST', {
          to: bob.id,
          kind: 'profile',
          sealed,
        })
      ).status,
    ).toBe(400);
    // Bob is in Ann's list (a profile goes only to them).
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    const [inv] = await sql<
      { id: string }[]
    >`select id from space_shares where to_user = ${bob.id}`;
    await bob.request(`/api/shares/${inv!.id}/accept`, { method: 'POST' });
    const share = { to: bob.id, kind: 'profile', sealed };
    expect((await ann.json(`/api/spaces/${profile}/shares`, 'POST', share)).status).toBe(204);
    // Sent again (another device): still one.
    expect((await ann.json(`/api/spaces/${profile}/shares`, 'POST', share)).status).toBe(204);
    // Several devices at once: no unique-index race.
    const together = await Promise.all(
      Array.from({ length: 5 }, () => ann.json(`/api/spaces/${profile}/shares`, 'POST', share)),
    );
    expect(together.map((r) => r.status)).toEqual([204, 204, 204, 204, 204]);
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(shares.map((x) => [x.kind, x.spaceId])).toEqual([['profile', profile]]);
    expect(
      (await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' })).status,
    ).toBe(204);
    const bobPull = await pull(bob);
    expect(bobPull.spaces.find((s) => s.id === profile)).toMatchObject({
      kind: 'profile',
      role: 'viewer',
    });
    expect(bobPull.records.map((r) => r.id)).toContain(profile);
    // Bob reads it but can't write it.
    const bobWrite = await bob.json('/api/sync/push', 'POST', {
      records: [{ ...rec(profile, randomUUID()) }],
    });
    expect(bobWrite.status).toBe(403);
    const m = (await (
      await ann.request(`/api/spaces/${profile}/members`)
    ).json()) as MembersResponse;
    expect(m.members.map((x) => [x.id, x.role])).toEqual([
      [ann.id, 'owner'],
      [bob.id, 'viewer'],
    ]);
    // Ann takes it back.
    expect(
      (await ann.request(`/api/spaces/${profile}/members/${bob.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await pull(bob)).spaces.some((s) => s.id === profile)).toBe(false);
  });

  it('a profile goes only to someone in a list with its owner', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    for (const u of [ann, bob, cy])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const space = async (c: Client) =>
      ((await (await c.json('/api/profile/space', 'POST', {})).json()) as { id: string }).id;
    const [annProfile, bobProfile] = [await space(ann), await space(bob)];
    const send = async (from: Client, profile: string, to: { id: string }) => {
      const res = await from.json(`/api/spaces/${profile}/shares`, 'POST', {
        to: to.id,
        kind: 'profile',
        sealed,
      });
      return res.status === 204
        ? 204
        : [res.status, ((await res.json()) as { error: string }).error];
    };
    // A stranger can't make Bob a viewer of whatever her profile space holds.
    expect(await send(ann, annProfile, bob)).toEqual([403, 'no_shared_list']);
    expect(await sql`select 1 from space_shares where to_user = ${bob.id}`).toHaveLength(0);
    // Invited to Ann's list isn't enough: Bob never agreed to anything yet.
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const invite = { to: bob.id, kind: 'invite', sealed };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', invite)).status).toBe(204);
    expect(await send(ann, annProfile, bob)).toEqual([403, 'no_shared_list']);
    expect(await send(bob, bobProfile, ann)).toEqual([403, 'no_shared_list']);
    expect(
      await sql`select 1 from space_shares where kind = 'profile' and to_user in ${sql([ann.id, bob.id])}`,
    ).toHaveLength(0);
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    const inv = shares.find((s) => s.kind === 'invite')!;
    expect((await bob.request(`/api/shares/${inv.id}/accept`, { method: 'POST' })).status).toBe(
      204,
    );
    // Members of the same list: both ways.
    expect(await send(ann, annProfile, bob)).toBe(204);
    expect(await send(bob, bobProfile, ann)).toBe(204);
    // Cy shares nothing with either.
    expect(await send(ann, annProfile, cy)).toEqual([403, 'no_shared_list']);
    expect(await send(bob, bobProfile, cy)).toEqual([403, 'no_shared_list']);
    // Gone from the list: no more.
    await ann.request(`/api/spaces/${list}/members/${bob.id}`, { method: 'DELETE' });
    expect(await send(ann, annProfile, bob)).toEqual([403, 'no_shared_list']);
  });

  it('keeps a few open key shares per member, not every one sent', async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    const [inv] = await sql<
      { id: string }[]
    >`select id from space_shares where to_user = ${bob.id}`;
    await bob.request(`/api/shares/${inv!.id}/accept`, { method: 'POST' });
    // Bob's app never takes them: each one would stay, up to 32 KiB, outside every quota.
    for (let i = 0; i < 25; i++) {
      const key = {
        to: bob.id,
        kind: 'key',
        sealed: Buffer.from(`\x02key ${i}`).toString('base64'),
      };
      expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', key)).status).toBe(204);
    }
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    const keys = shares.filter((s) => s.kind === 'key');
    expect(keys).toHaveLength(MAX_OPEN_KEY_SHARES);
    // The newest are the ones kept.
    expect(Buffer.from(keys.at(-1)!.sealed, 'base64').toString()).toBe('\x02key 24');
    expect(Buffer.from(keys[0]!.sealed, 'base64').toString()).toBe(
      `\x02key ${25 - MAX_OPEN_KEY_SHARES}`,
    );
  });

  it("an editor's invitation sent while the owner removes them doesn't stay", async () => {
    const [ann, eve, carl] = [await user(), await user(), await user()];
    for (const u of [ann, eve, carl])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: eve.id, kind: 'invite', sealed });
    const [inv] = await sql<
      { id: string }[]
    >`select id from space_shares where to_user = ${eve.id}`;
    await eve.request(`/api/shares/${inv!.id}/accept`, { method: 'POST' });
    // Someone else holds the list for a moment; the removal waits first, Eve's invitation of her
    // second account (Carl) after it.
    const waiting = async (n: number) => {
      for (;;) {
        const [row] = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and query like '%from spaces where id = $1 for update%'`;
        if (row!.n >= n) return;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const holder = await sql.reserve();
    await holder`begin`;
    await holder`select 1 from spaces where id = ${list} for update`;
    const removing = removeMember(sql, list, ann.id, eve.id);
    await waiting(1);
    const sharing = share(sql, list, eve.id, { to: carl.id, kind: 'invite', sealed }).then(
      () => 'shared',
      (err: ShareError) => err.code,
    );
    await waiting(2);
    await holder`commit`;
    holder.release();
    await removing;
    expect(await sharing).toBe('not_owner');
    expect(await sql`select 1 from space_shares where to_user = ${carl.id}`).toHaveLength(0);
  });

  it('profile shares have a daily limit per sender', async () => {
    const limited = createApp({ config: { ...testConfig, limits: { profileShares: 2 } }, sql });
    const ann = await user(limited);
    const people = [await user(limited), await user(limited), await user(limited)];
    for (const u of [ann, ...people])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    for (const p of people) {
      await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: p.id, kind: 'invite', sealed });
      const { shares } = (await (await p.request('/api/shares')).json()) as {
        shares: IncomingShare[];
      };
      await p.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    }
    const profile = (
      (await (await ann.json('/api/profile/space', 'POST', {})).json()) as { id: string }
    ).id;
    const statuses = [];
    for (const p of people)
      statuses.push(
        (
          await ann.json(`/api/spaces/${profile}/shares`, 'POST', {
            to: p.id,
            kind: 'profile',
            sealed,
          })
        ).status,
      );
    expect(statuses).toEqual([204, 204, 429]);
  });
});

describe('viewers (6p0xZrPZ)', () => {
  it('joins a list read only when invited to watch, and the owner switches roles', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    for (const u of [ann, bob, cy])
      expect((await u.json('/api/identity', 'PUT', { publicKey: u.publicKey })).status).toBe(204);
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const shares = (path: string, body: object, c: Client = ann) => c.json(path, 'POST', body);
    // Only an invitation carries a role.
    expect(
      (
        await shares(`/api/spaces/${list}/shares`, {
          to: bob.id,
          kind: 'key',
          sealed,
          role: 'viewer',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await shares(`/api/spaces/${list}/shares`, {
          to: bob.id,
          kind: 'invite',
          sealed,
          role: 'viewer',
        })
      ).status,
    ).toBe(204);
    const members = async (c: Client) =>
      (await (await c.request(`/api/spaces/${list}/members`)).json()) as MembersResponse;
    expect((await members(ann)).invited).toEqual([
      expect.objectContaining({ id: bob.id, role: 'viewer' }),
    ]);
    const { shares: incoming } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(incoming).toEqual([expect.objectContaining({ kind: 'invite', role: 'viewer' })]);
    await bob.request(`/api/shares/${incoming[0]!.id}/accept`, { method: 'POST' });
    expect((await pull(bob)).spaces.find((s) => s.id === list)?.role).toBe('viewer');
    // A viewer reads it, writes nothing and invites nobody.
    expect((await pull(bob)).records.some((r) => r.id === list)).toBe(true);
    const write = await bob.json('/api/sync/push', 'POST', { records: [rec(list, randomUUID())] });
    expect(write.status).toBe(403);
    expect(
      (await shares(`/api/spaces/${list}/shares`, { to: cy.id, kind: 'invite', sealed }, bob))
        .status,
    ).toBe(403);

    // The owner makes Bob an editor, then a viewer again; nobody else may.
    const setRole = (c: Client, who: string, role: string) =>
      c.json(`/api/spaces/${list}/members/${who}`, 'PUT', { role });
    expect((await setRole(bob, bob.id, 'editor')).status).toBe(400);
    expect((await setRole(ann, ann.id, 'viewer')).status).toBe(400);
    expect((await setRole(ann, bob.id, 'owner')).status).toBe(400);
    expect((await setRole(ann, cy.id, 'viewer')).status).toBe(409);
    expect((await setRole(ann, bob.id, 'editor')).status).toBe(204);
    const now = await bob.json('/api/sync/push', 'POST', { records: [rec(list, randomUUID())] });
    expect(((await now.json()) as PushResponse).accepted).toHaveLength(1);
    expect((await setRole(ann, bob.id, 'viewer')).status).toBe(204);
    expect((await pull(bob)).spaces.find((s) => s.id === list)?.role).toBe('viewer');
    expect((await setRole(bob, ann.id, 'viewer')).status).toBe(403);

    // An invitation's role changes too; plain invitations stay editors.
    await shares(`/api/spaces/${list}/shares`, { to: cy.id, kind: 'invite', sealed });
    expect((await members(ann)).invited).toEqual([
      expect.not.objectContaining({ role: expect.anything() }),
    ]);
    expect((await setRole(ann, cy.id, 'viewer')).status).toBe(204);
    expect((await members(ann)).invited).toEqual([
      expect.objectContaining({ id: cy.id, role: 'viewer' }),
    ]);
    // A viewer leaves like anyone.
    expect(
      (await bob.request(`/api/spaces/${list}/members/${bob.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
  });
});

describe('roles and invitations (xqd1w7ju, 9aexvhIh)', () => {
  const invite = (c: Client, list: string, to: string, role?: 'viewer') =>
    c.json(`/api/spaces/${list}/shares`, 'POST', {
      to,
      kind: 'invite',
      sealed,
      ...(role ? { role } : {}),
    });
  const incomingOf = async (c: Client) =>
    ((await (await c.request('/api/shares')).json()) as { shares: IncomingShare[] }).shares;
  async function people(n: number) {
    const all = [];
    for (let i = 0; i < n; i++) {
      const u = await user();
      expect((await u.json('/api/identity', 'PUT', { publicKey: u.publicKey })).status).toBe(204);
      all.push(u);
    }
    return all;
  }
  async function listWithEditor() {
    type U = Awaited<ReturnType<typeof user>>;
    const [ann, bob, cy, dee] = (await people(4)) as [U, U, U, U];
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    expect((await invite(ann, list, bob.id)).status).toBe(204);
    const [inv] = await incomingOf(bob);
    expect((await bob.request(`/api/shares/${inv!.id}/accept`, { method: 'POST' })).status).toBe(
      204,
    );
    return { ann, bob, cy, dee, list };
  }

  it('an editor made a viewer: the invitations they sent go, so nobody joins through them', async () => {
    const { ann, bob, cy, list } = await listWithEditor();
    expect((await invite(bob, list, cy.id)).status).toBe(204);
    // And one for an address without an account yet (pending-shares.ts), as the app makes it.
    await sql`insert into pending_shares (space_id, from_user, email_enc, email_hmac, via,
        expires_at)
      select ${list}, ${bob.id}, email_enc, email_hmac, 'admin', now() + interval '1 day'
      from users where id = ${ann.id}`;
    expect((await incomingOf(cy)).map((s) => s.spaceId)).toEqual([list]);
    expect(
      (await ann.json(`/api/spaces/${list}/members/${bob.id}`, 'PUT', { role: 'viewer' })).status,
    ).toBe(204);
    expect(await incomingOf(cy)).toEqual([]);
    expect(
      await sql`select 1 from pending_shares where space_id = ${list} and from_user = ${bob.id}`,
    ).toHaveLength(0);
    // Cy could open the list's key: a new one, as for any withdrawn invitation.
    expect((await pull(ann)).spaces.find((s) => s.id === list)?.rekey).toBeDefined();
    // One still stored from before (sent by someone who only watches now) is neither shown
    // nor accepted.
    const [old] = await sql<{ id: string }[]>`
      insert into space_shares (space_id, from_user, to_user, kind, sealed)
      values (${list}, ${bob.id}, ${cy.id}, 'invite', ${sealed}) returning id`;
    const tagBefore = (await pull(cy)).shares;
    expect(await incomingOf(cy)).toEqual([]);
    expect((await cy.request(`/api/shares/${old!.id}/accept`, { method: 'POST' })).status).toBe(
      404,
    );
    expect((await pull(cy)).spaces.some((s) => s.id === list)).toBe(false);
    await sql`delete from space_shares where id = ${old!.id}`;
    expect((await pull(cy)).shares).toBe(tagBefore);
    // Made an editor again, Bob invites again like anyone.
    expect(
      (await ann.json(`/api/spaces/${list}/members/${bob.id}`, 'PUT', { role: 'editor' })).status,
    ).toBe(204);
    expect((await invite(bob, list, cy.id)).status).toBe(204);
    expect(await incomingOf(cy)).toHaveLength(1);
  });

  it("an editor's invitation leaves the owner's in place: invited to watch, they join to watch", async () => {
    const { ann, bob, cy, dee, list } = await listWithEditor();
    expect((await invite(ann, list, cy.id, 'viewer')).status).toBe(204);
    expect((await invite(bob, list, cy.id)).status).toBe(204);
    const [inv, ...more] = await incomingOf(cy);
    expect(more).toEqual([]);
    expect(inv).toMatchObject({ role: 'viewer', from: { id: ann.id } });
    await cy.request(`/api/shares/${inv!.id}/accept`, { method: 'POST' });
    expect((await pull(cy)).spaces.find((s) => s.id === list)?.role).toBe('viewer');
    // Bob's own invitation he sends again (another device) and the owner's replaces his.
    expect((await invite(bob, list, dee.id)).status).toBe(204);
    expect((await invite(bob, list, dee.id)).status).toBe(204);
    expect(await incomingOf(dee)).toEqual([
      expect.objectContaining({ from: expect.objectContaining({ id: bob.id }) }),
    ]);
    expect((await invite(ann, list, dee.id, 'viewer')).status).toBe(204);
    expect(await incomingOf(dee)).toEqual([
      expect.objectContaining({ role: 'viewer', from: expect.objectContaining({ id: ann.id }) }),
    ]);
  });

  it("someone's profile shows its viewers no count of the owner's contacts, nor when it changes", async () => {
    const [ann, ...others] = await people(3);
    const profile = (
      (await (await ann!.json('/api/profile/space', 'POST', {})).json()) as { id: string }
    ).id;
    for (const u of others) {
      const list = randomUUID();
      await ann!.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
      await invite(ann!, list, u!.id);
      const [inv] = await incomingOf(u!);
      await u!.request(`/api/shares/${inv!.id}/accept`, { method: 'POST' });
      await ann!.json(`/api/spaces/${profile}/shares`, 'POST', {
        to: u!.id,
        kind: 'profile',
        sealed,
      });
      const [p] = (await incomingOf(u!)).filter((s) => s.kind === 'profile');
      await u!.request(`/api/shares/${p!.id}/accept`, { method: 'POST' });
    }
    const seen = async (c: Client) => (await pull(c)).spaces.find((s) => s.id === profile);
    expect(await seen(ann!)).toMatchObject({ members: 3, membersTag: expect.any(String) });
    const before = await seen(others[0]!);
    expect(before).toMatchObject({ kind: 'profile', role: 'viewer', members: 2 });
    expect(before).not.toHaveProperty('membersTag');
    // One of them goes: nothing changes for the other.
    await ann!.request(`/api/spaces/${profile}/members/${others[1]!.id}`, { method: 'DELETE' });
    expect(await seen(others[0]!)).toEqual(before);
  });
});

describe('invitation emails', () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const withMailSend = async (to: string, subject: string, text: string) => {
    sent.push({ to, subject, text });
  };
  const withMail = createApp({ config: testConfig, sql, mail: withMailSend });
  const settle = () => new Promise((r) => setTimeout(r, 20)); // sending isn't awaited

  it('emails the invitee, without the list, and only for invitations, a few times', async () => {
    const [ann, bob] = [await user(withMail), await user(withMail)];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    await sql`update users set locale = 'de' where id = ${bob.id}`;
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });

    const invite = { to: bob.id, kind: 'invite', sealed };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', invite)).status).toBe(204);
    await settle();
    const mails = () => sent.filter((m) => m.to === bob.email);
    expect(mails()).toHaveLength(1);
    expect(mails()[0]!.subject).toBe(`${ann.email} hat dich zu einer Liste eingeladen`);
    expect(mails()[0]!.text).toContain('http://');

    // Inviting again (it replaces the invitation): at most 5 emails an hour.
    for (let i = 0; i < 6; i++) await ann.json(`/api/spaces/${list}/shares`, 'POST', invite);
    await settle();
    expect(mails()).toHaveLength(5);

    // New keys for members don't email.
    const before = sent.length;
    const accepted = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    await bob.request(`/api/shares/${accepted.shares[0]!.id}/accept`, { method: 'POST' });
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'key', sealed });
    await settle();
    expect(sent.length).toBe(before);
  });

  it('counts them per invitee from anyone, under a key that names nobody else (HS7FANsw)', async () => {
    const counter = new PgCounter(sql);
    const counted = createApp({ config: testConfig, sql, counter, mail: withMailSend });
    const [ann, cy, bob] = [await user(counted), await user(counted), await user(counted)];
    for (const u of [ann, cy, bob])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const [anns, cys] = [randomUUID(), randomUUID()];
    await ann.json('/api/sync/push', 'POST', { records: [rec(anns, anns)] });
    await cy.json('/api/sync/push', 'POST', { records: [rec(cys, cys)] });
    const invite = { to: bob.id, kind: 'invite', sealed };
    for (let i = 0; i < 3; i++) {
      expect((await ann.json(`/api/spaces/${anns}/shares`, 'POST', invite)).status).toBe(204);
      expect((await cy.json(`/api/spaces/${cys}/shares`, 'POST', invite)).status).toBe(204);
    }
    await settle();
    // Two people inviting Bob over and over: 5 emails in all, not 3 from each.
    expect(sent.filter((m) => m.to === bob.email)).toHaveLength(5);
    // A dump of rate_limits can't confirm who invited Bob: one row for him, none per pair.
    const hash = (key: string) => testDataKey.lookup('limit', key);
    const keys = [
      `invite-mail:${bob.id}`,
      `invite-mail:${ann.id}:${bob.id}`,
      `invite-mail:${cy.id}:${bob.id}`,
    ];
    const rows = await sql<{ key: Buffer; count: number }[]>`
      select key, count from rate_limits where key = any(${keys.map(hash)}::bytea[])`;
    expect(rows).toEqual([{ key: hash(keys[0]!), count: 6 }]);
  });

  it("writes in the language the invitee's app last started in (GET /api/me?locale=)", async () => {
    const [ann, bob] = [await user(withMail), await user(withMail)];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const invite = async () => {
      const res = await ann.json(`/api/spaces/${list}/shares`, 'POST', {
        to: bob.id,
        kind: 'invite',
        sealed,
      });
      expect(res.status).toBe(204);
      await settle();
      return sent.filter((m) => m.to === bob.email).at(-1)!.subject;
    };

    // Bob never turned on reminder emails; his app runs in German.
    expect((await bob.request('/api/me?locale=de')).status).toBe(200);
    expect(await invite()).toBe(`${ann.email} hat dich zu einer Liste eingeladen`);
    // A language the server doesn't know, or none (an older app, the CLI), changes nothing.
    expect((await bob.request('/api/me?locale=fr')).status).toBe(200);
    expect((await bob.request('/api/me')).status).toBe(200);
    expect(await invite()).toBe(`${ann.email} hat dich zu einer Liste eingeladen`);
    // He switched the app to English.
    await bob.request('/api/me?locale=en');
    expect(await invite()).toBe(`${ann.email} invited you to a list`);
  });

  it('says "invites you to watch" for a viewer invitation (6p0xZrPZ)', async () => {
    const [ann, bob] = [await user(withMail), await user(withMail)];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const res = await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed,
      role: 'viewer',
    });
    expect(res.status).toBe(204);
    await settle();
    const mail = sent.filter((m) => m.to === bob.email).at(-1)!;
    expect(mail.subject).toBe(`${ann.email} invited you to watch`);
    expect(mail.text).toContain("you can't check in or change it");
    // In German too, as his app runs
    expect((await bob.request('/api/me?locale=de')).status).toBe(200);
    await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed,
      role: 'viewer',
    });
    await settle();
    expect(sent.filter((m) => m.to === bob.email).at(-1)!.subject).toBe(
      `${ann.email} lädt dich zum Zuschauen ein`,
    );
  });
});

describe('the identity reset (M51bVT2d)', () => {
  it('an app from before it can’t register its old key; one that says the protocol can', async () => {
    const ann = await user();
    for (const protocol of [undefined, SYNC_PROTOCOL - 1]) {
      const res = await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey, protocol });
      expect(res.status).toBe(426);
      expect(await res.json()).toEqual({ error: 'update' });
    }
    expect((await sql`select 1 from user_keys where user_id = ${ann.id}`).length).toBe(0);
    expect((await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey })).status).toBe(204);
  });

  it('pulls say which keys the server holds', async () => {
    const ann = await user();
    expect((await pull(ann)).identity).toBe(2);
  });

  it('an invitation from before the reset is flagged for its sender once both have a key again, until sent again', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    for (const u of [ann, bob, cy])
      await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    for (const to of [bob.id, cy.id])
      await ann.json(`/api/spaces/${list}/shares`, 'POST', { to, kind: 'invite', sealed });
    const resend = async (c: Client) =>
      (await pull(c)).spaces.find((s) => s.id === list)?.resend ?? false;
    expect(await resend(ann)).toBe(false);

    // Migration 037, for these three: their keys go, invitations stay.
    await sql`delete from user_keys where user_id in ${sql([ann.id, bob.id, cy.id])}`;
    // Nobody has a key yet: nothing to send to.
    expect(await resend(ann)).toBe(false);
    ann.publicKey = ann.publicKey.replace(/^./, 'n');
    await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey });
    expect(await resend(ann)).toBe(false);
    // Bob registers his new key: Ann's app is told to send his invitation again.
    bob.publicKey = bob.publicKey.replace(/^./, 'n');
    await bob.json('/api/identity', 'PUT', { publicKey: bob.publicKey });
    expect(await resend(ann)).toBe(true);
    // Only the sender is told.
    expect((await pull(bob)).spaces.find((s) => s.id === list)).toBeUndefined();
    // The invitation still shows, with Ann's new key; Cy's (no key yet) isn't listed.
    const members = (await (
      await ann.request(`/api/spaces/${list}/members`)
    ).json()) as MembersResponse;
    expect(members.invited.map((u) => [u.id, u.publicKey, u.invitedBy])).toEqual([
      [bob.id, bob.publicKey, ann.id],
    ]);
    // Bob doesn't see it until it's sent again: it's older than his keys, so he can't open it.
    const incoming = async () =>
      ((await (await bob.request('/api/shares')).json()) as { shares: IncomingShare[] }).shares;
    expect(await incoming()).toEqual([]);
    // Sent again: no more flag, and Bob sees it.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    expect(await resend(ann)).toBe(false);
    expect((await incoming()).map((s) => s.from.publicKey)).toEqual([ann.publicKey]);
  });
});

describe('post-quantum keys (oy3ABmLw)', () => {
  it('a user registered before them adds the KEM key once; only then can keys be sent to them', async () => {
    const [ann, bob] = [await user(), await user()];
    await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey });
    // Bob as an app from before registered him: only the X25519 key.
    await sql`insert into user_keys (user_id, public_key) values (${bob.id}, ${bob.publicKey})`;
    expect((await ann.request(`/api/users?email=${bob.email}`)).status).toBe(404);
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const invite = () =>
      ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    expect((await invite()).status).toBe(404);

    // Bob's new app adds his KEM key; once only, and it has to be with the same X25519 key: a
    // request with another one plants nothing (else the real app's key would clash for good).
    const kem = kemKeyFor(bob.publicKey);
    expect(
      (
        await bob.json('/api/identity', 'PUT', {
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor('planted'),
        })
      ).status,
    ).toBe(409);
    expect(
      (await sql`select kem_public_key from user_keys where user_id = ${bob.id}`)[0]!
        .kem_public_key,
    ).toBeNull();
    expect((await bob.json('/api/identity', 'PUT', { publicKey: bob.publicKey })).status).toBe(204);
    expect(
      (
        await bob.json('/api/identity', 'PUT', {
          publicKey: bob.publicKey,
          kemPublicKey: kemKeyFor(ann.publicKey),
        })
      ).status,
    ).toBe(409);
    const [row] = await sql<{ kem_public_key: string; kem_at: Date | null }[]>`
      select kem_public_key, kem_at from user_keys where user_id = ${bob.id}`;
    expect(row!.kem_public_key).toBe(kem);
    expect(row!.kem_at).not.toBeNull();
    expect(await (await ann.request(`/api/users?email=${bob.email}`)).json()).toMatchObject({
      kemPublicKey: kem,
    });
    expect((await invite()).status).toBe(204);
  });

  it('a registration without the KEM key, or with a malformed one, is refused', async () => {
    const ann = await user();
    for (const kemPublicKey of [undefined, 'AAAA', kemKeyFor(ann.publicKey).slice(4)]) {
      const res = await ann.json('/api/identity', 'PUT', {
        publicKey: ann.publicKey,
        kemPublicKey,
      });
      expect(res.status).toBe(400);
    }
    expect((await sql`select 1 from user_keys where user_id = ${ann.id}`).length).toBe(0);
  });

  it('shares sealed before the recipient’s KEM key (v1 boxes) are hidden from them', async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    const incoming = async () =>
      ((await (await bob.request('/api/shares')).json()) as { shares: IncomingShare[] }).shares;
    expect(await incoming()).toHaveLength(1);
    // As if Bob's KEM key came after the invitation (an app from before sealed it).
    await sql`update user_keys set kem_at = now() + interval '1 minute' where user_id = ${bob.id}`;
    expect(await incoming()).toEqual([]);
    const resend = async () => (await pull(ann)).spaces.find((s) => s.id === list)?.resend ?? false;
    expect(await resend()).toBe(true);
  });

  it('an invitation whose v1 box migration 061 emptied is hidden, and sent again even if newer than the keys (dpTOg0QI)', async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    const incoming = async () =>
      ((await (await bob.request('/api/shares')).json()) as { shares: IncomingShare[] }).shares;
    const resend = async () => (await pull(ann)).spaces.find((s) => s.id === list)?.resend ?? false;
    expect(await resend()).toBe(false);
    // Taken by a server of the release before while instances changed over (newer than Bob's
    // KEM key), then emptied by 061: still listed as invited, so Ann's app knows to send it again.
    await sql`update space_shares set sealed = '' where space_id = ${list}`;
    expect(await incoming()).toEqual([]);
    expect(await resend()).toBe(true);
    const members = (await (
      await ann.request(`/api/spaces/${list}/members`)
    ).json()) as MembersResponse;
    expect(members.invited.map((u) => u.id)).toEqual([bob.id]);
    // Sent again: Bob sees it, and nothing is flagged any more.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    expect((await incoming()).map((s) => s.sealed)).toEqual([sealed]);
    expect(await resend()).toBe(false);
  });

  it('takes only share box v2: an app from before is told to update', async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob]) await u.json('/api/identity', 'PUT', { publicKey: u.publicKey });
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const v1 = Buffer.from([7, ...Buffer.from('nonce and box')]).toString('base64');
    const res = await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed: v1,
    });
    expect(res.status).toBe(426);
    expect(await res.json()).toEqual({ error: 'update' });
    expect((await sql`select 1 from space_shares where space_id = ${list}`).length).toBe(0);
  });
});
