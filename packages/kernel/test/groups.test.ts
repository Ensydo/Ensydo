import { describe, expect, it } from 'vitest';
import {
  acceptGroupInvitation,
  acceptGroupRequest,
  completePendingGroupInvites,
  createGroup,
  expectedGroupInvitation,
  invitePendingToGroup,
  joinExpectedGroup,
  inviteToGroup,
  keepGroupsInStep,
  leaveGroup,
  openGroupName,
  ownedInGroup,
  readGroups,
  renameGroup,
  sealGroupName,
  setGroupRole,
  shareWithGroup,
  withdrawPendingFromGroup,
} from '@ensydo/kernel/groups';
import type { Group, GroupsApi } from '../src/types/groups';
import { createArea, inviteToList, nestList } from '@ensydo/kernel';
import type { PendingInvite } from '../src/types/protocol';
import type {
  GroupInfo,
  GroupInvite,
  GroupRequest,
  GroupsResponse,
} from '../src/types/protocol-groups';
import { createList } from '@ensydo/kernel';
import { fingerprint, getContact, trustContact } from '@ensydo/kernel';
import { World, type Person } from '../../test-support/src/test-world';
import { randomUuid } from '@ensydo/kernel';

/**
 * Groups on the client (gpdH6hma): names sealed per member, invitations that carry the lists shared
 * with the group, and keeping lists in step with the group's people. The server's group rules are
 * tested in crates/ensydo-server/tests/sharing.rs; this one keeps just what the flows need.
 */
class Groups {
  groups = new Map<
    string,
    { owner: string; members: Map<string, { sealed: string; by: string }> }
  >();
  invites: (GroupInvite & { to: string })[] = [];
  /** Lists shared with each group, and who shared them */
  links = new Map<string, Map<string, string>>();
  /** Invitations sent because of a group: space → invitee → group */
  tagged = new Map<string, Map<string, string>>();
  handedOver: string[] = [];
  /** Invitations by email (pending shares for a group) */
  pending: (PendingInvite & { group: string })[] = [];
  /** Requests to join a group, by invitee (servers without user discovery) */
  requests = new Map<string, GroupRequest[]>();
  seq = 0;
  /** `list:group`: the group's people only look at it (TZUZD20X) */
  looks = new Set<string>();
  /** A server from before the role: it shares a list with a group for changing, and says nothing */
  old = false;
  /** Lists whose role for a group was changed, in order */
  roleCalls: string[] = [];

  constructor(readonly world: World) {}

  info(me: string, id: string): GroupInfo {
    const g = this.groups.get(id)!;
    const mine = g.members.get(me)!;
    return {
      id,
      owner: g.owner,
      sealed: mine.sealed,
      sealedBy: this.world.users.get(mine.by)!,
      members: [...g.members.keys()].map((u) => this.world.users.get(u)!),
      invited: [],
      spaces: [...(this.links.get(id) ?? [])]
        .filter(([space]) => this.world.roleOf(space, me))
        .map(([space, addedBy]) => ({
          id: space,
          addedBy,
          ...(this.looks.has(`${space}:${id}`) ? { role: 'viewer' as const } : {}),
          missing: [...g.members.keys()].filter(
            (u) =>
              !this.world.roleOf(space, u) &&
              !this.world.shares.some((s) => s.spaceId === space && s.to === u),
          ),
        })),
      ...(g.owner === me
        ? { pending: this.pending.filter((p) => p.group === id).map(({ group: _, ...p }) => p) }
        : {}),
    };
  }

  api(me: string): GroupsApi {
    const world = this.world;
    return {
      list: async (): Promise<GroupsResponse> => ({
        groups: [...this.groups]
          .filter(([, g]) => g.members.has(me))
          .map(([id]) => this.info(me, id)),
        invites: this.invites.filter((i) => i.to === me).map(({ to: _, ...i }) => i),
        requests: this.requests.get(me) ?? [],
      }),
      create: async (id, sealed) => {
        this.groups.set(id, { owner: me, members: new Map([[me, { sealed, by: me }]]) });
      },
      rename: async (id, names) => {
        const g = this.groups.get(id)!;
        for (const n of names) g.members.set(n.user, { sealed: n.sealed, by: me });
      },
      invite: async (id, req) => {
        const shares = req.shares.map((sh) => ({
          id: `${++this.seq}`,
          spaceId: sh.spaceId,
          kind: 'invite' as const,
          sealed: sh.sealed,
          from: world.users.get(me)!,
          // As the server: what the list's link with the group says.
          ...(this.looks.has(`${sh.spaceId}:${id}`) ? { role: 'viewer' as const } : {}),
        }));
        // The invitation takes the place of an invitation by email.
        const email = world.users.get(req.to)!.email;
        this.pending = this.pending.filter((p) => !(p.group === id && p.email === email));
        for (const sh of shares) this.tag(sh.spaceId, req.to, id);
        this.invites.push({
          id: `g${++this.seq}`,
          groupId: id,
          from: world.users.get(me)!,
          sealed: req.sealed,
          shares,
          to: req.to,
        });
      },
      dropInvite: async (id) => {
        this.invites = this.invites.filter((i) => i.id !== id);
      },
      acceptInvite: async (id) => {
        const i = this.invites.find((x) => x.id === id && x.to === me);
        if (!i) return false;
        this.invites = this.invites.filter((x) => x !== i);
        this.groups.get(i.groupId)!.members.set(me, { sealed: i.sealed, by: i.from.id });
        // As the server: someone in the list already keeps their role.
        for (const sh of i.shares)
          if (!world.roleOf(sh.spaceId, me))
            world.spaces.get(sh.spaceId)!.set(me, sh.role ?? 'editor');
        return true;
      },
      remove: async (id, user) => {
        this.groups.get(id)!.members.delete(user);
      },
      makeOwner: async () => {},
      end: async (id) => {
        this.groups.delete(id);
      },
      link: async (space, id, role) => {
        if (!this.links.has(id)) this.links.set(id, new Map());
        const links = this.links.get(id)!;
        if (!links.has(space)) {
          links.set(space, me);
          if (role === 'viewer' && !this.old) this.looks.add(`${space}:${id}`);
        }
        // As the server: it says the role when asked for one, or when they only look.
        if (this.looks.has(`${space}:${id}`)) return 'viewer';
        return role && !this.old ? 'editor' : null;
      },
      setRole: async (space, id, role) => {
        this.roleCalls.push(space);
        if (role === 'viewer') this.looks.add(`${space}:${id}`);
        else this.looks.delete(`${space}:${id}`);
      },
      unlink: async (space, id) => {
        this.links.get(id)?.delete(space);
        this.looks.delete(`${space}:${id}`);
      },
      invitePending: async (id, email) => {
        this.pending = this.pending.filter((p) => !(p.group === id && p.email === email));
        this.pending.push({
          id: `p${++this.seq}`,
          group: id,
          email,
          via: 'email',
          invitedBy: me,
          expiresAt: '2100-01-01T00:00:00Z',
        });
        return { via: 'email' };
      },
      withdrawPending: async (id, pending) => {
        this.pending = this.pending.filter((p) => !(p.group === id && p.id === pending));
      },
    };
  }

