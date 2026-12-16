import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// cqUPfAld: CI and the image install wasm-bindgen's prebuilt CLI (crates/dev/wasm-bindgen-install.sh),
// checked against the sums beside it, at the version Cargo.lock pins. A bump of the crate needs the
// new release's sums, or every build that installs it fails.

const crates = new URL('../../../crates/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, crates), 'utf8');

describe('wasm-bindgen’s prebuilt CLI', () => {
  const lock = read('Cargo.lock');
  const version = /^name = "wasm-bindgen"\nversion = "([^"]+)"$/m.exec(lock)?.[1];

  it('has a sha256 for each runner architecture at the version Cargo.lock pins', () => {
    expect(version).toBeDefined();
    const files = read('dev/wasm-bindgen.sha256')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        expect(line).toMatch(/^[0-9a-f]{64} {2}\S+$/);
        return line.split('  ')[1];
      });
    for (const arch of ['x86_64', 'aarch64'])
      expect(files).toContain(`wasm-bindgen-${version}-${arch}-unknown-linux-musl.tar.gz`);
  });

  it('is never compiled with `cargo install` in a workflow', () => {
    const dir = new URL('../.github/workflows/', crates);
    for (const name of readdirSync(dir))
      expect(readFileSync(new URL(name, dir), 'utf8'), name).not.toMatch(
        /cargo install[^\n]*wasm-bindgen-cli/,
      );
  });
});
