import * as core from '@ensydo/core';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The browser build's WASM (crates/ensydo-wasm/shim/build.sh --app), which the service worker
// loads; CI's jobs that have it set ENSYDO_KERNEL_TEST=required, so there it can't be skipped.
const wasm = new URL('../../../crates/target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url);
const built = existsSync(wasm) || process.env.ENSYDO_KERNEL_TEST === 'required';

describe.runIf(built)("the service worker's runtime", () => {
  it('loads the WASM from the cache, and its exports work once it has', async () => {
    const asked: string[] = [];
    Object.assign(globalThis, {
      caches: {
        match: (url: string) => {
          asked.push(url);
          return Promise.resolve(
            new Response(readFileSync(wasm), { headers: { 'content-type': 'application/wasm' } }),
          );
        },
      },
    });
    const sw = await import('./runtime-sw');
    const shortId = sw.port('ids.ts', 'shortId', core.shortId);
    const SyncEngine = sw.port('sync/engine.ts', 'SyncEngine', core.SyncEngine);
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

    // Before the WASM runs, a call says so rather than running the TS.
    expect(() => shortId(id)).toThrow(/before the WASM loaded/);
    expect(sw.port('sync/storage.ts', 'coldCutoff', core.coldCutoff)).toBe(core.coldCutoff);
    await sw.ready;
    expect(asked).toEqual([expect.stringMatching(/ensydo_wasm_bg\.wasm$/)]);

    expect(shortId(id)).toBe(core.shortId(id));
    // Data stays as it is; a class constructs the kernel's, which `instanceof` knows.
    expect(sw.port('schema.ts', 'PRIORITY_NAMES', core.PRIORITY_NAMES)).toBe(core.PRIORITY_NAMES);
    const Engine = SyncEngine as unknown as new (...a: unknown[]) => object;
    const engine = new Engine(new core.MemoryStorage(), {});
    expect(engine).toBeInstanceOf(SyncEngine);
    expect(engine).not.toBeInstanceOf(core.SyncEngine);
  });
});
