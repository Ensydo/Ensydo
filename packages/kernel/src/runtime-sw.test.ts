import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from './shell/sync/storage';

// The browser build's WASM (crates/ensydo-wasm/shim/build.sh --app), which the service worker
// loads (the package's tests need a build: runtime.ts).
const wasm = new URL('../../../crates/target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url);

describe("the service worker's runtime", () => {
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
    const shortId = sw.port<(id: string) => string>('ids.ts', 'shortId');
    const SyncEngine = sw.port<abstract new (...a: never[]) => object>(
      'sync/engine.ts',
      'SyncEngine',
    );
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

    // Before the WASM runs, a call says so rather than running the TS.
    expect(() => shortId(id)).toThrow(/before the WASM loaded/);
    await sw.ready;
    expect(asked).toEqual([expect.stringMatching(/ensydo_wasm_bg\.wasm$/)]);

    expect(shortId(id)).toBe('0TMXp8QPR6yGvKuV2GZQ10');
    // A class constructs the kernel's, which `instanceof` knows.
    const Engine = SyncEngine as unknown as new (...a: unknown[]) => object;
    const engine = new Engine(new MemoryStorage(), {});
    expect(engine).toBeInstanceOf(SyncEngine);
  });
});
