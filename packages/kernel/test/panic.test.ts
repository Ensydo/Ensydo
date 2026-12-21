import { describe, expect, it } from 'vitest';
import { orderBetween } from '@ensydo/kernel';
import { loadKernelPackage } from '../src/load';

/**
 * What a panic in the Rust kernel does on the web (VZbYkqFI). ensydo-wasm builds with the
 * workspace's release profile, `panic = "abort"` (crates/Cargo.toml, for the WASM's size), so a
 * panic doesn't unwind: Rust's panic handler aborts, which in WASM is the `unreachable`
 * instruction, a trap. JS gets it as a `WebAssembly.RuntimeError` thrown from the call, which the
 * caller can catch like any other error (the browser's runtime logs it first, runtime-browser.ts
 * `threw`). The page doesn't crash and the instance stays loaded; what the trap left half done in
 * the kernel's memory (a lock, a borrow, a buffer it was filling) is not undone, so a call that
 * reaches the same state again can fail too. The Rust side keeps panics out to begin with: the
 * crates' lints deny unwrap, expect, panic!, indexing and the like (crates/docs/guardrails.md).
 *
 * The probe (`panicProbe`) is in the tests' build only (crates/ensydo-wasm Cargo.toml
 * `panic-probe`, shim/build.sh without --app).
 */
type Probe = { panicProbe?: (message: string) => void };

const probe = async () => {
  const pkg = await loadKernelPackage();
  const fn = (pkg?.glue as Probe | undefined)?.panicProbe;
  if (!fn)
    throw new Error(
      "no panicProbe in the kernel's build: this test needs the tests' build, crates/ensydo-wasm/shim/build.sh without --app",
    );
  return fn;
};

describe('a panic in the WASM kernel (panic = "abort")', () => {
  it('reaches JS as a WebAssembly.RuntimeError the caller can catch', async () => {
    const panic = await probe();
    let caught: unknown;
    try {
      panic('a bug in the kernel');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(WebAssembly.RuntimeError);
    expect((caught as Error).message).toMatch(/unreachable/);
  });

  it('leaves the instance loaded: calls that hold no state the trap cut short still answer', async () => {
    const panic = await probe();
    const before = orderBetween(null, null);
    expect(() => panic('a bug in the kernel')).toThrow(WebAssembly.RuntimeError);
    expect(orderBetween(null, null)).toBe(before);
    expect(orderBetween(before, null) > before).toBe(true);
    // And again: each panic is its own trap.
    expect(() => panic('another bug')).toThrow(WebAssembly.RuntimeError);
    expect(orderBetween(null, null)).toBe(before);
  });
});
