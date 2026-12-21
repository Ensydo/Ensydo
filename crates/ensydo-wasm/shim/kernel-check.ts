/**
 * Checks that a web build a client ships (the desktop app's, the extension's, the Android app's
 * assets) is the one on the Rust kernel (ENSYDO_CORE=rust, crates/docs/wasm-shim.md),
 * not the TS one: one copy of ensydo-wasm's WASM, and the loader (packages/kernel runtime-browser.ts) in its scripts.
 * Since wiHwodtg every client ships that build; a build without them would run the TS kernel.
 *
 *   node crates/ensydo-wasm/shim/kernel-check.ts <web build dir>…
 *
 * What isn't ported yet still runs as TS in that build (the shim's fallback, which e2e-share.ts
 * counts); this checks the build, not the port.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** What the loader (runtime-browser.ts) puts in the bundle, and the TS build lacks: its console line's name. */
export const LOADER_MARK = 'ensydo-core-calls';

/** Why `dir` isn't the Rust build, or null when it is. */
export function kernelProblem(dir: string): string | null {
  let files: string[];
  try {
    files = readdirSync(dir, { recursive: true, encoding: 'utf8' });
  } catch {
    return `${dir}: no such build`;
  }
  const wasm = files.filter((f) => /(^|\/)ensydo_wasm_bg[^/]*\.wasm$/.test(f));
  if (wasm.length !== 1)
    return `${dir}: ${wasm.length} copies of ensydo_wasm_bg*.wasm (one expected): not the build on the Rust kernel (ENSYDO_CORE=rust)`;
  const loader = files.some(
    (f) => f.endsWith('.js') && readFileSync(join(dir, f), 'utf8').includes(LOADER_MARK),
  );
  if (!loader) return `${dir}: no script loads the kernel (${LOADER_MARK} missing)`;
  return null;
}

if (import.meta.main) {
  const dirs = process.argv.slice(2);
  if (!dirs.length) {
    console.error('usage: kernel-check.ts <web build dir>…');
    process.exit(2);
  }
  const problems = dirs.map(kernelProblem).filter((p) => p !== null);
  for (const p of problems) console.error(`kernel-check: ${p}`);
  if (problems.length) process.exit(1);
  console.log(`kernel-check: ${dirs.join(', ')} on the Rust kernel`);
}
