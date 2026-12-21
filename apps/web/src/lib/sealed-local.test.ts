import { localCrypto } from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepMe, knownMe, ownOf } from './app/records';
import { getSealedItem, onLocalSealer, setSealedItem, useLocalSealer } from './sealed-local';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const sealer = async () => {
  const c = await localCrypto();
  return { c, k: c.key(c.newKey()) };
};

afterEach(() => {
  store.clear();
  useLocalSealer(null);
});

describe('sealed localStorage values', () => {
  it('waits for the key in memory, never in the clear, then seals', async () => {
    setSealedItem('ensydo:members', '{"L":[{"email":"ann@example.com"}]}');
    expect([...store.values()].join()).not.toContain('ann@');
    expect(getSealedItem('ensydo:members')).toContain('ann@');
    const told = vi.fn();
    onLocalSealer(told);
    useLocalSealer(await sealer());
    expect(told).toHaveBeenCalledOnce();
    expect(store.get('ensydo:members')).toMatch(/^lk1:/);
    expect([...store.values()].join()).not.toContain('ann@');
    expect(getSealedItem('ensydo:members')).toBe('{"L":[{"email":"ann@example.com"}]}');
    setSealedItem('ensydo:members', null);
    expect(store.has('ensydo:members')).toBe(false);
  });

  it('reads a value from before as it is and seals it; another key reads as none', async () => {
    store.set('ensydo:agent-names', '{"a":"Claude"}');
    expect(getSealedItem('ensydo:agent-names')).toBe('{"a":"Claude"}');
    useLocalSealer(await sealer());
    expect(getSealedItem('ensydo:agent-names')).toBe('{"a":"Claude"}');
    expect(store.get('ensydo:agent-names')).toMatch(/^lk1:/);
    useLocalSealer(await sealer());
    expect(getSealedItem('ensydo:agent-names')).toBeNull();
  });

  it("keeps the user's email sealed, their ID in the clear for the next start", async () => {
    useLocalSealer(await sealer());
    keepMe({ id: 'u1', email: 'me@example.com', hasPassword: true });
    expect(store.get('ensydo:me')).not.toContain('me@example.com');
    expect(JSON.parse(store.get('ensydo:me')!).id).toBe('u1');
    expect(knownMe()).toMatchObject({ id: 'u1', email: 'me@example.com' });
    // Before the key loads: the ID alone; the email is filled in once it has.
    const s = await sealer();
    useLocalSealer(null);
    expect(knownMe()).toMatchObject({ id: 'u1', email: null });
    useLocalSealer(s);
    keepMe({ id: 'u1', email: 'me@example.com', hasPassword: true });
    expect(ownOf({ id: 'u1', email: null, hasPassword: true })).toEqual({
      email: 'me@example.com',
    });
    keepMe(null);
    expect(store.size).toBe(0);
  });

  it('reads a user kept in the clear from before, email included', () => {
    store.set('ensydo:me', JSON.stringify({ id: 'u2', email: 'old@example.com' }));
    expect(knownMe()).toMatchObject({ id: 'u2', email: 'old@example.com' });
  });
});
