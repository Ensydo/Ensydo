import * as core from '@ensydo/core';
import { describe, expect, it } from 'vitest';
import * as kernel from './index';
import { runsOn } from './runtime';

// On the kernel when the checkout has built it (crates/dev/cli-kernel.sh or the shim's build.sh);
// CI's jobs that build it set ENSYDO_KERNEL_TEST=required, so there it can't be skipped.
const built = runsOn === 'rust';

describe('@ensydo/kernel', () => {
  it.runIf(built)('gives the ported exports from the kernel, not the TS', () => {
    expect(kernel.shortId).not.toBe(core.shortId);
    expect(kernel.linkCode).not.toBe(core.linkCode);
    expect(kernel.SyncEngine).not.toBe(core.SyncEngine);
  });

  it('computes what the core computes', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(kernel.shortId(id)).toBe(core.shortId(id));
    expect(kernel.linkCode(id)).toBe(core.linkCode(id));
  });

  it("passes the core's data and error classes through", () => {
    expect(kernel.PRIORITY_NAMES).toBe(core.PRIORITY_NAMES);
    expect(kernel.LockedError).toBe(core.LockedError);
  });

  it('throws what the core throws', () => {
    expect(() => kernel.parsePayload({ type: 'nope' })).toThrow();
  });
});