  tag(space: string, to: string, group: string) {
    if (!this.tagged.has(space)) this.tagged.set(space, new Map());
    this.tagged.get(space)!.set(to, group);
  }

  /** The account with an address invited by email is ready (a confirmed email and a key). */
  ready(email: string, user: Person['info']) {
    for (const p of this.pending) if (p.email === email) p.user = user;
  }

  /** A person's Sharer that notes which invitations went out for a group. */
  wire(p: Person) {
    const shareKey = p.s.api.shareKey;
    p.s.api.shareKey = async (space, req) => {
      if (req.group) this.tag(space, req.to, req.group);
      await shareKey(space, req);
    };
    // As the server: who is in a list through which group (an invitation sent because of it),
    // and the groups it's shared with.
    const members = p.s.api.members;
    p.s.api.members = async (space) => {
      const res = await members(space);
      const groups = [...this.links].filter(([, l]) => l.has(space)).map(([g]) => g);
      return {
        ...res,
        members: res.members.map((m) => {
          const g = m.role === 'owner' ? undefined : this.tagged.get(space)?.get(m.id);
          return { ...m, direct: !g, groups: g ? [g] : [] };
        }),
        ...(groups.length ? { groups } : {}),
        viewerGroups: groups.filter((g) => this.looks.has(`${space}:${g}`)),
      };
    };
    p.s.api.linkGroup = async (space, group, role) => {
      if (!this.groups.get(group)?.members.has(p.id)) throw new Error('404');
      return this.api(p.id).link(space, group, role);
    };
    const makeOwner = p.s.api.makeOwner;
    p.s.api.makeOwner = async (space, user) => {
      this.handedOver.push(space);
      await makeOwner(space, user);
    };
    return { ...p, groups: this.api(p.id) };
  }
}

async function setUp(names: string[]) {
  const world = new World();
  const g = new Groups(world);
  const people = [];
  for (const n of names) people.push(g.wire(await world.user(n)));
  // Everyone knows everyone's key already (contacts), as after sharing a list before.
  for (const a of people)
    for (const b of people) if (a !== b) await trustContact(a.engine, b.info, false);
  return { world, g, people };
}

const groupOf = async (p: { s: Person['s']; groups: GroupsApi }, id: string): Promise<Group> =>
  (await readGroups(p.s, await p.groups.list())).groups.find((x) => x.id === id)!;

