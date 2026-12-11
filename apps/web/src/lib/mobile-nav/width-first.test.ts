import { describe, expect, it } from 'vitest';
import { curveOf } from '#lib/motion/runtime/plan.js';
import { splitBezier, widthFirst } from './width-first.js';

const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const pill = { t: 0, r: 0, b: 0, l: 0, radius: 30 };
// A card wider than the pill on its right (over +), as tall as its items
const card = { t: 547, r: 72, b: 0, l: 0, radius: 26 };

/** Where a step list puts a value at time x (0–1), as the browser plays per-keyframe easings */
function valueAt(steps: ReturnType<typeof widthFirst>, x: number, key: 't' | 'r' | 'radius') {
  const i = Math.max(
    0,
    steps.findIndex((s, j) => x <= steps[j + 1]!.offset),
  );
  const [a, b] = [steps[i]!, steps[i + 1]!];
  const local = (x - a.offset) / (b.offset - a.offset);
  const p = curveOf(a.easing).y(local);
  return a.shape[key] + (b.shape[key] - a.shape[key]) * p;
}

describe('splitBezier', () => {
  it('cuts a curve into two halves that play it exactly', () => {
    const whole = curveOf(EASING);
    for (const at of [0.1, 0.15, 0.4, 0.8]) {
      const cut = splitBezier(0.2, 0.8, 0.2, 1, at);
      expect(cut.y).toBeCloseTo(whole.y(at), 4);
      const [first, second] = [curveOf(cut.first), curveOf(cut.second)];
      for (const x of [0.02, 0.05, at / 2, at * 0.9]) {
        expect(first.y(x / at) * cut.y).toBeCloseTo(whole.y(x), 3);
      }
      for (const x of [at + 0.01, (at + 1) / 2, 0.97]) {
        expect(cut.y + second.y((x - at) / (1 - at)) * (1 - cut.y)).toBeCloseTo(whole.y(x), 3);
      }
    }
  });
});

describe('widthFirst', () => {
  const steps = widthFirst(pill, card, EASING, 0.15);
  const whole = curveOf(EASING);

  it('reaches the full width by its share of the time, then the sides stay', () => {
    expect(valueAt(steps, 0, 'r')).toBe(0);
    expect(valueAt(steps, 0.15, 'r')).toBeCloseTo(72, 5);
    for (const x of [0.3, 0.6, 1]) expect(valueAt(steps, x, 'r')).toBeCloseTo(72, 5);
  });

  it('keeps the top edge and the corners on the whole curve', () => {
    for (const x of [0.03, 0.1, 0.15, 0.25, 0.5, 0.9, 1]) {
      expect(valueAt(steps, x, 't')).toBeCloseTo(547 * whole.y(x), 0);
      expect(valueAt(steps, x, 'radius')).toBeCloseTo(30 - 4 * whole.y(x), 2);
    }
  });

  it('is one plain step when the sides stay (another card, a close)', () => {
    const taller = { ...card, t: 600 };
    expect(widthFirst(card, taller, EASING, 0.15)).toEqual([
      { shape: card, offset: 0, easing: EASING },
      { shape: taller, offset: 1, easing: EASING },
    ]);
  });
});

describe('widthFirst on a curve standing still at the cut', () => {
  it('plays it whole rather than cut into broken easings', () => {
    // (It dips below its start and is back there at s, x(s) = 1.5 s (1 - s) + s³)
    const s = (6 - Math.sqrt(15)) / 7;
    const by = 1.5 * s * (1 - s) + s ** 3;
    const steps = widthFirst(pill, card, 'cubic-bezier(0.5, -0.5, 0.5, 1)', by);
    expect(steps).toHaveLength(2);
    expect(steps.map((x) => x.easing).join()).not.toContain('NaN');
  });
});
