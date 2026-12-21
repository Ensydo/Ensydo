import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatUuid, randomUuid } from '@ensydo/kernel';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('randomUuid', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is a v4 UUID', () => {
    expect(randomUuid()).toMatch(V4);
  });

  // A page served over plain http (a self-hosted server without HTTPS) has no crypto.randomUUID:
  // starting local mode died with "crypto.randomUUID is not a function" (P0Pms0S7).
  it('works where crypto.randomUUID is missing (an insecure page)', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const ids = new Set(Array.from({ length: 50 }, randomUuid));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(V4);
  });
});

describe('formatUuid', () => {
  it('groups 32 hex digits 8-4-4-4-12', () => {
    expect(formatUuid('00112233445566778899aabbccddeeff')).toBe(
      '00112233-4455-6677-8899-aabbccddeeff',
    );
  });

  it('cuts a short string as slice does, without throwing', () => {
    expect(formatUuid('0011223344')).toBe('00112233-44---');
    expect(formatUuid('')).toBe('----');
  });
});
