import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const { newInvitations, toldByName } = await import('./invitation-notices');

describe('newInvitations', () => {
  it('tells each invitation once, per user', () => {
    expect(newInvitations('u1', ['a'])).toEqual(['a']);
    expect(newInvitations('u1', ['a'])).toEqual([]);
    expect(newInvitations('u1', ['a', 'b'])).toEqual(['b']);
    expect(newInvitations('u2', ['a'])).toEqual(['a']);
  });

  it('doesn’t tell one again that was withdrawn and sent anew within a day (AbsnXt3G)', () => {
    const hour = 60 * 60 * 1000;
    newInvitations('u3', ['a', 'b'], 0);
    expect(newInvitations('u3', ['b'], hour)).toEqual([]);
    expect(newInvitations('u3', ['a', 'b'], 2 * hour)).toEqual([]);
    expect(newInvitations('u3', [], 3 * hour)).toEqual([]);
    // A day after they went they're forgotten.
    expect(newInvitations('u3', [], 27 * hour)).toEqual([]);
    expect(store.has('ensydo:invites-told:u3')).toBe(false);
    expect(newInvitations('u3', ['a'], 28 * hour)).toEqual(['a']);
  });

  it('starts over from something unreadable', () => {
    store.set('ensydo:invites-told:u4', '{');
    expect(newInvitations('u4', ['a'])).toEqual(['a']);
  });
});

describe('toldByName', () => {
  it('knows a hidden tab’s notice of just now, and no other', () => {
    const n = (tag: string, data: unknown) => ({ tag, data });
    expect(toldByName(n('invite:s1', { at: 1000 }), 2000)).toBe(true);
    expect(toldByName(n('invite:s1', { at: 1000 }), 200_000)).toBe(false);
    expect(toldByName(n('activity:t1', { at: 1000 }), 2000)).toBe(false);
    expect(toldByName(n('invite:s1', null), 2000)).toBe(false);
  });
});
