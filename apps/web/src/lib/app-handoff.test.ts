import { afterEach, describe, expect, it, vi } from 'vitest';
import { handOff, parseHandoff } from './app-handoff';

const c = 'a'.repeat(43);
const k = 'B'.repeat(1622);
const s = 'state_0123456789';

describe('app sign-in from the browser', () => {
  it('reads the request from /app-signin', () => {
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&k=${k}`)).toEqual({
      challenge: c,
      state: s,
      publicKey: k,
    });
  });

  it("knows the desktop app's request, whose redirect is its loopback port", () => {
    expect(
      parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&k=${k}&t=desktop&p=51234`),
    ).toEqual({ challenge: c, state: s, publicKey: k, to: 'desktop', port: 51234 });
    // Without a port (an old desktop app's ensydo:// redirect) there's nowhere safe to go.
    for (const p of ['', '&p=80', '&p=x', '&p=70000'])
      expect(
        parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&k=${k}&t=desktop${p}`),
      ).toBe(null);
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&k=${k}&t=x`)?.to).toBe(
      undefined,
    );
  });

  it("knows the extension's request, whose redirect is the server's page it watches", () => {
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&k=${k}&t=extension`)).toEqual(
      {
        challenge: c,
        state: s,
        publicKey: k,
        to: 'extension',
      },
    );
    // Still a whole request: nothing for the extension without one.
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&t=extension`)).toBeNull();
  });

  it("knows the native Android app's request, whose redirect is the app's scheme", () => {
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}&k=${k}&t=native`)).toEqual({
      challenge: c,
      state: s,
      publicKey: k,
      to: 'native',
    });
  });

  it('takes nothing else', () => {
    expect(parseHandoff(`https://ensydo.test/link#c=${c}&s=${s}&k=${k}`)).toBeNull();
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=${s}`)).toBeNull();
    expect(parseHandoff(`https://ensydo.test/app-signin#c=short&s=${s}&k=${k}`)).toBeNull();
    expect(parseHandoff(`https://ensydo.test/app-signin#c=${c}&s=no&k=${k}`)).toBeNull();
  });
});

describe("the desktop app's sign-in", () => {
  afterEach(() => vi.unstubAllGlobals());

  const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36';
  const MAC =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0';

  /** Whether the server is asked, in a browser like this, once the user said yes */
  async function asked(
    [userAgent, maxTouchPoints, finger]: [string, number, boolean],
    to?: 'desktop' | 'extension' | 'native',
  ) {
    const fetch = vi.fn(async () => new Response(null, { status: 400 }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' && finger }));
    const req = { challenge: c, state: s, publicKey: k, to, port: 51234 };
    expect(await handOff(new Uint8Array(32), req)).toBeNull();
    return fetch.mock.calls.length > 0;
  }

  it.each<[string, [string, number, boolean]]>([
    ['an Android tablet', [LINUX, 5, true]],
    ['an iPad', [MAC, 5, true]],
    ['an iPad with a trackpad', [MAC, 5, false]],
  ])('never from %s', async (_, browser) => {
    expect(await asked(browser, 'desktop')).toBe(false);
    // The other apps' sign-ins come back another way.
    expect(await asked(browser)).toBe(true);
    expect(await asked(browser, 'extension')).toBe(true);
  });

  it.each<[string, [string, number, boolean]]>([
    ['Linux', [LINUX, 0, false]],
    ['a Linux laptop with a touchscreen', [LINUX, 10, false]],
    ['a Mac', [MAC, 0, false]],
    ['a Windows tablet', [WINDOWS, 10, true]],
  ])('from %s', async (_, browser) => {
    expect(await asked(browser, 'desktop')).toBe(true);
  });
});
