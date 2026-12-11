import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const { newInvitations } = await import('./invitation-notices');

describe('newInvitations', () => {
  it('tells each invitation once, per user', () => {
    expect(newInvitations('u1', ['a'])).toEqual(['a']);
    expect(newInvitations('u1', ['a'])).toEqual([]);
    expect(newInvitations('u1', ['a', 'b'])).toEqual(['b']);
    expect(newInvitations('u2', ['a'])).toEqual(['a']);
  });

  it('forgets answered ones', () => {
    newInvitations('u3', ['a', 'b']);
    expect(newInvitations('u3', ['b'])).toEqual([]);
    expect(store.get('ensydo:invites-told:u3')).toBe('["b"]');
    expect(newInvitations('u3', [])).toEqual([]);
    expect(store.has('ensydo:invites-told:u3')).toBe(false);
  });

  it('starts over from something unreadable', () => {
    store.set('ensydo:invites-told:u4', '{');
    expect(newInvitations('u4', ['a'])).toEqual(['a']);
  });
});
