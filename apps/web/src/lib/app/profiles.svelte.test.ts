import {
  createList,
  deriveIdentity,
  deriveKemIdentity,
  generateKey,
  MemoryStorage,
  project,
  SyncEngine,
  vouch,
  type Me,
  type MembersResponse,
} from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The server as the profile sees it: its space, its members, what it was sent */
const server = vi.hoisted(() => ({
  members: { members: [], invited: [] } as unknown as MembersResponse,
  shared: [] as { space: string; to: string; kind: string }[],
  removed: [] as string[],
  down: false,
}));
vi.mock('../api', () => ({
  profileSpace: async () => '00000000-0000-4000-8000-0000000000aa',
  getMembers: async () => {
    if (server.down) throw new TypeError('offline');
    return server.members;
  },
  shareKey: async (space: string, req: { to: string; kind: string }) =>
    void server.shared.push({ space, to: req.to, kind: req.kind }),
  removeMember: async (_space: string, id: string) => void server.removed.push(id),
}));
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const { Profiles } = await import('./profiles.svelte');

const me = '00000000-0000-4000-8000-000000000001';
const ann = '00000000-0000-4000-8000-000000000002';
const bob = '00000000-0000-4000-8000-000000000003';

async function setUp(user: Partial<Me> & { local?: boolean } = {}) {
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
    },
    userId: me,
    masterKey: await generateKey(),
  });
  const host = { me: { id: me, email: 'me@example.test', ...user } as Me, engine };
  const profiles = new Profiles(host);
  const own = async () => {
    const view = project(await engine.storage.all());
    profiles.people = view;
    return profiles.of(me);
  };
  /** The keys made here reach the server, as a push leaves their records. */
  const pushKeys = async () => {
    const all = await engine.storage.all();
    const keys = all.filter((r) => r.payload?.type === 'key').map((r) => r.id);
    await engine.storage.modify(keys, (r) => r && { ...r, dirty: false, seq: 7, rev: r.rev + 1 });
  };
  return { engine, host, profiles, own, pushKeys };
}

const person = async (id: string, email: string) => {
  const mk = await generateKey();
  return {
    id,
    email,
    publicKey: (await deriveIdentity(mk)).publicKey,
    kemPublicKey: (await deriveKemIdentity(mk)).kemPublicKey,
  };
};

beforeEach(() => {
  store.clear();
  server.members = { members: [], invited: [] } as unknown as MembersResponse;
  server.shared = [];
  server.removed = [];
  server.down = false;
});

