import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdTimer } from './hold-timer';

describe('holdTimer (IkdPATd9)', () => {
  let now = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    // The clock is moved by hand, so a timer can fire late.
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  /** `ms` pass; the timers due by then run at its end, `late` ms after their time */
  const pass = (ms: number, late = 0) => {
    now += ms + late;
    vi.advanceTimersByTime(ms);
  };

  it('runs after the hold', () => {
    const fn = vi.fn();
    holdTimer(fn, 250);
    pass(249);
    expect(fn).not.toHaveBeenCalled();
    pass(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('is cancelled by a lift', () => {
    const fn = vi.fn();
    const cancel = holdTimer(fn, 250);
    pass(100);
    cancel();
    pass(1000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('a lift heard of only after a long frame still makes it a tap', () => {
    const fn = vi.fn();
    const cancel = holdTimer(fn, 250);
    pass(250, 900); // the timer fires 900 ms late, before the lift is heard of
    expect(fn).not.toHaveBeenCalled();
    pass(20);
    cancel();
    pass(1000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('a finger still down after a long frame is a hold, a little later', () => {
    const fn = vi.fn();
    holdTimer(fn, 250);
    pass(250, 900);
    pass(120);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('comes in the end while the main thread stays busy', () => {
    const fn = vi.fn();
    holdTimer(fn, 250);
    pass(250, 900);
    for (let i = 0; i < 3; i++) pass(120, 400);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