describe('group names', () => {
  it('opens only a copy sealed for this group by the one the server names', async () => {
    const { people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const id = await createGroup(ann.s, ann.groups, 'Family');
    expect((await groupOf(ann, id)).name).toBe('Family');
    const forBob = await sealGroupName(ann.s, bob.info, id, 'Family');
    expect(await openGroupName(bob.s, forBob, ann.info, id)).toBe('Family');
    // Swapped onto another group, or said to be from someone else: unreadable, not wrong.
    expect(await openGroupName(bob.s, forBob, ann.info, randomUuid())).toBeNull();
    expect(await openGroupName(bob.s, forBob, cy.info, id)).toBeNull();
    expect(await openGroupName(bob.s, 'bm90IHNlYWxlZA==', ann.info, id)).toBeNull();
  });
});

describe('sharing with a group', () => {
  it('a new member gets everything shared with the group with one Accept', async () => {
    const { world, g, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    // Ann's area Home with Groceries inside, shared with the group while she's alone in it.
    const home = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    const groceries = await createList(ann.engine, { name: 'Groceries', order: 'a1' });
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === groceries)!,
      home,
    );
    const area = (await ann.lists()).find((l) => l.id === home)!;
    expect(
      await shareWithGroup(ann.s, ann.groups, await ann.lists(), area, await groupOf(ann, group)),
    ).toBe(0);
    expect([...g.links.get(group)!.keys()]).toEqual([home]);

    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    // One group invitation, carrying the area and the list inside it (shared with the group too).
    const [invitation] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    expect(invitation!.name).toBe('Family');
    expect(invitation!.shares.map((s) => s.spaceId).sort()).toEqual([home, groceries].sort());
    expect([...g.links.get(group)!.keys()].sort()).toEqual([home, groceries].sort());
    // Nothing went out as a plain invitation meanwhile.
    expect(world.shares.filter((s) => s.to === bob.id)).toEqual([]);

    expect(await acceptGroupInvitation(bob.s, bob.groups, invitation!, false)).toBe(true);
    expect(world.roleOf(home, bob.id)).toBe('editor');
    expect(world.roleOf(groceries, bob.id)).toBe('editor');
    await bob.engine.sync();
    const names = (await bob.lists()).map((l) => l.name).sort();
    expect(names).toEqual(expect.arrayContaining(['Groceries', 'Home']));
    expect((await groupOf(bob, group)).name).toBe('Family');
    // Gone once accepted.
    expect(await acceptGroupInvitation(bob.s, bob.groups, invitation!, false)).toBe(false);
  });

  it('invites the group people missing from a list, if it is this user to do it', async () => {
    const { world, g, people } = await setUp(['ann', 'bob', 'cy', 'dee']);
    const [ann, bob, cy, dee] = people as [
      (typeof people)[0],
      (typeof people)[0],
      (typeof people)[0],
      (typeof people)[0],
    ];
    const group = await createGroup(ann.s, ann.groups, 'Friends');
    for (const p of [bob, cy, dee]) {
      await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), p.info);
      const [i] = (await readGroups(p.s, await p.groups.list())).invitations;
      await acceptGroupInvitation(p.s, p.groups, i!, false);
    }
    // Dee's key changed since Bob knew it: she's left out until Bob looks.
    await trustContact(bob.engine, { ...dee.info, publicKey: cy.info.publicKey }, false);
    const trip = await createList(bob.engine, { name: 'Trip', order: 'a0' });
    const list = (await bob.lists()).find((l) => l.id === trip)!;
    expect(
      await shareWithGroup(bob.s, bob.groups, await bob.lists(), list, await groupOf(bob, group)),
    ).toBe(2);
    expect([...(g.tagged.get(trip) ?? new Map())]).toEqual(
      expect.arrayContaining([
        [ann.id, group],
        [cy.id, group],
      ]),
    );
    expect(g.tagged.get(trip)!.has(dee.id)).toBe(false);
    for (const p of [ann, cy]) expect(await p.accept()).toBe(1);

    // Missing now: Dee. Cy (an editor who didn't share it, not the group's owner) leaves it to
    // Bob; Bob still skips her changed key; once he takes her key, he invites her.
    expect((await groupOf(cy, group)).spaces[0]!.missing).toEqual([dee.id]);
    const before = world.shares.length;
    expect(
      await keepGroupsInStep(cy.s, cy.groups, await cy.lists(), [await groupOf(cy, group)]),
    ).toBe(0);
    expect(
      await keepGroupsInStep(bob.s, bob.groups, await bob.lists(), [await groupOf(bob, group)]),
    ).toBe(0);
    expect(world.shares.length).toBe(before);
    await trustContact(bob.engine, dee.info, false);
    expect(
      await keepGroupsInStep(bob.s, bob.groups, await bob.lists(), [await groupOf(bob, group)]),
    ).toBe(1);
    expect(g.tagged.get(trip)!.get(dee.id)).toBe(group);
    expect(await dee.accept()).toBe(1);
    expect((await groupOf(bob, group)).spaces[0]!.missing).toEqual([]);
  });

  it('the group owner keeps lists in step, and renames for everyone', async () => {
    const { people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    for (const p of [bob, cy]) {
      await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), p.info);
      const [i] = (await readGroups(p.s, await p.groups.list())).invitations;
      await acceptGroupInvitation(p.s, p.groups, i!, false);
    }
    // Bob shares his list with the group, but his app stops before inviting Cy.
    const chores = await createList(bob.engine, { name: 'Chores', order: 'a0' });
    await bob.engine.sync();
    await bob.groups.link(chores, group);
    await shareWithGroup(
      bob.s,
      bob.groups,
      await bob.lists(),
      (await bob.lists()).find((l) => l.id === chores)!,
      { ...(await groupOf(bob, group)), members: [ann.info, bob.info] },
    );
    expect(await ann.accept()).toBe(1);
    await ann.engine.sync();
    // Ann (the group's owner, an editor there) invites Cy.
    expect(
      await keepGroupsInStep(ann.s, ann.groups, await ann.lists(), [await groupOf(ann, group)]),
    ).toBe(1);
    expect(await cy.accept()).toBe(1);

    await renameGroup(ann.s, ann.groups, await groupOf(ann, group), 'The Smiths');
    for (const p of [ann, bob, cy]) expect((await groupOf(p, group)).name).toBe('The Smiths');
  });

  it('a new name goes only to people whose key the owner knows', async () => {
    const { g, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const mal = await g.world.madeUp('mal');
    const { publicKey, kemPublicKey } = mal.info;
    const told: string[][] = [];
    const api: GroupsApi = {
      ...ann.groups,
      rename: async (_, names) => void told.push(names.map((n) => n.user)),
    };
    const now = await groupOf(ann, group);
    await renameGroup(ann.s, api, { ...now, members: [ann.info, bob.info, mal.info] }, 'Smiths');
    const swapped = { ...bob.info, publicKey, kemPublicKey };
    await renameGroup(ann.s, api, { ...now, members: [ann.info, swapped] }, 'Smiths');
    expect(told).toEqual([[ann.id, bob.id], [ann.id]]);
  });

  it('leaving hands over only the lists picked, then leaves', async () => {
    const { world, g, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    const keep = await createList(bob.engine, { name: 'Keep', order: 'a0' });
    const give = await createList(bob.engine, { name: 'Give', order: 'a1' });
    for (const id of [keep, give])
      await shareWithGroup(
        bob.s,
        bob.groups,
        await bob.lists(),
        (await bob.lists()).find((l) => l.id === id)!,
        await groupOf(bob, group),
      );
    expect(await ann.accept()).toBe(2);
    expect((await ownedInGroup(bob.s, await groupOf(bob, group))).sort()).toEqual(
      [keep, give].sort(),
    );
    // Its owner has no room for it: still in the group, nothing handed over.
    world.full.add(give);
    await expect(
      leaveGroup(bob.s, bob.groups, await bob.lists(), await groupOf(bob, group), [give]),
    ).rejects.toMatchObject({ status: 413 });
    expect(g.handedOver).toEqual([]);
    expect(g.groups.get(group)!.members.has(bob.id)).toBe(true);
    world.full.clear();
    // One that can't be handed over for another reason stays his, and he still leaves.
    const now = await groupOf(bob, group);
    expect(await leaveGroup(bob.s, bob.groups, await bob.lists(), now, [give, 'gone'])).toEqual([
      'gone',
    ]);
    expect(g.handedOver).toEqual([give]);
    expect(g.groups.get(group)!.members.has(bob.id)).toBe(false);
  });

  it('leaves out someone’s agent: it would read a list only its person was let into', async () => {
    const { g, people } = await setUp(['ann', 'bob', 'bot']);
    const [ann, bob, bot] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    const trip = await createList(ann.engine, { name: 'Trip', order: 'a0' });
    const list = (await ann.lists()).find((l) => l.id === trip)!;
    const members = [ann.info, bob.info, { ...bot.info, agentOf: bob.id }];
    const now = { ...(await groupOf(ann, group)), members };
    expect(await shareWithGroup(ann.s, ann.groups, await ann.lists(), list, now)).toBe(1);
    expect([...g.tagged.get(trip)!.keys()]).toEqual([bob.id]);
  });

  it('someone who only views a list in the group can still invite people to the group', async () => {
    const { world, people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    const trip = await createList(bob.engine, { name: 'Trip', order: 'a0' });
    const list = (await bob.lists()).find((l) => l.id === trip)!;
    await shareWithGroup(bob.s, bob.groups, await bob.lists(), list, await groupOf(bob, group));
    expect(await ann.accept()).toBe(1);
    await bob.s.api.setRole!(trip, ann.id, 'viewer');
    await ann.engine.sync();
    expect(world.roleOf(trip, ann.id)).toBe('viewer');

    // Cy gets the group without Bob's list: only Bob can let people into that one.
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), cy.info);
    const [invitation] = (await readGroups(cy.s, await cy.groups.list())).invitations;
    expect(invitation!.shares).toEqual([]);
    expect(await acceptGroupInvitation(cy.s, cy.groups, invitation!, false)).toBe(true);
    expect(
      await keepGroupsInStep(ann.s, ann.groups, await ann.lists(), [await groupOf(ann, group)]),
    ).toBe(0);
    expect(
      await keepGroupsInStep(bob.s, bob.groups, await bob.lists(), [await groupOf(bob, group)]),
    ).toBe(1);
  });

  it('never invites by itself someone only the server says is in the group', async () => {
    const { world, g, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    const trip = await createList(bob.engine, { name: 'Trip', order: 'a0' });
    await shareWithGroup(
      bob.s,
      bob.groups,
      await bob.lists(),
      (await bob.lists()).find((l) => l.id === trip)!,
      await groupOf(bob, group),
    );
    expect(await ann.accept()).toBe(1);
    // The server puts someone of its own into the group, with a key it holds.
    const eve = await world.madeUp('eve');
    g.groups.get(group)!.members.set(eve.id, { sealed: '', by: ann.id });
    for (const p of [ann, bob])
      expect(
        await keepGroupsInStep(p.s, p.groups, await p.lists(), [await groupOf(p, group)]),
      ).toBe(0);
    expect(await world.opened(eve)).toEqual([]);
  });

  it('offers to hand over only what the group owner is in', async () => {
    const { people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    const list = await createList(bob.engine, { name: 'Trip', order: 'a0' });
    await shareWithGroup(
      bob.s,
      bob.groups,
      await bob.lists(),
      (await bob.lists()).find((l) => l.id === list)!,
      await groupOf(bob, group),
    );
    // Ann hasn't accepted yet: nothing to hand her.
    expect(await ownedInGroup(bob.s, await groupOf(bob, group))).toEqual([]);
    expect(await ann.accept()).toBe(1);
    expect(await ownedInGroup(bob.s, await groupOf(bob, group))).toEqual([list]);
    // The group's owner has nothing to hand over.
    expect(await ownedInGroup(ann.s, await groupOf(ann, group))).toEqual([]);
  });

  it('a list belongs to its owner, whoever shared it with the group: they invite its new people, only they can hand it over', async () => {
    const { people } = await setUp(['ann', 'bob', 'cy', 'dee']);
    const [ann, bob, cy, dee] = people as [
      (typeof people)[0],
      (typeof people)[0],
      (typeof people)[0],
      (typeof people)[0],
    ];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    const join = async (p: (typeof people)[0]) => {
      await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), p.info);
      const [i] = (await readGroups(p.s, await p.groups.list())).invitations;
      await acceptGroupInvitation(p.s, p.groups, i!, false);
    };
    for (const p of [bob, cy]) await join(p);
    // Bob's list; Cy, an editor in it, shares it with Ann's group.
    const trip = await createList(bob.engine, { name: 'Trip', order: 'a0' });
    await bob.engine.sync();
    const tripOf = async (p: (typeof people)[0]) => (await p.lists()).find((l) => l.id === trip)!;
    await inviteToList(bob.s, await bob.lists(), await tripOf(bob), cy.info);
    expect(await cy.accept()).toBe(1);
    await shareWithGroup(
      cy.s,
      cy.groups,
      await cy.lists(),
      await tripOf(cy),
      await groupOf(cy, group),
    );
    // Ann isn't in it yet, so Dee joins the group without it.
    await join(dee);
    expect((await groupOf(bob, group)).spaces[0]).toMatchObject({
      addedBy: cy.id,
      missing: [dee.id],
    });
    expect(
      await keepGroupsInStep(bob.s, bob.groups, await bob.lists(), [await groupOf(bob, group)]),
    ).toBe(1);
    expect(await dee.accept()).toBe(1);

    // Everyone is in it now, the group's owner too: only Bob is offered to hand it over.
    expect(await ann.accept()).toBe(1);
    expect(await ownedInGroup(bob.s, await groupOf(bob, group))).toEqual([trip]);
    for (const p of [cy, dee]) expect(await ownedInGroup(p.s, await groupOf(p, group))).toEqual([]);
  });
});

