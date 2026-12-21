import { describe, expect, it, vi } from 'vitest';
import { deriveIdentity, generateKey, sealForDevice, WrongDeviceLinkError } from '@ensydo/kernel';

/** The server's answers (`fetch`'s arguments in, a response out); offline unless a test says. */
const server = vi.hoisted(() => ({
  answer: (_url: string, _init?: RequestInit): Promise<Response> =>
    Promise.reject(new TypeError('offline')),
}));
vi.mock('./native/platform', () => ({
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) =>
    server.answer(input instanceof Request ? input.url : String(input), init),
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
const { forgetLink, keepLink, keptLink, openLink, parseLink } = await import('./device-link');

const id = 'A'.repeat(22);
const key = 'b'.repeat(42) + '_';
const secret = 'c'.repeat(21) + '-';

describe('parseLink', () => {
  it('reads the link of a new device’s QR code: its ID, its key’s hash and the secret', () => {
    expect(parseLink(`https://ensydo.example/link#${id}.${key}.${secret}`)).toEqual({
      id,
      keyHash: key,
      secret,
    });
    // From a build before the secret (v2).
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
    expect(parseLink(`https://ensydo.example/link#${id}.${key}.${secret}x`)).toBeNull();
    expect(parseLink(`https://ensydo.example/link#${id}.${key}.`)).toBeNull();
    expect(parseLink('http://[nonsense')).toBeNull();
  });
});

describe('a kept link', () => {
  it('waits in the tab until it’s forgotten', () => {
    expect(keptLink()).toBeNull();
    keepLink({ id, keyHash: key, secret });
    expect(keptLink()).toEqual({ id, keyHash: key, secret });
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

describe('the new device', () => {
  it('refuses a master key the server sealed to its key, even with a matching identity', async () => {
    const linkId = 'L'.repeat(22);
    let posted = '';
    const own = await generateKey();
    const identity = (await deriveIdentity(own)).publicKey;
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    // The server has the key the device posted, and answers with a master key of its own sealed
    // to it, and the identity that goes with that key.
    server.answer = async (url, init) => {
      if (init?.method === 'POST') {
        posted = (JSON.parse(String(init.body)) as { publicKey: string }).publicKey;
        return json({ id: linkId, expiresIn: 600 });
      }
      if (url.endsWith(`/api/links/${linkId}`))
        return json({ sealed: await sealForDevice(own, linkId, posted), identity });
      return new Response(null, { status: 204 });
    };
    const link = await openLink();
    await expect(link.wait(new AbortController().signal)).rejects.toThrow(WrongDeviceLinkError);
    // The QR code: the link, the key's hash and the secret.
    expect(link.url).toMatch(new RegExp(`/link#${linkId}\\.[\\w-]{43}\\.[\\w-]{22}$`));
  });
});
