import { describe, expect, it } from 'vitest';
import { newDeviceId, newId } from '@ensydo/kernel';
import { cmpText, orderBetween, ordersBetween } from '@ensydo/kernel';
import { coarseUserAgent, deviceOf, mobileDevice } from '@ensydo/kernel';

describe('ids', () => {
  it('makes UUIDv4s', async () => {
    expect(await newId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(await newDeviceId()).toMatch(/^[0-9a-z]{10}$/);
  });
});

describe('order', () => {
  // Total, so a sort's result doesn't depend on the engine (MrTKMV6A): strings as `<` does, before
  // anything else, which all tie.
  it('compares text fields totally, strings first', () => {
    const xs: unknown[] = [undefined, 'b', null, 3, 'a', true, '\u{1F600}', '\uFF61', ''];
    for (const a of xs)
      for (const b of xs) {
        expect(Math.sign(cmpText(a, b))).toBe(-Math.sign(cmpText(b, a)) || 0);
        for (const c of xs)
          if (cmpText(a, b) <= 0 && cmpText(b, c) <= 0)
            expect(cmpText(a, c)).toBe(cmpText(a, b) || cmpText(b, c));
      }
    expect(xs.slice().sort(cmpText)).toEqual([
      '',
      'a',
      'b',
      '\u{1F600}',
      '\uFF61',
      null,
      3,
      true,
      undefined, // (`sort` puts `undefined` last itself.)
    ]);
  });

  it('generates keys between neighbours', () => {
    const a = orderBetween(null, null);
    const b = orderBetween(a, null);
    const first = orderBetween(null, a);
    const mid = orderBetween(a, b);
    expect([first, a, mid, b]).toEqual([first, a, mid, b].slice().sort());
  });

  // Two tasks with one key (parallel adds at the top): adding beside them must not throw.
  it('puts a key right after neighbours that share one', () => {
    const next = orderBetween('Zo', null);
    const k = orderBetween('Zo', 'Zo');
    expect(['Zo', k, next]).toEqual(['Zo', k, next].slice().sort());
    expect(k).not.toBe('Zo');
    const ks = ordersBetween('Zo', 'Zo', 3);
    expect(['Zo', ...ks, next]).toEqual(['Zo', ...ks, next].slice().sort());
    expect(new Set(ks).size).toBe(3);
  });
});

describe('appLoginSecret', () => {
  // The server's side (SHA-256 of the secret) is tested in crates/ensydo-server/src/auth.rs.
  it('gives a fresh secret and a hash, both base64url without padding', async () => {
    const { appLoginSecret } = await import('@ensydo/kernel');
    const a = await appLoginSecret();
    const b = await appLoginSecret();
    expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.verifier).not.toBe(b.verifier);
    // Known SHA-256 vector, to pin the encoding.
    const { sodium } = await import('@ensydo/kernel/sodium');
    const s = await sodium();
    expect(s.to_base64(s.crypto_hash_sha256('abc'), s.base64_variants.URLSAFE_NO_PADDING)).toBe(
      'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0',
    );
  });
});

describe('coarse device names', () => {
  it('keep only browser and system, the Android app or the CLI', () => {
    const cases: [string | null, string | null][] = [
      [null, null],
      ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox · Linux'],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
        'Chrome · Windows',
      ],
      [
        'Mozilla/5.0 (Linux; Android 16; Pixel 7 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0 Mobile Safari/537.36',
        'Android app',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        'Safari · iOS',
      ],
      ['ensydo-cli (dev box)', 'CLI'],
      ['curl/8.5.0', 'Browser'],
    ];
    for (const [ua, coarse] of cases) expect(coarseUserAgent(ua), String(ua)).toBe(coarse);
    // Stored names read back as the same device, and stay as they are.
    for (const [, coarse] of cases) if (coarse) expect(coarseUserAgent(coarse)).toBe(coarse);
    expect(mobileDevice(deviceOf('Safari · iOS'))).toBe(true);
    expect(mobileDevice(deviceOf('Chrome · Windows'))).toBe(false);
    // The browser extension: by its browser, and read back as itself.
    const chrome =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
    expect(coarseUserAgent(chrome, true)).toBe('Chrome extension');
    expect(coarseUserAgent('Chrome extension')).toBe('Chrome extension');
    expect(deviceOf('Firefox extension')).toEqual({ kind: 'extension', browser: 'Firefox' });
    expect(mobileDevice(deviceOf('Chrome extension'))).toBe(false);
  });
});