// @feature:share.look-only
describe('a list shared with a group to look at only', () => {
  type P = Awaited<ReturnType<typeof setUp>>['people'][0];
  const listOf = async (p: P, id: string) => (await p.lists()).find((l) => l.id === id)!;

  /** Ann's group with Bob in it, and her area Home with Trip inside. */
  async function home() {
    const { world, g, people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [P, P, P];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    const join = async (p: P) => {
      await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), p.info);
      const [i] = (await readGroups(p.s, await p.groups.list())).invitations;
      await acceptGroupInvitation(p.s, p.groups, i!, false);
    };
    await join(bob);
    const area = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    const trip = await createList(ann.engine, { name: 'Trip', order: 'a1' });
    await nestList(ann.s, await ann.lists(), await listOf(ann, trip), area);
    const share = async (list: string, role?: 'editor' | 'viewer') =>
      shareWithGroup(
        ann.s,
        ann.groups,
        await ann.lists(),
        await listOf(ann, list),
        await groupOf(ann, group),
        role,
      );
    return { world, g, ann, bob, cy, group, join, area, trip, share };
  }

  it('takes in no list of someone who may only look at the area', async () => {
    const { world, ann, bob, area, share } = await home();
    await share(area, 'viewer');
    await bob.accept();
    await bob.housekeeping();
    const own = await createList(bob.engine, { name: 'Diary', order: 'a1' });
    await bob.engine.sync();
    await expect(
      nestList(bob.s, await bob.lists(), await listOf(bob, own), area),
    ).rejects.toMatchObject({ name: 'LookOnlyError' });
    expect((await listOf(bob, own)).parent ?? null).toBeNull();
    expect(world.roleOf(own, ann.id)).toBeUndefined();
  });

  it('brings its people in to look, in the lists inside too, whoever joins later as well', async () => {
    const { world, g, ann, bob, cy, group, join, area, trip, share } = await home();
    await share(area, 'viewer');
    await bob.accept();
    await bob.housekeeping(); // Trip comes along, unasked.
    await join(cy);
    for (const p of [bob, cy])
      for (const list of [area, trip]) expect(world.roleOf(list, p.id)).toBe('viewer');
    expect([...g.looks].sort()).toEqual([`${area}:${group}`, `${trip}:${group}`].sort());

    // They wrote nothing there: who looks can't, so it would wait forever.
    for (const p of [bob, cy]) expect(await p.engine.storage.dirty()).toEqual([]);

    // A list put inside later: the same, and for someone in the area directly, their own role.
    const dee = g.wire(await world.user('dee'));
    await inviteToList(ann.s, await ann.lists(), await listOf(ann, area), dee.info, 'editor');
    await dee.accept();
    const later = await createList(ann.engine, { name: 'Later', order: 'a2' });
    await nestList(ann.s, await ann.lists(), await listOf(ann, later), area);
    for (const p of [bob, cy, dee]) await p.accept();
    expect(world.roleOf(later, bob.id)).toBe('viewer');
    expect(world.roleOf(later, cy.id)).toBe('viewer');
    expect(world.roleOf(later, dee.id)).toBe('editor');
    expect(g.looks.has(`${later}:${group}`)).toBe(true);

    // Whoever joins the group after all that: to look, in what was put inside later too.
    const eve = g.wire(await world.user('eve'));
    await join(eve);
    for (const list of [area, trip, later]) expect(world.roleOf(list, eve.id)).toBe('viewer');
    // Someone in the area directly who joins the group too can still change it.
    await join(dee);
    for (const list of [area, later]) expect(world.roleOf(list, dee.id)).toBe('editor');
  });

  it('is not shared at all by a server from before the role, and a link from before stays', async () => {
    const { world, g, group, trip, share } = await home();
    g.old = true;
    await expect(share(trip, 'viewer')).rejects.toThrow('look_only_unsupported');
    expect(g.links.get(group)!.has(trip)).toBe(false);
    expect(world.shares.filter((s) => s.spaceId === trip)).toEqual([]);
    // Shared for changing before: its people are in the list through it.
    await share(trip);
    await expect(share(trip, 'viewer')).rejects.toThrow('look_only_unsupported');
    expect(g.links.get(group)!.has(trip)).toBe(true);
  });

  it('a list put inside is never shared for changing where the server can’t note the role', async () => {
    const { world, g, ann, bob, area, share } = await home();
    await share(area, 'viewer');
    await bob.accept();
    g.old = true;
    const later = await createList(ann.engine, { name: 'Later', order: 'a2' });
    await nestList(ann.s, await ann.lists(), await listOf(ann, later), area);
    await bob.accept();
    expect(world.roleOf(later, bob.id)).toBe('viewer');
  });

  it('a list put inside while the area’s people can’t be read invites nobody', async () => {
    const { world, ann, area, share } = await home();
    await share(area, 'viewer');
    const before = world.shares.length;
    const members = ann.s.api.members;
    ann.s.api.members = async (id) => {
      if (id === area) throw new Error('offline');
      return members(id);
    };
    const later = await createList(ann.engine, { name: 'Later', order: 'a2' });
    await nestList(ann.s, await ann.lists(), await listOf(ann, later), area);
    expect(world.shares.length).toBe(before);
    // Nor someone whose role the server leaves out.
    ann.s.api.members = async (id) => {
      const res = await members(id);
      const people = res.members.map(({ role: _, ...m }) => m) as typeof res.members;
      return { ...res, members: people, invited: [] };
    };
    const last = await createList(ann.engine, { name: 'Last', order: 'a3' });
    await nestList(ann.s, await ann.lists(), await listOf(ann, last), area);
    expect(world.shares.length).toBe(before);
  });

  it('the owner changes the role for the area and what is theirs inside it', async () => {
    const { g, ann, group, area, trip, share } = await home();
    await share(area);
    const set = async (role: 'editor' | 'viewer') =>
      setGroupRole(ann.s, ann.groups, await ann.lists(), area, await groupOf(ann, group), role);
    await set('viewer');
    // What's inside first: a stop in between leaves no list inside open wider than its area.
    expect(g.roleCalls).toEqual([trip, area]);
    expect(g.looks.size).toBe(2);
    await set('editor');
    expect(g.looks.size).toBe(0);
  });
});

