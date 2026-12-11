import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** A localStorage that counts its reads, and a window to send `storage` events on */
function storage(contents: Record<string, string> = {}) {
  const kept = new Map(Object.entries(contents));
  const reads = { n: 0 };
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (reads.n++, kept.get(k) ?? null),
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
  const events = new EventTarget();
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  const fromOtherTab = (key: string, newValue: string | null) =>
    events.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
  return { kept, reads, fromOtherTab };
}

describe('stored (jwrTKxzX)', () => {
  it('reads storage once, however often its value is read', async () => {
    const s = storage({ 'ensydo:x': '["a"]' });
    const { stored } = await import('./stored.svelte');
    const x = stored<string[]>('ensydo:x', []);
    for (let i = 0; i < 100; i++) expect(x.current).toEqual(['a']);
    expect(s.reads.n).toBe(1);
    // The same one for every caller.
    expect(stored<string[]>('ensydo:x', [])).toBe(x);
  });

  it('writes what is set, and takes what another tab wrote', async () => {
    const s = storage();
    const { stored } = await import('./stored.svelte');
    const x = stored<string[]>('ensydo:x', []);
    expect(x.current).toEqual([]);
    x.current = ['b'];
    expect(x.current).toEqual(['b']);
    expect(s.kept.get('ensydo:x')).toBe('["b"]');
    s.fromOtherTab('ensydo:x', '["c"]');
    expect(x.current).toEqual(['c']);
    // Something unreadable changes nothing.
    s.fromOtherTab('ensydo:x', '{');
    expect(x.current).toEqual(['c']);
  });

  it('forgets in this page too', async () => {
    const s = storage({ 'ensydo:x': '["a"]' });
    const { stored, forgetStored } = await import('./stored.svelte');
    const x = stored<string[]>('ensydo:x', []);
    forgetStored('ensydo:x');
    expect(x.current).toEqual([]);
    expect(s.kept.has('ensydo:x')).toBe(false);
  });
});
