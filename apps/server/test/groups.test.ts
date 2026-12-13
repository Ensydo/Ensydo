import { randomUUID } from 'node:crypto';
import type { GroupsResponse } from '@ensydo/core/protocol-groups';
import type {
  IncomingShare,
  MembersResponse,
  PullResponse,
  PushResponse,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { deleteAccount } from '../src/accounts';
import { Client, kemKeyFor, setupApp } from './helpers';

/** Groups (src/groups.ts, gpdH6hma): sharing with a group, joining, leaving, why someone is in. */
const { app, sql } = setupApp();

async function user() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as { id: string; email: string };
  const publicKey =
    Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';
  expect((await c.json('/api/identity', 'PUT', { publicKey })).status).toBe(204);
  return Object.assign(c, { id: me.id, email: me.email, publicKey });
}
type U = Awaited<ReturnType<typeof user>>;

// Share box v2's first byte (oy3ABmLw), then whatever: opaque to the server.
const sealed = (what: string) => Buffer.from([2, ...Buffer.from(what)]).toString('base64');
const rec = (space: string) => ({
  space_id: space,
  id: space,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});

async function list(owner: U) {
  const id = randomUUID();
  const push = await owner.json('/api/sync/push', 'POST', { records: [rec(id)] });
  expect(((await push.json()) as PushResponse).accepted).toHaveLength(1);
  return id;
}
const groups = async (c: U) => (await (await c.request('/api/groups')).json()) as GroupsResponse;
const members = async (c: U, space: string) =>
  (await (await c.request(`/api/spaces/${space}/members`)).json()) as MembersResponse;
const shares = async (c: U) =>
  ((await (await c.request('/api/shares')).json()) as { shares: IncomingShare[] }).shares;
const pull = async (c: U) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as PullResponse;

async function newGroup(owner: U) {
  const id = randomUUID();
  const res = await owner.json('/api/groups', 'POST', { id, sealed: sealed('Family') });
  expect(res.status).toBe(204);
  // An ID taken already (by anyone) is refused.
  expect((await owner.json('/api/groups', 'POST', { id, sealed: sealed('x') })).status).toBe(409);
  return id;
}

/** The owner invites `to` (with these lists bundled), and `to` accepts. */
async function join(owner: U, group: string, to: U, lists: string[] = []) {
  const res = await owner.json(`/api/groups/${group}/invites`, 'POST', {
    to: to.id,
    sealed: sealed(`Family for ${to.id}`),
    shares: lists.map((spaceId) => ({ spaceId, sealed: sealed(`key of ${spaceId}`) })),
  });
  expect(res.status).toBe(204);
  const [invite] = (await groups(to)).invites;
  expect((await to.json(`/api/groups/invites/${invite!.id}/accept`, 'POST', {})).status).toBe(204);
}

/** Invites `to` to a list as the app does for a group's people (`group`) or directly. */
async function invite(from: U, space: string, to: U, group?: string) {
  const res = await from.json(`/api/spaces/${space}/shares`, 'POST', {
    to: to.id,
    kind: 'invite',
    sealed: sealed('key'),
    ...(group ? { group } : {}),
  });
  expect(res.status).toBe(204);
  const share = (await shares(to)).find((s) => s.spaceId === space)!;
  expect((await to.json(`/api/shares/${share.id}/accept`, 'POST', {})).status).toBe(204);
}

const ids = (people: { id: string }[]) => people.map((p) => p.id).sort();
const rekeyOf = async (owner: U, space: string) =>
  (await pull(owner)).spaces.find((s) => s.id === space)?.rekey;

