import { beforeEach, describe, expect, it, vi } from 'vitest';
import { localSince, localStarted } from './local-card';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe('localSince', () => {
  it('reads back when local mode started, null before it was written down', () => {
    expect(localSince()).toBeNull();
    localStarted(1_000);
    expect(localSince()).toBe(1_000);
  });
});
