import { afterEach, describe, expect, it, vi } from 'vitest';

const reported = vi.hoisted(() => [] as string[]);
const errors = vi.hoisted(() => [] as unknown[]);
vi.mock('./report', () => ({
  reportError: (where: string, err: unknown) => {
    reported.push(where);
    errors.push(err);
  },
}));

import {
  CRASH_TOAST_MS,
  GIVE_UP,
  WINDOW_MS,
  crash,
  partFailed,
  resetCrashes,
  unexpected,
} from './crash.svelte';

afterEach(() => {
  resetCrashes();
  reported.length = 0;
  errors.length = 0;
  vi.useRealTimers();
});

describe('partFailed', () => {
  it('reports, shows the toast without Reload and builds the part again', () => {
    expect(partFailed('list', new Error('x'), 1000)).toBe(true);
    expect(reported).toEqual(['crash list']);
    expect(crash.toast?.reload).toBe(false);
  });

  it(`gives up on a part failing ${GIVE_UP} times in a row, and then offers Reload`, () => {
    for (let i = 1; i < GIVE_UP; i++) expect(partFailed('list', new Error('x'), i)).toBe(true);
    expect(partFailed('list', new Error('x'), GIVE_UP)).toBe(false);
    expect(crash.toast?.reload).toBe(true);
    // Reload stays: a later one-off doesn't replace it.
    partFailed('card', new Error('y'), GIVE_UP + 1);
    expect(crash.toast?.reload).toBe(true);
  });

  it('counts each part on its own, and only recent failures', () => {
    for (let i = 1; i < GIVE_UP; i++) partFailed('list', new Error('x'), i);
    expect(partFailed('card', new Error('x'), GIVE_UP)).toBe(true);
    expect(partFailed('list', new Error('x'), GIVE_UP + WINDOW_MS)).toBe(true);
  });
});

describe('what a part threw', () => {
  it("is reported, not SvelteKit's error the boundary gets (hooks.client.ts handleError)", () => {
    const real = new TypeError("Cannot read properties of undefined (reading 'due')");
    partFailed('list', { status: 500, message: 'Internal Error', cause: real }, 1000);
    expect(errors).toEqual([real]);
    // Anything else as it came.
    const plain = new Error('x');
    partFailed('card', plain, 1000);
    expect(errors[1]).toBe(plain);
  });
});

describe('the toast', () => {
  it('stays once kept (it offers Send report)', () => {
    vi.useFakeTimers();
    crash.show(false);
    crash.keep();
    vi.advanceTimersByTime(CRASH_TOAST_MS * 10);
    expect(crash.toast).not.toBeNull();
  });

  it('goes by itself without Reload, stays with it', () => {
    vi.useFakeTimers();
    crash.show(false);
    vi.advanceTimersByTime(CRASH_TOAST_MS);
    expect(crash.toast).toBeNull();
    crash.show(true);
    vi.advanceTimersByTime(CRASH_TOAST_MS * 10);
    expect(crash.toast?.reload).toBe(true);
  });
});

describe('unexpected', () => {
  it('leaves out the network and the browser', () => {
    expect(unexpected(new TypeError("Cannot read properties of null (reading 'id')"))).toBe(true);
    expect(unexpected(new TypeError('Failed to fetch'))).toBe(false);
    expect(
      unexpected(new Error('ResizeObserver loop completed with undelivered notifications')),
    ).toBe(false);
    expect(unexpected(null)).toBe(false);
    // A full device: the edit says so itself (zrVb0iBW).
    expect(unexpected(new DOMException('full', 'QuotaExceededError'))).toBe(false);
  });
});
