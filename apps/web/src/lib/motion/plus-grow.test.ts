import { describe, expect, it } from 'vitest';
import { frameWindow, windowFrame } from './plus-grow';

const R = { left: 6, top: 387, width: 378, height: 166 };

describe('plus-grow windows', () => {
  it('shows the card whole, at rest, for its own box', () => {
    const f = windowFrame(R, { ...R, r: 18 });
    expect(f.tx).toBe(0);
    expect(f.ty).toBe(0);
    expect(f.clip).toEqual({ top: 0, left: 0, right: 0, bottom: 0, r: 18 });
  });

  it('cuts the corner nearest the + and moves it onto the +', () => {
    const plus = { left: 322, top: 680, width: 56, height: 56, r: 28 };
    const f = windowFrame(R, plus);
    // (the card's bottom right: the + is below it and inside its sides)
    expect(f.clip).toEqual({ top: 110, left: 316, right: 6, bottom: 0, r: 28 });
    expect(f.tx).toBe(0);
    expect(f.ty).toBe(183);
    expect(frameWindow(R, f)).toEqual(plus);
  });

  it('round-trips any window that fits the card', () => {
    const w = { left: 100, top: 20, width: 200, height: 90, r: 22 };
    expect(frameWindow(R, windowFrame(R, w))).toEqual(w);
  });
});
