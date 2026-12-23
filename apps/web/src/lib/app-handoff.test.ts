import { describe, expect, it } from 'vitest';
import { parseHandoff } from './app-handoff';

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
