/**
 * Sharing lists (black box): keys, invitations, members and roles, handing a list on, profiles,
 * viewers, and the 426 for old apps. From the in-process sharing.test.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  MAX_SHARE_SEALED,
  SYNC_PROTOCOL,
  type IncomingShare,
  type MembersResponse,
  type PullResponse,
  type PushResponse,
} from '@ensydo/kernel/protocol';
import { describe, expect, it } from 'vitest';
import { Client, kemKeyFor } from './client';
import { user as newUser } from './spaces';

const user = () => newUser();

/** Accepts every invitation waiting for `c` */
async function acceptAll(c: Client) {
  const { shares } = await c.get<{ shares: { id: string }[] }>('/api/shares');
  for (const s of shares) await c.request(`/api/shares/${s.id}/accept`, { method: 'POST' });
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

    // Bob sends a new key version to the members; Ann gets hers.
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
    expect(left).not.toBe(removed); // a new mark (opaque to clients)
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
    expect(invited.shares).toEqual(expect.any(String)); // opaque: only whether it changed counts
    expect(invited.shares).not.toBe('');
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
    await acceptAll(bob);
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
    expect((await bob.get<{ shares: unknown[] }>('/api/shares')).shares).toHaveLength(0);
    // Invited to Ann's list isn't enough: Bob never agreed to anything yet.
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const invite = { to: bob.id, kind: 'invite', sealed };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', invite)).status).toBe(204);
    expect(await send(ann, annProfile, bob)).toEqual([403, 'no_shared_list']);
    expect(await send(bob, bobProfile, ann)).toEqual([403, 'no_shared_list']);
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

describe('invited to look only (TZUZD20X)', () => {
  it("keeps an address's role when the app that sends the invitation says none", async () => {
    const [ann, bob] = [await user(), await user()];
    for (const u of [ann, bob])
      expect((await u.json('/api/identity', 'PUT', { publicKey: u.publicKey })).status).toBe(204);
    const list = randomUUID();
    await ann.json('/api/sync/push', 'POST', { records: [rec(list, list)] });
    const pending = `/api/spaces/${list}/pending`;
    const asked = await ann.json(pending, 'POST', { email: bob.email, role: 'viewer' });
    expect(await asked.json()).toMatchObject({ role: 'viewer' });
    expect((await ann.json(pending, 'POST', { email: bob.email, role: 'owner' })).status).toBe(400);
    const invitation = { to: bob.id, kind: 'invite', sealed };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', invitation)).status).toBe(204);
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(shares).toEqual([expect.objectContaining({ kind: 'invite', role: 'viewer' })]);
    await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    const write = await bob.json('/api/sync/push', 'POST', { records: [rec(list, randomUUID())] });
    expect(write.status).toBe(403);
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

describe('the identity reset (M51bVT2d)', () => {
  it('an app from before it can’t register its old key; one that says the protocol can', async () => {
    const ann = await user();
    for (const protocol of [undefined, SYNC_PROTOCOL - 1]) {
      const res = await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey, protocol });
      expect(res.status).toBe(426);
      expect(await res.json()).toEqual({ error: 'update' });
    }
    expect((await ann.json('/api/identity', 'PUT', { publicKey: ann.publicKey })).status).toBe(204);
  });

  it('pulls say which keys the server holds', async () => {
    const ann = await user();
    expect((await pull(ann)).identity).toBe(2);
  });
});

describe('post-quantum keys (oy3ABmLw)', () => {
  it('a registration without the KEM key, or with a malformed one, is refused', async () => {
    const ann = await user();
    for (const kemPublicKey of [undefined, 'AAAA', kemKeyFor(ann.publicKey).slice(4)]) {
      const res = await ann.json('/api/identity', 'PUT', {
        publicKey: ann.publicKey,
        kemPublicKey,
      });
      expect(res.status).toBe(400);
    }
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
    expect((await bob.get<{ shares: unknown[] }>('/api/shares')).shares).toHaveLength(0);
  });
});
