import { describe, expect, it } from 'vitest';
import { storageFull } from './storage-full';

describe('storageFull', () => {
  it('knows a full device, thrown bare or wrapped', () => {
    const quota = new DOMException('full', 'QuotaExceededError');
    expect(storageFull(quota)).toBe(true);
    expect(
      storageFull(Object.assign(new Error('abort'), { name: 'AbortError', inner: quota })),
    ).toBe(true);
    expect(storageFull(new Error('x', { cause: quota }))).toBe(true);
  });

  it('anything else is not', () => {
    expect(storageFull(new DOMException('closed', 'DatabaseClosedError'))).toBe(false);
    expect(storageFull(new Error('x'))).toBe(false);
    expect(storageFull(undefined)).toBe(false);
    const loop: { name: string; inner?: unknown } = { name: 'AbortError' };
    loop.inner = loop;
    expect(storageFull(loop)).toBe(false);
  });
});
