import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSignupRef, keepSignupRef } from './signup-ref';

// The campaign of the link that opened the app, kept for the sign-up (Aq2zw1u5).
describe('signup ref', () => {
  let map: Map<string, string>;
  beforeEach(() => {
    map = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    });
  });

  it('keeps a campaign name, and a newer one replaces it', () => {
    keepSignupRef('https://app.ensydo.com/?ref=site-hero');
    expect(map.get('ensydo:signup-ref')).toBe('site-hero');
    keepSignupRef('https://app.ensydo.com/today?x=1&ref=site-pricing');
    expect(map.get('ensydo:signup-ref')).toBe('site-pricing');
    clearSignupRef();
    expect(map.has('ensydo:signup-ref')).toBe(false);
  });

  it('keeps nothing else: addresses, capitals, spaces, too long', () => {
    for (const ref of ['https://evil.example/', 'Hero', 'a b', 'x'.repeat(41), '-x', ''])
      keepSignupRef(`https://app.ensydo.com/?ref=${encodeURIComponent(ref)}`);
    keepSignupRef('not a url');
    expect(map.size).toBe(0);
  });
});