describe('a group invitation from someone whose key changed', () => {
  /** Bob's invitation to Ann's group, which carries one list, as Ann with Cy's keys sent it. */
  async function changed() {
    const { g, people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    await trustContact(bob.engine, ann.info, true);
    const group = await createGroup(cy.s, cy.groups, 'Family');
    const list = await createList(cy.engine, { name: 'Trip', order: 'a0' });
    await shareWithGroup(
      cy.s,
      cy.groups,
      await cy.lists(),
      (await cy.lists()).find((l) => l.id === list)!,
      await groupOf(cy, group),
    );
    await inviteToGroup(cy.s, cy.groups, await cy.lists(), await groupOf(cy, group), bob.info);
    const from = {
      ...ann.info,
      publicKey: cy.info.publicKey,
      kemPublicKey: cy.info.kemPublicKey!,
    };
    for (const i of g.invites) {
      i.from = from;
      for (const sh of i.shares) sh.from = from;
    }
    const [invitation] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    expect(invitation!.name).toBe('Family');
    const member = () => g.groups.get(group)!.members.has(bob.id);
    return { ann, bob, cy, from, list, invitation: invitation!, member };
  }

  it('is refused until the user accepted the new key', async () => {
    const { ann, bob, cy, from, list, invitation, member } = await changed();
    const accept = (trusted?: string) =>
      acceptGroupInvitation(bob.s, bob.groups, invitation, false, trusted);
    await expect(accept()).rejects.toThrow('key changed');
    // The code of the key known before doesn't count for the new one.
    await expect(accept(await fingerprint(ann.info))).rejects.toThrow('key changed');
    expect(member()).toBe(false);
    expect(await getContact(bob.engine, ann.id)).toMatchObject({
      publicKey: ann.info.publicKey,
      verified: true,
    });
    await bob.engine.sync();
    expect((await bob.lists()).some((l) => l.id === list)).toBe(false);

    expect(await accept(await fingerprint(from))).toBe(true);
    expect(member()).toBe(true);
    const contact = await getContact(bob.engine, ann.id);
    expect(contact!.publicKey).toBe(cy.info.publicKey);
    expect(contact!.verified ?? false).toBe(false);
  });

  it('is refused when only the post-quantum key is another one', async () => {
    const { ann, bob, cy, invitation, member } = await changed();
    await trustContact(bob.engine, { ...ann.info, publicKey: cy.info.publicKey }, true);
    await expect(acceptGroupInvitation(bob.s, bob.groups, invitation, false)).rejects.toThrow(
      'key changed',
    );
    expect(member()).toBe(false);
  });

  it('remembers the accepted key of a group without lists too', async () => {
    const { bob, from, invitation, member } = await changed();
    const bare = { ...invitation, shares: [] };
    expect(
      await acceptGroupInvitation(bob.s, bob.groups, bare, false, await fingerprint(from)),
    ).toBe(true);
    expect(member()).toBe(true);
    expect((await getContact(bob.engine, from.id))!.publicKey).toBe(from.publicKey);
  });

  it('keeps another key that came only while it was being accepted', async () => {
    const { ann, bob, cy, invitation, member } = await changed();
    // Bob knows no key for Cy yet; his other device's, compared there, comes during the accept.
    const known = { ...cy.info, publicKey: ann.info.publicKey };
    const groups = {
      ...bob.groups,
      acceptInvite: async (id: string) => {
        await trustContact(bob.engine, known, true);
        return bob.groups.acceptInvite(id);
      },
    };
    const bare = { ...invitation, from: cy.info, shares: [] };
    expect(await acceptGroupInvitation(bob.s, groups, bare, false)).toBe(true);
    expect(member()).toBe(true);
    expect(await getContact(bob.engine, cy.id)).toMatchObject({
      publicKey: known.publicKey,
      verified: true,
    });
  });

  it('leaves out lists sent with other keys than the invitation’s', async () => {
    const { ann, bob, cy, list, invitation, member } = await changed();
    // The invitation is Cy's own; its list says it's from Ann.
    const mixed = { ...invitation, from: cy.info };
    expect(await acceptGroupInvitation(bob.s, bob.groups, mixed, false)).toBe(true);
    expect(member()).toBe(true);
    expect((await getContact(bob.engine, ann.id))!.publicKey).toBe(ann.info.publicKey);
    await bob.engine.sync();
    expect((await bob.lists()).some((l) => l.id === list)).toBe(false);
  });
});

describe('a list put into an area shared with a group', () => {
  it('is shared with the group: its people join it through the group, others directly', async () => {
    const { world, g, people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    // Ann's area Home, shared with the group (Bob) and with Cy directly.
    const home = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    const area = (await ann.lists()).find((l) => l.id === home)!;
    expect(
      await shareWithGroup(ann.s, ann.groups, await ann.lists(), area, await groupOf(ann, group)),
    ).toBe(1);
    expect(await bob.accept()).toBe(1);
    await inviteToList(ann.s, await ann.lists(), area, cy.info);
    expect(await cy.accept()).toBe(1);

    // Later Ann makes Trip and puts it into Home.
    const trip = await createList(ann.engine, { name: 'Trip', order: 'a1' });
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === trip)!,
      home,
    );
    expect(g.links.get(group)!.has(trip)).toBe(true);
    expect(g.tagged.get(trip)!.get(bob.id)).toBe(group);
    expect(g.tagged.get(trip)!.has(cy.id)).toBe(false);
    expect(
      world.shares
        .filter((s) => s.spaceId === trip)
        .map((s) => s.to)
        .sort(),
    ).toEqual([bob.id, cy.id].sort());
    // Both join it with the area, without being asked.
    for (const p of [bob, cy]) await p.accept();
    expect(world.roleOf(trip, bob.id)).toBe('editor');
    expect(world.roleOf(trip, cy.id)).toBe('editor');
  });

  it('is shared with the group even when everyone is in it already', async () => {
    const { g, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    const home = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    await shareWithGroup(
      ann.s,
      ann.groups,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === home)!,
      await groupOf(ann, group),
    );
    await bob.accept();
    // Trip is shared with Bob already, then goes into Home.
    const trip = await createList(ann.engine, { name: 'Trip', order: 'a1' });
    await inviteToList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === trip)!,
      bob.info,
    );
    await bob.accept();
    await nestList(
      ann.s,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === trip)!,
      home,
    );
    expect(g.links.get(group)!.has(trip)).toBe(true);
  });

  it('an editor not in the group invites its people directly', async () => {
    const { world, g, people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [i] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    await acceptGroupInvitation(bob.s, bob.groups, i!, false);
    const home = await createArea(ann.engine, { name: 'Home', order: 'a0' });
    const area = (await ann.lists()).find((l) => l.id === home)!;
    await shareWithGroup(ann.s, ann.groups, await ann.lists(), area, await groupOf(ann, group));
    expect(await bob.accept()).toBe(1);
    await inviteToList(ann.s, await ann.lists(), area, cy.info);
    expect(await cy.accept()).toBe(1);
    await cy.engine.sync();
    // Cy (in Home directly, not in Family) puts her list into Home.
    const notes = await createList(cy.engine, { name: 'Notes', order: 'a0' });
    await nestList(
      cy.s,
      await cy.lists(),
      (await cy.lists()).find((l) => l.id === notes)!,
      home,
    );
    expect(g.links.get(group)!.has(notes)).toBe(false);
    expect(g.tagged.get(notes)?.has(bob.id) ?? false).toBe(false);
    await bob.accept();
    expect(world.roleOf(notes, bob.id)).toBe('editor');
  });
});

