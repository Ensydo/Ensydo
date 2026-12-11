import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterFirstFrame, afterTap } from './calm';

// The frames: requestAnimationFrame's callbacks run when the test draws one.
let frames: (() => void)[] = [];
const draw = () => {
  const now = frames;
  frames = [];
  for (const f of now) f();
};

// The page's listeners (calm.ts adds its own once, at the first wait).
const page = new Map<string, () => void>();

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  vi.stubGlobal('addEventListener', (type: string, fn: () => void) => page.set(type, fn));
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    documentElement: { dataset: { calm: 'off' } },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('afterFirstFrame (9Ro5GapB)', () => {
  it('runs after the next frame is drawn, not in it', async () => {
    const fn = vi.fn();
    const done = afterFirstFrame(fn);
    await vi.advanceTimersByTimeAsync(50);
    expect(fn).not.toHaveBeenCalled();
    draw();
    // (In the frame's callbacks: not yet, the frame isn't drawn.)
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    await expect(done).resolves.toBeUndefined();
  });

  it('runs once, after a while at the latest when no frame comes (a hidden tab)', async () => {
    const fn = vi.fn();
    void afterFirstFrame(fn);
    await vi.advanceTimersByTimeAsync(499);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
    draw();
    await vi.advanceTimersByTimeAsync(10);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('afterFirstFrame when the page hides (9Ro5GapB)', () => {
  it('runs what waits at once: a hidden page may be frozen before its timers run', async () => {
    const fn = vi.fn();
    void afterFirstFrame(fn);
    (document as { visibilityState: string }).visibilityState = 'hidden';
    page.get('visibilitychange')!();
    expect(fn).toHaveBeenCalledTimes(1);
    // (And not again once the frame or the timer comes.)
    draw();
    await vi.advanceTimersByTimeAsync(600);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('on pagehide too', () => {
    const fn = vi.fn();
    void afterFirstFrame(fn);
    page.get('pagehide')!();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a visibilitychange to visible runs nothing', () => {
    const fn = vi.fn();
    void afterFirstFrame(fn);
    page.get('visibilitychange')!();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('afterFirstFrame with work that throws (9Ro5GapB)', () => {
  it('still resolves, so whoever awaits it goes on', async () => {
    const done = afterFirstFrame(() => {
      throw new Error('boom');
    });
    draw();
    await expect(
      (async () => {
        try {
          await vi.advanceTimersByTimeAsync(0);
        } catch {
          // (The error goes to the timer's caller.)
        }
        return done;
      })(),
    ).resolves.toBeUndefined();
  });
});

describe('afterTap (9Ro5GapB)', () => {
  it('with calm off: right after the first frame', async () => {
    const fn = vi.fn();
    void afterTap(fn);
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('with calm on: after the motion the tap started, too', async () => {
    document.documentElement.dataset.calm = 'on';
    const fn = vi.fn();
    void afterTap(fn);
    draw();
    // afterMotion looks a task later; nothing moves here, so then it runs.
    await vi.advanceTimersByTimeAsync(20);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
