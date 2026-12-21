import { describe, expect, it } from 'vitest';
import * as kernel from './index';
import { MERGE_STRATEGIES } from './data/merge';
import { LockedError } from './data/sync/engine';

describe('@ensydo/kernel', () => {
  it("gives the ported exports from the kernel's WASM", () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(kernel.shortId(id)).toBe('0TMXp8QPR6yGvKuV2GZQ10');
    expect(kernel.linkCode(id)).toEqual(expect.any(String));
    expect(Function.prototype.toString.call(kernel.SyncEngine)).toMatch(/^class /);
  });

  it('passes the data and error classes through', () => {
    expect(kernel.MERGE_STRATEGIES).toBe(MERGE_STRATEGIES);
    expect(kernel.LockedError).toBe(LockedError);
  });

  it('throws what the kernel throws', () => {
    expect(() => kernel.parsePayload({ type: 'nope' })).toThrow();
  });
});