describe('inviting someone without an account to a group', () => {
  it('sends the group invitation once they are ready, only to an address this user invited', async () => {
    const { world, g, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    const trip = await createList(ann.engine, { name: 'Trip', order: 'a0' });
    await shareWithGroup(
      ann.s,
      ann.groups,
      await ann.lists(),
      (await ann.lists()).find((l) => l.id === trip)!,
      await groupOf(ann, group),
    );
    expect(
      await invitePendingToGroup(ann.s, ann.groups, { id: group }, ' New@Example.org '),
    ).toEqual({ via: 'email' });
    // The server makes up a pending invitation of its own, for its own account.
    const eve = world.users.get((await world.madeUp('eve')).id)!;
    g.pending.push({
      id: 'made-up',
      group,
      email: eve.email!,
      via: 'email',
      invitedBy: ann.id,
      expiresAt: '2100-01-01T00:00:00Z',
    });
    g.ready(eve.email!, eve);
    // Not ready yet: nothing goes out.
    const run = async () =>
      completePendingGroupInvites(ann.s, ann.groups, await ann.lists(), [
        await groupOf(ann, group),
      ]);
    expect(await run()).toBe(0);

    // Someone signs up with the address: one group invitation, carrying Trip.
    const neo = g.wire(await world.user('new'));
    g.ready('new@example.org', neo.info);
    expect(await run()).toBe(1);
    const [invitation] = (await readGroups(neo.s, await neo.groups.list())).invitations;
    expect(invitation!.name).toBe('Family');
    expect(invitation!.shares.map((s) => s.spaceId)).toEqual([trip]);
    expect(g.invites.some((i) => i.to === eve.id)).toBe(false);
    // Done: not sent again.
    expect(await run()).toBe(0);
    expect(g.invites.filter((i) => i.to === neo.id)).toHaveLength(1);
    void bob;
  });

  it('a withdrawn invitation by email sends nothing', async () => {
    const { world, g, people } = await setUp(['ann']);
    const [ann] = people as [(typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    await invitePendingToGroup(ann.s, ann.groups, { id: group }, 'new@example.org');
    const [p] = (await groupOf(ann, group)).pending!;
    await withdrawPendingFromGroup(ann.s, ann.groups, { id: group }, p!);
    expect((await groupOf(ann, group)).pending).toEqual([]);
    // Even if the server keeps it.
    g.pending.push({ ...p!, group });
    const neo = await world.user('new');
    g.ready('new@example.org', neo.info);
    expect(
      await completePendingGroupInvites(ann.s, ann.groups, await ann.lists(), [
        await groupOf(ann, group),
      ]),
    ).toBe(0);
  });

  it('a request said yes to lets the group invitation in without asking again', async () => {
    const { g, people } = await setUp(['ann', 'bob', 'cy']);
    const [ann, bob, cy] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    const request: GroupRequest = {
      id: 'r1',
      groupId: group,
      from: ann.info,
      expiresAt: '2100-01-01T00:00:00Z',
    };
    const answered: string[] = [];
    const answers = {
      answerShareRequest: async (id: string, answer: 'accept' | 'decline') => {
        answered.push(`${id} ${answer}`);
        return true;
      },
    };
    expect(await acceptGroupRequest(answers, bob.s, request)).toBe(true);
    expect(answered).toEqual(['r1 accept']);
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [invitation] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    expect(await expectedGroupInvitation(bob.s, invitation!)).toBe(true);
    // From someone else, or for another group: asked as always.
    expect(await expectedGroupInvitation(bob.s, { ...invitation!, from: cy.info })).toBe(false);
    expect(await expectedGroupInvitation(bob.s, { ...invitation!, groupId: randomUuid() })).toBe(
      false,
    );
    // Ann's key changed since: asked, with the warning.
    await trustContact(bob.engine, { ...ann.info, publicKey: cy.info.publicKey }, false);
    expect(await expectedGroupInvitation(bob.s, invitation!)).toBe(false);
    // As another request from her is, without the code shown with the warning.
    await expect(acceptGroupRequest(answers, bob.s, request)).rejects.toThrow('key changed');
    await trustContact(bob.engine, ann.info, false);
    expect(await joinExpectedGroup(bob.s, bob.groups, invitation!)).toBe(true);
    expect(g.groups.get(group)!.members.has(bob.id)).toBe(true);
    // Used up.
    expect(await expectedGroupInvitation(bob.s, invitation!)).toBe(false);
  });

  it('asks as usual for an expected invitation that is not all the requester’s', async () => {
    const { world, people } = await setUp(['ann', 'bob']);
    const [ann, bob] = people as [(typeof people)[0], (typeof people)[0]];
    const group = await createGroup(ann.s, ann.groups, 'Family');
    const request: GroupRequest = {
      id: 'r1',
      groupId: group,
      from: ann.info,
      expiresAt: '2100-01-01T00:00:00Z',
    };
    const answers = { answerShareRequest: async () => true };
    await acceptGroupRequest(answers, bob.s, request);
    await inviteToGroup(ann.s, ann.groups, await ann.lists(), await groupOf(ann, group), bob.info);
    const [invitation] = (await readGroups(bob.s, await bob.groups.list())).invitations;
    // The server swaps in a name Ann didn't seal: it doesn't open.
    expect(await expectedGroupInvitation(bob.s, { ...invitation!, name: null })).toBe(false);
    // Or bundles an invitation to a list of its own account.
    const eve = world.users.get((await world.madeUp('eve')).id)!;
    const planted = {
      id: 'x',
      spaceId: randomUuid(),
      kind: 'invite' as const,
      sealed: '',
      from: eve,
    };
    expect(await expectedGroupInvitation(bob.s, { ...invitation!, shares: [planted] })).toBe(false);
    expect(await expectedGroupInvitation(bob.s, invitation!)).toBe(true);
  });
});
