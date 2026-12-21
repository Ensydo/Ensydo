import { describe, expect, it } from 'vitest';
import { scaleVerdict, wasmWrapper } from './scale-verdict';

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

  it("names V8's JS↔WASM wrappers one way, whatever signature V8 gave them (eZLsZ4zG)", () => {
    for (const name of ['js-to-wasm::', 'js-to-wasm:nn:iiii', 'js-to-wasm:i:n', 'js-to-wasm'])
      expect(wasmWrapper(name)).toBe('js-to-wasm');
    expect(wasmWrapper('wasm-to-js:i:')).toBe('wasm-to-js');
    for (const name of ['tasks__orderAtEnd', 'js-to-wasmish', 'openRecord', ''])
      expect(wasmWrapper(name)).toBeUndefined();
  });

  it('still names a call into WASM whose work grows with the account, however V8 named it (eZLsZ4zG)', () => {
    // (As first-frame.ts keys them: a wrapper by `wasmWrapper`, whatever its signature that round)
    const round = (name: string, ms: number) => ({
      script: ms,
      fns: { [wasmWrapper(name)!]: ms },
    });
    const v = scaleVerdict(
      [round('js-to-wasm::', 3), round('js-to-wasm:i:n', 4), round('js-to-wasm::', 3)],
      [round('js-to-wasm:i:n', 40), round('js-to-wasm::', 38), round('js-to-wasm:nn:iiii', 41)],
      budget,
    );
    expect(v.grown.join()).toContain('js-to-wasm');
    // The same work at both sizes, named differently each round, isn't growth
    const same = scaleVerdict(
      [round('js-to-wasm::', 9), round('js-to-wasm:i:n', 9), round('js-to-wasm::', 9)],
      [round('js-to-wasm:i:n', 9), round('js-to-wasm::', 10), round('js-to-wasm:nn:iiii', 9)],
      budget,
    );
    expect(same.grown).toEqual([]);
  });
});
