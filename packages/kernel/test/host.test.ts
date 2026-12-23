import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDate } from '@ensydo/kernel';
import { Hlc, isHlc, parseHlc } from '@ensydo/kernel';
import { currentDate, currentTime, randomBytes, setHost, timeZone } from '../src/shell/host';
import { newDeviceId, newId } from '@ensydo/kernel';
import { generateKey } from '@ensydo/kernel';
import { encryptBytes } from '@ensydo/kernel';
import { randomUuid } from '@ensydo/kernel';

/** Bytes from a counter: the same run gives the same bytes. */
function seeded(seed: number) {
  let next = seed;
  return (n: number) => Uint8Array.from({ length: n }, () => (next = (next * 31 + 7) % 251));
}

const restores: (() => void)[] = [];
const replace = (...args: Parameters<typeof setHost>) => restores.push(setHost(...args));

afterEach(() => {
  while (restores.length) restores.pop()!();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the host (mPcKUm7I)', () => {
  it("is the system's by default: the clock follows fake timers, the zone the process's", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 13, 12) });
    expect(currentTime()).toBe(Date.UTC(2026, 11, 13, 12));
    expect(currentDate().toISOString()).toBe('2026-12-13T12:00:00.000Z');
    expect(timeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('gives random bytes of any length, past what getRandomValues fills at once', () => {
    const bytes = randomBytes(100_000);
    expect(bytes).toHaveLength(100_000);
    // Both ends are filled: 1000 zero bytes in a row is (1/256)^1000.
    expect(bytes.subarray(-1000).some((b) => b !== 0)).toBe(true);
    expect(randomBytes(16)).not.toEqual(randomBytes(16));
  });

  it('makes no key without a random source', async () => {
    const broken = () => {
      throw new Error('no random source');
    };
    replace({ randomBytes: broken });
    vi.stubGlobal('crypto', { getRandomValues: broken });
    await expect((async () => generateKey())()).rejects.toThrow();
  });

  it("is where the core's clock comes from: dates, HLC timestamps and their checks", () => {
    const at = Date.UTC(2026, 11, 13, 12);
    replace({ now: () => at });
    expect(localDate()).toBe(localDate(new Date(at)));
    expect(parseHlc(new Hlc('aa').now()).wall).toBe(at);
    const year = 366 * 24 * 60 * 60 * 1000;
    const ahead = new Hlc('bb', () => at + year + 1).now();
    expect(isHlc(ahead)).toBe(false);
    replace({ now: () => at + 1 });
    expect(isHlc(ahead)).toBe(true);
  });

  it("is where the core's randomness comes from: the same seed replays the same IDs, keys and nonces", async () => {
    const run = async () => {
      const restore = setHost({ randomBytes: seeded(1) });
      try {
        const key = await generateKey();
        const address = { spaceId: 's', id: 'r', keyId: 'k' };
        return {
          uuid: randomUuid(),
          id: await newId(),
          device: await newDeviceId(),
          key,
          record: await encryptBytes(address, key, new Uint8Array([1, 2, 3])),
        };
      } finally {
        restore();
      }
    };
    const a = await run();
    expect(await run()).toEqual(a);
    expect(a.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // Unseeded, they differ.
    expect(randomUuid()).not.toBe(a.uuid);
    expect(await generateKey()).not.toEqual(a.key);
  });

  it('puts the previous host back, in order', () => {
    const outer = setHost({ now: () => 1, timeZone: () => 'Europe/Berlin' });
    const inner = setHost({ now: () => 2 });
    expect([currentTime(), timeZone()]).toEqual([2, 'Europe/Berlin']);
    inner();
    expect(currentTime()).toBe(1);
    outer();
    expect(timeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
