import { describe, expect, it } from 'vitest';
import { onSettle, settle } from './layout-settle.js';

describe('settle', () => {
  it('runs what registered, until it stops', () => {
    let n = 0;
    const stop = onSettle(() => n++);
    settle();
    expect(n).toBe(1);
    stop();
    settle();
    expect(n).toBe(1);
  });
});
