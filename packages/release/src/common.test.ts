import { describe, expect, it } from 'vitest';
import { backoff, newer } from './common.ts';

describe('newer', () => {
  it('compares versions numerically', () => {
    expect(newer('0.10.0', '0.9.9')).toBe(true);
    expect(newer('0.9.9', '0.10.0')).toBe(false);
    expect(newer('1.0', '1.0.0')).toBe(false);
  });
});

describe('backoff', () => {
  it('backs off from 2 s, doubling, at most a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(backoff)).toEqual([
      2000, 4000, 8000, 16000, 32000, 60000, 60000,
    ]);
  });
});
