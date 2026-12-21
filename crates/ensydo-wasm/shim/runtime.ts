/**
 * The shim's runtime for the core's tests (plugin.ts): loads the WASM build of ensydo-wasm
 * (`build.sh` writes it to crates/target/shim-pkg) and hands each core export its stand-in, with a
 * NotPorted stub for what isn't ported (`kernel.ts`; the web app's loader is packages/kernel `runtime-browser.ts`).
 */
import { readFileSync } from 'node:fs';
import * as wasm from '../../target/shim-pkg/ensydo_wasm.js';
import { install, NotPorted, standIns } from './kernel.ts';

wasm.initSync({
  module: readFileSync(new URL('../../target/shim-pkg/ensydo_wasm_bg.wasm', import.meta.url)),
});
install(wasm);

const ports = wasm as unknown as Record<string, unknown>;

/**
 * `test-world.ts` `user({ old: true })` makes an app from before the identity reset by replacing
 * an engine's `identity` and `identityEpoch` with its own functions, and `restart` puts the
 * prototype's back. The Rust engine reads its own identity and epoch, so an assignment reaches it
 * here: its value goes to `giveIdentity`/`giveIdentityEpoch` (the prototype's own: back to the
 * engine's), and reading the property gives the function assigned.
 */
function catchIdentityOverrides(proto: Record<string, unknown>) {
  const given = new WeakMap<object, Record<string, unknown>>();
  const give = { identity: 'giveIdentity', identityEpoch: 'giveIdentityEpoch' } as const;
  for (const [name, method] of Object.entries(give)) {
    const own = proto[name];
    Object.defineProperty(proto, name, {
      configurable: true,
      get(this: object) {
        return given.get(this)?.[name] ?? own;
      },
      set(this: Record<string, (v: unknown) => void>, fn: unknown) {
        const mine = { ...given.get(this) };
        if (fn === own || fn === undefined) {
          delete mine[name];
          this[method]!(null);
        } else {
          mine[name] = fn;
          // The test's own function, run once: what it gives is what the engine uses from now.
          void Promise.resolve((fn as () => unknown)()).then((v) => this[method]!(v));
        }
        given.set(this, mine);
      },
    });
  }
}
catchIdentityOverrides(
  (ports.sync_engine__SyncEngine as { prototype: Record<string, unknown> }).prototype,
);

export { NotPorted };

/** The stand-in for `module`'s export `name` (kernel.ts `standIns`): unported ones throw NotPorted. */
export const port = standIns(wasm, 'throw');