describe('groups', () => {
  it('makes a group, invites with what is shared, joins it all with one accept', async () => {
    const [ann, bob] = [await user(), await user()];
    const group = await newGroup(ann);
    const home = await list(ann);
    expect((await ann.json(`/api/spaces/${home}/groups`, 'POST', { group })).status).toBe(204);
    const before = (await pull(bob)).shares;

    await ann.json(`/api/groups/${group}/invites`, 'POST', {
      to: bob.id,
      sealed: sealed('Family'),
      shares: [{ spaceId: home, sealed: sealed('key') }],
    });
    // The invitation is the group's: not among the list invitations, but it changes the tag.
    expect(await shares(bob)).toEqual([]);
    expect((await pull(bob)).shares).not.toBe(before);
    const { invites } = await groups(bob);
    expect(invites).toEqual([
      {
        id: expect.any(String),
        groupId: group,
        from: {
          id: ann.id,
          email: ann.email,
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor(ann.publicKey),
          agentOf: null,
        },
        sealed: sealed('Family'),
        shares: [expect.objectContaining({ spaceId: home, kind: 'invite', sealed: sealed('key') })],
      },
    ]);
    // The owner sees it waiting; the list shows Bob as invited.
    expect((await groups(ann)).groups[0]!.invited.map((p) => p.id)).toEqual([bob.id]);
    expect(ids((await members(ann, home)).invited)).toEqual([bob.id]);

    expect(
      (await bob.json(`/api/groups/invites/${invites[0]!.id}/accept`, 'POST', {})).status,
    ).toBe(204);
    const bobs = await groups(bob);
    expect(bobs.invites).toEqual([]);
    expect(bobs.groups).toEqual([
      {
        id: group,
        owner: ann.id,
        sealed: sealed('Family'),
        sealedBy: {
          id: ann.id,
          email: ann.email,
          publicKey: ann.publicKey,
          kemPublicKey: kemKeyFor(ann.publicKey),
          agentOf: null,
        },
        members: [expect.objectContaining({ id: ann.id }), expect.objectContaining({ id: bob.id })],
        invited: [],
        spaces: [{ id: home, addedBy: ann.id, missing: [] }],
      },
    ]);
    // In the list through the group, not directly.
    const m = await members(ann, home);
    expect(m.groups).toEqual([group]);
    expect(m.members.find((p) => p.id === bob.id)).toMatchObject({
      role: 'editor',
      direct: false,
      groups: [group],
    });
  });

  it('only the owner invites, renames and hands over; strangers see nothing', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    await join(ann, group, bob);
    const body = { to: cy.id, sealed: sealed('x'), shares: [] };
    expect((await bob.json(`/api/groups/${group}/invites`, 'POST', body)).status).toBe(403);
    expect((await cy.json(`/api/groups/${group}/invites`, 'POST', body)).status).toBe(404);
    expect((await cy.request(`/api/groups/${group}`, { method: 'DELETE' })).status).toBe(404);
    expect((await groups(cy)).groups).toEqual([]);
    // Renaming: the owner seals the name for each member.
    const names = { names: [{ user: bob.id, sealed: sealed('Fam') }] };
    expect((await bob.json(`/api/groups/${group}/names`, 'PUT', names)).status).toBe(403);
    expect((await ann.json(`/api/groups/${group}/names`, 'PUT', names)).status).toBe(204);
    expect((await groups(bob)).groups[0]!.sealed).toBe(sealed('Fam'));
    // The owner can't leave; after handing over, they can.
    expect(
      (await ann.request(`/api/groups/${group}/members/${ann.id}`, { method: 'DELETE' })).status,
    ).toBe(400);
    expect((await ann.json(`/api/groups/${group}/owner`, 'POST', { to: cy.id })).status).toBe(409);
    expect((await ann.json(`/api/groups/${group}/owner`, 'POST', { to: bob.id })).status).toBe(204);
    expect((await groups(ann)).groups[0]!.owner).toBe(bob.id);
    expect(
      (await ann.request(`/api/groups/${group}/members/${ann.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await groups(ann)).groups).toEqual([]);
  });

  it('lists the group people still to invite to what is shared with it', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    await join(ann, group, bob);
    // Bob shares his list with the group later: Ann is missing there, for Bob's app to invite.
    const bobs = await list(bob);
    expect((await bob.json(`/api/spaces/${bobs}/groups`, 'POST', { group })).status).toBe(204);
    expect((await groups(bob)).groups[0]!.spaces).toEqual([
      { id: bobs, addedBy: bob.id, missing: [ann.id] },
    ]);
    // Ann isn't in it yet: it's not among her group's spaces.
    expect((await groups(ann)).groups[0]!.spaces).toEqual([]);
    // Only to people in the group, for a list shared with it.
    const res = await bob.json(`/api/spaces/${bobs}/shares`, 'POST', {
      to: cy.id,
      kind: 'invite',
      sealed: sealed('k'),
      group,
    });
    expect(res.status).toBe(409);
    await invite(bob, bobs, ann, group);
    expect((await groups(bob)).groups[0]!.spaces[0]!.missing).toEqual([]);
    expect((await members(bob, bobs)).members.find((p) => p.id === ann.id)).toMatchObject({
      direct: false,
      groups: [group],
    });
    // Ann leaves Bob's list alone: she isn't asked again.
    expect(
      (await ann.request(`/api/spaces/${bobs}/members/${ann.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await groups(bob)).groups[0]!.spaces[0]!.missing).toEqual([]);
  });

  it('leaving takes people out of what they had only through the group', async () => {
    const [ann, bob, cy, dee] = [await user(), await user(), await user(), await user()];
    const group = await newGroup(ann);
    const annsList = await list(ann);
    await ann.json(`/api/spaces/${annsList}/groups`, 'POST', { group });
    await join(ann, group, bob, [annsList]);
    await join(ann, group, cy, [annsList]);
    // Bob's own list, shared with the group (Ann and Cy through it) and with Dee directly; Cy
    // was added directly as well.
    const bobsList = await list(bob);
    await bob.json(`/api/spaces/${bobsList}/groups`, 'POST', { group });
    await invite(bob, bobsList, ann, group);
    await invite(bob, bobsList, cy, group);
    await invite(bob, bobsList, dee);
    await sql`update space_members set direct = true
      where space_id = ${bobsList} and user_id = ${cy.id}`;
    await sql`update spaces set rekey_at = null where id in ${sql([annsList, bobsList])}`;

    // Bob leaves: out of Ann's list (a new key); his own list isn't the group's any more, Ann goes
    // (through the group only), Cy and Dee stay (added directly).
    expect(
      (await bob.request(`/api/groups/${group}/members/${bob.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect(ids((await members(ann, annsList)).members)).toEqual(ids([ann, cy]));
    expect(await rekeyOf(ann, annsList)).toBeDefined();
    const left = await members(bob, bobsList);
    expect(ids(left.members)).toEqual(ids([bob, cy, dee]));
    expect(left.groups).toBeUndefined();
    expect(await rekeyOf(bob, bobsList)).toBeDefined();
    expect((await groups(ann)).groups[0]!.spaces.map((s) => s.id)).toEqual([annsList]);

    // The owner takes Cy out: out of Ann's list too.
    expect(
      (await ann.request(`/api/groups/${group}/members/${cy.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect(ids((await members(ann, annsList)).members)).toEqual([ann.id]);
  });

  it('unsharing from a group keeps those added directly; ending it keeps everyone', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    const a = await list(ann);
    const b = await list(ann);
    for (const l of [a, b]) await ann.json(`/api/spaces/${l}/groups`, 'POST', { group });
    await join(ann, group, bob, [a, b]);
    await join(ann, group, cy, [a, b]);
    // Bob was in `a` directly too: invited before it was the group's would be the same.
    await sql`update space_members set direct = true where space_id = ${a} and user_id = ${bob.id}`;
    // Only the list's owner unshares it.
    expect(
      (await bob.request(`/api/spaces/${a}/groups/${group}`, { method: 'DELETE' })).status,
    ).toBe(403);
    expect(
      (await ann.request(`/api/spaces/${a}/groups/${group}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect(ids((await members(ann, a)).members)).toEqual(ids([ann, bob]));
    // Ending the group: `b` stays shared with Bob and Cy, now directly.
    expect((await ann.request(`/api/groups/${group}`, { method: 'DELETE' })).status).toBe(204);
    const m = await members(ann, b);
    expect(ids(m.members)).toEqual(ids([ann, bob, cy]));
    expect(m.members.every((p) => p.direct)).toBe(true);
    expect(m.groups).toBeUndefined();
    expect((await groups(bob)).groups).toEqual([]);
  });

  it('declining or withdrawing an invitation drops what it carried (a new key)', async () => {
    const [ann, bob] = [await user(), await user()];
    const group = await newGroup(ann);
    const home = await list(ann);
    await ann.json(`/api/spaces/${home}/groups`, 'POST', { group });
    const send = () =>
      ann.json(`/api/groups/${group}/invites`, 'POST', {
        to: bob.id,
        sealed: sealed('Family'),
        shares: [{ spaceId: home, sealed: sealed('key') }],
      });
    await send();
    const [first] = (await groups(bob)).invites;
    // Someone else can't touch it.
    const cy = await user();
    expect(
      (await cy.request(`/api/groups/invites/${first!.id}`, { method: 'DELETE' })).status,
    ).toBe(404);
    expect(
      (await bob.request(`/api/groups/invites/${first!.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await members(ann, home)).invited).toEqual([]);
    expect(await rekeyOf(ann, home)).toBeDefined();
    // The owner withdraws (through the members route, as for list invitations).
    await send();
    expect(
      (await ann.request(`/api/groups/${group}/members/${bob.id}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await groups(bob)).invites).toEqual([]);
    expect((await groups(ann)).groups[0]!.invited).toEqual([]);
  });

  it('refuses agents, bundled lists the owner cannot invite to, and full groups', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    const bobs = await list(bob);
    const res = await ann.json(`/api/groups/${group}/invites`, 'POST', {
      to: cy.id,
      sealed: sealed('x'),
      shares: [{ spaceId: bobs, sealed: sealed('k') }],
    });
    expect(res.status).toBe(403);
    // Nothing of it stayed.
    expect((await groups(cy)).invites).toEqual([]);
    const [agent] = await sql<{ id: string }[]>`
      insert into users (owner_id) values (${ann.id}) returning id`;
    await sql`insert into user_keys (user_id, public_key, kem_public_key, kem_at)
      values (${agent!.id}, ${ann.publicKey}, ${kemKeyFor(ann.publicKey)}, now())`;
    const toAgent = await ann.json(`/api/groups/${group}/invites`, 'POST', {
      to: agent!.id,
      sealed: sealed('x'),
      shares: [],
    });
    expect(toAgent.status).toBe(403);
  });

  it('survives accounts going: the old owner who sealed names, and the owner (it ends)', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    const home = await list(ann);
    await ann.json(`/api/spaces/${home}/groups`, 'POST', { group });
    await join(ann, group, bob, [home]);
    await join(ann, group, cy, [home]);
    await ann.json(`/api/groups/${group}/owner`, 'POST', { to: bob.id });
    // Ann sealed everyone's copy of the name; her account goes (Bob owns the group now).
    await deleteAccount(sql, undefined, ann.id);
    const left = (await groups(bob)).groups;
    expect(left.map((g) => [g.id, g.owner, g.sealedBy])).toEqual([[group, bob.id, null]]);
    expect(ids(left[0]!.members)).toEqual(ids([bob, cy]));
    // Bob's list shared with the group; then Bob's account goes: the group ends, Cy keeps it.
    const bobs = await list(bob);
    await bob.json(`/api/spaces/${bobs}/groups`, 'POST', { group });
    await invite(bob, bobs, cy, group);
    await deleteAccount(sql, undefined, bob.id);
    expect((await groups(cy)).groups).toEqual([]);
    const [m] = await sql<{ direct: boolean }[]>`
      select direct from space_members where space_id = ${bobs} and user_id = ${cy.id}`;
    expect(m).toEqual({ direct: true });
  });

  it('bundles only lists shared with the group, and keeps others’ invitations', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    const mine = await list(ann);
    const body = {
      to: bob.id,
      sealed: sealed('x'),
      shares: [{ spaceId: mine, sealed: sealed('k') }],
    };
    expect((await ann.json(`/api/groups/${group}/invites`, 'POST', body)).status).toBe(409);
    await ann.json(`/api/spaces/${mine}/groups`, 'POST', { group });
    // Cy invited Bob to it already (as an editor, directly): that invitation stays.
    await invite(ann, mine, cy);
    await cy.json(`/api/spaces/${mine}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed: sealed('cy'),
    });
    expect((await ann.json(`/api/groups/${group}/invites`, 'POST', body)).status).toBe(204);
    expect((await groups(bob)).invites[0]!.shares).toEqual([]);
    expect((await shares(bob)).map((s) => s.sealed)).toEqual([sealed('cy')]);
  });

  it('joining a group makes it a reason in lists one is in already; the sharer can unshare', async () => {
    const [ann, bob, cy] = [await user(), await user(), await user()];
    const group = await newGroup(ann);
    await join(ann, group, cy);
    // Cy shares her list with the group; Bob is in it directly already.
    const cys = await list(cy);
    await invite(cy, cys, bob);
    await cy.json(`/api/spaces/${cys}/groups`, 'POST', { group });
    await invite(cy, cys, ann, group);
    await join(ann, group, bob);
    expect((await members(cy, cys)).members.find((p) => p.id === bob.id)).toMatchObject({
      direct: true,
      groups: [group],
    });
    // Ann (an editor there) shared nothing: she can't unshare it; Cy, who shared it, can.
    expect(
      (await ann.request(`/api/spaces/${cys}/groups/${group}`, { method: 'DELETE' })).status,
    ).toBe(403);
    expect(
      (await cy.request(`/api/spaces/${cys}/groups/${group}`, { method: 'DELETE' })).status,
    ).toBe(204);
    // Ann had it only through the group; Bob stays (directly).
    expect(ids((await members(cy, cys)).members)).toEqual(ids([bob, cy]));
  });

  it('a sharer made a viewer since can no longer unshare; the owner still can', async () => {
    const [ann, bob, dee] = [await user(), await user(), await user()];
    const group = await newGroup(bob);
    await join(bob, group, dee);
    // Bob, an editor of Ann's list, shares it with his group: Dee joins through it.
    const anns = await list(ann);
    await invite(ann, anns, bob);
    expect((await bob.json(`/api/spaces/${anns}/groups`, 'POST', { group })).status).toBe(204);
    await invite(bob, anns, dee, group);
    // Ann makes Bob a viewer: taking everyone in only through his group out is no longer his.
    expect(
      (await ann.json(`/api/spaces/${anns}/members/${bob.id}`, 'PUT', { role: 'viewer' })).status,
    ).toBe(204);
    expect(
      (await bob.request(`/api/spaces/${anns}/groups/${group}`, { method: 'DELETE' })).status,
    ).toBe(403);
    expect(ids((await members(ann, anns)).members)).toEqual(ids([ann, bob, dee]));
    expect(
      (await ann.request(`/api/spaces/${anns}/groups/${group}`, { method: 'DELETE' })).status,
    ).toBe(204);
    expect(ids((await members(ann, anns)).members)).toEqual(ids([ann, bob]));
  });

  it('changes the shares tag when the group changes', async () => {
    const [ann, bob] = [await user(), await user()];
    const group = await newGroup(ann);
    const before = (await pull(ann)).shares;
    await ann.json(`/api/groups/${group}/invites`, 'POST', {
      to: bob.id,
      sealed: sealed('x'),
      shares: [],
    });
    const invited = (await pull(ann)).shares;
    expect(invited).not.toBe(before);
    await ann.json(`/api/groups/${group}/names`, 'PUT', {
      names: [{ user: ann.id, sealed: sealed('y') }],
    });
    expect((await pull(ann)).shares).not.toBe(invited);
  });
});
