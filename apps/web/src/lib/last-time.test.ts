import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastTime, rememberTime } from './last-time';

describe('the time last set (where a time picker starts, okRsmOtR)', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is none until a time is set, then the time last set', () => {
    expect(lastTime('start')).toBeNull();
    rememberTime('start', '18:47');
    expect(lastTime('start')).toBe('18:47');
    rememberTime('start', '07:05');
    expect(lastTime('start')).toBe('07:05');
  });

  it('keeps each kind of time apart', () => {
    rememberTime('deadline', '23:59');
    rememberTime('reminder', '21:30');
    expect(lastTime('start')).toBeNull();
    expect(lastTime('deadline')).toBe('23:59');
    expect(lastTime('reminder')).toBe('21:30');
  });

  it('ignores what is not a time', () => {
    store.set('ensydo:last-time:start', 'later');
    expect(lastTime('start')).toBeNull();
  });

  it('never throws when storage is off', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(() => rememberTime('start', '09:30')).not.toThrow();
    expect(lastTime('start')).toBeNull();
  });
});
