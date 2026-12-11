import { describe, expect, it } from 'vitest';
import { scaleVerdict } from './scale-verdict';

const budget = { fnFactor: 1.5, fnSlack: 5 };

describe('scaleVerdict', () => {
  it('names a function that takes more at the big size in every round', () => {
    const v = scaleVerdict(
      [{ script: 100, fns: { 'a@x.js:1:1': 50 } }, { script: 110 }],
      [
        { script: 120, fns: { 'a@x.js:1:1': 50, 'walk@x.js:9:3': 9 } },
        { script: 130, fns: { 'walk@x.js:9:3': 10.5 } },
      ],
      budget,
    );
    expect(v.grown).toEqual(['walk@x.js:9:3 0 → 9 ms']);
    expect(v).toMatchObject({ small: 100, big: 120 });
  });

  it('lets one round under the budget pass (a busy box only adds time)', () => {
    const v = scaleVerdict(
      [{ script: 100, fns: { 'a@x.js:1:1': 2 } }],
      [
        { script: 100, fns: { 'a@x.js:1:1': 30 } },
        { script: 100, fns: { 'a@x.js:1:1': 7 } },
      ],
      budget,
    );
    expect(v.grown).toEqual([]);
  });

  it('compares with the most at the small size, scaled', () => {
    const fns = (ms: number) => ({ script: 0, fns: { 'f@x.js:1:1': ms } });
    expect(scaleVerdict([fns(20), fns(10)], [fns(35)], budget).grown).toEqual([]);
    expect(scaleVerdict([fns(20), fns(10)], [fns(35.5)], budget).grown).toHaveLength(1);
  });

  it("leaves out the engine's own entries", () => {
    const v = scaleVerdict(
      [{ script: 50 }],
      [{ script: 50, fns: { '(garbage collector)': 40, '(program)': 20 } }],
      budget,
    );
    expect(v.grown).toEqual([]);
  });
});
