import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/**
 * The Dockerfile's WASM stage copies only the crates the kernel's WASM is built from, so a change
 * to another one takes the built WASM from the cache (xDzlhfj8). The other crates are there as empty
 * ones: a crate the WASM starts to use has to be copied too.
 */
const root = join(import.meta.dirname, '../../..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

/** `crate` and the workspace's crates it's built from (not what only its tests use). */
function builtFrom(crate: string, seen = new Set<string>()): Set<string> {
  if (seen.has(crate)) return seen;
  seen.add(crate);
  let section = '';
  for (const line of read(`crates/${crate}/Cargo.toml`).split('\n')) {
    section = /^\[(.+)\]$/.exec(line)?.[1] ?? section;
    const dep = /path = "\.\.\/([\w-]+)"/.exec(line)?.[1];
    if (dep && !section.includes('dev-dependencies')) builtFrom(dep, seen);
  }
  return seen;
}

it('the WASM stage copies the crates the WASM is built from, and no others', () => {
  const stage = read('Dockerfile')
    .split(/^FROM /m)
    .find((s) => /^\S+ AS wasm$/m.test(s))!;
  const copied = [...stage.matchAll(/^COPY (?:--\S+ )*crates\/([\w-]+) crates\/\1\/$/gm)];
  expect(copied.map(([, c]) => c).sort()).toEqual([...builtFrom('ensydo-wasm')].sort());
  // Nothing that takes all of crates/, which would build it again for a change to any crate.
  expect(stage).not.toMatch(/^COPY .*\bcrates crates/m);
});

it("the image's Rust stages, the server's and the WASM's, have rust-toolchain.toml's compiler", () => {
  const version = /^channel = "([\d.]+)"$/m.exec(read('crates/rust-toolchain.toml'))?.[1];
  const dockerfile = read('Dockerfile');
  const images = [...dockerfile.matchAll(/^FROM \S+\/rust:([\d.]+)-/gm)].map(([, v]) => v);
  const used = [...dockerfile.matchAll(/^ENV RUSTUP_TOOLCHAIN=(\S+)$/gm)].map(([, v]) => v);
  expect(images).toEqual([version, version]);
  expect(used).toEqual([version, version]);
});
