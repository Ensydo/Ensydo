import { describe, expect, it, vi } from 'vitest';
import {
  letGoSpeed,
  onSheetRise,
  settleSheet,
  sheetRises,
  track,
  type DragSamples,
} from './sheet.js';

describe('onSheetRise (a shade handed over to the next sheet)', () => {
  it('runs once, on the next sheet rising', () => {
    const fn = vi.fn();
    onSheetRise(fn);
    sheetRises();
    sheetRises();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs not at all once cancelled', () => {
    const fn = vi.fn();
    onSheetRise(fn)();
    sheetRises();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('settleSheet (where a let-go sheet goes)', () => {
  it('closes a slow drag from 30% of the way down, springs back short of it', () => {
    expect(settleSheet(31, 0, [0, 100])).toMatchObject({ to: 100, closes: true });
    expect(settleSheet(29, 0, [0, 100])).toMatchObject({ to: 0, closes: false });
  });
  it('a flick goes on in its direction, however short the drag', () => {
    expect(settleSheet(5, 1, [0, 100])).toMatchObject({ to: 100, closes: true });
    expect(settleSheet(80, -1, [0, 100])).toMatchObject({ to: 0, closes: false });
  });
  it('with a half-open place, a slow drag goes to the nearest open one', () => {
    expect(settleSheet(10, 0, [0, 50, 200])).toMatchObject({ to: 0 });
    expect(settleSheet(40, 0, [0, 50, 200])).toMatchObject({ to: 50 });
    expect(settleSheet(60, 1, [0, 50, 200])).toMatchObject({ to: 200, closes: true });
  });
  it('settles in 200 to 300 ms, quicker after a fast flick', () => {
    expect(settleSheet(30, 0, [0, 100]).ms).toBe(300);
    expect(settleSheet(30, 3, [0, 100]).ms).toBe(200);
  });
});

describe('letGoSpeed', () => {
  it('measures the last 100 ms of moves', () => {
    const s: DragSamples = [];
    for (let t = 0; t <= 300; t += 16) track(s, t, t * 2);
    expect(letGoSpeed(s, 300)).toBeCloseTo(2);
    expect(s.at(-1)!.t - s[0]!.t).toBeLessThanOrEqual(100);
  });
  it('is none when the finger was held still before letting go', () => {
    const s: DragSamples = [];
    track(s, 0, 0);
    track(s, 16, 40);
    expect(letGoSpeed(s, 200)).toBe(0);
  });
});
