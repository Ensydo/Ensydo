/** kernel-check.ts: telling the web build on the Rust kernel from the TS one. Runs with the shim's tests. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kernelProblem, LOADER_MARK } from './kernel-check.ts';

/** A web build with `files` (path → contents) in a fresh directory. */
function build(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'kernel-check-'));
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), contents);
  }
  return dir;
}

describe('kernelProblem', () => {
  it('passes the build on the Rust kernel', () => {
    const dir = build({
      'app/immutable/assets/ensydo_wasm_bg.Ab12.wasm': 'wasm',
      'app/immutable/chunks/browser.Cd34.js': `console.debug("${LOADER_MARK} "+x)`,
    });
    expect(kernelProblem(dir)).toBeNull();
  });

  it('refuses the TS build: no WASM', () => {
    const dir = build({ '_app/immutable/chunks/start.js': 'export {}' });
    expect(kernelProblem(dir)).toMatch(/0 copies of ensydo_wasm_bg/);
  });

  it('refuses two copies of the WASM', () => {
    const dir = build({
      'a/ensydo_wasm_bg.1.wasm': 'wasm',
      'b/ensydo_wasm_bg.2.wasm': 'wasm',
      'c.js': LOADER_MARK,
    });
    expect(kernelProblem(dir)).toMatch(/2 copies/);
  });

  it('refuses a build whose scripts never load the kernel', () => {
    const dir = build({ 'ensydo_wasm_bg.wasm': 'wasm', 'start.js': 'export {}' });
    expect(kernelProblem(dir)).toMatch(/no script loads the kernel/);
  });

  it('says when the directory is missing', () => {
    expect(kernelProblem('/nonexistent/build')).toMatch(/no such build/);
  });
});
