import { describe, expect, it, vi } from 'vitest';

vi.mock('./native/platform', () => ({
  apiFetch: () => Promise.reject(new TypeError('offline')),
  isBundled: false,
  serverUrl: () => '',
}));
vi.stubGlobal('location', new URL('https://ensydo.example/settings'));
const session = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => void session.set(k, v),
  removeItem: (k: string) => void session.delete(k),
});
const { forgetLink, keepLink, keptLink, parseLink } = await import('./device-link');

const id = 'A'.repeat(22);
const key = 'b'.repeat(42) + '_';

describe('parseLink', () => {
  it('reads the link of a new device’s QR code: its ID and its key’s hash', () => {
    expect(parseLink(`https://ensydo.example/link#${id}.${key}`)).toEqual({ id, keyHash: key });
    // Relative to this page, or another server's.
    expect(parseLink(`/link#${id}.${key}`)).toEqual({ id, keyHash: key });
    expect(parseLink(`https://other.example/link#${id}.${key}`)?.id).toBe(id);
  });

  it('refuses anything else', () => {
    expect(parseLink(`https://ensydo.example/other#${id}.${key}`)).toBeNull();
    expect(parseLink(`https://ensydo.example/link#${id}`)).toBeNull();
    expect(parseLink(`https://ensydo.example/link#${id.slice(1)}.${key}`)).toBeNull();
    expect(parseLink(`https://ensydo.example/link#${id}.${key}x`)).toBeNull();
    expect(parseLink('http://[nonsense')).toBeNull();
  });
});

describe('a kept link', () => {
  it('waits in the tab until it’s forgotten', () => {
    expect(keptLink()).toBeNull();
    keepLink({ id, keyHash: key });
    expect(keptLink()).toEqual({ id, keyHash: key });
    forgetLink();
    expect(keptLink()).toBeNull();
  });

  it('is none when a build from before device link v2 kept it (the key, not its hash)', () => {
    session.set('ensydo:device-link', JSON.stringify({ id, publicKey: key }));
    expect(keptLink()).toBeNull();
  });

  it('is none when what’s kept can’t be read', () => {
    session.set('ensydo:device-link', '{broken');
    expect(keptLink()).toBeNull();
  });
});
