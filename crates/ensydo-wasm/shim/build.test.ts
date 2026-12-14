/**
 * The WASM `build.sh` writes is the shape the web app ships (DN3Cmm1Q): without the `name`
 * section (~4.9 MB of the 11.5 MB unstripped, ~450 KB gzipped) or the producers one. Needs the
 * WASM built (`build.sh`, without `--names`).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wasm = readFileSync(new URL('../../target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url));

describe("the shim's WASM build", () => {
  it('drops the name and producers sections', async () => {
    const module = await WebAssembly.compile(wasm);
    expect(WebAssembly.Module.customSections(module, 'name')).toEqual([]);
    expect(WebAssembly.Module.customSections(module, 'producers')).toEqual([]);
  });
});
