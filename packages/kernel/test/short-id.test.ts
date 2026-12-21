import { describe, expect, it } from 'vitest';
import { fromShortId, newId, shortId } from '@ensydo/kernel';

describe('shortId', () => {
  it('spells a UUID in 22 Base62 characters and back', async () => {
    for (let i = 0; i < 50; i++) {
      const id = await newId();
      const s = shortId(id);
      expect(s).toMatch(/^[0-9A-Za-z]{22}$/);
      expect(fromShortId(s)).toBe(id);
    }
  });

  it('keeps leading zeros, and the largest UUID fits', () => {
    expect(fromShortId(shortId('00000000-0000-4000-8000-000000000001'))).toBe(
      '00000000-0000-4000-8000-000000000001',
    );
    const max = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    expect(fromShortId(shortId(max))).toBe(max);
    const zero = '00000000-0000-0000-0000-000000000000';
    expect(shortId(zero)).toBe('0'.repeat(22));
    expect(fromShortId('0'.repeat(22))).toBe(zero);
  });

  it('leaves other IDs alone and rejects what is not one', () => {
    expect(shortId('list-1')).toBe('list-1');
    expect(fromShortId('short')).toBeNull();
    expect(fromShortId('zzzzzzzzzzzzzzzzzzzzzz')).toBeNull(); // more than 128 bits
    expect(fromShortId('6d025c95-96c4-4679-847a-13b7daf514cb')).toBeNull();
  });
});
