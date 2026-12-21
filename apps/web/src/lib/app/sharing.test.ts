import { describe, expect, it, vi } from 'vitest';
import type { MembersResponse } from '@ensydo/kernel';
import * as api from '../api';
import { setSealedItem } from '../sealed-local';
import type { Profiles } from './profiles.svelte';
import { Sharing, membersFresh } from './sharing.svelte';

vi.mock('../api', () => ({ getMembers: vi.fn() }));

const two = [
  { id: 'a', email: 'a@example.com' },
  { id: 'b', email: 'b@example.com' },
];

describe('membersFresh', () => {
  it('trusts the members while the pull brings the tag they came with, however long', () => {
    expect(membersFresh({ members: 2, membersTag: 't1' }, two, 't1', 0, 1e12)).toBe(true);
  });

  it('fetches when the tag changed, even with the same count (someone swapped in)', () => {
    expect(membersFresh({ members: 2, membersTag: 't2' }, two, 't1', 1000, 1000)).toBe(false);
  });

  it('fetches what was never fetched, or fetched without a tag this start', () => {
    expect(membersFresh({ members: 2, membersTag: 't1' }, undefined, undefined, undefined)).toBe(
      false,
    );
    expect(membersFresh({ members: 2, membersTag: 't1' }, two, undefined, 1000, 1000)).toBe(false);
  });

  it('from a server without tags: by count and a 10-minute TTL, as before', () => {
    const at = 1_000_000;
    expect(membersFresh({ members: 2 }, two, undefined, at, at + 60_000)).toBe(true);
    expect(membersFresh({ members: 3 }, two, undefined, at, at + 60_000)).toBe(false);
    expect(membersFresh({ members: 2 }, two, undefined, at, at + 10 * 60_000)).toBe(false);
  });
});

describe('Sharing.refreshMembers', () => {
  it("two refreshes side by side don't tell a list's members as joined (UvCJHbIa)", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    // A login's first sync and the next one: the second fetch answers after the first refresh
    // is through, which marks the list seen.
    const answers: ((r: MembersResponse) => void)[] = [];
    vi.mocked(api.getMembers).mockImplementation(
      () => new Promise<MembersResponse>((r) => answers.push(r)),
    );
    const sharing = new Sharing(
      { me: { id: 'me' } as never, engine: null, changed() {}, syncNow: async () => {} },
      {} as Profiles,
    );
    sharing.spaces = [{ id: 'garden', kind: 'list', role: 'owner', members: 2 }];
    const members = {
      members: [
        { id: 'me', email: 'me@example.test', publicKey: 'k1', role: 'owner' },
        { id: 'bob', email: 'bob@example.test', publicKey: 'k2', role: 'member' },
      ],
    } as unknown as MembersResponse;
    const first = sharing.refreshMembers();
    const second = sharing.refreshMembers();
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(0));
    answers.shift()!(members);
    await first;
    // The second may have asked meanwhile (old code) or not at all (members known now).
    while (answers.length) answers.shift()!(members);
    await second;
    expect(sharing.memberNews).toEqual([]);
    expect(sharing.membersOf('garden').map((u) => u.id)).toEqual(['me', 'bob']);
    vi.unstubAllGlobals();
  });

  it('a member hears who left, not who joined (GDzc6Y7D); the owner hears both', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const user = (id: string) => ({
      id,
      email: `${id}@example.test`,
      publicKey: id,
      role: 'editor',
    });
    const news = async (role: 'owner' | 'editor') => {
      store.clear();
      // What a logout leaves: nothing kept (members wait in memory until the storage key loads).
      setSealedItem('ensydo:members', null);
      const sharing = new Sharing(
        { me: { id: 'me' } as never, engine: null, changed() {}, syncNow: async () => {} },
        {} as Profiles,
      );
      const refresh = async (ids: string[], tag: string) => {
        vi.mocked(api.getMembers).mockResolvedValue({
          members: ids.map(user),
        } as unknown as MembersResponse);
        sharing.spaces = [{ id: 'trip', kind: 'list', role, members: ids.length, membersTag: tag }];
        await sharing.refreshMembers();
      };
      await refresh(['me', 'ann', 'bob'], 't1');
      await refresh(['me', 'ann', 'cy'], 't2');
      return sharing.memberNews.map((n) => `${n.kind} ${n.userId}`).sort();
    };
    expect(await news('editor')).toEqual(['left bob']);
    expect(await news('owner')).toEqual(['joined cy', 'left bob']);
    vi.unstubAllGlobals();
  });
});
