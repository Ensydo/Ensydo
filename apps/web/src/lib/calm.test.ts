import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What holds: the runtime's plays (mocked: play.test.ts has them) and the named transitions.
const rt = vi.hoisted(() => ({ playing: null as null | Promise<void>, busy: 0 }));
vi.mock('./motion/runtime/play', () => ({
  HOLD_MAX_MS: 600,
  afterPlays: (max: number, signal?: AbortSignal) =>
    !rt.playing || max <= 0 || signal?.aborted
      ? Promise.resolve()
      : Promise.race([
          rt.playing,
          new Promise<void>((r) => setTimeout(r, max)),
          new Promise<void>((r) => signal?.addEventListener('abort', () => r())),
        ]),
}));
vi.mock('./motion-label', () => ({ motionBusyFor: () => rt.busy }));
import { holdForMotion } from './calm';

const settledAfter = async (p: Promise<void>, ms: number) => {
  let done = false;
  void p.then(() => (done = true));
  await vi.advanceTimersByTimeAsync(ms);
  return done;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { documentElement: { dataset: { calm: 'on' } } });
  rt.playing = null;
  rt.busy = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('holdForMotion (FexwPUA7)', () => {
  it('goes at once when nothing moves, or with calm off', async () => {
    expect(await settledAfter(holdForMotion(), 0)).toBe(true);
    document.documentElement.dataset.calm = undefined;
    rt.busy = 400;
    expect(await settledAfter(holdForMotion(), 0)).toBe(true);
  });

  it('waits out a named transition after the plays, within the same cap', async () => {
    rt.busy = 400;
    const held = holdForMotion(undefined, 300);
    expect(await settledAfter(held, 299)).toBe(false);
    expect(await settledAfter(held, 1)).toBe(true);
  });

  it('goes when the play ends', async () => {
    let end!: () => void;
    rt.playing = new Promise<void>((r) => (end = r));
    const held = holdForMotion();
    expect(await settledAfter(held, 100)).toBe(false);
    end();
    expect(await settledAfter(held, 0)).toBe(true);
  });

  it('goes the moment it is wanted, while a transition still runs', async () => {
    rt.busy = 500;
    const wanted = new AbortController();
    const held = holdForMotion(wanted.signal);
    expect(await settledAfter(held, 50)).toBe(false);
    wanted.abort();
    expect(await settledAfter(held, 0)).toBe(true);
  });

  it('holds nothing with no time left (a merge that waited its cap already)', async () => {
    rt.busy = 500;
    rt.playing = new Promise(() => {});
    expect(await settledAfter(holdForMotion(undefined, 0), 0)).toBe(true);
  });
});