describe('Profiles', () => {
  it('makes the profile’s space once, kept on this device', async () => {
    const t = await setUp();
    expect(await t.profiles.sync({})).toBe(true);
    expect(t.profiles.space).toBe('00000000-0000-4000-8000-0000000000aa');
    expect(store.get(`ensydo:profile-space:${me}`)).toBe(t.profiles.space);
    expect(await t.own()).toBeTruthy();
    expect(await t.profiles.sync({})).toBe(false);
    t.profiles.reset();
    expect(t.profiles.space).toBeNull();
  });

  // The name and picture don't wait for the first sync (1pY9dUCR):
  // the device knows the space from before.
  it('finds the own profile from the remembered space, before the first sync', async () => {
    const t = await setUp();
    await t.profiles.sync({});
    const space = t.profiles.space!;
    const { updateProfile } = await import('@ensydo/kernel');
    await updateProfile(t.engine, space, { name: 'Carol' });
    // A new start: nothing synced yet, the local data read.
    const fresh = new Profiles(t.host);
    fresh.people = project(await t.engine.storage.all());
    expect(fresh.space).toBeNull();
    expect(fresh.of(me)?.name).toBe('Carol');
    expect(fresh.nameOf(me, 'me@example.test')).toBe('Carol');
  });

  it('local mode: makes the space here and shares nothing', async () => {
    const t = await setUp({ local: true });
    expect(await t.profiles.sync({ l1: [await person(ann, 'ann@example.test')] })).toBe(true);
    expect(t.profiles.space).toMatch(/^[0-9a-f-]{36}$/);
    expect(t.profiles.space).not.toBe('00000000-0000-4000-8000-0000000000aa');
    expect(server.shared).toEqual([]);
  });

  it('shares the profile with everyone in a shared list, and only them', async () => {
    const t = await setUp();
    const a = await person(ann, 'ann@example.test');
    const b = await person(bob, 'bob@example.test');
    const l1 = await createList(t.engine, { name: 'One', order: 'a' });
    const l2 = await createList(t.engine, { name: 'Two', order: 'b' });
    await vouch(t.engine, l1, a);
    await vouch(t.engine, l2, b);
    server.members = {
      members: [{ id: me }, { id: bob }],
      invited: [{ id: '00000000-0000-4000-8000-000000000009' }],
    } as unknown as MembersResponse;
    const people = { [l1]: [a, { id: me, email: 'me@example.test' }], [l2]: [b, a] };
    await t.profiles.sync(people);
    // Its key was made just now: one another device made may still win, so nobody gets it yet
    // (d34ycVJj). Who shares no list any more is taken out all the same.
    expect(server.shared).toEqual([]);
    expect(server.removed).toEqual(['00000000-0000-4000-8000-000000000009']);
    server.removed = [];
    await t.pushKeys();
    await t.profiles.sync(people);
    // Bob has it already; Ann gets it; the one invited without a shared list any more doesn't.
    expect(server.shared).toEqual([{ space: t.profiles.space, to: ann, kind: 'profile' }]);
    expect(server.removed).toEqual(['00000000-0000-4000-8000-000000000009']);
    // The same people again: nothing asked.
    server.shared = [];
    server.members = { members: [], invited: [] } as unknown as MembersResponse;
    await t.profiles.sync({ [l1]: [a], [l2]: [b] });
    expect(server.shared).toEqual([]);
  });

  // The profile's people follow the shared lists', whether or not a list names them (AfgZ1ESQ).
  it('takes someone out once no list is shared with them', async () => {
    const t = await setUp();
    const l1 = await createList(t.engine, { name: 'One', order: 'a' });
    const a = await person(ann, 'ann@example.test');
    server.members = { members: [{ id: me }, a], invited: [] } as unknown as MembersResponse;
    await t.profiles.sync({ [l1]: [a] });
    expect(server.removed).toEqual([]);
    await t.profiles.sync({});
    expect(server.removed).toEqual([ann]);
  });

  it('takes out who is left in the profile when the app starts with no shared list', async () => {
    const t = await setUp();
    server.members = {
      members: [{ id: me }, { id: ann }],
      invited: [],
    } as unknown as MembersResponse;
    await t.profiles.sync({});
    expect(server.removed).toEqual([ann]);
    // Checked once: the next run doesn't ask again.
    await t.profiles.sync({});
    expect(server.removed).toEqual([ann]);
  });

  it('checks the profile’s people again after a run without the server', async () => {
    const t = await setUp();
    server.members = {
      members: [{ id: me }, { id: ann }],
      invited: [],
    } as unknown as MembersResponse;
    server.down = true;
    await expect(t.profiles.sync({})).rejects.toThrow('offline');
    server.down = false;
    await t.profiles.sync({});
    expect(server.removed).toEqual([ann]);
  });

  // A device with an old list of people: once it knows the new one, they get it again.
  it('gives the profile again to someone an old list of people lacked', async () => {
    const t = await setUp();
    const l1 = await createList(t.engine, { name: 'One', order: 'a' });
    const a = await person(ann, 'ann@example.test');
    await vouch(t.engine, l1, a);
    server.members = { members: [{ id: me }, a], invited: [] } as unknown as MembersResponse;
    await t.profiles.sync({ [l1]: [] });
    expect(server.removed).toEqual([ann]);
    server.members = { members: [{ id: me }], invited: [] } as unknown as MembersResponse;
    await t.pushKeys();
    await t.profiles.sync({ [l1]: [a] });
    expect(server.shared).toEqual([{ space: t.profiles.space, to: ann, kind: 'profile' }]);
  });

  // Right after the start a list may not be readable: who's in the profile may be in it.
  it('takes nobody out while a list’s people are unknown', async () => {
    const t = await setUp();
    server.members = {
      members: [{ id: me }, { id: ann }],
      invited: [],
    } as unknown as MembersResponse;
    await t.profiles.sync({}, false);
    expect(server.removed).toEqual([]);
    await t.profiles.sync({});
    expect(server.removed).toEqual([ann]);
  });

  it('shares it only with people a shared list names, not whoever the server says', async () => {
    const t = await setUp();
    const l1 = await createList(t.engine, { name: 'One', order: 'a' });
    // A user the server made up, with a key it holds, in one of this user's lists (and in a list
    // this device doesn't even have): no member record names them.
    const madeUp = await person(ann, 'x@example.test');
    const people = { [l1]: [{ id: me, email: 'me@example.test' }, madeUp], l9: [madeUp] };
    await t.profiles.sync(people as never);
    await t.pushKeys();
    await t.profiles.sync(people as never);
    expect(server.shared).toEqual([]);
    // Once the list names them (they joined, its member record came with the sync), they get it.
    await vouch(t.engine, l1, madeUp);
    await t.profiles.sync(people as never);
    expect(server.shared).toEqual([{ space: t.profiles.space, to: ann, kind: 'profile' }]);
  });

  it('names people by their profile, an agent’s name or their email', async () => {
    const t = await setUp();
    expect(t.profiles.of(null)).toBeUndefined();
    expect(t.profiles.of(ann)).toBeUndefined();
    expect(t.profiles.nameOf(ann, 'ann.smith@example.test')).toBe('ann.smith');
  });
});
